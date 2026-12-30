import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve as resolvePath } from 'node:path'
import { loadModelsConfig, lookupRole } from '../models.ts'
import { currentSession } from '../session.ts'
import { addSubagentBlock, createIndependentWindow } from './layout.ts'
import { renderAgentLabel } from './naming.ts'
import {
  captureBlock,
  closeBlock,
  getRexContext,
  listSessionBlocks,
  runRex,
  terminalProcess,
  type RexBlockInfo,
} from './rex.ts'
import {
  launchArgv,
  needsBriefSubmission,
  normalizeEffort,
  parseCandidate,
  resumeArgv,
  shellJoin,
  supportsSessionId,
  type ParsedCandidate,
  type RuntimeRecord,
} from './runtime.ts'
import {
  deleteAgentRecord,
  findAgentRecord,
  generateAgentId,
  listAgentRecords,
  loadAgentRecord,
  readMailboxMessages,
  saveAgentRecord,
  sendMailboxMessage,
  withStateLock,
  type RexAgentRecord,
} from './state.ts'
import {
  currentWorktreeContext,
  prepareWorktree,
  removeWorktree,
  resolveRepoRoot,
  rollbackWorktree,
  validateWorktreeName,
  type WorktreeRecord,
} from './worktree.ts'

const DEFAULT_WAIT_DURATION = '5m'
const DEFAULT_COLUMN_RATIO = 30
const LAUNCH_PROBE_MS = 500

const REX_USAGE = `Usage:
  ah rex launch subagent --role <role> --name <task> --brief <file|-> [options]
  ah rex launch independent --role <role> --name <task> --brief <file|-> [options]

  ah rex list [--all] [--all-repos] [--include-stopped] [--repo <path>] [--json]
  ah rex show <agent-id> [--json]
  ah rex read <agent-id> [--lines <n>] [--format text|html|vt] [--json]
  ah rex wait <agent-id> [--for <duration>] [--json]

  ah rex stop <agent-id> [--json]
  ah rex resume <agent-id> [--brief <file|->] [--json]
  ah rex remove <agent-id> [--worktree] [--json]

  ah rex report --subject <text> --body-file <file|-> [--to <recipient>] [--from <id>] [--json]
  ah rex inbox [--recipient <id>] [--wait [duration]] [--json]

launch options:
  --role <role>          Role in models.json
  --model <candidate>    Explicit runtime:model:effort candidate
  --name <task>          Task slug ([A-Za-z0-9._-])
  --label <text>         Task label (defaults to --name)
  --label-template <t>   Placeholders: {worktree} {label} {name} {role} {repo} {branch}
  --brief <file|->       Brief file or stdin
  --session <selector>   Defaults to the current Rex session
  --json
  subagent: --main-block <block> --column-ratio <percent> (default 30)
  independent: --repo <path> --base <ref> --branch <branch> --worktree <path>

wait / inbox default timeout: 5m`

interface FlagSpecMap {
  [name: string]: 'boolean' | 'string' | 'optional-string'
}

interface ParsedFlags {
  flags: Map<string, string | boolean>
  positionals: string[]
}

function parseFlags(args: string[], specs: FlagSpecMap): ParsedFlags {
  const flags = new Map<string, string | boolean>()
  const positionals: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === undefined) continue
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
    const inline = eq === -1 ? undefined : arg.slice(eq + 1)
    const kind = specs[name]
    if (!kind) throw new Error(`Unknown option: --${name}`)
    if (kind === 'boolean') {
      if (inline !== undefined) throw new Error(`--${name} does not take a value`)
      flags.set(name, true)
      continue
    }
    if (kind === 'string') {
      let value = inline
      if (value === undefined) {
        const next = args[i + 1]
        if (next === undefined || next.startsWith('--')) throw new Error(`Missing value for --${name}`)
        value = next
        i++
      }
      flags.set(name, value)
      continue
    }
    if (inline !== undefined) {
      flags.set(name, inline)
    } else if (args[i + 1] !== undefined && !args[i + 1]?.startsWith('-')) {
      flags.set(name, args[i + 1] ?? '')
      i++
    } else {
      flags.set(name, true)
    }
  }
  return { flags, positionals }
}

function flagString(flags: Map<string, string | boolean>, name: string): string | undefined {
  const value = flags.get(name)
  return typeof value === 'string' ? value : undefined
}

function flagBool(flags: Map<string, string | boolean>, name: string): boolean {
  return flags.get(name) === true
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function parseDurationMs(input: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(input.trim())
  if (!match) throw new Error(`Invalid duration: "${input}" (examples: 30s, 5m, 2h)`)
  const amount = Number(match[1])
  const unit = match[2]
  if (!Number.isFinite(amount) || amount < 0) throw new Error(`Invalid duration: "${input}"`)
  if (unit === 'ms') return Math.round(amount)
  if (unit === 's') return Math.round(amount * 1000)
  if (unit === 'm') return Math.round(amount * 60_000)
  return Math.round(amount * 3_600_000)
}

function readTextInput(file: string): string {
  return file === '-' ? readFileSync(0, 'utf8') : readFileSync(file, 'utf8')
}

function withReportInstruction(brief: string, name: string): string {
  return `${brief.trimEnd()}

## Completion report
When the task is complete, write a concise report to a temporary file and send it to the parent:

  ah rex report --subject "${name}" --body-file <report-file>

Include changed files, verification commands, and results.
`
}

function parseCandidates(role: string | undefined, model: string | undefined): ParsedCandidate[] {
  if (model) return [parseCandidate(model)]
  if (!role) throw new Error('Pass --role <role> or --model <runtime:model:effort>')
  const cfg = loadModelsConfig()
  if (!cfg) throw new Error('models.json not found')
  const entry = lookupRole(cfg, role)
  if (!entry) throw new Error(`Role "${role}" not found in models.json`)
  const candidates = entry.candidates.map((spec) => parseCandidate(spec))
  if (candidates.length === 0) throw new Error(`No model candidates available for role "${role}"`)
  return candidates
}

export interface BlockStates {
  running: Map<string, Set<string>>
  present: Map<string, Set<string>>
}

export function isMissingSessionError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /session_not_found|session not found|\bsession target\b.*\bnot found\b/i.test(message)
}

export function collectWantedBlocks(records: RexAgentRecord[]): Map<string, Set<string>> {
  const wantedBySession = new Map<string, Set<string>>()
  for (const record of records) {
    if (!record.blockId || record.stoppedAt) continue
    const wanted = wantedBySession.get(record.sessionId) ?? new Set<string>()
    wanted.add(record.blockId)
    wantedBySession.set(record.sessionId, wanted)
  }
  return wantedBySession
}

function fetchBlockStates(records: RexAgentRecord[]): BlockStates {
  const running = new Map<string, Set<string>>()
  const present = new Map<string, Set<string>>()
  const wantedBySession = collectWantedBlocks(records)
  for (const [sessionId, wanted] of wantedBySession) {
    let blocks: RexBlockInfo[]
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

function recordStatus(record: RexAgentRecord, states: BlockStates): string {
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

function decoratedRecord(record: RexAgentRecord, states: BlockStates): Record<string, unknown> {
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

export const LAUNCH_NEXT_STEP =
  'Until the agent reports completion, keep `ah rex inbox --wait <longer than the expected work time>` running in the background. `ah rex wait` waits for the Block process to exit and does not wait for the report.'

export function printAgent(record: RexAgentRecord, states: BlockStates, asJson: boolean, nextStep?: string): void {
  const out = decoratedRecord(record, states)
  if (asJson) {
    console.log(JSON.stringify(nextStep ? { ...out, next_step: nextStep } : out, null, 2))
    return
  }
  const worktree = record.worktree
  console.log(`agent_id: ${record.agentId}`)
  console.log(`kind: ${record.kind}`)
  console.log(`name: ${record.name}`)
  console.log(`label: ${record.label ?? record.name}`)
  console.log(`status: ${String(out.status)}`)
  console.log(`role: ${record.role}`)
  console.log(`model: ${record.candidate}`)
  console.log(`session_id: ${record.sessionId}`)
  console.log(`window_id: ${record.windowId ?? '-'}`)
  console.log(`block_id: ${record.blockId ?? '-'}`)
  console.log(`cwd: ${record.cwd}`)
  console.log(`worktree: ${worktree ? `${worktree.path} (${worktree.branch}, ${worktree.base})` : '-'}`)
  console.log(`provider_session_id: ${record.providerSessionId ?? '-'}`)
  console.log(`resume_command: ${String(out.resume_command ?? '-')}`)
  if (nextStep) console.log(`next_step: ${nextStep}`)
}

function resolveMainBlockId(sessionId: string, selector: string): string {
  const blocks = listSessionBlocks(sessionId)
  const exact = blocks.find((block) => block.block_id === selector)
  if (exact) return exact.block_id
  const matches = blocks.filter((block) => block.label === selector)
  if (matches.length === 1 && matches[0]) return matches[0].block_id
  if (matches.length > 1) throw new Error(`Main block selector "${selector}" matches multiple blocks`)
  throw new Error(`Main block not found in session ${sessionId}: ${selector}`)
}

function liveSubagentBlockIds(
  records: RexAgentRecord[],
  sessionId: string,
  mainBlockId: string,
  states: BlockStates,
): string[] {
  return records
    .filter(
      (record) =>
        record.kind === 'subagent' &&
        record.sessionId === sessionId &&
        record.mainBlockId === mainBlockId &&
        record.blockId !== null &&
        states.running.get(sessionId)?.has(record.blockId),
    )
    .map((record) => record.blockId)
    .filter((blockId): blockId is string => blockId !== null)
}

async function waitForBlock(sessionId: string, blockId: string): Promise<boolean> {
  await sleep(LAUNCH_PROBE_MS)
  let blocks: RexBlockInfo[]
  try {
    blocks = listSessionBlocks(sessionId)
  } catch (err) {
    if (isMissingSessionError(err)) return false
    throw err
  }
  if (!blocks.some((block) => block.block_id === blockId)) return false
  const process = terminalProcess(sessionId, blockId)
  return process !== null && process.last_exit === null
}

async function submitBriefViaTerminal(
  sessionId: string,
  blockId: string,
  brief: string,
  model: string,
): Promise<void> {
  const needle = model.split('/').pop() ?? model
  const markers = [needle, needle.split('-').slice(0, 3).join('-')].filter(Boolean)
  let sawFirstPaint = false
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const screen = captureBlock(sessionId, blockId, 'text')
      if (markers.some((marker) => screen.includes(marker))) {
        sawFirstPaint = true
        break
      }
    } catch {
      // The block may not be capturable yet; keep polling until the deadline.
    }
    await sleep(250)
  }
  if (!sawFirstPaint) throw new Error('lazydsh TUI did not paint')
  // The status row paints before the initial connect finishes, and the
  // transcript may be too short to show the post-connect credential line.
  await sleep(5000)
  const res = runRex(['send', '--submit', '-s', sessionId, '-b', blockId], { input: brief })
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout).trim()
    throw new Error(detail || `rex send exited with status ${res.status}`)
  }
}

function runtimeEnvironment(base: Record<string, string>): Record<string, string> {
  return process.env.PATH ? { ...base, PATH: process.env.PATH } : base
}

async function cmdLaunch(args: string[]): Promise<number> {
  const { flags, positionals } = parseFlags(args, {
    role: 'string',
    model: 'string',
    name: 'string',
    label: 'string',
    'label-template': 'string',
    brief: 'string',
    session: 'string',
    'main-block': 'string',
    'column-ratio': 'string',
    repo: 'string',
    base: 'string',
    branch: 'string',
    worktree: 'string',
    json: 'boolean',
  })
  const kind = positionals[0]
  if (kind !== 'subagent' && kind !== 'independent') {
    throw new Error('Usage: ah rex launch <subagent|independent> ...')
  }
  if (positionals.length > 1) throw new Error(`Unexpected argument: ${positionals[1]}`)
  const invalidFlags =
    kind === 'subagent'
      ? ['repo', 'base', 'branch', 'worktree']
      : ['main-block', 'column-ratio']
  for (const flag of invalidFlags) {
    if (flags.has(flag)) throw new Error(`--${flag} is only valid for ${kind === 'subagent' ? 'independent' : 'subagent'}`)
  }
  const role = flagString(flags, 'role')
  const model = flagString(flags, 'model')
  const name = flagString(flags, 'name')
  const briefFile = flagString(flags, 'brief')
  const labelTemplate = flagString(flags, 'label-template')
  if (!name) throw new Error('Pass --name <task>')
  validateWorktreeName(name)
  const taskLabel = flagString(flags, 'label') ?? name
  if (!briefFile) throw new Error('Pass --brief <file|->')
  const roleLabel = role ?? 'custom'
  const candidates = parseCandidates(role, model)
  const asJson = flagBool(flags, 'json')
  const context = getRexContext()
  const sessionId = flagString(flags, 'session') ?? context.sessionId
  if (!sessionId) throw new Error('Cannot detect the current Rex session; pass --session <selector>')
  const brief = withReportInstruction(readTextInput(briefFile), name)
  const parentId = process.env.AH_REX_AGENT_ID ?? process.env.REX_BLOCK ?? context.blockId ?? 'unknown'
  const environment = runtimeEnvironment({
    AH_REX_KIND: kind,
    AH_REX_NAME: name,
    AH_REX_PARENT_ID: parentId,
  })
  let columnRatioPercent: number | null = null
  if (kind === 'subagent') {
    const rawRatio = flagString(flags, 'column-ratio')
    const parsedRatio = rawRatio === undefined ? DEFAULT_COLUMN_RATIO : Number(rawRatio)
    if (!Number.isFinite(parsedRatio) || parsedRatio < 1 || parsedRatio > 99) {
      throw new Error('--column-ratio must be a number between 1 and 99')
    }
    columnRatioPercent = parsedRatio
  }

  let mainBlockId: string | null = null
  let repoRoot: string | null = null
  let cwd = process.cwd()
  let worktree: WorktreeRecord | null = null

  if (kind === 'subagent') {
    const mainSelector = flagString(flags, 'main-block') ?? process.env.REX_BLOCK ?? context.blockId
    if (!mainSelector) throw new Error('Cannot detect the Main Block; pass --main-block <block>')
    mainBlockId = resolveMainBlockId(sessionId, mainSelector)
    repoRoot = resolveRepoRoot(cwd)
  } else {
    const repoArg = flagString(flags, 'repo')
    const repoLookup = resolveRepoRoot(repoArg ? resolvePath(repoArg) : cwd)
    if (!repoLookup) {
      throw new Error(`Not inside a git repository: ${repoArg ?? cwd}; pass --repo <path>`)
    }
    repoRoot = repoLookup
    worktree = prepareWorktree({
      repoRoot,
      name,
      worktree: flagString(flags, 'worktree'),
      branch: flagString(flags, 'branch'),
      base: flagString(flags, 'base'),
    })
    cwd = worktree.path
  }

  try {
    let displayLabel: string
    if (kind === 'subagent') {
      const worktree = currentWorktreeContext(cwd)
      displayLabel = renderAgentLabel(labelTemplate, {
        worktree: worktree?.worktreeName ?? basename(repoRoot ?? cwd),
        label: taskLabel,
        name,
        role: roleLabel,
        repo: repoRoot ? basename(repoRoot) : basename(cwd),
        branch: worktree?.branch ?? 'HEAD',
      })
    } else {
      displayLabel = renderAgentLabel(labelTemplate, {
        worktree: worktree ? basename(worktree.path) : name,
        label: taskLabel,
        name,
        role: roleLabel,
        repo: repoRoot ? basename(repoRoot) : name,
        branch: worktree?.branch ?? 'HEAD',
      })
    }
    return await withStateLock(`launch:${sessionId}`, async () => {
      const agentId = generateAgentId(name)
      const errors: string[] = []

      for (const candidate of candidates) {
        const childEnv = {
          ...environment,
          AH_REX_AGENT_ID: agentId,
        }
        const sessionIdForRuntime = supportsSessionId(candidate.runtime) ? randomUUID() : undefined
        const argv = launchArgv(candidate, { brief, sessionId: sessionIdForRuntime, name })
        try {
          let created: { blockId: string; windowId: string }
          if (kind === 'subagent') {
            if (!mainBlockId) throw new Error('Main block is not resolved')
            const records = listAgentRecords()
            const states = fetchBlockStates(records)
            const subagentBlockIds = liveSubagentBlockIds(records, sessionId, mainBlockId, states)
            created = addSubagentBlock({
              sessionId,
              mainBlockId,
              command: argv,
              cwd,
              label: displayLabel,
              env: childEnv,
              subagentBlockIds,
              columnRatioPercent: columnRatioPercent ?? DEFAULT_COLUMN_RATIO,
            })
          } else {
            created = createIndependentWindow({
              sessionId,
              name,
              label: displayLabel,
              command: argv,
              cwd,
              env: childEnv,
            })
          }
          if (!(await waitForBlock(sessionId, created.blockId))) {
            try {
              closeBlock(sessionId, created.blockId)
            } catch {
              // A block that exited during startup may already be gone.
            }
            errors.push(`${candidate.spec}: block exited during startup`)
            continue
          }
          if (needsBriefSubmission(candidate.runtime)) {
            try {
              await submitBriefViaTerminal(sessionId, created.blockId, brief, candidate.model)
            } catch (err) {
              try {
                closeBlock(sessionId, created.blockId)
              } catch {
                // The block may already be gone.
              }
              errors.push(`${candidate.spec}: ${err instanceof Error ? err.message : String(err)}`)
              continue
            }
          }
          const now = new Date().toISOString()
          const record: RexAgentRecord = {
            agentId,
            kind,
            name,
            label: displayLabel,
            role: roleLabel,
            candidate: candidate.spec,
            runtime: candidate.runtime,
            model: candidate.model,
            effort: normalizeEffort(candidate.runtime, candidate.model, candidate.effort),
            sessionId,
            windowId: created.windowId,
            blockId: created.blockId,
            mainBlockId,
            parentId,
            cwd,
            repoRoot,
            worktree,
            columnRatioPercent,
            providerSessionId: sessionIdForRuntime ?? null,
            createdAt: now,
            updatedAt: now,
            stoppedAt: null,
          }
          saveAgentRecord(record)
          const states = fetchBlockStates([record])
          printAgent(record, states, asJson, LAUNCH_NEXT_STEP)
          return 0
        } catch (err) {
          errors.push(`${candidate.spec}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      throw new Error(`Failed to launch ${kind} agent:\n${errors.map((line) => `- ${line}`).join('\n')}`)
    })
  } catch (err) {
    if (worktree) {
      try {
        rollbackWorktree(worktree)
      } catch {
        // Preserve the original launch error.
      }
    }
    throw err
  }
}

function cmdList(args: string[]): number {
  const { flags } = parseFlags(args, {
    all: 'boolean',
    'all-repos': 'boolean',
    'include-stopped': 'boolean',
    repo: 'string',
    json: 'boolean',
  })
  const asJson = flagBool(flags, 'json')
  const allRepos = flagBool(flags, 'all') || flagBool(flags, 'all-repos')
  const includeStopped = flagBool(flags, 'all') || flagBool(flags, 'include-stopped')
  const records = listAgentRecords()
  const states = fetchBlockStates(records)

  let repoFilter: string | null = null
  let sessionFallback: string | null = null
  if (!allRepos) {
    const repoArg = flagString(flags, 'repo')
    const repoPath = repoArg ? resolvePath(repoArg) : process.cwd()
    repoFilter = resolveRepoRoot(repoPath)
    if (!repoFilter && repoArg) throw new Error(`Not a git repository: ${repoPath}`)
    if (!repoFilter && !repoArg) sessionFallback = getRexContext().sessionId
  }

  const filtered = selectRecordsForList(records, states, {
    allRepos,
    includeStopped,
    repoFilter,
    sessionFallback,
  })

  if (asJson) {
    console.log(JSON.stringify({ agents: filtered.map((record) => decoratedRecord(record, states)) }, null, 2))
    return 0
  }
  if (filtered.length === 0) {
    console.log('(no agents)')
    return 0
  }
  for (const record of filtered) {
    const status = recordStatus(record, states)
    console.log(
      `${record.agentId}  ${record.kind}  ${status}  ${record.name}  ${record.candidate}  block=${record.blockId ?? '-'}`,
    )
  }
  return 0
}

function cmdShow(args: string[]): number {
  const { flags, positionals } = parseFlags(args, { json: 'boolean' })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex show <agent-id> [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  const states = fetchBlockStates([record])
  printAgent(record, states, flagBool(flags, 'json'))
  return 0
}

function cmdRead(args: string[]): number {
  const { flags, positionals } = parseFlags(args, {
    lines: 'string',
    format: 'string',
    json: 'boolean',
  })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex read <agent-id> [--lines <n>] [--format text|html|vt] [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  if (!record.blockId) throw new Error(`Agent "${record.agentId}" has no block`)
  const states = fetchBlockStates([record])
  if (!states.present.get(record.sessionId)?.has(record.blockId)) {
    throw new Error(`Agent "${record.agentId}" block was not found: ${record.blockId}`)
  }
  const format = flagString(flags, 'format') ?? 'text'
  if (format !== 'text' && format !== 'html' && format !== 'vt') {
    throw new Error('--format must be one of text, html, vt')
  }
  let content = captureBlock(record.sessionId, record.blockId, format)
  const linesRaw = flagString(flags, 'lines')
  if (linesRaw !== undefined) {
    const lines = Number(linesRaw)
    if (!Number.isInteger(lines) || lines <= 0) throw new Error('--lines must be a positive integer')
    content = content.split(/\r?\n/).slice(-lines).join('\n')
  }
  if (flagBool(flags, 'json')) {
    console.log(JSON.stringify({ agent_id: record.agentId, block_id: record.blockId, format, content }, null, 2))
  } else {
    console.log(content)
  }
  return 0
}

function cmdWait(args: string[]): number {
  const { flags, positionals } = parseFlags(args, {
    for: 'string',
    json: 'boolean',
  })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex wait <agent-id> [--for <duration>] [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  if (!record.blockId) throw new Error(`Agent "${record.agentId}" has no block`)
  const duration = flagString(flags, 'for') ?? DEFAULT_WAIT_DURATION
  parseDurationMs(duration)
  const asJson = flagBool(flags, 'json')
  const res = runRex(['wait', record.blockId, '-s', record.sessionId, '--for', duration, '--json'])
  const stdout = res.stdout.trim()
  if (stdout) {
    const parsed: unknown = JSON.parse(stdout)
    const candidate = Array.isArray(parsed) ? parsed[0] : parsed
    const payload =
      candidate && typeof candidate === 'object' ? (candidate as { exit_code?: number; error?: string }) : {}
    const exitCode = typeof payload.exit_code === 'number' ? payload.exit_code : 0
    const out = { agent_id: record.agentId, status: 'exited', ...payload }
    if (asJson) console.log(JSON.stringify(out, null, 2))
    else console.log(payload.error ? `exited ${exitCode}: ${payload.error}` : `exited ${exitCode}`)
    return exitCode
  }
  if (res.stderr.toLowerCase().includes('timed out')) {
    if (asJson) console.log(JSON.stringify({ agent_id: record.agentId, status: 'timeout', timeout: duration }, null, 2))
    else console.error(`Timed out after ${duration} waiting for ${record.agentId}`)
    return 124
  }
  const detail = (res.stderr || res.stdout).trim()
  throw new Error(detail || `rex wait exited with status ${res.status}`)
}

function cmdStop(args: string[]): number {
  const { flags, positionals } = parseFlags(args, { json: 'boolean' })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex stop <agent-id> [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  const states = fetchBlockStates([record])
  if (record.blockId && states.present.get(record.sessionId)?.has(record.blockId)) {
    closeBlock(record.sessionId, record.blockId)
  }
  const now = new Date().toISOString()
  record.stoppedAt = now
  record.updatedAt = now
  saveAgentRecord(record)
  const after = fetchBlockStates([record])
  printAgent(record, after, flagBool(flags, 'json'))
  return 0
}

async function cmdResume(args: string[]): Promise<number> {
  const { flags, positionals } = parseFlags(args, { brief: 'string', json: 'boolean' })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex resume <agent-id> [--brief <file|->] [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  const initialState = fetchBlockStates([record])
  if (record.blockId && initialState.running.get(record.sessionId)?.has(record.blockId)) {
    throw new Error(`Agent "${record.agentId}" is still running; stop it before resuming`)
  }
  if (!record.providerSessionId) {
    throw new Error(`Agent "${record.agentId}" has no provider session id; wait for a report that records it`)
  }
  const runtimeRecord: RuntimeRecord = {
    runtime: record.runtime,
    model: record.model,
    effort: record.effort,
    providerSessionId: record.providerSessionId,
  }
  const briefFile = flagString(flags, 'brief')
  const brief = briefFile ? withReportInstruction(readTextInput(briefFile), record.name) : undefined
  const argv = resumeArgv(runtimeRecord, { brief })
  const context = getRexContext()
  const parentId = record.parentId || process.env.AH_REX_AGENT_ID || process.env.REX_BLOCK || context.blockId || 'unknown'
  const environment = runtimeEnvironment({
    AH_REX_KIND: record.kind,
    AH_REX_NAME: record.name,
    AH_REX_PARENT_ID: parentId,
    AH_REX_AGENT_ID: record.agentId,
  })
  return await withStateLock(`launch:${record.sessionId}`, async () => {
    const states = fetchBlockStates([record])
    if (record.blockId && states.running.get(record.sessionId)?.has(record.blockId)) {
      throw new Error(`Agent "${record.agentId}" is still running; stop it before resuming`)
    }
    if (record.blockId && states.present.get(record.sessionId)?.has(record.blockId)) {
      closeBlock(record.sessionId, record.blockId)
    }
    let created: { blockId: string; windowId: string }
    const resumeLabel = record.label ?? record.name
    if (record.kind === 'subagent') {
      if (!record.mainBlockId) throw new Error(`SubAgent "${record.agentId}" has no mainBlockId`)
      const mainBlockId = resolveMainBlockId(record.sessionId, record.mainBlockId)
      const records = listAgentRecords()
      const liveStates = fetchBlockStates(records)
      const subagentBlockIds = liveSubagentBlockIds(records, record.sessionId, mainBlockId, liveStates)
      created = addSubagentBlock({
        sessionId: record.sessionId,
        mainBlockId,
        command: argv,
        cwd: record.cwd,
        label: resumeLabel,
        env: environment,
        subagentBlockIds,
        columnRatioPercent: record.columnRatioPercent ?? DEFAULT_COLUMN_RATIO,
      })
    } else {
      if (record.worktree && !existsSync(record.worktree.path)) {
        throw new Error(`Worktree is missing: ${record.worktree.path}`)
      }
      created = createIndependentWindow({
        sessionId: record.sessionId,
        name: record.name,
        label: resumeLabel,
        command: argv,
        cwd: record.worktree?.path ?? record.cwd,
        env: environment,
      })
    }
    if (!(await waitForBlock(record.sessionId, created.blockId))) {
      try {
        closeBlock(record.sessionId, created.blockId)
      } catch {
        // A block that exited during startup may already be gone.
      }
      throw new Error(`Resumed ${record.runtime} agent exited during startup`)
    }
    if (brief && needsBriefSubmission(record.runtime)) {
      await submitBriefViaTerminal(record.sessionId, created.blockId, brief, record.model)
    }
    const now = new Date().toISOString()
    record.windowId = created.windowId
    record.blockId = created.blockId
    record.stoppedAt = null
    record.updatedAt = now
    saveAgentRecord(record)
    const after = fetchBlockStates([record])
    printAgent(record, after, flagBool(flags, 'json'))
    return 0
  })
}

function cmdRemove(args: string[]): number {
  const { flags, positionals } = parseFlags(args, { worktree: 'boolean', json: 'boolean' })
  const selector = positionals[0]
  if (!selector) throw new Error('Usage: ah rex remove <agent-id> [--worktree] [--json]')
  const record = findAgentRecord(selector)
  if (!record) throw new Error(`Agent not found: "${selector}"`)
  const states = fetchBlockStates([record])
  if (record.blockId && states.present.get(record.sessionId)?.has(record.blockId)) {
    throw new Error(`Agent "${record.agentId}" still has an open block; run ah rex stop first`)
  }
  if (flagBool(flags, 'worktree') && record.worktree) removeWorktree(record.worktree)
  deleteAgentRecord(record.agentId)
  if (flagBool(flags, 'json')) {
    console.log(JSON.stringify({ agent_id: record.agentId, removed: true }, null, 2))
  } else {
    console.log(`removed ${record.agentId}`)
  }
  return 0
}

function cmdReport(args: string[]): number {
  const { flags } = parseFlags(args, {
    subject: 'string',
    'body-file': 'string',
    to: 'string',
    from: 'string',
    json: 'boolean',
  })
  const subject = flagString(flags, 'subject')
  const bodyFile = flagString(flags, 'body-file')
  if (!subject) throw new Error('Pass --subject <text>')
  if (!bodyFile) throw new Error('Pass --body-file <file|->')
  const to = flagString(flags, 'to') ?? process.env.AH_REX_PARENT_ID
  if (!to) throw new Error('Pass --to <recipient> or set AH_REX_PARENT_ID')
  const from = flagString(flags, 'from') ?? process.env.AH_REX_AGENT_ID ?? process.env.REX_BLOCK
  if (!from) throw new Error('Pass --from <id> or set AH_REX_AGENT_ID')
  const body = readTextInput(bodyFile)
  const message = sendMailboxMessage({ to, from, subject, body })
  const sender = loadAgentRecord(from)
  if (sender && !sender.providerSessionId) {
    const current = currentSession()
    if (current && current.runtime === sender.runtime) {
      sender.providerSessionId = current.id
      sender.updatedAt = new Date().toISOString()
      saveAgentRecord(sender)
    }
  }
  if (flagBool(flags, 'json')) {
    console.log(JSON.stringify(message, null, 2))
  } else {
    console.log(`reported ${message.id} to ${to}`)
  }
  return 0
}

async function cmdInbox(args: string[]): Promise<number> {
  const { flags } = parseFlags(args, {
    recipient: 'string',
    wait: 'optional-string',
    json: 'boolean',
  })
  const recipient = flagString(flags, 'recipient') ?? process.env.AH_REX_AGENT_ID ?? process.env.REX_BLOCK
  if (!recipient) throw new Error('Pass --recipient <id> or run inside a Rex block')
  const asJson = flagBool(flags, 'json')
  const waitFlag = flags.get('wait')
  const hasWait = flags.has('wait')
  const waitDuration = typeof waitFlag === 'string' && waitFlag.length > 0 ? waitFlag : DEFAULT_WAIT_DURATION
  const deadline = hasWait ? Date.now() + parseDurationMs(waitDuration) : 0
  let messages = readMailboxMessages(recipient)
  while (messages.length === 0 && hasWait && Date.now() < deadline) {
    await sleep(Math.min(250, Math.max(1, deadline - Date.now())))
    messages = readMailboxMessages(recipient)
  }
  if (messages.length === 0 && hasWait && Date.now() >= deadline) {
    if (asJson) console.log(JSON.stringify({ messages: [], status: 'timeout', timeout: waitDuration }, null, 2))
    else console.error(`Timed out after ${waitDuration} waiting for messages`)
    return 124
  }
  if (asJson) {
    console.log(JSON.stringify({ messages }, null, 2))
    return 0
  }
  if (messages.length === 0) {
    console.log('(no messages)')
    return 0
  }
  for (const message of messages) {
    console.log(`[${message.createdAt}] ${message.from} -> ${message.to}: ${message.subject}`)
    console.log(message.body.trimEnd())
  }
  return 0
}

export async function runRexCli(args: string[]): Promise<number> {
  const [sub, ...rest] = args
  if (!sub || sub === '-h' || sub === '--help' || rest.some((arg) => arg === '-h' || arg === '--help')) {
    console.log(REX_USAGE)
    return 0
  }

  switch (sub) {
    case 'launch':
      return await cmdLaunch(rest)
    case 'list':
      return cmdList(rest)
    case 'show':
      return cmdShow(rest)
    case 'read':
      return cmdRead(rest)
    case 'wait':
      return cmdWait(rest)
    case 'stop':
      return cmdStop(rest)
    case 'resume':
      return await cmdResume(rest)
    case 'remove':
      return cmdRemove(rest)
    case 'report':
      return cmdReport(rest)
    case 'inbox':
      return await cmdInbox(rest)
    default:
      console.error(REX_USAGE)
      return 1
  }
}
