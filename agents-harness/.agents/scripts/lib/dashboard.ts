import { execFileSync } from 'node:child_process'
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
  taskId?: string
  parentSessionId?: string
}

export interface LineEdit {
  oldText: string
  newText: string
}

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
  return {
    kind: 'session',
    id: input.id,
    runtime: input.id.slice(0, colon),
    model: input.model ?? previous?.model ?? null,
    repo: input.repo ?? previous?.repo ?? defaults.repo,
    cwd: input.cwd ?? previous?.cwd ?? defaults.cwd,
    title,
    status: input.status ?? previous?.status ?? 'active',
    taskId: input.taskId ?? previous?.taskId ?? null,
    parentSessionId: input.parentSessionId ?? previous?.parentSessionId ?? null,
    startedAt: previous?.startedAt ?? defaults.now,
    updatedAt: defaults.now,
  }
}

// 新規の行はデータ要素の先頭 (新しいものが上) に挿入し、既存の行は自分が前回書いた行を置き換える。
export function sessionEdit(previous: SessionRecord | null, next: SessionRecord): LineEdit {
  if (!previous) return { oldText: DATA_ANCHOR, newText: `${DATA_ANCHOR}${toLine(next)}\n` }
  return { oldText: toLine(previous), newText: toLine(next) }
}

// 文書全体を書き換えるホスト向け。手元の記録と文書がずれていても、文書中の同じ id の行を置き換え、
// なければ先頭に足す。
export function applySessionToDocument(doc: string, record: SessionRecord): string {
  const start = doc.indexOf(DATA_ANCHOR)
  if (start === -1) throw new Error('The document has no #dashboard-data block')
  const bodyStart = start + DATA_ANCHOR.length
  const bodyEnd = doc.indexOf('</script>', bodyStart)
  const lines = doc.slice(bodyStart, bodyEnd === -1 ? undefined : bodyEnd).split('\n')
  const ownLine = (line: string) => {
    try {
      const parsed = JSON.parse(line) as { kind?: unknown; id?: unknown }
      return parsed.kind === 'session' && parsed.id === record.id
    } catch {
      return false
    }
  }
  const index = lines.findIndex(ownLine)
  if (index === -1) lines.unshift(toLine(record))
  else lines[index] = toLine(record)
  return doc.slice(0, bodyStart) + lines.join('\n') + (bodyEnd === -1 ? '' : doc.slice(bodyEnd))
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
