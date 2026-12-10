import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadProvidersLocal } from './models.ts'
import { getAgentsHome, SHARED_REFERENCES_DIR } from './paths.ts'

export const TEMPLATE_PATH = join(SHARED_REFERENCES_DIR, 'dashboard', 'template.html')
export const DATA_ANCHOR = '<script type="application/jsonl" id="dashboard-data">\n'

export const SESSION_STATUSES = ['active', 'waiting', 'done'] as const
export type SessionStatus = (typeof SESSION_STATUSES)[number]

export interface SessionRecord {
  kind: 'session'
  id: string
  runtime: string
  model: string | null
  repo: string | null
  cwd: string | null
  url?: string | null
  title: string
  status: SessionStatus
  taskId: string | null
  parentSessionId: string | null
  startedAt: string
  updatedAt: string
}

export interface SessionInput {
  id: string
  status?: SessionStatus
  title?: string
  model?: string
  repo?: string
  cwd?: string
  url?: string
  taskId?: string
  parentSessionId?: string
}

export interface LineEdit {
  oldText: string
  newText: string
}

// http(s) のほか orca:// のような独自スキームも開けるようにするため、スキームのある URI なら受け付ける。
// ページで開くとスクリプトを実行するスキームは受け付けない。
export const isUri = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/.test(v) && !/^(javascript|data|vbscript):/i.test(v)

// ホストの文書は JSON Lines の 1 行を置き換えて更新する。行の書式がずれると置き換え前の文字列が一致しないため、
// 行は必ずこの関数で作る。
export function toLine(record: SessionRecord): string {
  const ordered: SessionRecord = {
    kind: 'session',
    id: record.id,
    runtime: record.runtime,
    model: record.model,
    repo: record.repo,
    cwd: record.cwd,
    // url を持たない以前の記録から作る行は、文書中の以前の行と一致させるため url を出力しない。
    ...(record.url === undefined ? {} : { url: record.url }),
    title: record.title,
    status: record.status,
    taskId: record.taskId,
    parentSessionId: record.parentSessionId,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
  }
  return JSON.stringify(ordered)
}

export function localIsoString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  const abs = Math.abs(offset)
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  )
}

// 自分を親にした行は木の根にならず一覧から消えるため、親なしとして記録する。
const parentOf = (id: string, parent: string | null) => (parent === id ? null : parent)

export function nextSessionRecord(
  previous: SessionRecord | null,
  input: SessionInput,
  defaults: { now: string; cwd: string | null; repo: string | null },
): SessionRecord {
  const colon = input.id.indexOf(':')
  if (colon <= 0 || colon === input.id.length - 1) {
    throw new Error(`Session id must be <runtime>:<session-id>: "${input.id}"`)
  }
  const title = input.title ?? previous?.title
  if (!title) throw new Error('--title is required when registering a new session')
  if (input.url !== undefined && !isUri(input.url)) throw new Error(`--url must be a URI with a scheme: "${input.url}"`)
  return {
    kind: 'session',
    id: input.id,
    runtime: input.id.slice(0, colon),
    model: input.model ?? previous?.model ?? null,
    repo: input.repo ?? previous?.repo ?? defaults.repo,
    cwd: input.cwd ?? previous?.cwd ?? defaults.cwd,
    url: input.url ?? previous?.url ?? null,
    title,
    status: input.status ?? previous?.status ?? 'active',
    taskId: input.taskId ?? previous?.taskId ?? null,
    parentSessionId: parentOf(input.id, input.parentSessionId ?? previous?.parentSessionId ?? null),
    startedAt: previous?.startedAt ?? defaults.now,
    updatedAt: defaults.now,
  }
}

// SubAgent は親と同じ runtime のセッション id を受け取ることがある (Claude Code の SubAgent など)。
// そのまま使うと親の行を上書きするため、--parent が自分のセッション id と同じなら題から別の id を作る。
// 題が同じなら同じ id になるので、SubAgent は毎回同じ --title を渡せば自分の行を更新できる。
export function resolveSessionId(input: {
  explicitId: string | undefined
  currentId: () => string
  parentSessionId: string | undefined
  title: string | undefined
}): string {
  if (input.explicitId !== undefined) return input.explicitId
  const current = input.currentId()
  if (input.parentSessionId !== current) return current
  if (!input.title) {
    throw new Error('--title is required when --parent is the current session id (a SubAgent sharing its parent\'s id)')
  }
  return `${current}/${createHash('sha256').update(input.title).digest('hex').slice(0, 8)}`
}

// 新規の行はデータ要素の先頭 (新しいものが上) に挿入し、既存の行は自分が前回書いた行を置き換える。
export function sessionEdit(previous: SessionRecord | null, next: SessionRecord): LineEdit {
  if (!previous) return { oldText: DATA_ANCHOR, newText: `${DATA_ANCHOR}${toLine(next)}\n` }
  return { oldText: toLine(previous), newText: toLine(next) }
}

// 文書全体を書き換えるホスト向け。手元の記録と文書がずれていても、文書中の同じ kind と id の行を置き換え、
// なければ先頭に足す。
export function applyLinesToDocument(doc: string, lines: string[]): string {
  const start = doc.indexOf(DATA_ANCHOR)
  if (start === -1) throw new Error('The document has no #dashboard-data block')
  const bodyStart = start + DATA_ANCHOR.length
  const bodyEnd = doc.indexOf('</script>', bodyStart)
  const body = doc.slice(bodyStart, bodyEnd === -1 ? undefined : bodyEnd).split('\n')
  const keyOf = (line: string) => {
    try {
      const parsed = JSON.parse(line) as { kind?: unknown; id?: unknown }
      return `${String(parsed.kind)}\u0000${String(parsed.id)}`
    } catch {
      return null
    }
  }
  for (const line of [...lines].reverse()) {
    const index = body.findIndex((existing) => keyOf(existing) === keyOf(line))
    if (index === -1) body.unshift(line)
    else body[index] = line
  }
  return doc.slice(0, bodyStart) + body.join('\n') + (bodyEnd === -1 ? '' : doc.slice(bodyEnd))
}

export function applySessionToDocument(doc: string, record: SessionRecord): string {
  return applyLinesToDocument(doc, [toLine(record)])
}

// ---- ah dashboard put: plan・task・link・message の行 ----

export const TASK_COLUMNS = ['todo', 'doing', 'human', 'review', 'done', 'archived'] as const
export const LINK_ROLES = ['author', 'edit', 'review', 'comment', 'view'] as const
// 本人の確認待ちの提案。確認が済んだら change を外して書き直す。
export const CHANGES = ['added', 'changed'] as const
// message の対応状況: todo = 本人の対応待ち、done = 対応済み、none = 本人の対応が要らない (他者待ち・共有のみ)
export const MESSAGE_STATUSES = ['todo', 'done', 'none'] as const
// plan の step を誰が進めるか
export const STEP_OWNERS = ['me', 'agent'] as const
// plan の step の種類: 作業・返信・会議
export const STEP_TYPES = ['task', 'reply', 'meeting'] as const

type Json = Record<string, unknown>

const isString = (v: unknown): v is string => typeof v === 'string' && v !== ''
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const isDateTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))
const isTimeRange = (v: unknown): v is string =>
  typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d(-([01]\d|2[0-3]):[0-5]\d)?$/.test(v)

function need(record: Json, key: string, ok: (v: unknown) => boolean, expected: string): unknown {
  if (!ok(record[key])) throw new Error(`${String(record.kind)} ${String(record.id)}: ${key} must be ${expected}`)
  return record[key]
}

function optional<T>(record: Json, key: string, ok: (v: unknown) => boolean, expected: string, fallback: T): unknown {
  return record[key] === undefined || record[key] === null ? fallback : need(record, key, ok, expected)
}

const nullableString = (record: Json, key: string) => optional(record, key, isString, 'a string or null', null)
const change = (record: Json) =>
  optional(record, 'change', (v) => (CHANGES as readonly unknown[]).includes(v), `${CHANGES.join('|')} or null`, null)

// 以前の handled: true は status: done として読む。
const messageStatus = (record: Json) =>
  record.status === undefined && record.handled === true
    ? 'done'
    : optional(record, 'status', (v) => (MESSAGE_STATUSES as readonly unknown[]).includes(v), MESSAGE_STATUSES.join('|'), 'todo')

// テンプレートが読む項目だけを決まった順序で並べ、足りない任意項目は既定値で埋める。
export function normalizeRecord(input: unknown): Json {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('Each line must be a JSON object')
  const r = input as Json
  switch (r.kind) {
    case 'plan': {
      const date = need(r, 'date', isDate, 'YYYY-MM-DD')
      const steps = need(r, 'steps', Array.isArray, 'an array') as unknown[]
      const ids = new Set<string>()
      const normalized = steps.map((step) => {
        const st = step as Json
        const id = need({ ...st, kind: 'plan step' }, 'id', isString, 'a string') as string
        if (ids.has(id)) throw new Error(`plan ${String(date)}: duplicate step id ${id}`)
        ids.add(id)
        const after = optional(st, 'after', (v) => Array.isArray(v) && v.every(isString), 'an array of step ids', []) as string[]
        return {
          id,
          title: need({ ...st, kind: 'plan step' }, 'title', isString, 'a string'),
          type: optional({ ...st, kind: 'plan step' }, 'type', (v) => (STEP_TYPES as readonly unknown[]).includes(v), `${STEP_TYPES.join('|')} or null`, null),
          taskId: nullableString(st, 'taskId'),
          after,
          critical: optional(st, 'critical', (v) => typeof v === 'boolean', 'a boolean', false),
          owner: optional({ ...st, kind: 'plan step' }, 'owner', (v) => (STEP_OWNERS as readonly unknown[]).includes(v), `${STEP_OWNERS.join('|')} or null`, null),
          time: optional({ ...st, kind: 'plan step' }, 'time', isTimeRange, 'HH:MM or HH:MM-HH:MM or null', null),
          change: change({ ...st, kind: 'plan step' }),
        }
      })
      for (const st of normalized) {
        for (const a of st.after) if (!ids.has(a)) throw new Error(`plan ${String(date)}: step ${st.id} is after unknown step ${a}`)
      }
      return { kind: 'plan', id: date, date, goal: need(r, 'goal', isString, 'a string'), change: change(r), steps: normalized }
    }
    case 'task':
      return {
        kind: 'task',
        id: need(r, 'id', isString, 'a string'),
        number: need(r, 'number', (v) => Number.isInteger(v), 'an integer'),
        title: need(r, 'title', isString, 'a string'),
        description: optional(r, 'description', (v) => typeof v === 'string', 'a string', ''),
        column: need(r, 'column', (v) => (TASK_COLUMNS as readonly unknown[]).includes(v), TASK_COLUMNS.join('|')),
        today: optional(r, 'today', (v) => typeof v === 'boolean', 'a boolean', false),
        tags: optional(r, 'tags', (v) => Array.isArray(v) && v.every(isString), 'an array of strings', []),
        start: optional(r, 'start', isDate, 'YYYY-MM-DD or null', null),
        due: optional(r, 'due', isDate, 'YYYY-MM-DD or null', null),
        links: optional(r, 'links', Array.isArray, 'an array of {url, label}', []),
        log: optional(r, 'log', Array.isArray, 'an array of {at, author, text}', []),
        change: change(r),
      }
    case 'link':
      return {
        kind: 'link',
        id: need(r, 'id', isString, 'a string'),
        url: need(r, 'url', isString, 'a url'),
        title: need(r, 'title', isString, 'a string'),
        source: need(r, 'source', isString, 'a string'),
        role: need(r, 'role', (v) => (LINK_ROLES as readonly unknown[]).includes(v), LINK_ROLES.join('|')),
        group: nullableString(r, 'group'),
        taskId: nullableString(r, 'taskId'),
        at: need(r, 'at', isDateTime, 'an ISO 8601 date-time'),
      }
    case 'message':
      return {
        kind: 'message',
        id: need(r, 'id', isString, 'a string'),
        url: need(r, 'url', isString, 'a url'),
        source: need(r, 'source', isString, 'a string'),
        room: need(r, 'room', isString, 'a string'),
        author: need(r, 'author', isString, 'a string'),
        mine: need(r, 'mine', (v) => typeof v === 'boolean', 'a boolean'),
        text: need(r, 'text', isString, 'a string'),
        nextAction: nullableString(r, 'nextAction'),
        taskId: nullableString(r, 'taskId'),
        status: messageStatus(r),
        at: need(r, 'at', isDateTime, 'an ISO 8601 date-time'),
      }
    case 'session':
      throw new Error('Use `ah dashboard session` for session records')
    default:
      throw new Error(`kind must be plan, task, link or message: ${JSON.stringify(r.kind)}`)
  }
}

export function recordLines(jsonl: string): string[] {
  return jsonl
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        throw new Error(`Line ${i + 1} is not JSON`)
      }
      return JSON.stringify(normalizeRecord(parsed))
    })
}

export function getDashboardUrl(): string | null {
  const url = loadProvidersLocal({}).config?.dashboard?.url
  return typeof url === 'string' && url.trim() ? url.trim() : null
}

function sessionStatePath(id: string): string {
  return join(getAgentsHome(), 'state', 'dashboard', 'sessions', `${encodeURIComponent(id)}.json`)
}

export function loadSessionState(id: string): SessionRecord | null {
  const path = sessionStatePath(id)
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as SessionRecord
}

export function saveSessionState(record: SessionRecord): void {
  const path = sessionStatePath(record.id)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`)
}

export function detectRepo(cwd: string): string | null {
  try {
    const url = execFileSync('git', ['-C', cwd, 'config', '--get', 'remote.origin.url'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const match = url.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/)
    return match?.[1] ?? null
  } catch {
    return null
  }
}
