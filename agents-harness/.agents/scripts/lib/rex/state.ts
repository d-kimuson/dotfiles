import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAgentsHome } from '../paths.ts'
import { isRuntime, type Runtime } from './runtime.ts'
import type { WorktreeRecord } from './worktree.ts'

export type AgentKind = 'subagent' | 'independent'

export interface RexAgentRecord {
  agentId: string
  kind: AgentKind
  name: string
  label?: string
  role: string
  candidate: string
  runtime: Runtime
  model: string
  effort: string | null
  sessionId: string
  windowId: string | null
  blockId: string | null
  mainBlockId: string | null
  parentId: string
  cwd: string
  repoRoot: string | null
  worktree: WorktreeRecord | null
  columnRatioPercent?: number | null
  providerSessionId: string | null
  createdAt: string
  updatedAt: string
  stoppedAt: string | null
}

export interface MailboxMessage {
  id: string
  from: string
  to: string
  subject: string
  body: string
  createdAt: string
}

export function getRexStateDir(): string {
  return join(getAgentsHome(), 'state', 'rex')
}

function agentsDir(rootDir: string): string {
  return join(rootDir, 'agents')
}

function encodeId(id: string): string {
  return encodeURIComponent(id)
}

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

function writeJsonAtomic(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  renameSync(tmp, file)
}

export function generateAgentId(name: string): string {
  return `rex-${name}-${randomBytes(4).toString('hex')}`
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function withStateLock<T>(
  name: string,
  fn: () => Promise<T>,
  rootDir = getRexStateDir(),
): Promise<T> {
  const dir = join(rootDir, 'locks')
  ensureDir(dir)
  const file = join(dir, `${encodeId(name)}.lock`)
  const startedAt = Date.now()
  while (true) {
    try {
      const fd = openSync(file, 'wx')
      closeSync(fd)
      break
    } catch (err) {
      if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err
      if (Date.now() - startedAt > 30_000) throw new Error(`Timed out waiting for Rex state lock: ${file}`)
      try {
        if (Date.now() - statSync(file).mtimeMs > 60_000) unlinkSync(file)
      } catch {
        // The holder may have released the lock between checks.
      }
      await sleep(100)
    }
  }
  try {
    return await fn()
  } finally {
    try {
      unlinkSync(file)
    } catch {
      // The lock may have been cleaned up as stale.
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function recordOf(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${context}: expected a JSON object`)
  return value
}

function stringOf(value: unknown, context: string): string {
  if (typeof value !== 'string') throw new Error(`${context}: expected a string`)
  return value
}

function nullableStringOf(value: unknown, context: string): string | null {
  if (value === null) return null
  return stringOf(value, context)
}

function parseJsonText(text: string, context: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (err) {
    throw new Error(`${context}: invalid JSON (${err instanceof Error ? err.message : String(err)})`)
  }
}

function parseWorktree(value: unknown, context: string): WorktreeRecord | null {
  if (value === null) return null
  const rec = recordOf(value, context)
  return {
    repoRoot: stringOf(rec.repoRoot, `${context}.repoRoot`),
    path: stringOf(rec.path, `${context}.path`),
    branch: stringOf(rec.branch, `${context}.branch`),
    base: stringOf(rec.base, `${context}.base`),
  }
}

function parseAgentRecord(value: unknown, context: string): RexAgentRecord {
  const rec = recordOf(value, context)
  const kind = stringOf(rec.kind, `${context}.kind`)
  if (kind !== 'subagent' && kind !== 'independent') {
    throw new Error(`${context}.kind: expected subagent or independent`)
  }
  const runtime = stringOf(rec.runtime, `${context}.runtime`)
  if (!isRuntime(runtime)) throw new Error(`${context}.runtime: unsupported runtime ${runtime}`)
  const columnRatio = rec.columnRatioPercent
  if (columnRatio !== undefined && columnRatio !== null && typeof columnRatio !== 'number') {
    throw new Error(`${context}.columnRatioPercent: expected a number or null`)
  }
  return {
    agentId: stringOf(rec.agentId, `${context}.agentId`),
    kind,
    name: stringOf(rec.name, `${context}.name`),
    ...(rec.label === undefined ? {} : { label: stringOf(rec.label, `${context}.label`) }),
    role: stringOf(rec.role, `${context}.role`),
    candidate: stringOf(rec.candidate, `${context}.candidate`),
    runtime,
    model: stringOf(rec.model, `${context}.model`),
    effort: nullableStringOf(rec.effort, `${context}.effort`),
    sessionId: stringOf(rec.sessionId, `${context}.sessionId`),
    windowId: nullableStringOf(rec.windowId, `${context}.windowId`),
    blockId: nullableStringOf(rec.blockId, `${context}.blockId`),
    mainBlockId: nullableStringOf(rec.mainBlockId, `${context}.mainBlockId`),
    parentId: stringOf(rec.parentId, `${context}.parentId`),
    cwd: stringOf(rec.cwd, `${context}.cwd`),
    repoRoot: nullableStringOf(rec.repoRoot, `${context}.repoRoot`),
    worktree: parseWorktree(rec.worktree, `${context}.worktree`),
    ...(columnRatio === undefined ? {} : { columnRatioPercent: columnRatio }),
    providerSessionId: nullableStringOf(rec.providerSessionId, `${context}.providerSessionId`),
    createdAt: stringOf(rec.createdAt, `${context}.createdAt`),
    updatedAt: stringOf(rec.updatedAt, `${context}.updatedAt`),
    stoppedAt: nullableStringOf(rec.stoppedAt, `${context}.stoppedAt`),
  }
}

function parseMailboxMessage(value: unknown, context: string): MailboxMessage {
  const rec = recordOf(value, context)
  return {
    id: stringOf(rec.id, `${context}.id`),
    from: stringOf(rec.from, `${context}.from`),
    to: stringOf(rec.to, `${context}.to`),
    subject: stringOf(rec.subject, `${context}.subject`),
    body: stringOf(rec.body, `${context}.body`),
    createdAt: stringOf(rec.createdAt, `${context}.createdAt`),
  }
}

export function saveAgentRecord(record: RexAgentRecord, rootDir = getRexStateDir()): void {
  const dir = agentsDir(rootDir)
  ensureDir(dir)
  writeJsonAtomic(join(dir, `${encodeId(record.agentId)}.json`), record)
}

export function loadAgentRecord(agentId: string, rootDir = getRexStateDir()): RexAgentRecord | null {
  const file = join(agentsDir(rootDir), `${encodeId(agentId)}.json`)
  if (!existsSync(file)) return null
  return parseAgentRecord(parseJsonText(readFileSync(file, 'utf8'), file), file)
}

export function findAgentRecord(selector: string, rootDir = getRexStateDir()): RexAgentRecord | null {
  const direct = loadAgentRecord(selector, rootDir)
  if (direct) return direct
  const matches = listAgentRecords(rootDir).filter(
    (record) =>
      record.name === selector ||
      record.label === selector ||
      record.agentId.endsWith(`-${selector}`),
  )
  if (matches.length === 1) return matches[0] ?? null
  if (matches.length > 1) {
    throw new Error(`Agent selector "${selector}" matches multiple agents: ${matches.map((a) => a.agentId).join(', ')}`)
  }
  return null
}

export function listAgentRecords(rootDir = getRexStateDir()): RexAgentRecord[] {
  const dir = agentsDir(rootDir)
  if (!existsSync(dir)) return []
  const records: RexAgentRecord[] = []
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    try {
      const path = join(dir, file)
      records.push(parseAgentRecord(parseJsonText(readFileSync(path, 'utf8'), path), path))
    } catch {
      // Ignore an unreadable record; the next save rewrites it.
    }
  }
  return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function deleteAgentRecord(agentId: string, rootDir = getRexStateDir()): boolean {
  const file = join(agentsDir(rootDir), `${encodeId(agentId)}.json`)
  if (!existsSync(file)) return false
  unlinkSync(file)
  return true
}

function mailboxDir(recipientId: string, rootDir: string): string {
  return join(rootDir, 'mailboxes', encodeId(recipientId))
}

export function sendMailboxMessage(
  input: { to: string; from: string; subject: string; body: string },
  rootDir = getRexStateDir(),
): MailboxMessage {
  const dir = mailboxDir(input.to, rootDir)
  ensureDir(dir)
  const now = new Date()
  const id = `${now.getTime()}-${randomBytes(4).toString('hex')}`
  const message: MailboxMessage = {
    id,
    from: input.from,
    to: input.to,
    subject: input.subject,
    body: input.body,
    createdAt: now.toISOString(),
  }
  writeJsonAtomic(join(dir, `${id}.json`), message)
  return message
}

export function readMailboxMessages(
  recipientId: string,
  opts: { peek?: boolean; rootDir?: string } = {},
): MailboxMessage[] {
  const rootDir = opts.rootDir ?? getRexStateDir()
  const dir = mailboxDir(recipientId, rootDir)
  if (!existsSync(dir)) return []
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
  const messages: MailboxMessage[] = []
  for (const file of files) {
    const path = join(dir, file)
    try {
      const message = parseMailboxMessage(parseJsonText(readFileSync(path, 'utf8'), path), path)
      messages.push(message)
      if (!opts.peek) unlinkSync(path)
    } catch {
      // Leave a malformed or concurrently removed message alone.
    }
  }
  return messages
}
