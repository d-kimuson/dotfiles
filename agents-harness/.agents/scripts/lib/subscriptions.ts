import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSubscriptionsDir } from './paths.ts'

export interface RawSubscriptionWindow {
  kind: string
  usedPercent: number | null
  resetAt: string | null
  remainingAmount?: number | null
}

export interface RawSubscriptionSnapshot {
  schemaVersion: number
  provider: string
  observedAt: string
  windows: RawSubscriptionWindow[]
}

export interface EvaluatedWindow {
  kind: string
  usedPercent: number | null
  remainingAmount: number | null
  resetAt: string | null
  windowDurationHours: number | null
  elapsedPercent: number | null
  paceRatio: number | null
  remainingMs: number | null
  expired: boolean
}

export interface EvaluatedSubscription {
  provider: string
  observedAt: string
  observedAgeMs: number
  filePath: string
  windows: EvaluatedWindow[]
}

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export function inferWindowDurationMs(kind: string): number | null {
  const k = kind.toLowerCase()
  if (k === 'primary' || k === '5h' || k === 'rolling-5h' || k.endsWith('-5h')) {
    return 5 * HOUR_MS
  }
  if (k === 'secondary' || k === '7d' || k === 'weekly' || k.endsWith('-weekly') || k.endsWith('-7d')) {
    return 7 * DAY_MS
  }
  if (k === 'monthly' || k === '30d' || k.endsWith('-monthly') || k.endsWith('-30d')) {
    return 30 * DAY_MS
  }
  return null
}

export function evaluateWindow(
  win: RawSubscriptionWindow,
  nowMs: number,
): EvaluatedWindow {
  const durationMs = inferWindowDurationMs(win.kind)
  const resetMs = win.resetAt ? Date.parse(win.resetAt) : Number.NaN
  const hasValidReset = !Number.isNaN(resetMs)

  if (!hasValidReset) {
    return {
      kind: win.kind,
      usedPercent: win.usedPercent,
      remainingAmount: win.remainingAmount ?? null,
      resetAt: win.resetAt,
      windowDurationHours: durationMs ? durationMs / HOUR_MS : null,
      elapsedPercent: null,
      paceRatio: null,
      remainingMs: null,
      expired: false,
    }
  }

  const remainingMs = resetMs - nowMs
  const expired = remainingMs <= 0

  if (expired || durationMs === null) {
    return {
      kind: win.kind,
      usedPercent: win.usedPercent,
      remainingAmount: win.remainingAmount ?? null,
      resetAt: win.resetAt,
      windowDurationHours: durationMs ? durationMs / HOUR_MS : null,
      elapsedPercent: expired ? 100 : null,
      paceRatio: null,
      remainingMs,
      expired,
    }
  }

  const elapsedMs = Math.max(0, Math.min(durationMs, durationMs - remainingMs))
  const elapsedPercent = (elapsedMs / durationMs) * 100
  const paceRatio =
    win.usedPercent !== null && elapsedPercent > 0
      ? win.usedPercent / elapsedPercent
      : null

  return {
    kind: win.kind,
    usedPercent: win.usedPercent,
    remainingAmount: win.remainingAmount ?? null,
    resetAt: win.resetAt,
    windowDurationHours: durationMs / HOUR_MS,
    elapsedPercent,
    paceRatio,
    remainingMs,
    expired: false,
  }
}

export interface LoadSubscriptionsOptions {
  subscriptionsDir?: string
  provider?: string
  nowMs?: number
}

export function loadSubscriptions(opts: LoadSubscriptionsOptions = {}): EvaluatedSubscription[] {
  const dir = opts.subscriptionsDir ?? getSubscriptionsDir()
  const nowMs = opts.nowMs ?? Date.now()
  if (!existsSync(dir)) return []

  const results: EvaluatedSubscription[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const filePath = join(dir, entry.name)
    let raw: RawSubscriptionSnapshot
    try {
      raw = JSON.parse(readFileSync(filePath, 'utf8')) as RawSubscriptionSnapshot
    } catch {
      continue
    }
    if (!raw || typeof raw.provider !== 'string' || !Array.isArray(raw.windows)) continue
    if (opts.provider && raw.provider !== opts.provider) continue

    const observedMs = Date.parse(raw.observedAt)
    const observedAgeMs = Number.isNaN(observedMs) ? 0 : Math.max(0, nowMs - observedMs)

    results.push({
      provider: raw.provider,
      observedAt: raw.observedAt,
      observedAgeMs,
      filePath,
      windows: raw.windows.map((w) => evaluateWindow(w, nowMs)),
    })
  }

  return results.sort((a, b) => a.provider.localeCompare(b.provider))
}

function formatDurationShort(ms: number): string {
  const abs = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(abs / 86400)
  const hours = Math.floor((abs % 86400) / 3600)
  const mins = Math.floor((abs % 3600) / 60)
  if (days > 0) return `${days}d${hours}h`
  if (hours > 0) return `${hours}h${mins}m`
  return `${mins}m`
}

function formatPercent(val: number): string {
  return Number.isInteger(val) ? `${val}%` : `${val.toFixed(1)}%`
}

export function formatSubscriptionsText(subs: EvaluatedSubscription[]): string {
  if (subs.length === 0) return '(no subscription snapshots)'

  const lines: string[] = []
  for (const sub of subs) {
    const age = formatDurationShort(sub.observedAgeMs)
    lines.push(`## ${sub.provider} (observed ${age} ago)`)
    for (const w of sub.windows) {
      if (w.usedPercent === null) {
        const rem = w.remainingAmount !== null ? `remaining ${w.remainingAmount}` : 'unknown'
        lines.push(`- ${w.kind}: ${rem}`)
        continue
      }
      const parts: string[] = [`used ${formatPercent(w.usedPercent)}`]
      if (w.expired) {
        parts.push('expired (reset passed; awaiting refresh)')
      } else if (w.resetAt === null) {
        parts.push('no active reset')
      } else {
        if (w.elapsedPercent !== null) {
          parts.push(`elapsed ${formatPercent(w.elapsedPercent)}`)
        }
        if (w.paceRatio !== null) {
          parts.push(`pace ${w.paceRatio.toFixed(1)}x`)
        }
        if (w.remainingMs !== null) {
          parts.push(`resets in ${formatDurationShort(w.remainingMs)} (${w.resetAt})`)
        }
      }
      lines.push(`- ${w.kind}: ${parts.join(' | ')}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
