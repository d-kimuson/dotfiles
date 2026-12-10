export type DuResult = { bytes: number | null; partial: boolean }

export type ProcessRow = { pid: number; rssBytes: number; cpuPercent: number; command: string }

export type WorktreeEntry = { path: string; head: string | null; branch: string | null; locked: boolean }

export type WorktreeFacts = {
  locked: boolean
  hasProcessInside: boolean
  dirty: boolean
  mergedIntoDefault: boolean
  closedPrAtHead: boolean
}

const toNumber = (value: string | undefined): number | null => {
  if (value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export const parseDfRoot = (output: string): { totalBytes: number; freeBytes: number } | null => {
  const cols = output.split('\n')[1]?.trim().split(/\s+/)
  const total = toNumber(cols?.[1])
  const free = toNumber(cols?.[3])
  return total === null || free === null ? null : { totalBytes: total * 1024, freeBytes: free * 1024 }
}

export const parseNixVolumeUsed = (diskutilInfo: string): number | null =>
  toNumber(diskutilInfo.match(/Volume Used Space:.*\((\d+) Bytes\)/)?.[1])

export const parseSwapUsedBytes = (swapusage: string): number | null => {
  const mb = toNumber(swapusage.match(/used = ([\d.]+)M/)?.[1])
  return mb === null ? null : Math.round(mb * 1024 * 1024)
}

export const parseMemoryFreePercent = (memoryPressure: string): number | null =>
  toNumber(memoryPressure.match(/free percentage: (\d+)%/)?.[1])

export const parseLoadAverage = (loadavg: string): number[] | null => {
  const values = loadavg.replace(/[{}]/g, '').trim().split(/\s+/).map(Number)
  return values.length === 3 && values.every(Number.isFinite) ? values : null
}

export const parsePs = (output: string): ProcessRow[] =>
  output
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols.length >= 4)
    .map(([pid, rss, cpu, ...comm]) => ({
      pid: Number(pid),
      rssBytes: Number(rss) * 1024,
      cpuPercent: Number(cpu),
      command: comm.join(' '),
    }))

export const parseDu = (stdout: string, stderr: string, exitCode: number): DuResult => {
  const kb = toNumber(stdout.trim().split(/\s+/)[0])
  if (exitCode === 0) return { bytes: kb === null ? null : kb * 1024, partial: false }
  if (stderr.includes('Operation not permitted') && kb !== null && kb > 0) return { bytes: kb * 1024, partial: true }
  return { bytes: null, partial: false }
}

const playwrightBuild = /^([a-z_]+)-(\d+)$/

export const selectOldPlaywrightDirs = (names: string[]): string[] => {
  const latest = new Map<string, number>()
  for (const name of names) {
    const match = name.match(playwrightBuild)
    if (!match) continue
    const [, browser, build] = match as [string, string, string]
    latest.set(browser, Math.max(latest.get(browser) ?? -1, Number(build)))
  }
  return names.filter((name) => {
    const match = name.match(playwrightBuild)
    return match !== null && Number(match[2]) < latest.get(match[1]!)!
  })
}

export const parseWorktreeList = (porcelain: string): WorktreeEntry[] =>
  porcelain
    .trim()
    .split(/\n\n+/)
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n')
      const value = (key: string) => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1) ?? null
      return {
        path: value('worktree') ?? '',
        head: value('HEAD'),
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        locked: lines.some((line) => line === 'locked' || line.startsWith('locked ')),
      }
    })

export const isStaleWorktree = (facts: WorktreeFacts): boolean =>
  !facts.locked && !facts.hasProcessInside && !facts.dirty && (facts.mergedIntoDefault || facts.closedPrAtHead)

const regenerable = new Set([
  'node_modules',
  '.pnpm-store',
  '.turbo',
  '.next',
  '.nuxt',
  '.cache',
  '.venv',
  'dist',
  'build',
  'coverage',
  'target',
  '.gradle',
  '.DS_Store',
])

export const importantIgnoredPaths = (statusIgnored: string): string[] =>
  statusIgnored
    .split('\n')
    .filter((line) => line.startsWith('!! '))
    .map((line) => line.slice(3))
    .filter((path) => !path.split('/').some((segment) => regenerable.has(segment)))

export const isInside = (child: string, parent: string): boolean =>
  child === parent || child.startsWith(parent.endsWith('/') ? parent : `${parent}/`)

export type LatencyStats = {
  sent: number
  received: number
  lossPercent: number
  medianMs: number | null
  minMs: number | null
  maxMs: number | null
}

export const median = (values: number[]): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export const latencyStats = (samplesMs: number[], sent: number): LatencyStats => ({
  sent,
  received: samplesMs.length,
  lossPercent: sent === 0 ? 0 : Math.round(((sent - samplesMs.length) / sent) * 1000) / 10,
  medianMs: median(samplesMs),
  minMs: samplesMs.length ? Math.min(...samplesMs) : null,
  maxMs: samplesMs.length ? Math.max(...samplesMs) : null,
})

export const parsePing = (output: string): LatencyStats => {
  const samples = [...output.matchAll(/time=([\d.]+) ms/g)].map((m) => Number(m[1]))
  const sent = Number(output.match(/(\d+) packets transmitted/)?.[1] ?? samples.length)
  return latencyStats(samples, sent)
}

export const parseDigQueryMs = (output: string): number | null => toNumber(output.match(/Query time: (\d+) msec/)?.[1])

export type TrafficRow = { process: string; bytesIn: number; bytesOut: number }

// `nettop -d -L 2 -x` prints two CSV blocks; the second holds the deltas over the sampling interval.
export const parseNettopDelta = (csv: string): TrafficRow[] => {
  const blocks = csv.split(/^,bytes_in,bytes_out,$/m)
  return (blocks[2] ?? '')
    .split('\n')
    .map((line) => line.split(','))
    .filter((cols) => cols.length >= 3 && cols[0] !== '')
    .map(([proc, bytesIn, bytesOut]) => ({
      process: proc!.replace(/\.\d+$/, ''),
      bytesIn: Number(bytesIn),
      bytesOut: Number(bytesOut),
    }))
    .filter((row) => row.bytesIn + row.bytesOut > 0)
    .sort((a, b) => b.bytesIn + b.bytesOut - (a.bytesIn + a.bytesOut))
}

export type ChromiumRole = 'browser' | 'gpu' | 'rendererTab' | 'rendererExtension' | 'utility' | 'other'

export const chromiumRole = (command: string): ChromiumRole => {
  const type = command.match(/--type=([\w-]+)/)?.[1]
  if (type === undefined) return 'browser'
  if (type === 'gpu-process') return 'gpu'
  if (type === 'renderer') return command.includes('--extension-process') ? 'rendererExtension' : 'rendererTab'
  if (type === 'utility') return 'utility'
  return 'other'
}

export type ChromiumApp = { app: string; totalRssBytes: number } & Record<ChromiumRole, { count: number; rssBytes: number }>

// Input: `ps -Ao rss=,command=`. Only apps that run Chromium helper processes (`--type=`) are reported.
export const groupChromiumApps = (psOutput: string): ChromiumApp[] => {
  const rows = psOutput
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ rssBytes: Number(m[1]) * 1024, command: m[2]!, app: m[2]!.match(/^\/Applications\/([^/]+)\.app\//)?.[1] }))
    .filter((row): row is { rssBytes: number; command: string; app: string } => row.app !== undefined)
  const chromiumApps = new Set(rows.filter((row) => row.command.includes('--type=')).map((row) => row.app))
  const empty = () => ({ count: 0, rssBytes: 0 })
  const apps = new Map<string, ChromiumApp>()
  for (const row of rows) {
    if (!chromiumApps.has(row.app)) continue
    const entry =
      apps.get(row.app) ??
      ({ app: row.app, totalRssBytes: 0, browser: empty(), gpu: empty(), rendererTab: empty(), rendererExtension: empty(), utility: empty(), other: empty() } satisfies ChromiumApp)
    const role = entry[chromiumRole(row.command)]
    role.count++
    role.rssBytes += row.rssBytes
    entry.totalRssBytes += row.rssBytes
    apps.set(row.app, entry)
  }
  return [...apps.values()].sort((a, b) => b.totalRssBytes - a.totalRssBytes)
}

export const parseBoottime = (boottime: string): string | null => {
  const sec = toNumber(boottime.match(/sec = (\d+)/)?.[1])
  return sec === null ? null : new Date(sec * 1000).toISOString()
}
