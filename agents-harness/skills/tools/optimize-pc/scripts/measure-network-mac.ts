import { spawn } from 'node:child_process'
import { exec, run } from './lib/exec.ts'
import {
  latencyStats,
  parseDigQueryMs,
  parseNettopDelta,
  parseNetworkQuality,
  parsePing,
  parsePrimaryResolver,
  parseWifiInfo,
} from './lib/parse.ts'

const wifiDevice =
  (run('networksetup', ['-listallhardwareports']) ?? '').match(/Hardware Port: Wi-Fi\nDevice: (\S+)/)?.[1] ?? 'en0'
const routerIp = run('ipconfig', ['getoption', wifiDevice, 'router'])

const ping = (host: string, count: number) =>
  parsePing(exec(host.includes(':') ? 'ping6' : 'ping', ['-c', String(count), '-i', '0.2', host], { timeoutMs: 30_000 }).stdout, count)

const pingInBackground = (host: string, count: number): Promise<ReturnType<typeof parsePing>> =>
  new Promise((resolve) => {
    let out = ''
    const child = spawn('ping', ['-c', String(count), '-i', '0.25', host])
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('close', () => resolve(parsePing(out, count)))
  })

const dig = (name: string) => parseDigQueryMs(exec('dig', ['+tries=1', '+time=2', name], { timeoutMs: 5_000 }).stdout)

// Uncached names measure the recursive lookup; a repeated name measures the resolver's cache, which most browsing hits.
const uncachedSamples = Array.from({ length: 7 }, () => dig(`${Date.now()}.example.com`))
dig('apple.com')
const cachedSamples = Array.from({ length: 7 }, () => dig('apple.com'))
const stats = (samples: (number | null)[]) =>
  latencyStats(
    samples.filter((ms): ms is number => ms !== null),
    samples.length,
  )

const idle = {
  router: routerIp ? { host: routerIp, ...ping(routerIp, 20) } : null,
  externalV4: { host: '1.1.1.1', ...ping('1.1.1.1', 20) },
  externalV6: { host: '2606:4700:4700::1111', ...ping('2606:4700:4700::1111', 10) },
  dnsCached: stats(cachedSamples),
  dnsUncached: stats(uncachedSamples),
}

const idleTraffic = parseNettopDelta(
  exec('nettop', ['-P', '-L', '2', '-s', '10', '-d', '-t', 'external', '-J', 'bytes_in,bytes_out', '-x'], {
    timeoutMs: 30_000,
  }).stdout,
).slice(0, 10)

const routerUnderLoad = routerIp ? pingInBackground(routerIp, 60) : Promise.resolve(null)
const quality = exec('networkQuality', ['-c', '-M', '20'], { timeoutMs: 60_000 })

const snapshot = {
  measuredAt: new Date().toISOString(),
  wifiDevice,
  defaultRouteInterface: run('route', ['-n', 'get', 'default'])?.match(/interface: (\S+)/)?.[1] ?? null,
  primaryResolver: parsePrimaryResolver(run('scutil', ['--dns']) ?? ''),
  wifi: parseWifiInfo(run('system_profiler', ['SPAirPortDataType', '-json'], { timeoutMs: 30_000 }) ?? '', wifiDevice),
  idle,
  loaded: {
    ...(quality.exitCode === 0 ? parseNetworkQuality(quality.stdout) : null),
    routerDuringLoad: await routerUnderLoad,
  },
  idleTrafficTop: idleTraffic,
}

process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`)
