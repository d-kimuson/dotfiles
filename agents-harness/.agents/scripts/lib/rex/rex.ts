import { spawnSync } from 'node:child_process'
import type { CommandResult } from './worktree.ts'

export interface RexRunOptions {
  input?: string
  env?: NodeJS.ProcessEnv
}

export interface RexContext {
  sessionId: string | null
  blockId: string | null
  windowId: string | null
}

export interface RexBlockInfo {
  block_id: string
  label: string
  creator_name?: string
  flavor?: string
  host_id?: string
  owner?: string | null
  placement: string
  window_id?: string | null
}

export interface RexLayoutNode {
  rect?: number[]
  block_id?: string
  split?: RexLayoutSplit
}

export interface RexLayoutSplit {
  split_id: string
  direction: 'horizontal' | 'vertical'
  ratio: number
  before: RexLayoutNode
  after: RexLayoutNode
}

export interface RexLayer {
  layer_id: string
  kind: string
  layout?: RexLayoutNode
  blocks: RexBlockInfo[]
}

export interface RexWindow {
  window_id: string
  label: string
  focused_block_id: string | null
  layers: RexLayer[]
}

export interface RexSessionInspect {
  session_id: string
  label: string
  revision?: number
  active_window_id: string | null
  windows: RexWindow[]
}

export interface RexTerminalProcess {
  last_exit: { exit_code: number; error?: string } | null
}

export interface RexSplitResult {
  anchor_id: string | null
  block_ids: string[]
  split_ids: string[]
  revision: number
}

export interface RexWindowCreateResult {
  window_id: string
  block_ids: string[]
  revision: number
}

export interface RexBlockLayoutNode {
  flavor: string
  label?: string
  options?: Record<string, unknown>
}

export interface RexLayoutSpec {
  block?: RexBlockLayoutNode
  split?: {
    direction: 'horizontal' | 'vertical'
    before: RexLayoutSpec
    after: RexLayoutSpec
    ratio?: number
  }
}

function rexBinary(): string {
  return process.env.REX_BIN || 'rex'
}

export function runRex(args: string[], opts: RexRunOptions = {}): CommandResult {
  const res = spawnSync(rexBinary(), args, {
    encoding: 'utf8',
    input: opts.input,
    env: opts.env ?? process.env,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (res.error) {
    if ('code' in res.error && res.error.code === 'ENOENT') {
      throw new Error(`Rex CLI not found: ${rexBinary()}`)
    }
    throw res.error
  }
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  }
}

export function execRex(args: string[], opts: RexRunOptions = {}): string {
  const res = runRex(args, opts)
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout).trim()
    throw new Error(detail || `rex ${args.join(' ')} exited with status ${res.status}`)
  }
  return res.stdout.trim()
}

export function rexJson<T>(args: string[], opts: RexRunOptions = {}): T {
  return JSON.parse(execRex(args, opts)) as T
}

export function apiCall<T>(method: string, args: unknown, sessionId?: string): T {
  const cliArgs = ['api', 'call']
  if (sessionId) cliArgs.push('-s', sessionId)
  cliArgs.push(method, '-')
  const res = runRex(cliArgs, { input: JSON.stringify(args) })
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout).trim()
    throw new Error(detail || `rex api call ${method} exited with status ${res.status}`)
  }
  return JSON.parse(res.stdout) as T
}

export function getRexContext(): RexContext {
  try {
    const who = rexJson<{ session_id?: string | null; block_id?: string | null; window_id?: string | null }>([
      'whoami',
      '--json',
    ])
    return {
      sessionId: who.session_id ?? null,
      blockId: who.block_id ?? null,
      windowId: who.window_id ?? null,
    }
  } catch {
    return { sessionId: null, blockId: null, windowId: null }
  }
}

export function sessionInspect(sessionId: string): RexSessionInspect {
  return rexJson<RexSessionInspect>(['session', 'inspect', sessionId, '--json'])
}

export function listSessionBlocks(sessionId: string): RexBlockInfo[] {
  const result = apiCall<{ blocks?: RexBlockInfo[] | null }>('session.list_blocks', {}, sessionId)
  return result.blocks ?? []
}

export function newSplit(params: {
  anchor_id: string
  direction: 'horizontal' | 'vertical'
  side: 'before' | 'after'
  ratio: number
  layout: RexLayoutSpec
  focus?: boolean
}, sessionId: string): RexSplitResult {
  return apiCall<RexSplitResult>(
    'session.new_split',
    {
      anchor_id: params.anchor_id,
      direction: params.direction,
      side: params.side,
      ratio: params.ratio,
      focus: params.focus ?? false,
      layout: params.layout,
    },
    sessionId,
  )
}

export function newWindow(params: {
  window_label: string
  layout: RexLayoutSpec
  focus?: boolean
}, sessionId: string): RexWindowCreateResult {
  return apiCall<RexWindowCreateResult>(
    'session.new_window',
    {
      window_label: params.window_label,
      layout: params.layout,
      focus: params.focus ?? false,
    },
    sessionId,
  )
}

export function closeBlock(sessionId: string, blockId: string): void {
  apiCall('block.close', { block_id: blockId }, sessionId)
}

export function captureBlock(sessionId: string, blockId: string, format: 'text' | 'html' | 'vt'): string {
  return execRex(['capture', '-s', sessionId, '-b', blockId, '--format', format, '--trim'])
}

export function terminalProcess(sessionId: string, blockId: string): RexTerminalProcess | null {
  try {
    return apiCall<RexTerminalProcess>('block.method', { block_id: blockId, method: 'process', args: {} }, sessionId)
  } catch {
    return null
  }
}
