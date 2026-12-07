import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatSubscriptionsText,
  inferWindowDurationMs,
  loadSubscriptions,
} from './subscriptions.ts'

describe('subscriptions', () => {
  it('infers window durations from known kinds', () => {
    assert.equal(inferWindowDurationMs('rolling-5h'), 5 * 3_600_000)
    assert.equal(inferWindowDurationMs('gemini-5h'), 5 * 3_600_000)
    assert.equal(inferWindowDurationMs('primary'), 5 * 3_600_000)
    assert.equal(inferWindowDurationMs('weekly'), 7 * 86_400_000)
    assert.equal(inferWindowDurationMs('gemini-weekly'), 7 * 86_400_000)
    assert.equal(inferWindowDurationMs('secondary'), 7 * 86_400_000)
    assert.equal(inferWindowDurationMs('7d'), 7 * 86_400_000)
    assert.equal(inferWindowDurationMs('monthly'), 30 * 86_400_000)
    assert.equal(inferWindowDurationMs('unknown-kind'), null)
  })

  it('computes elapsed percent, pace ratio, expired windows, and filters by provider', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'ah-subs-test-'))
    const nowMs = Date.parse('2026-12-08T00:00:00Z')
    try {
      // 7d window with 6.79d remaining -> ~3% elapsed, 15% used -> ~5.0x pace
      const agyReset = new Date(nowMs + 7 * 86_400_000 * 0.97).toISOString()
      const pastReset = new Date(nowMs - 60_000).toISOString()

      writeFileSync(
        join(tmp, 'agy.json'),
        JSON.stringify({
          schemaVersion: 1,
          provider: 'agy',
          observedAt: new Date(nowMs - 120_000).toISOString(),
          windows: [
            { kind: 'gemini-weekly', usedPercent: 15, resetAt: agyReset },
            { kind: '3p-5h', usedPercent: 0, resetAt: null },
            { kind: 'gemini-5h', usedPercent: 50, resetAt: pastReset },
          ],
        }),
        'utf8',
      )

      writeFileSync(
        join(tmp, 'claude-code.json'),
        JSON.stringify({
          schemaVersion: 1,
          provider: 'claude-code',
          observedAt: new Date(nowMs - 300_000).toISOString(),
          windows: [
            {
              kind: 'weekly',
              usedPercent: 25,
              resetAt: new Date(nowMs + 7 * 86_400_000 * 0.5).toISOString(),
            },
          ],
        }),
        'utf8',
      )

      const all = loadSubscriptions({ subscriptionsDir: tmp, nowMs })
      assert.equal(all.length, 2)

      const agy = all.find((s) => s.provider === 'agy')
      assert.ok(agy)
      const weekly = agy.windows.find((w) => w.kind === 'gemini-weekly')
      assert.ok(weekly)
      assert.ok(weekly.elapsedPercent !== null && Math.abs(weekly.elapsedPercent - 3) < 0.1)
      assert.ok(weekly.paceRatio !== null && Math.abs(weekly.paceRatio - 5) < 0.1)

      const expired = agy.windows.find((w) => w.kind === 'gemini-5h')
      assert.equal(expired?.expired, true)

      const noReset = agy.windows.find((w) => w.kind === '3p-5h')
      assert.equal(noReset?.paceRatio, null)
      assert.equal(noReset?.expired, false)

      const filtered = loadSubscriptions({ subscriptionsDir: tmp, provider: 'claude-code', nowMs })
      assert.equal(filtered.length, 1)
      assert.equal(filtered[0]?.windows[0]?.paceRatio, 0.5)

      const text = formatSubscriptionsText(all)
      assert.match(text, /## agy/)
      assert.match(text, /pace 5\.0x/)
      assert.match(text, /expired/)
      assert.match(text, /pace 0\.5x/)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})
