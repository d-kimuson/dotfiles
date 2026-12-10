import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { exec, run } from './lib/exec.ts'
import {
  type DuResult,
  groupChromiumApps,
  parseBoottime,
  parseDfRoot,
  parseDu,
  parseLoadAverage,
  parseMemoryFreePercent,
  parseNixVolumeUsed,
  parsePs,
  parseSwapUsedBytes,
} from './lib/parse.ts'

const home = homedir()

const du = (path: string): DuResult => {
  if (!existsSync(path)) return { bytes: null, partial: false }
  const result = exec('du', ['-sk', path])
  return parseDu(result.stdout, result.stderr, result.exitCode)
}

const countProcesses = (pattern: string): number =>
  (run('pgrep', ['-f', pattern]) ?? '').split('\n').filter(Boolean).length

const pnpmStore = run('pnpm', ['store', 'path']) ?? join(home, 'Library/pnpm/store')
const uvCache = run('uv', ['cache', 'dir']) ?? join(home, '.cache/uv')

// Disjoint areas: nested caches (ms-playwright, huggingface, uv) are listed under `nested` and are already counted in their parent.
const areas: Record<string, string> = {
  libraryCaches: join(home, 'Library/Caches'),
  xdgCache: join(home, '.cache'),
  pnpmStore,
  npmCache: join(home, '.npm'),
  dockerDesktop: join(home, 'Library/Containers/com.docker.docker'),
  colima: join(home, '.colima'),
  ollama: join(home, '.ollama'),
  xcodeDerivedData: join(home, 'Library/Developer/Xcode/DerivedData'),
  coreSimulator: join(home, 'Library/Developer/CoreSimulator'),
  trash: join(home, '.Trash'),
  downloads: join(home, 'Downloads'),
}

const nested: Record<string, string> = {
  playwright: join(home, 'Library/Caches/ms-playwright'),
  huggingface: join(home, '.cache/huggingface'),
  uvCache,
}

const listDir = (dir: string): string[] => (run('ls', [dir]) ?? '').split('\n').filter(Boolean)

const loginItems = (
  run('osascript', ['-e', 'tell application "System Events" to get the name of every login item']) ?? ''
)
  .split(', ')
  .filter(Boolean)

const chromiumCaches = Object.fromEntries(
  ['Google/Chrome', 'Dia/User Data', 'Arc/User Data', 'Microsoft Edge', 'BraveSoftware/Brave-Browser']
    .map((profileRoot) => join(home, 'Library/Application Support', profileRoot))
    .filter(existsSync)
    .flatMap((root) => {
      const profiles = listDir(root).filter((name) => name === 'Default' || /^Profile \d+$/.test(name))
      const subs = [
        'GrShaderCache',
        'GraphiteDawnCache',
        'ShaderCache',
        ...profiles.flatMap((profile) => ['GPUCache', 'Code Cache', 'Service Worker/CacheStorage'].map((sub) => `${profile}/${sub}`)),
      ]
      return subs.map((sub) => [join(root, sub), du(join(root, sub))] as const)
    })
    .filter(([, size]) => size.bytes !== null),
)

const measure = (paths: Record<string, string>) =>
  Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path, ...du(path) }]))

const df = run('df', ['-k', '/'])

const snapshot = {
  measuredAt: new Date().toISOString(),
  machine: {
    model: run('sysctl', ['-n', 'hw.model']),
    cpu: run('sysctl', ['-n', 'machdep.cpu.brand_string']),
    osVersion: run('sw_vers', ['-productVersion']),
    isLaptop: (run('pmset', ['-g', 'batt']) ?? '').includes('InternalBattery'),
    bootedAt: parseBoottime(run('sysctl', ['-n', 'kern.boottime']) ?? ''),
    smartStatus: run('diskutil', ['info', 'disk0'])?.match(/SMART Status:\s+(.+)/)?.[1] ?? null,
    thermal: run('pmset', ['-g', 'therm']),
  },
  disk: {
    ...(df ? parseDfRoot(df) : { totalBytes: null, freeBytes: null }),
    nixStoreBytes: parseNixVolumeUsed(run('diskutil', ['info', '/nix']) ?? ''),
  },
  memory: {
    totalBytes: Number(run('sysctl', ['-n', 'hw.memsize'])) || null,
    freePercent: parseMemoryFreePercent(run('memory_pressure', ['-Q']) ?? ''),
    swapUsedBytes: parseSwapUsedBytes(run('sysctl', ['-n', 'vm.swapusage']) ?? ''),
  },
  loadAverage: parseLoadAverage(run('sysctl', ['-n', 'vm.loadavg']) ?? ''),
  topByMemory: parsePs(run('ps', ['-Ao', 'pid=,rss=,%cpu=,comm=', '-m']) ?? '').slice(0, 10),
  topByCpu: parsePs(run('ps', ['-Ao', 'pid=,rss=,%cpu=,comm=', '-r']) ?? '').slice(0, 10),
  chromiumApps: groupChromiumApps(run('ps', ['-Ao', 'rss=,command=']) ?? ''),
  chromiumCaches,
  startup: {
    loginItems,
    userLaunchAgents: listDir(join(home, 'Library/LaunchAgents')),
    launchAgents: listDir('/Library/LaunchAgents'),
    launchDaemons: listDir('/Library/LaunchDaemons'),
  },
  processCounts: {
    gradleDaemon: countProcesses('GradleDaemon'),
    claudeCode: countProcesses('claude-code/bin/claude'),
  },
  areas: measure(areas),
  nested: measure(nested),
}

process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`)
