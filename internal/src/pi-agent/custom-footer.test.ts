/**
 * Tests for the custom-footer pi extension
 * (chezmoi/private_dot_pi/private_agent/extensions/custom-footer.ts →
 * ~/.pi/agent/extensions/custom-footer.ts).
 */

import { describe, it, expect } from "vitest"
import customFooterExtension, {
  __customFooterInternals,
} from "../../../chezmoi/private_dot_pi/private_agent/extensions/custom-footer.ts"

const {
  formatTokens,
  collectSessionStats,
  formatProgressBar,
  formatContextSegment,
  formatStatsParts,
  formatCwd,
  formatModelLabel,
  visibleWidth,
  truncateToWidth,
} = __customFooterInternals

type Handler = (event: any, ctx: any) => unknown

const plainTheme = { fg: (_color: string, text: string) => text, bold: (text: string) => text }

const createHarness = (options: {
  entries?: readonly unknown[]
  contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null } | undefined
  model?: { id: string; provider: string; reasoning?: boolean } | undefined
  thinkingLevel?: string
  statuses?: ReadonlyArray<[string, string]>
  branch?: string | null
} = {}) => {
  const handlers = new Map<string, Handler>()
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
  }
  customFooterExtension(pi as never)

  let footer: { render(width: number): string[] } | undefined
  const ctx = {
    cwd: "/Users/kaito/repos/sample",
    sessionManager: {
      getSessionId: () => "session-1",
      getLeafId: () => "leaf-1",
      getEntries: () => options.entries ?? [],
    },
    model: options.model,
    thinkingLevel: options.thinkingLevel,
    getContextUsage: () => options.contextUsage,
    ui: {
      setFooter: (factory: any) => {
        footer = factory({ requestRender: () => {} }, plainTheme, {
          getGitBranch: () => options.branch ?? null,
          getExtensionStatuses: () => new Map(options.statuses ?? []),
          getAvailableProviderCount: () => 1,
          onBranchChange: () => () => {},
        })
      },
    },
  }
  const start = async () => handlers.get("session_start")?.({ type: "session_start" }, ctx)
  const render = (width: number) => footer?.render(width) ?? []

  return { start, render }
}

const assistantEntry = (usage: Record<string, unknown>) => ({
  type: "message",
  message: { role: "assistant", usage },
})

const modelEntry = (provider: string, model: string) => ({
  type: "message",
  message: { role: "assistant", provider, model, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } },
})

describe("custom footer formatting", () => {
  it("formats token counts compactly", () => {
    expect(formatTokens(999)).toBe("999")
    expect(formatTokens(2500)).toBe("2.5k")
    expect(formatTokens(38000)).toBe("38k")
    expect(formatTokens(3300000)).toBe("3.3M")
  })

  it("renders the context window as a Claude Code-style bar", () => {
    expect(formatProgressBar(41)).toBe("████░░░░░░")
    expect(formatProgressBar(100)).toBe("██████████")
    expect(formatContextSegment(41)).toBe("🧠 ████░░░░░░ 41%")
    expect(formatContextSegment(null)).toBe("🧠 ?")
  })

  it("sums session usage and tracks the latest cache hit rate", () => {
    const stats = collectSessionStats([
      assistantEntry({ input: 100, output: 50, cacheRead: 900, cacheWrite: 100, cost: { total: 0.01 } }),
      assistantEntry({ input: 10, output: 20, cacheRead: 90, cacheWrite: 0, cost: { total: 0.02 } }),
      { type: "message", message: { role: "toolResult", usage: { input: 5, output: 5, cost: { total: 0.001 } } } },
      { type: "usage", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0.002 } } },
      { type: "message", message: { role: "user" } },
    ])
    expect(stats.usage).toEqual({ input: 116, output: 76, cacheRead: 990, cacheWrite: 100, cost: 0.033 })
    expect(stats.latestCacheHitRate).toBe(90)
    expect(formatStatsParts(stats)).toEqual(["↑116", "↓76", "R990", "W100", "CH90.0%", "$0.033"])
  })

  it("measures and truncates display width including emoji and ANSI colors", () => {
    expect(visibleWidth("⚡ 128 tok/s")).toBe(12)
    expect(visibleWidth("\x1b[2mabc\x1b[0m")).toBe(3)
    expect(truncateToWidth("abcdefghij", 5, "...")).toBe("ab\x1b[0m...")
    expect(truncateToWidth("abc", 5, "...")).toBe("abc")
  })

  it("keeps the last cache hit rate when the latest response reports no prompt tokens", () => {
    const stats = collectSessionStats([
      assistantEntry({ input: 10, output: 20, cacheRead: 90, cacheWrite: 0, cost: { total: 0.02 } }),
      assistantEntry({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }),
    ])
    expect(stats.latestCacheHitRate).toBe(90)
  })

  it("tracks the model that produced the latest response", () => {
    const stats = collectSessionStats([
      modelEntry("fireworks", "accounts/fireworks/models/deepseek-v4p1-flash"),
      { type: "message", message: { role: "user" } },
    ])
    expect(stats.latestModel).toEqual({ provider: "fireworks", model: "accounts/fireworks/models/deepseek-v4p1-flash" })
  })

  it("abbreviates home in cwd and formats the model label", () => {
    expect(formatCwd("/Users/kaito/repos/sample", "/Users/kaito")).toBe("~/repos/sample")
    expect(formatCwd("/tmp/sample", "/Users/kaito")).toBe("/tmp/sample")
    expect(formatModelLabel({ id: "auto", provider: "fireworks", reasoning: true }, "high", true)).toBe(
      "(fireworks) auto • high"
    )
    expect(formatModelLabel({ id: "auto", provider: "fireworks", reasoning: true }, undefined, false)).toBe(
      "auto • thinking off"
    )
    expect(
      formatModelLabel({ id: "auto", provider: "fireworks", reasoning: true }, "high", true, {
        provider: "fireworks",
        model: "accounts/fireworks/models/deepseek-v4p1-flash",
      })
    ).toBe("(fireworks) auto • high → accounts/fireworks/models/deepseek-v4p1-flash")
    expect(
      formatModelLabel({ id: "deepseek-v4p1-flash", provider: "fireworks", reasoning: true }, "high", true, {
        provider: "fireworks",
        model: "deepseek-v4p1-flash",
      })
    ).toBe("(fireworks) deepseek-v4p1-flash • high")
  })
})

describe("custom-footer pi extension", () => {
  it("replaces the built-in footer with the context bar, stats, model, and statuses", async () => {
    const { start, render } = createHarness({
      entries: [assistantEntry({ input: 99000, output: 38000, cacheRead: 3300000, cacheWrite: 0, cost: { total: 0.048 } })],
      contextUsage: { tokens: 410000, contextWindow: 1000000, percent: 41 },
      model: { id: "auto", provider: "fireworks", reasoning: true },
      thinkingLevel: "high",
      statuses: [
        ["response-speed", "⚡ 128 tok/s"],
        ["pi-lens", "LSP Active: typescript"],
      ],
      branch: "main",
    })

    await start()
    const lines = render(200)

    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain("🧠 ████░░░░░░ 41% | ⚡ 128 tok/s | ↑99k ↓38k R3.3M CH97.1% $0.048")
    expect(lines[0]).toContain("auto • high")
    expect(lines[1]).toBe("~/repos/sample (main)")
    expect(lines[2]).toBe("LSP Active: typescript")
  })

  it("shows a question mark when context usage is unavailable", async () => {
    const { start, render } = createHarness({ contextUsage: undefined })

    await start()
    const lines = render(120)

    expect(lines[0]).toContain("🧠 ?")
    expect(lines).toHaveLength(2)
  })
})
