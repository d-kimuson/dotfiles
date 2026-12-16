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

function optionalStringOf(value: unknown, context: string): string | undefined {
  if (value === undefined || value === null) return undefined
  return stringOf(value, context)
}

function parseJsonText(text: string, context: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch (err) {
    throw new Error(`${context}: invalid JSON (${err instanceof Error ? err.message : String(err)})`)
  }
}

function apiCallUnknown(method: string, args: unknown, sessionId?: string): unknown {
  const cliArgs = ['api', 'call']
  if (sessionId) cliArgs.push('-s', sessionId)
  cliArgs.push(method, '-')
  const res = runRex(cliArgs, { input: JSON.stringify(args) })
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout).trim()
    throw new Error(detail || `rex api call ${method} exited with status ${res.status}`)
  }
  return parseJsonText(res.stdout, `rex api call ${method}`)
}

function parseBlockInfo(value: unknown, context: string): RexBlockInfo {
  const rec = recordOf(value, context)
  return {
    block_id: stringOf(rec.block_id, `${context}.block_id`),
    label: stringOf(rec.label, `${context}.label`),
    placement: optionalStringOf(rec.placement, `${context}.placement`) ?? 'placed',
    creator_name: optionalStringOf(rec.creator_name, `${context}.creator_name`),
    flavor: optionalStringOf(rec.flavor, `${context}.flavor`),
    host_id: optionalStringOf(rec.host_id, `${context}.host_id`),
    owner: optionalStringOf(rec.owner, `${context}.owner`) ?? null,
    window_id: optionalStringOf(rec.window_id, `${context}.window_id`) ?? null,
  }
}

function parseLayoutNode(value: unknown, context: string): RexLayoutNode {
  const rec = recordOf(value, context)
  const node: RexLayoutNode = {}
  if (rec.block_id !== undefined && rec.block_id !== null) {
    node.block_id = stringOf(rec.block_id, `${context}.block_id`)
  }
  if (rec.split !== undefined && rec.split !== null) {
    const split = recordOf(rec.split, `${context}.split`)
    const direction = stringOf(split.direction, `${context}.split.direction`)
    if (direction !== 'horizontal' && direction !== 'vertical') {
      throw new Error(`${context}.split.direction: expected horizontal or vertical`)
    }
    const ratio = split.ratio
    if (typeof ratio !== 'number') throw new Error(`${context}.split.ratio: expected a number`)
    node.split = {
      split_id: stringOf(split.split_id, `${context}.split.split_id`),
      direction,
      ratio,
      before: parseLayoutNode(split.before, `${context}.split.before`),
      after: parseLayoutNode(split.after, `${context}.split.after`),
    }
  }
  return node
}

function parseLayer(value: unknown, context: string): RexLayer {
  const rec = recordOf(value, context)
  const blocksValue = rec.blocks
  if (!Array.isArray(blocksValue)) throw new Error(`${context}.blocks: expected an array`)
  return {
    layer_id: stringOf(rec.layer_id, `${context}.layer_id`),
    kind: stringOf(rec.kind, `${context}.kind`),
    layout: rec.layout === undefined || rec.layout === null ? undefined : parseLayoutNode(rec.layout, `${context}.layout`),
    blocks: blocksValue.map((block, i) => parseBlockInfo(block, `${context}.blocks[${i}]`)),
  }
}

function parseWindow(value: unknown, context: string): RexWindow {
  const rec = recordOf(value, context)
  const layersValue = rec.layers
  if (!Array.isArray(layersValue)) throw new Error(`${context}.layers: expected an array`)
  return {
    window_id: stringOf(rec.window_id, `${context}.window_id`),
    label: stringOf(rec.label, `${context}.label`),
    focused_block_id: optionalStringOf(rec.focused_block_id, `${context}.focused_block_id`) ?? null,
    layers: layersValue.map((layer, i) => parseLayer(layer, `${context}.layers[${i}]`)),
  }
}

function parseSessionInspect(value: unknown, context: string): RexSessionInspect {
  const rec = recordOf(value, context)
  const windowsValue = rec.windows
  if (!Array.isArray(windowsValue)) throw new Error(`${context}.windows: expected an array`)
  const revision = rec.revision
  if (revision !== undefined && typeof revision !== 'number') {
    throw new Error(`${context}.revision: expected a number`)
  }
  return {
    session_id: stringOf(rec.session_id, `${context}.session_id`),
    label: stringOf(rec.label, `${context}.label`),
    revision,
    active_window_id: optionalStringOf(rec.active_window_id, `${context}.active_window_id`) ?? null,
    windows: windowsValue.map((window, i) => parseWindow(window, `${context}.windows[${i}]`)),
  }
}

function parseStringArray(value: unknown, context: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${context}: expected an array`)
  return value.map((item, i) => stringOf(item, `${context}[${i}]`))
}

export function getRexContext(): RexContext {
  try {
    const raw = parseJsonText(execRex(['whoami', '--json']), 'rex whoami')
    const who = recordOf(raw, 'rex whoami')
    return {
      sessionId: optionalStringOf(who.session_id, 'whoami.session_id') ?? null,
      blockId: optionalStringOf(who.block_id, 'whoami.block_id') ?? null,
      windowId: optionalStringOf(who.window_id, 'whoami.window_id') ?? null,
    }
  } catch {
    // Missing Rex context is non-fatal; callers require explicit targets when needed.
    return { sessionId: null, blockId: null, windowId: null }
  }
}

export function sessionInspect(sessionId: string): RexSessionInspect {
  return parseSessionInspect(
    parseJsonText(execRex(['session', 'inspect', sessionId, '--json']), 'rex session inspect'),
    'rex session inspect',
  )
}

export function listSessionBlocks(sessionId: string): RexBlockInfo[] {
  const raw = apiCallUnknown('session.list_blocks', {}, sessionId)
  const result = recordOf(raw, 'session.list_blocks')
  if (result.blocks === null || result.blocks === undefined) return []
  if (!Array.isArray(result.blocks)) throw new Error('session.list_blocks.blocks: expected an array')
  return result.blocks.map((block, i) => parseBlockInfo(block, `session.list_blocks.blocks[${i}]`))
}

export function newSplit(params: {
  anchor_id: string
  direction: 'horizontal' | 'vertical'
  side: 'before' | 'after'
  ratio: number
  layout: RexLayoutSpec
  focus?: boolean
}, sessionId: string): RexSplitResult {
  const raw = apiCallUnknown(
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
  const rec = recordOf(raw, 'session.new_split')
  const revision = rec.revision
  if (typeof revision !== 'number') throw new Error('session.new_split.revision: expected a number')
  return {
    anchor_id: optionalStringOf(rec.anchor_id, 'session.new_split.anchor_id') ?? null,
    block_ids: parseStringArray(rec.block_ids, 'session.new_split.block_ids'),
    split_ids: parseStringArray(rec.split_ids, 'session.new_split.split_ids'),
    revision,
  }
}

export function newWindow(params: {
  window_label: string
  layout: RexLayoutSpec
  focus?: boolean
}, sessionId: string): RexWindowCreateResult {
  const raw = apiCallUnknown(
    'session.new_window',
    {
      window_label: params.window_label,
      layout: params.layout,
      focus: params.focus ?? false,
    },
    sessionId,
  )
  const rec = recordOf(raw, 'session.new_window')
  const revision = rec.revision
  if (typeof revision !== 'number') throw new Error('session.new_window.revision: expected a number')
  return {
    window_id: stringOf(rec.window_id, 'session.new_window.window_id'),
    block_ids: parseStringArray(rec.block_ids, 'session.new_window.block_ids'),
    revision,
  }
}

export function closeBlock(sessionId: string, blockId: string): void {
  apiCallUnknown('block.close', { block_id: blockId }, sessionId)
}

export function captureBlock(sessionId: string, blockId: string, format: 'text' | 'html' | 'vt'): string {
  return execRex(['capture', '-s', sessionId, '-b', blockId, '--format', format, '--trim'])
}

export function terminalProcess(sessionId: string, blockId: string): RexTerminalProcess | null {
  try {
    const raw = apiCallUnknown('block.method', { block_id: blockId, method: 'process', args: {} }, sessionId)
    const rec = recordOf(raw, 'terminal.process')
    if (rec.last_exit === null || rec.last_exit === undefined) return { last_exit: null }
    const lastExit = recordOf(rec.last_exit, 'terminal.process.last_exit')
    const exitCode = lastExit.exit_code
    if (typeof exitCode !== 'number') throw new Error('terminal.process.last_exit.exit_code: expected a number')
    return {
      last_exit: {
        exit_code: exitCode,
        error: optionalStringOf(lastExit.error, 'terminal.process.last_exit.error'),
      },
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/not_found|not found|method_not_found/i.test(message)) return null
    throw err
  }
}
