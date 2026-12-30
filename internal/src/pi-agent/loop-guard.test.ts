/**
 * Tests for the loop-guard pi extension
 * (chezmoi/private_dot_pi/private_agent/extensions/loop-guard.ts →
 * ~/.pi/agent/extensions/loop-guard.ts).
 */

import { describe, it, expect } from "vitest"
import loopGuardExtension, {
  __loopGuardInternals,
} from "../../../chezmoi/private_dot_pi/private_agent/extensions/loop-guard.ts"

const { findRunawayRepetition } = __loopGuardInternals

type Handler = (event: any, ctx: any) => unknown

const createHarness = () => {
  const handlers = new Map<string, Handler>()
  const statuses: Array<string | undefined> = []
  const notifications: string[] = []
  let aborts = 0
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
  }
  loopGuardExtension(pi as never)

  const ctx = {
    abort: () => {
      aborts += 1
    },
    ui: {
      setStatus: (_key: string, text: string | undefined) => statuses.push(text),
      notify: (message: string) => notifications.push(message),
    },
  }
  const emit = async (name: string, event: Record<string, unknown>) =>
    handlers.get(name)?.({ type: name, ...event }, ctx)
  const update = async (block: Record<string, unknown>, contentIndex = 0) =>
    emit("message_update", {
      message: { role: "assistant" },
      assistantMessageEvent: {
        type: block.type === "thinking" ? "thinking_delta" : "text_delta",
        contentIndex,
        delta: "",
        partial: { role: "assistant", content: [block] },
      },
    })

  return { emit, update, statuses, notifications, aborts: () => aborts }
}

describe("findRunawayRepetition", () => {
  it("detects a single character repeated to the end", () => {
    const text = "Let me check." + " <".repeat(600)
    const hit = findRunawayRepetition(text)
    expect(hit?.period).toBe(2)
    expect(hit?.span).toBeGreaterThanOrEqual(800)
  })

  it("detects a sentence repeated hundreds of times", () => {
    const sentence = "次ターンで 1 回だけ実行します。"
    const hit = findRunawayRepetition(sentence.repeat(200))
    expect(hit?.period).toBe(sentence.length)
    expect(hit?.repeats).toBeGreaterThanOrEqual(12)
  })

  it("ignores ordinary prose and code", () => {
    const prose = "This is a normal answer. ".repeat(5) + "The end."
    expect(findRunawayRepetition(prose)).toBeUndefined()
    expect(findRunawayRepetition("")).toBeUndefined()
    expect(findRunawayRepetition("a".repeat(100))).toBeUndefined()
  })

  it("ignores a repetition that stops before the end", () => {
    const text = "x".repeat(2000) + "then normal text continues here for a while."
    expect(findRunawayRepetition(text)).toBeUndefined()
  })
})

describe("loop-guard pi extension", () => {
  it("aborts when the streamed text loops and notifies once", async () => {
    const { update, notifications, statuses, aborts } = createHarness()

    await update({ type: "text", text: "hello " + "<".repeat(1200) })
    await update({ type: "text", text: "hello " + "<".repeat(1500) })

    expect(aborts()).toBe(1)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toContain("Stopped a repeating response")
    expect(statuses.at(-1)).toContain("loop detected")
  })

  it("aborts when the streamed thinking loops", async () => {
    const { update, aborts } = createHarness()
    const sentence = "ツール呼び出しの重複生成が再発しました。"

    await update({ type: "thinking", thinking: sentence.repeat(60) })

    expect(aborts()).toBe(1)
  })

  it("leaves a normal reply alone", async () => {
    const { update, aborts, notifications } = createHarness()

    await update({ type: "text", text: "Here is a normal answer with a list: a, b, c." })
    await update({ type: "thinking", thinking: "Thinking about the next step." })

    expect(aborts()).toBe(0)
    expect(notifications).toEqual([])
  })

  it("re-arms on the next assistant message", async () => {
    const { emit, update, aborts } = createHarness()

    await update({ type: "text", text: "<".repeat(1200) })
    await emit("message_start", { message: { role: "assistant" } })
    await update({ type: "text", text: "<".repeat(1200) })

    expect(aborts()).toBe(2)
  })
})
