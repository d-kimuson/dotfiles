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

function nodeContainsBlock(node: RexLayoutNode, blockId: string): boolean {
  if (node.block_id === blockId) return true
  if (!node.split) return false
  return nodeContainsBlock(node.split.before, blockId) || nodeContainsBlock(node.split.after, blockId)
}

function findRightColumnNode(node: RexLayoutNode, mainBlockId: string): RexLayoutNode | null {
  const split = node.split
  if (!split) return null
  const mainInBefore = nodeContainsBlock(split.before, mainBlockId)
  const mainInAfter = nodeContainsBlock(split.after, mainBlockId)
  if (
    split.direction === 'horizontal' &&
    mainInBefore &&
    !mainInAfter
  ) {
    return split.after
  }
  if (mainInBefore) return findRightColumnNode(split.before, mainBlockId)
  if (mainInAfter) return findRightColumnNode(split.after, mainBlockId)
  return null
}

export function findRightColumn(inspect: RexSessionInspect, mainBlockId: string): RexLayoutNode | null {
  const window = findWindowWithBlock(inspect, mainBlockId)
  if (!window) return null
  const tiled = window.layers.find((layer) => layer.kind === 'tiled')
  if (!tiled?.layout) return null
  return findRightColumnNode(tiled.layout, mainBlockId)
}

export interface AddSubagentOptions {
  sessionId: string
  mainBlockId: string
  command: string[]
  cwd: string
  label: string
  env: Record<string, string>
  existingSubagents: number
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
  if (opts.existingSubagents === 0) {
    anchorId = opts.mainBlockId
    direction = 'horizontal'
    ratio = 1 - opts.columnRatioPercent / 100
  } else {
    const column = findRightColumn(inspect, opts.mainBlockId)
    if (!column) throw new Error('Could not find the SubAgent column beside the Main Block')
    const columnAnchor = column.split?.split_id ?? column.block_id
    if (!columnAnchor) throw new Error('Could not resolve the SubAgent column anchor')
    anchorId = columnAnchor
    direction = 'vertical'
    ratio = opts.existingSubagents / (opts.existingSubagents + 1)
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
  command: string[]
  cwd: string
  env: Record<string, string>
}

export function createIndependentWindow(opts: CreateIndependentWindowOptions): { blockId: string; windowId: string } {
  const result = newWindow(
    {
      window_label: opts.name,
      focus: false,
      layout: terminalLayout({
        command: opts.command,
        cwd: opts.cwd,
        label: opts.name,
        env: opts.env,
      }),
    },
    opts.sessionId,
  )
  const blockId = result.block_ids[0]
  if (!blockId) throw new Error('Rex did not return a block id for the IndependentAgent block')
  return { blockId, windowId: result.window_id }
}
