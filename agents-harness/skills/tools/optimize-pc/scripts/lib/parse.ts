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

// A running `npm exec` (an MCP server, say) executes from ~/.npm/_npx/<hash>/node_modules, so its hash shows in ps.
export const selectUnusedNpxDirs = (names: string[], psCommands: string): string[] =>
  names.filter((name) => /^[0-9a-f]{16}$/.test(name) && !psCommands.includes(`_npx/${name}/`))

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

// Orca keeps a card per worktree it created; removing only the Git worktree leaves that card behind.
export const parseOrcaWorktrees = (json: string): Map<string, string> => {
  const rows: { path?: unknown; identity?: { key?: unknown } }[] = (() => {
    try {
      return JSON.parse(json)?.result?.worktrees ?? []
    } catch {
      return []
    }
  })()
  return new Map(
    rows.flatMap((row) =>
      typeof row.path === 'string' && typeof row.identity?.key === 'string' ? [[row.path, `identity:${row.identity.key}`] as const] : [],
    ),
  )
}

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
  const value = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
  return Math.round(value * 10) / 10
}

export const latencyStats = (samplesMs: number[], sent: number): LatencyStats => ({
  sent,
  received: samplesMs.length,
  lossPercent: sent === 0 ? 0 : Math.round(((sent - samplesMs.length) / sent) * 1000) / 10,
  medianMs: median(samplesMs),
  minMs: samplesMs.length ? Math.min(...samplesMs) : null,
  maxMs: samplesMs.length ? Math.max(...samplesMs) : null,
})

// `requested` is the -c count: when ping fails before its summary (no route), every probe counts as lost.
export const parsePing = (output: string, requested: number): LatencyStats => {
  const samples = [...output.matchAll(/time=([\d.]+) ms/g)].map((m) => Number(m[1]))
  const sent = Number(output.match(/(\d+) packets transmitted/)?.[1] ?? requested)
  return latencyStats(samples, sent)
}

export const parseDigQueryMs = (output: string): number | null => toNumber(output.match(/Query time: (\d+) msec/)?.[1])

export type TrafficRow = { process: string; bytesIn: number; bytesOut: number }

// `nettop -d -L 2 -x` prints two CSV blocks; the second holds the deltas over the sampling interval.
export const parseNettopDelta = (csv: string): TrafficRow[] => {
  const blocks = csv.split(/^,bytes_in,bytes_out,$/m)
  const byProcess = (blocks[2] ?? '')
    .split('\n')
    .map((line) => line.split(','))
    .filter((cols) => cols.length >= 3 && cols[0] !== '')
    .map(([proc, bytesIn, bytesOut]) => ({
      process: proc!.replace(/\.\d+$/, ''),
      bytesIn: Number(bytesIn),
      bytesOut: Number(bytesOut),
    }))
    .filter((row) => row.bytesIn + row.bytesOut > 0)
    .reduce((byProcess, row) => {
      const total = byProcess.get(row.process) ?? { process: row.process, bytesIn: 0, bytesOut: 0 }
      total.bytesIn += row.bytesIn
      total.bytesOut += row.bytesOut
      return byProcess.set(row.process, total)
    }, new Map<string, TrafficRow>())
  return [...byProcess.values()].sort((a, b) => b.bytesIn + b.bytesOut - (a.bytesIn + a.bytesOut))
}

// `scutil --dns`: the first resolver is the one queries use unless a scoped resolver matches.
export const parsePrimaryResolver = (scutilDns: string): { nameservers: string[]; interface: string | null } | null => {
  const first = scutilDns.split(/^resolver #\d+$/m)[1]
  if (first === undefined) return null
  return {
    nameservers: [...first.matchAll(/nameserver\[\d+\] : (\S+)/g)].map((m) => m[1]!),
    interface: first.match(/if_index : \d+ \((\S+)\)/)?.[1] ?? null,
  }
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const asNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const parseNetworkQuality = (stdout: string) => {
  const json = asRecord(parseJson(stdout))
  if (!json) return null
  const mbps = (bps: number | null) => (bps === null ? null : Math.round(bps / 1e6))
  return {
    downloadMbps: mbps(asNumber(json.dl_throughput)),
    uploadMbps: mbps(asNumber(json.ul_throughput)),
    responsivenessRpm: asNumber(json.responsiveness),
    baseRttMs: asNumber(json.base_rtt),
  }
}

export const parseWifiInfo = (stdout: string, device: string) => {
  const root = asRecord(parseJson(stdout))
  const data = Array.isArray(root?.SPAirPortDataType) ? root.SPAirPortDataType : []
  const interfaces = asRecord(data[0])?.spairport_airport_interfaces
  const iface = Array.isArray(interfaces) ? interfaces.map(asRecord).find((i) => i?._name === device) : undefined
  const info = asRecord(iface?.spairport_current_network_information)
  if (!info) return null
  return {
    channel: asString(info.spairport_network_channel),
    phyMode: asString(info.spairport_network_phymode),
    txRateMbps: asNumber(info.spairport_network_rate),
    signalNoise: asString(info.spairport_signal_noise),
  }
}

export type ChromiumRole = 'browser' | 'gpu' | 'rendererTab' | 'rendererExtension' | 'utility' | 'automation' | 'other'

// The browser role is only the app's own executable; crash handlers, agent servers and automation-launched
// headless instances are `other`/`automation` so they don't inflate the user's browser memory.
export const chromiumRole = (command: string): ChromiumRole => {
  if (command.includes('--headless')) return 'automation'
  const type = command.match(/--type=([\w-]+)/)?.[1]
  if (type === undefined) return /^\/Applications\/([^/]+)\.app\/Contents\/MacOS\/\1(\s|$)/.test(command) ? 'browser' : 'other'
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
      ({ app: row.app, totalRssBytes: 0, browser: empty(), gpu: empty(), rendererTab: empty(), rendererExtension: empty(), utility: empty(), automation: empty(), other: empty() } satisfies ChromiumApp)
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
