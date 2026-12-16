import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAgentsHome } from '../paths.ts'
import type { Runtime } from './runtime.ts'
import type { WorktreeRecord } from './worktree.ts'

export type AgentKind = 'subagent' | 'independent'

export interface RexAgentRecord {
  agentId: string
  kind: AgentKind
  name: string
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

export function saveAgentRecord(record: RexAgentRecord, rootDir = getRexStateDir()): void {
  const dir = agentsDir(rootDir)
  ensureDir(dir)
  writeJsonAtomic(join(dir, `${encodeId(record.agentId)}.json`), record)
}

export function loadAgentRecord(agentId: string, rootDir = getRexStateDir()): RexAgentRecord | null {
  const file = join(agentsDir(rootDir), `${encodeId(agentId)}.json`)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as RexAgentRecord
}

export function findAgentRecord(selector: string, rootDir = getRexStateDir()): RexAgentRecord | null {
  const direct = loadAgentRecord(selector, rootDir)
  if (direct) return direct
  const matches = listAgentRecords(rootDir).filter(
    (record) => record.name === selector || record.agentId.endsWith(`-${selector}`),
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
      records.push(JSON.parse(readFileSync(join(dir, file), 'utf8')) as RexAgentRecord)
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
      const message = JSON.parse(readFileSync(path, 'utf8')) as MailboxMessage
      messages.push(message)
      if (!opts.peek) unlinkSync(path)
    } catch {
      // Leave a malformed or concurrently removed message alone.
    }
  }
  return messages
}
