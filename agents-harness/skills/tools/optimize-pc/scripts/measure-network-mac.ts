import { spawn } from 'node:child_process'
import { exec, run } from './lib/exec.ts'
import { latencyStats, parseDigQueryMs, parseNettopDelta, parsePing } from './lib/parse.ts'

const wifiDevice =
  (run('networksetup', ['-listallhardwareports']) ?? '').match(/Hardware Port: Wi-Fi\nDevice: (\S+)/)?.[1] ?? 'en0'
const routerIp = run('ipconfig', ['getoption', wifiDevice, 'router'])

const ping = (host: string, count: number) =>
  parsePing(exec(host.includes(':') ? 'ping6' : 'ping', ['-c', String(count), '-i', '0.2', host]).stdout)

const pingInBackground = (host: string, count: number): Promise<ReturnType<typeof parsePing>> =>
  new Promise((resolve) => {
    let out = ''
    const child = spawn('ping', ['-c', String(count), '-i', '0.25', host])
    child.stdout.on('data', (chunk) => (out += chunk))
    child.on('close', () => resolve(parsePing(out)))
  })

const dnsSamples = Array.from({ length: 7 }, () =>
  parseDigQueryMs(exec('dig', ['+tries=1', '+time=2', `${Date.now()}.example.com`]).stdout),
)
const dnsMs = dnsSamples.filter((ms): ms is number => ms !== null)

const wifi = (() => {
  const json = run('system_profiler', ['SPAirPortDataType', '-json'])
  const info = json
    ? JSON.parse(json).SPAirPortDataType?.[0]?.spairport_airport_interfaces?.find(
        (i: { _name: string }) => i._name === wifiDevice,
      )?.spairport_current_network_information
    : undefined
  return info
    ? {
        channel: info.spairport_network_channel ?? null,
        phyMode: info.spairport_network_phymode ?? null,
        txRateMbps: info.spairport_network_rate ?? null,
        signalNoise: info.spairport_signal_noise ?? null,
      }
    : null
})()

const idleTraffic = parseNettopDelta(
  exec('nettop', ['-P', '-L', '2', '-s', '10', '-d', '-J', 'bytes_in,bytes_out', '-x']).stdout,
).slice(0, 10)

const routerUnderLoad = routerIp ? pingInBackground(routerIp, 60) : Promise.resolve(null)
const quality = exec('networkQuality', ['-c', '-M', '20'])
const loaded = quality.exitCode === 0 ? JSON.parse(quality.stdout) : null

const snapshot = {
  measuredAt: new Date().toISOString(),
  wifiDevice,
  defaultRouteInterface: run('route', ['-n', 'get', 'default'])?.match(/interface: (\S+)/)?.[1] ?? null,
  wifi,
  idle: {
    router: routerIp ? { host: routerIp, ...ping(routerIp, 20) } : null,
    externalV4: { host: '1.1.1.1', ...ping('1.1.1.1', 20) },
    externalV6: { host: '2606:4700:4700::1111', ...ping('2606:4700:4700::1111', 10) },
    dns: latencyStats(dnsMs, dnsSamples.length),
  },
  loaded: {
    downloadMbps: loaded ? Math.round(loaded.dl_throughput / 1e6) : null,
    uploadMbps: loaded ? Math.round(loaded.ul_throughput / 1e6) : null,
    responsivenessRpm: loaded?.responsiveness ?? null,
    baseRttMs: loaded?.base_rtt ?? null,
    routerDuringLoad: await routerUnderLoad,
  },
  idleTrafficTop: idleTraffic,
}

process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`)
