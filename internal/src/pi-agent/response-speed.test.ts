/**
 * Tests for the response-speed pi extension
 * (chezmoi/private_dot_pi/private_agent/extensions/response-speed.ts →
 * ~/.pi/agent/extensions/response-speed.ts).
 */

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import responseSpeedExtension, {
  __responseSpeedInternals,
} from "../../../chezmoi/private_dot_pi/private_agent/extensions/response-speed.ts"

const { computeTokensPerSecond, formatSpeed } = __responseSpeedInternals

type Handler = (event: any, ctx: any) => unknown

const createHarness = () => {
  const handlers = new Map<string, Handler>()
  const statuses: Array<string | undefined> = []
  const pi = {
    on: (name: string, handler: Handler) => handlers.set(name, handler),
  }
  responseSpeedExtension(pi as never)

  const ctx = {
    ui: {
      setStatus: (key: string, text: string | undefined) => {
        expect(key).toBe("response-speed")
        statuses.push(text)
      },
    },
  }
  const emit = async (name: string, event: Record<string, unknown>) =>
    handlers.get(name)?.({ type: name, ...event }, ctx)

  return { emit, statuses }
}

const assistant = (output: number) => ({ role: "assistant", usage: { output } })

let now = 0

beforeEach(() => {
  now = 0
  vi.spyOn(performance, "now").mockImplementation(() => now)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("response speed calculation", () => {
  it("computes output tokens per second from first token to message end", () => {
    expect(computeTokensPerSecond(100, 1000, 3000)).toBe(50)
  })

  it("returns undefined without output tokens or elapsed time", () => {
    expect(computeTokensPerSecond(0, 1000, 3000)).toBeUndefined()
    expect(computeTokensPerSecond(100, 3000, 3000)).toBeUndefined()
    expect(computeTokensPerSecond(100, 3000, 1000)).toBeUndefined()
  })

  it("formats speeds with one decimal below 100 and as integers from 100", () => {
    expect(formatSpeed(50)).toBe("⚡ 50.0 tok/s")
    expect(formatSpeed(128.4)).toBe("⚡ 128 tok/s")
  })
})

describe("response-speed pi extension", () => {
  it("shows the speed measured from the first streamed token", async () => {
    const { emit, statuses } = createHarness()

    await emit("message_start", { message: assistant(0) })
    now = 1000
    await emit("message_update", { message: assistant(0) })
    now = 1500
    await emit("message_update", { message: assistant(0) })
    now = 3000
    await emit("message_end", { message: assistant(100) })

    expect(statuses).toEqual(["⚡ 50.0 tok/s"])
  })

  it("falls back to message_start when the response does not stream", async () => {
    const { emit, statuses } = createHarness()

    now = 1000
    await emit("message_start", { message: assistant(0) })
    now = 3000
    await emit("message_end", { message: assistant(40) })

    expect(statuses).toEqual(["⚡ 20.0 tok/s"])
  })

  it("keeps the previous status when a response has no output tokens", async () => {
    const { emit, statuses } = createHarness()

    await emit("message_start", { message: assistant(0) })
    now = 1000
    await emit("message_update", { message: assistant(0) })
    now = 2000
    await emit("message_end", { message: assistant(50) })
    now = 3000
    await emit("message_start", { message: assistant(0) })
    now = 4000
    await emit("message_end", { message: assistant(0) })

    expect(statuses).toEqual(["⚡ 50.0 tok/s"])
  })

  it("clears the status on session start", async () => {
    const { emit, statuses } = createHarness()

    await emit("session_start", {})

    expect(statuses).toEqual([undefined])
  })
})
