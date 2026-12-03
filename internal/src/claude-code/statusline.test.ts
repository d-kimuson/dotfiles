import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it } from "vitest"

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(CURRENT_DIR, "../../..")
const SCRIPT_PATH = path.join(REPO_ROOT, "chezmoi/dot_claude/executable_statusline.sh")

const tempDirs: string[] = []

const createTempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), "claude-statusline-test-"))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

const runStatusline = (payload: unknown, home: string): number | null =>
  spawnSync("/bin/bash", [SCRIPT_PATH], {
    input: JSON.stringify(payload),
    encoding: "utf-8",
    env: { ...process.env, HOME: home, TZ: "UTC", LC_TIME: "C" },
  }).status

describe("claude-code statusline.sh subscription snapshot", () => {
  it("saves rate limits to ~/.agents/state/subscriptions/claude-code.json and keeps it when the input has none", () => {
    const home = createTempDir()
    const snapshotPath = path.join(home, ".agents/state/subscriptions/claude-code.json")

    const status = runStatusline(
      {
        model: { display_name: "Opus" },
        context_window: { used_percentage: 12 },
        rate_limits: {
          five_hour: { used_percentage: 23.5, resets_at: 1796000000 },
          seven_day: { used_percentage: 41, resets_at: 1796500000 },
        },
      },
      home
    )
    expect(status).toBe(0)
    const saved: unknown = JSON.parse(readFileSync(snapshotPath, "utf-8"))
    expect(saved).toEqual({
      schemaVersion: 1,
      provider: "claude-code",
      observedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
      windows: [
        { kind: "rolling-5h", usedPercent: 23.5, resetAt: new Date(1796000000 * 1000).toISOString().replace(".000", "") },
        { kind: "weekly", usedPercent: 41, resetAt: new Date(1796500000 * 1000).toISOString().replace(".000", "") },
      ],
    })

    runStatusline({ model: { display_name: "Opus" } }, home)
    expect(JSON.parse(readFileSync(snapshotPath, "utf-8"))).toEqual(saved)
  })
  it("keeps the higher usage of the same window and windows the input dropped until they reset", () => {
    const home = createTempDir()
    const snapshotPath = path.join(home, ".agents/state/subscriptions/claude-code.json")
    const now = Math.floor(Date.now() / 1000)
    const fiveHourReset = now + 3600
    const weeklyReset = now + 86400

    runStatusline(
      {
        rate_limits: {
          five_hour: { used_percentage: 70, resets_at: fiveHourReset },
          seven_day: { used_percentage: 55, resets_at: weeklyReset },
        },
      },
      home
    )
    runStatusline({ rate_limits: { seven_day: { used_percentage: 30, resets_at: weeklyReset } } }, home)

    const iso = (epoch: number): string => new Date(epoch * 1000).toISOString().replace(".000", "")
    const merged = JSON.parse(readFileSync(snapshotPath, "utf-8")) as { windows: unknown[] }
    expect(merged.windows).toEqual(
      expect.arrayContaining([
        { kind: "rolling-5h", usedPercent: 70, resetAt: iso(fiveHourReset) },
        { kind: "weekly", usedPercent: 55, resetAt: iso(weeklyReset) },
      ])
    )
    expect(merged.windows).toHaveLength(2)

    const nextFiveHourReset = fiveHourReset + 18000
    runStatusline({ rate_limits: { five_hour: { used_percentage: 5, resets_at: nextFiveHourReset } } }, home)
    const renewed = JSON.parse(readFileSync(snapshotPath, "utf-8")) as { windows: unknown[] }
    expect(renewed.windows).toEqual(
      expect.arrayContaining([{ kind: "rolling-5h", usedPercent: 5, resetAt: iso(nextFiveHourReset) }])
    )
  })
})
