import { listSessionBlocks, terminalProcess } from './rex.ts'
import { resumeArgv, shellJoin } from './runtime.ts'
import type { RexAgentRecord } from './state.ts'

export interface BlockStates {
  running: Map<string, Set<string>>
  present: Map<string, Set<string>>
}

function isMissingSessionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /session_not_found|session not found/i.test(message)
}

export function fetchBlockStates(records: RexAgentRecord[]): BlockStates {
  const running = new Map<string, Set<string>>()
  const present = new Map<string, Set<string>>()
  const wantedBySession = new Map<string, Set<string>>()
  for (const record of records) {
    if (!record.blockId) continue
    const wanted = wantedBySession.get(record.sessionId) ?? new Set<string>()
    wanted.add(record.blockId)
    wantedBySession.set(record.sessionId, wanted)
  }
  for (const [sessionId, wanted] of wantedBySession) {
    let blocks
    try {
      blocks = listSessionBlocks(sessionId)
    } catch (err) {
      if (isMissingSessionError(err)) {
        running.set(sessionId, new Set())
        present.set(sessionId, new Set())
        continue
      }
      throw err
    }
    const runningIds = new Set<string>()
    const presentIds = new Set<string>()
    for (const block of blocks) {
      if (!wanted.has(block.block_id)) continue
      presentIds.add(block.block_id)
      const process = terminalProcess(sessionId, block.block_id)
      if (process !== null && process.last_exit === null) runningIds.add(block.block_id)
    }
    running.set(sessionId, runningIds)
    present.set(sessionId, presentIds)
  }
  return { running, present }
}

export function recordStatus(record: RexAgentRecord, states: BlockStates): string {
  if (record.blockId && states.running.get(record.sessionId)?.has(record.blockId)) return 'running'
  if (record.blockId && states.present.get(record.sessionId)?.has(record.blockId)) return 'exited'
  if (record.stoppedAt) return 'stopped'
  if (record.blockId) return 'closed'
  return 'missing'
}

export function selectRecordsForList(
  records: RexAgentRecord[],
  states: BlockStates,
  opts: { allRepos: boolean; includeStopped: boolean; repoFilter: string | null; sessionFallback: string | null },
): RexAgentRecord[] {
  return records.filter((record) => {
    const status = recordStatus(record, states)
    if (!opts.includeStopped && status !== 'running') return false
    if (opts.allRepos) return true
    if (opts.repoFilter) return record.repoRoot === opts.repoFilter
    if (opts.sessionFallback) return record.sessionId === opts.sessionFallback
    return true
  })
}

function resumeCommandFor(record: RexAgentRecord): string | null {
  if (!record.providerSessionId) return null
  return shellJoin(
    resumeArgv({
      runtime: record.runtime,
      model: record.model,
      effort: record.effort,
      providerSessionId: record.providerSessionId,
    }),
  )
}

export function decoratedRecord(record: RexAgentRecord, states: BlockStates): Record<string, unknown> {
  return {
    agent_id: record.agentId,
    kind: record.kind,
    name: record.name,
    label: record.label ?? record.name,
    status: recordStatus(record, states),
    role: record.role,
    candidate: record.candidate,
    runtime: record.runtime,
    model: record.model,
    effort: record.effort,
    session_id: record.sessionId,
    window_id: record.windowId,
    block_id: record.blockId,
    main_block_id: record.mainBlockId,
    parent_id: record.parentId,
    cwd: record.cwd,
    repo_root: record.repoRoot,
    worktree: record.worktree,
    provider_session_id: record.providerSessionId,
    resume_command: resumeCommandFor(record),
    created_at: record.createdAt,
    updated_at: record.updatedAt,
    stopped_at: record.stoppedAt,
  }
}
