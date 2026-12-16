import {
  newSplit,
  newWindow,
  sessionInspect,
  type RexLayoutNode,
  type RexLayoutSpec,
  type RexSessionInspect,
  type RexWindow,
} from './rex.ts'

export interface TerminalLayoutOptions {
  command: string[]
  cwd: string
  label: string
  env: Record<string, string>
}

export function terminalLayout(opts: TerminalLayoutOptions): RexLayoutSpec {
  return {
    block: {
      flavor: 'com.superlogical.terminal.shell',
      label: opts.label,
      options: {
        command: opts.command,
        cwd: opts.cwd,
        env: opts.env,
      },
    },
  }
}

export function findWindowWithBlock(inspect: RexSessionInspect, blockId: string): RexWindow | null {
  for (const window of inspect.windows) {
    for (const layer of window.layers) {
      if (layer.blocks.some((block) => block.block_id === blockId)) return window
    }
  }
  return null
}

function findBlockPath(node: RexLayoutNode, blockId: string): RexLayoutNode[] | null {
  if (node.block_id === blockId) return [node]
  const split = node.split
  if (!split) return null
  const before = findBlockPath(split.before, blockId)
  if (before) return [node, ...before]
  const after = findBlockPath(split.after, blockId)
  if (after) return [node, ...after]
  return null
}

function commonPrefix(paths: RexLayoutNode[][]): RexLayoutNode[] {
  const first = paths[0] ?? []
  let end = first.length
  for (const path of paths.slice(1)) {
    let i = 0
    while (i < end && i < path.length && first[i] === path[i]) i++
    end = i
  }
  return first.slice(0, end)
}

export function findSubagentColumn(
  inspect: RexSessionInspect,
  mainBlockId: string,
  subagentBlockIds: string[],
): RexLayoutNode | null {
  const window = findWindowWithBlock(inspect, mainBlockId)
  if (!window) return null
  const tiled = window.layers.find((layer) => layer.kind === 'tiled')
  const layoutRoot = tiled?.layout
  if (!layoutRoot) return null
  const paths = subagentBlockIds
    .map((blockId) => findBlockPath(layoutRoot, blockId))
    .filter((path): path is RexLayoutNode[] => path !== null)
  if (paths.length === 0) return null
  const lca = commonPrefix(paths).at(-1)
  if (!lca) return null
  if (lca.split?.direction === 'vertical') return lca
  if (lca.block_id) return lca
  return paths.at(-1)?.at(-1) ?? null
}

export interface AddSubagentOptions {
  sessionId: string
  mainBlockId: string
  command: string[]
  cwd: string
  label: string
  env: Record<string, string>
  subagentBlockIds: string[]
  columnRatioPercent: number
}

export function addSubagentBlock(opts: AddSubagentOptions): { blockId: string; windowId: string } {
  if (opts.columnRatioPercent < 1 || opts.columnRatioPercent > 99) {
    throw new Error('--column-ratio must be between 1 and 99')
  }
  const inspect = sessionInspect(opts.sessionId)
  const window = findWindowWithBlock(inspect, opts.mainBlockId)
  if (!window) throw new Error(`Main block not found in session ${opts.sessionId}: ${opts.mainBlockId}`)
  const layout = terminalLayout({
    command: opts.command,
    cwd: opts.cwd,
    label: opts.label,
    env: opts.env,
  })

  let anchorId: string
  let direction: 'horizontal' | 'vertical'
  let ratio: number
  if (opts.subagentBlockIds.length === 0) {
    anchorId = opts.mainBlockId
    direction = 'horizontal'
    ratio = 1 - opts.columnRatioPercent / 100
  } else {
    const column = findSubagentColumn(inspect, opts.mainBlockId, opts.subagentBlockIds)
    if (!column) throw new Error('Could not find the SubAgent column beside the Main Block')
    const columnAnchor = column.split?.split_id ?? column.block_id
    if (!columnAnchor) throw new Error('Could not resolve the SubAgent column anchor')
    anchorId = columnAnchor
    direction = 'vertical'
    ratio = column.split?.direction === 'vertical' ? opts.subagentBlockIds.length / (opts.subagentBlockIds.length + 1) : 0.5
  }

  const result = newSplit(
    {
      anchor_id: anchorId,
      direction,
      side: 'after',
      ratio,
      layout,
      focus: false,
    },
    opts.sessionId,
  )
  const blockId = result.block_ids[0]
  if (!blockId) throw new Error('Rex did not return a block id for the new SubAgent block')
  return { blockId, windowId: window.window_id }
}

export interface CreateIndependentWindowOptions {
  sessionId: string
  name: string
  label?: string
  command: string[]
  cwd: string
  env: Record<string, string>
}

export function createIndependentWindow(opts: CreateIndependentWindowOptions): { blockId: string; windowId: string } {
  const label = opts.label ?? opts.name
  const result = newWindow(
    {
      window_label: label,
      focus: false,
      layout: terminalLayout({
        command: opts.command,
        cwd: opts.cwd,
        label,
        env: opts.env,
      }),
    },
    opts.sessionId,
  )
  const blockId = result.block_ids[0]
  if (!blockId) throw new Error('Rex did not return a block id for the IndependentAgent block')
  return { blockId, windowId: result.window_id }
}
