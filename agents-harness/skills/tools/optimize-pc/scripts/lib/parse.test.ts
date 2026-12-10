import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  importantIgnoredPaths,
  isInside,
  isStaleWorktree,
  parseDfRoot,
  parseDu,
  parseLoadAverage,
  parseMemoryFreePercent,
  parseNixVolumeUsed,
  parsePs,
  parseSwapUsedBytes,
  parseOrcaWorktrees,
  parseWorktreeList,
  selectOldPlaywrightDirs,
  median,
  parsePing,
  parseDigQueryMs,
  parseNettopDelta,
  groupChromiumApps,
  parseBoottime,
  parsePrimaryResolver,
  parseNetworkQuality,
  parseWifiInfo,
  selectUnusedNpxDirs,
} from './parse.ts'

describe('system output parsers', () => {
  it('reads df -k for /', () => {
    const out = 'Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/disk3s1s1 1000 600 400 60% /'
    assert.deepEqual(parseDfRoot(out), { totalBytes: 1024000, freeBytes: 409600 })
    assert.equal(parseDfRoot('Filesystem'), null)
  })

  it('reads the Nix Store volume usage', () => {
    assert.equal(parseNixVolumeUsed('   Volume Used Space:  70.1 GB (70100729856 Bytes) (exactly 1 512-Byte-Units)'), 70100729856)
    assert.equal(parseNixVolumeUsed(''), null)
  })

  it('reads swap, memory pressure and load average', () => {
    assert.equal(parseSwapUsedBytes('total = 2048.00M  used = 1.50M  free = 2046.50M  (encrypted)'), 1572864)
    assert.equal(parseMemoryFreePercent('System-wide memory free percentage: 58%'), 58)
    assert.deepEqual(parseLoadAverage('{ 20.69 12.66 9.77 }'), [20.69, 12.66, 9.77])
    assert.equal(parseLoadAverage('{ }'), null)
  })

  it('reads ps rows with spaces in the command', () => {
    assert.deepEqual(parsePs('  797 894752   3.7 /Applications/Dia.app/Contents/MacOS/Dia Helper\n'), [
      { pid: 797, rssBytes: 916226048, cpuPercent: 3.7, command: '/Applications/Dia.app/Contents/MacOS/Dia Helper' },
    ])
  })
})

describe('parseDu', () => {
  it('returns bytes on success', () => {
    assert.deepEqual(parseDu('12\t/path\n', '', 0), { bytes: 12288, partial: false })
  })

  it('marks a partially readable directory as partial', () => {
    assert.deepEqual(parseDu('100\t/path\n', 'du: /path/x: Operation not permitted', 1), { bytes: 102400, partial: true })
  })

  it('returns null when nothing could be read', () => {
    assert.deepEqual(parseDu('0\t/Users/me/.Trash\n', 'du: /Users/me/.Trash: Operation not permitted', 1), {
      bytes: null,
      partial: false,
    })
  })
})

describe('selectOldPlaywrightDirs', () => {
  it('keeps the newest build per browser and ignores everything else', () => {
    const names = [
      'chromium_headless_shell-1228',
      'chromium_headless_shell-1248',
      'chromium-1248',
      'ffmpeg-1011',
      'ffmpeg-1013',
      'mcp-chrome',
      'mcp-chrome-1dd6005',
      'mcp-chrome-517b63f',
      'mcp-chrome-profile',
      'daemon',
      'b',
      'cli-update-check.json',
    ]
    assert.deepEqual(selectOldPlaywrightDirs(names), ['chromium_headless_shell-1228', 'ffmpeg-1011'])
  })
})

describe('selectUnusedNpxDirs', () => {
  it('keeps npx dirs a running process executes from', () => {
    const ps = 'node /Users/me/.npm/_npx/705d23756ff7dacc/node_modules/.bin/mcp-server\n'
    assert.deepEqual(selectUnusedNpxDirs(['705d23756ff7dacc', '1d6e82a4126006c4', '.DS_Store'], ps), ['1d6e82a4126006c4'])
  })
})

describe('worktrees', () => {
  it('parses git worktree list --porcelain', () => {
    const porcelain = [
      'worktree /repo',
      'HEAD aaa',
      'branch refs/heads/main',
      '',
      'worktree /repo/.worktrees/a',
      'HEAD bbb',
      'branch refs/heads/feat/a',
      'locked reason',
      '',
      'worktree /repo/.worktrees/b',
      'HEAD ccc',
      'detached',
    ].join('\n')
    assert.deepEqual(parseWorktreeList(porcelain), [
      { path: '/repo', head: 'aaa', branch: 'main', locked: false },
      { path: '/repo/.worktrees/a', head: 'bbb', branch: 'feat/a', locked: true },
      { path: '/repo/.worktrees/b', head: 'ccc', branch: null, locked: false },
    ])
  })

  it('is stale only when every condition holds', () => {
    const base = { locked: false, hasProcessInside: false, dirty: false, mergedIntoDefault: true, closedPrAtHead: false }
    assert.equal(isStaleWorktree(base), true)
    assert.equal(isStaleWorktree({ ...base, mergedIntoDefault: false, closedPrAtHead: true }), true)
    assert.equal(isStaleWorktree({ ...base, mergedIntoDefault: false }), false)
    assert.equal(isStaleWorktree({ ...base, locked: true }), false)
    assert.equal(isStaleWorktree({ ...base, hasProcessInside: true }), false)
    assert.equal(isStaleWorktree({ ...base, dirty: true }), false)
  })

  it('lists ignored files that cannot be regenerated', () => {
    const status = ['!! node_modules/', '!! apps/web/.next/', '!! .env', '!! data/db.sqlite', '?? new.ts'].join('\n')
    assert.deepEqual(importantIgnoredPaths(status), ['.env', 'data/db.sqlite'])
  })

  it('checks path containment by segment', () => {
    assert.equal(isInside('/repo/.worktrees/a/src', '/repo/.worktrees/a'), true)
    assert.equal(isInside('/repo/.worktrees/ab', '/repo/.worktrees/a'), false)
  })
})

describe('network parsers', () => {
  it('summarises ping samples with loss', () => {
    const out = [
      '64 bytes from 1.1.1.1: icmp_seq=0 ttl=57 time=12.0 ms',
      '64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=30.5 ms',
      '64 bytes from 1.1.1.1: icmp_seq=3 ttl=57 time=14.0 ms',
      '4 packets transmitted, 3 packets received, 25.0% packet loss',
    ].join('\n')
    assert.deepEqual(parsePing(out, 4), { sent: 4, received: 3, lossPercent: 25, medianMs: 14, minMs: 12, maxMs: 30.5 })
  })

  it('counts every probe as lost when ping exits before its summary', () => {
    assert.deepEqual(parsePing('', 10), { sent: 10, received: 0, lossPercent: 100, medianMs: null, minMs: null, maxMs: null })
  })

  it('reads the primary resolver and its interface', () => {
    const out = ['DNS configuration', '', 'resolver #1', '  nameserver[0] : 10.0.0.1', '  if_index : 24 (utun4)', '', 'resolver #2', '  nameserver[0] : 1.1.1.1'].join('\n')
    assert.deepEqual(parsePrimaryResolver(out), { nameservers: ['10.0.0.1'], interface: 'utun4' })
    assert.equal(parsePrimaryResolver(''), null)
  })

  it('narrows networkQuality and system_profiler JSON without trusting its shape', () => {
    assert.deepEqual(parseNetworkQuality('{"dl_throughput":193000000,"ul_throughput":"x","responsiveness":477}'), {
      downloadMbps: 193,
      uploadMbps: null,
      responsivenessRpm: 477,
      baseRttMs: null,
    })
    assert.equal(parseNetworkQuality('not json'), null)
    const wifi = JSON.stringify({
      SPAirPortDataType: [
        { spairport_airport_interfaces: [{ _name: 'en0', spairport_current_network_information: { spairport_network_channel: '36', spairport_network_rate: 864 } }] },
      ],
    })
    assert.deepEqual(parseWifiInfo(wifi, 'en0'), { channel: '36', phyMode: null, txRateMbps: 864, signalNoise: null })
    assert.equal(parseWifiInfo(wifi, 'en1'), null)
  })

  it('takes the median of an even sample', () => {
    assert.equal(median([4, 1, 3, 2]), 2.5)
    assert.equal(median([3.1580000000000004]), 3.2)
    assert.equal(median([]), null)
    assert.equal(parseDigQueryMs(';; Query time: 42 msec'), 42)
  })

  it('reads the delta block of nettop', () => {
    const csv = [',bytes_in,bytes_out,', 'launchd.1,151479,6084,', ',bytes_in,bytes_out,', 'launchd.1,0,0,', 'Dropbox.812,9000,100,', 'Slack.55,10,20,', 'Dropbox.813,1000,0,'].join('\n')
    assert.deepEqual(parseNettopDelta(csv), [
      { process: 'Dropbox', bytesIn: 10000, bytesOut: 100 },
      { process: 'Slack', bytesIn: 10, bytesOut: 20 },
    ])
  })
})

describe('groupChromiumApps', () => {
  it('splits Chromium processes by role and ignores non-Chromium apps', () => {
    const ps = [
      '1000 /Applications/Dia.app/Contents/MacOS/Dia',
      '2000 /Applications/Dia.app/Contents/Frameworks/Dia Helper (GPU).app/Contents/MacOS/Dia Helper (GPU) --type=gpu-process',
      '3000 /Applications/Dia.app/Contents/Frameworks/Dia Helper (Renderer).app/Contents/MacOS/Dia Helper (Renderer) --type=renderer --lang=ja',
      '500 /Applications/Dia.app/Contents/Frameworks/Dia Helper (Renderer).app/Contents/MacOS/Dia Helper (Renderer) --type=renderer --extension-process',
      '100 /Applications/Ghostty.app/Contents/MacOS/ghostty',
      '200 /Applications/Dia.app/Contents/Frameworks/Dia Framework.framework/Helpers/chrome_crashpad_handler --database=x',
      '700 /Applications/Dia.app/Contents/MacOS/Dia --headless=new --user-data-dir=/var/folders/x',
    ].join('\n')
    const [dia, ...rest] = groupChromiumApps(ps)
    assert.equal(rest.length, 0)
    assert.equal(dia!.app, 'Dia')
    assert.equal(dia!.totalRssBytes, 7400 * 1024)
    assert.deepEqual(dia!.other, { count: 1, rssBytes: 200 * 1024 })
    assert.deepEqual(dia!.automation, { count: 1, rssBytes: 700 * 1024 })
    assert.deepEqual(dia!.rendererTab, { count: 1, rssBytes: 3000 * 1024 })
    assert.deepEqual(dia!.rendererExtension, { count: 1, rssBytes: 500 * 1024 })
    assert.deepEqual(dia!.browser, { count: 1, rssBytes: 1000 * 1024 })
  })

  it('reads kern.boottime', () => {
    assert.equal(parseBoottime('{ sec = 1796807856, usec = 11662 } Wed Dec  9 18:17:36 2026'), '2026-12-09T09:17:36.000Z')
  })
})

describe('parseOrcaWorktrees', () => {
  it('maps each worktree path to its identity selector', () => {
    const json = JSON.stringify({
      ok: true,
      result: { worktrees: [{ path: '/repo/wt', identity: { key: 'wt2:local:abc' } }, { path: '/repo/x' }] },
    })
    assert.deepEqual([...parseOrcaWorktrees(json)], [['/repo/wt', 'identity:wt2:local:abc']])
  })

  it('returns an empty map when orca is missing or prints no JSON', () => {
    assert.equal(parseOrcaWorktrees('').size, 0)
  })
})
