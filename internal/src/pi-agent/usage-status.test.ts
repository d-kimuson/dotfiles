/**
 * Tests for the usage-status pi extension's Z.ai quota support.
 *
 * The extension lives outside internal/ (it is distributed to
 * ~/.pi/agent/extensions/), but its testable internals are exported via
 * __usageStatusInternals. These tests cover the Z.ai response parsing and
 * key resolution added for the GLM Coding Plan.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { createHash } from "node:crypto"
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { __usageStatusInternals } from "../../../chezmoi/private_dot_pi/private_agent/extensions/usage-status.ts"

const {
  fetchZaiUsage,
  resolveZaiKey,
  fetchGrokUsage,
  resolveXaiAuth,
  parseGrokUsage,
  parseNexusUsage,
  fetchNexusUsage,
  resolveNexusAuth,
  quotaObservations,
  subscriptionSnapshots,
  writeSubscriptionSnapshots,
  buildWidgetLines,
} = __usageStatusInternals

const testRootPrefix = path.join(tmpdir(), "usage-status-test-")

let homeDir = ""

const jsonResponse = (body: unknown): Response => {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "Content-Type": "application/json" },
	})
}

/** Response shape observed from the live API (credit-based lite plan). */
const creditLimitResponse = (): unknown => ({
	code: 200,
	msg: "Operation successful",
	success: true,
	data: {
		level: "lite",
		limits: [
			{ type: "CREDIT_LIMIT", unit: 3, number: 5, percentage: 6, nextResetTime: 1786961964113 },
			{ type: "CREDIT_LIMIT", unit: 6, number: 1, percentage: 1, nextResetTime: 1787548400998 },
		],
	},
})

/** Token-based response shape documented by the reference extension. */
const tokensLimitResponse = (): unknown => ({
	success: true,
	data: {
		level: "pro",
		limits: [
			{ type: "TIME_LIMIT", unit: 5, number: 1, percentage: 42, nextResetTime: 1787756942995 },
			{ type: "TOKENS_LIMIT", unit: 3, percentage: 50, nextResetTime: 1786307528544 },
			{ type: "TOKENS_LIMIT", unit: 6, percentage: 4, nextResetTime: 1786892942997 },
		],
	},
})

describe("fetchZaiUsage", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("parses CREDIT_LIMIT windows (unit 3 = 5h, unit 6 = weekly)", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(creditLimitResponse())))

		const usage = await fetchZaiUsage("test-key")

		expect(usage.level).toBe("lite")
		expect(usage.fiveHour).toEqual({ percent: 6, resetAtMs: 1786961964113 })
		expect(usage.weekly).toEqual({ percent: 1, resetAtMs: 1787548400998 })
		expect(usage.monthlyTools).toBeNull()
	})

	it("parses TOKENS_LIMIT windows and monthly tools (unit 5)", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(tokensLimitResponse())))

		const usage = await fetchZaiUsage("test-key")

		expect(usage.level).toBe("pro")
		expect(usage.fiveHour).toEqual({ percent: 50, resetAtMs: 1786307528544 })
		expect(usage.weekly).toEqual({ percent: 4, resetAtMs: 1786892942997 })
		expect(usage.monthlyTools).toEqual({ percent: 42, resetAtMs: 1787756942995 })
	})

	it("sends bearer auth and a browser user-agent", async () => {
		const fetchMock = vi.fn(async () => jsonResponse(creditLimitResponse()))
		vi.stubGlobal("fetch", fetchMock)

		await fetchZaiUsage("test-key")

		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe("https://api.z.ai/api/monitor/usage/quota/limit")
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key")
		expect((init.headers as Record<string, string>)["User-Agent"]).toContain("Mozilla/5.0")
	})

	it("throws on HTTP 200 error body (success: false)", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				jsonResponse({ code: 401, msg: "token expired or incorrect", success: false }),
			),
		)

		await expect(fetchZaiUsage("test-key")).rejects.toThrow(
			"z.ai api error: token expired or incorrect",
		)
	})

	it("throws when limits array is missing", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ success: true, data: {} })))

		await expect(fetchZaiUsage("test-key")).rejects.toThrow("z.ai usage response missing limits")
	})

	it("throws when no 5h/weekly quota window exists", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				jsonResponse({
					success: true,
					data: { limits: [{ type: "TIME_LIMIT", unit: 5, percentage: 10 }] },
				}),
			),
		)

		await expect(fetchZaiUsage("test-key")).rejects.toThrow(
			"z.ai usage response missing quota windows",
		)
	})

	it("skips windows without a percentage and rounds decimals", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				jsonResponse({
					success: true,
					data: {
						limits: [
							{ type: "CREDIT_LIMIT", unit: 3, percentage: 6.4, nextResetTime: 1786961964113 },
							{ type: "TIME_LIMIT", unit: 5 },
							{ type: "CREDIT_LIMIT", unit: 9, percentage: 99 },
						],
					},
				}),
			),
		)

		const usage = await fetchZaiUsage("test-key")

		expect(usage.fiveHour).toEqual({ percent: 6.4, resetAtMs: 1786961964113 })
		expect(usage.weekly).toBeNull()
		expect(usage.monthlyTools).toBeNull()
		expect(usage.level).toBeUndefined()
	})
})

describe("quotaObservations", () => {
	it("preserves raw quota percentages for ledger output", () => {
		const observations = quotaObservations(
			{
				go: null,
				codex: null,
				zai: {
					fiveHour: { percent: 6.4, resetAtMs: 1786961964113 },
					weekly: null,
					monthlyTools: null,
				},
				grok: null,
			},
			"2026-08-17T00:00:00.000Z",
		)

		expect(observations).toEqual([
			{
				schemaVersion: 1,
				kind: "quota_observation",
				observedAt: "2026-08-17T00:00:00.000Z",
				provider: "zai",
				accountAlias: "default",
				windows: [{
					kind: "rolling-5h",
					usedPercent: 6.4,
					resetAt: new Date(1786961964113).toISOString(),
				}],
			},
		])
	})

	it("records every Codex quota window under the configured account alias", () => {
		const observations = quotaObservations(
			{
				go: null,
				codex: {
					rate_limit: {
						primary_window: { used_percent: 1.5, reset_at: 1787000000 },
						secondary_window: { used_percent: 2.5, reset_at: 1787600000 },
					},
					code_review_rate_limit: { primary_window: { used_percent: 3.5, reset_at: 1787600000 } },
					additional_rate_limits: [
						{ limit_name: "GPT-5.4-Codex", rate_limit: { primary_window: { used_percent: 4.5, reset_at: 1787600000 } } },
					],
				},
				zai: null,
				grok: null,
			},
			"2026-08-17T00:00:00.000Z",
			{ "openai-codex": "personal" },
		)

		expect(observations[0]).toMatchObject({
			provider: "openai-codex",
			accountAlias: "personal",
			windows: [
				{ kind: "primary", usedPercent: 1.5 },
				{ kind: "secondary", usedPercent: 2.5 },
				{ kind: "code-review", usedPercent: 3.5 },
				{ kind: "additional:GPT-5.4-Codex", usedPercent: 4.5 },
			],
		})
	})
})

describe("subscriptionSnapshots", () => {
	it("names each provider's file and keeps its windows", () => {
		const snapshots = subscriptionSnapshots(
			quotaObservations(
				{
					go: {
						rolling: { status: "ok", percent: 10, resetsAt: "2026-08-17T05:00:00.000Z" },
						weekly: { status: "ok", percent: 20, resetsAt: "2026-08-20T00:00:00.000Z" },
						monthly: { status: "ok", percent: 30, resetsAt: "2026-09-01T00:00:00.000Z" },
					},
					codex: { rate_limit: { primary_window: { used_percent: 1.5, reset_at: 1787000000 } } },
					zai: null,
					grok: null,
				},
				"2026-08-17T00:00:00.000Z",
			),
		)

		expect(snapshots.map(({ name }) => name)).toEqual(["opencode-go", "codex"])
		expect(snapshots[1]?.snapshot).toEqual({
			schemaVersion: 1,
			provider: "codex",
			observedAt: "2026-08-17T00:00:00.000Z",
			windows: [{ kind: "primary", usedPercent: 1.5, resetAt: new Date(1787000000 * 1000).toISOString() }],
		})
	})
})

describe("writeSubscriptionSnapshots", () => {
	let root = ""

	beforeEach(async () => {
		root = await mkdtemp(testRootPrefix)
	})

	afterEach(async () => {
		await rm(root, { recursive: true, force: true })
	})

	it("overwrites only the files of the given snapshots", async () => {
		const previous = { schemaVersion: 1, provider: "codex", observedAt: "2026-08-16T00:00:00.000Z", windows: [] }
		await writeFile(path.join(root, "codex.json"), JSON.stringify(previous))
		const zai = { schemaVersion: 1 as const, provider: "zai", observedAt: "2026-08-17T00:00:00.000Z", windows: [] }

		await writeSubscriptionSnapshots([{ name: "zai", snapshot: zai }], root)

		expect((await readdir(root)).sort()).toEqual(["codex.json", "zai.json"])
		expect(JSON.parse(await readFile(path.join(root, "codex.json"), "utf8"))).toEqual(previous)
		expect(JSON.parse(await readFile(path.join(root, "zai.json"), "utf8"))).toEqual(zai)
	})
})

describe("resolveZaiKey", () => {
	beforeEach(async () => {
		homeDir = await mkdtemp(testRootPrefix)
		await mkdir(path.join(homeDir, ".pi", "agent"), { recursive: true })
		process.env["HOME"] = homeDir
	})

	afterEach(async () => {
		vi.unstubAllEnvs()
		delete process.env["HOME"]
		await rm(homeDir, { recursive: true, force: true })
	})

	it("prefers ZAI_API_KEY over the auth store", async () => {
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({ zai: { type: "api", key: "authstore-key" } }),
			"utf-8",
		)
		vi.stubEnv("ZAI_API_KEY", "env-key")

		expect(await resolveZaiKey()).toBe("env-key")
	})

	it("reads the zai entry from pi's auth.json", async () => {
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({ zai: { type: "api", key: "authstore-key" } }),
			"utf-8",
		)

		expect(await resolveZaiKey()).toBe("authstore-key")
	})

	it("returns null when no auth is configured", async () => {
		expect(await resolveZaiKey()).toBeNull()
	})

	it("returns null for a too-short key", async () => {
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({ zai: { type: "api", key: "short" } }),
			"utf-8",
		)

		expect(await resolveZaiKey()).toBeNull()
	})
})

const weeklyCreditsResponse = (): unknown => ({
	config: {
		creditUsagePercent: 42.5,
		currentPeriod: {
			type: "USAGE_PERIOD_TYPE_WEEKLY",
			start: "2026-08-23T04:51:01.146719+00:00",
			end: "2026-08-30T04:51:01.146719+00:00",
		},
		onDemandCap: { val: 0 },
		onDemandUsed: { val: 0 },
		isUnifiedBillingUser: true,
	},
})

/** Live SuperGrok response observed when usage is 0% (proto3 omits the scalar). */
const omittedPercentCreditsResponse = (): unknown => ({
	config: {
		currentPeriod: {
			type: "USAGE_PERIOD_TYPE_WEEKLY",
			start: "2026-08-23T04:51:01.146719+00:00",
			end: "2026-08-30T04:51:01.146719+00:00",
		},
		onDemandCap: { val: 0 },
		onDemandUsed: { val: 0 },
		isUnifiedBillingUser: true,
		prepaidBalance: { val: 0 },
		billingPeriodStart: "2026-08-23T04:51:01.146719+00:00",
		billingPeriodEnd: "2026-08-30T04:51:01.146719+00:00",
	},
})

const grokSettingsResponse = (): unknown => ({
	subscription_tier_display: "SuperGrok",
	default_model: "grok-4.6",
})

const mockGrokFetch = (billing: unknown, settings: unknown = grokSettingsResponse()) => {
	return vi.fn(async (url: string) => {
		const href = String(url)
		if (href.includes("/billing")) return jsonResponse(billing)
		if (href.includes("/settings")) return jsonResponse(settings)
		return new Response("not found", { status: 404 })
	})
}

const grokAuthRecord = (home: string) => ({
	path: path.join(home, ".pi", "agent", "auth.json"),
	accessToken: "xai-access-token-value",
	refreshToken: "xai-refresh-token-value",
})

describe("fetchGrokUsage", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("parses weekly credits windows and SuperGrok plan label", async () => {
		vi.stubGlobal("fetch", mockGrokFetch(weeklyCreditsResponse()))

		const usage = await fetchGrokUsage(grokAuthRecord("/tmp"))

		expect(usage.percent).toBe(42.5)
		expect(usage.resetAtMs).toBe(Date.parse("2026-08-30T04:51:01.146719+00:00"))
		expect(usage.windowSeconds).toBe(7 * 24 * 60 * 60)
		expect(usage.level).toBe("SuperGrok")
	})

	it("treats a missing creditUsagePercent as 0% when a period exists", async () => {
		vi.stubGlobal("fetch", mockGrokFetch(omittedPercentCreditsResponse()))

		const usage = await fetchGrokUsage(grokAuthRecord("/tmp"))

		expect(usage.percent).toBe(0)
		expect(usage.resetAtMs).toBe(Date.parse("2026-08-30T04:51:01.146719+00:00"))
		expect(usage.windowSeconds).toBe(7 * 24 * 60 * 60)
	})

	it("falls back to used/monthlyLimit when the new period fields are absent", async () => {
		vi.stubGlobal(
			"fetch",
			mockGrokFetch({
				config: {
					used: { val: 4277 },
					monthlyLimit: { val: 60000 },
					billingPeriodEnd: "2026-06-01T00:00:00+00:00",
					billingPeriodStart: "2026-05-01T00:00:00+00:00",
				},
			}),
		)

		const usage = await fetchGrokUsage(grokAuthRecord("/tmp"))

		expect(usage.percent).toBeCloseTo(7.128333333333334)
		expect(usage.resetAtMs).toBe(Date.parse("2026-06-01T00:00:00+00:00"))
		expect(usage.windowSeconds).toBe(31 * 24 * 60 * 60)
	})

	it("sends bearer auth, CLI token-auth, and a browser user-agent", async () => {
		const fetchMock = mockGrokFetch(weeklyCreditsResponse())
		vi.stubGlobal("fetch", fetchMock)

		await fetchGrokUsage(grokAuthRecord("/tmp"))

		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe("https://cli-chat-proxy.grok.com/v1/billing?format=credits")
		const headers = init.headers as Record<string, string>
		expect(headers.Authorization).toBe("Bearer xai-access-token-value")
		expect(headers["X-XAI-Token-Auth"]).toBe("xai-grok-cli")
		expect(headers["User-Agent"]).toContain("Mozilla/5.0")
	})

	it("refreshes on 401 and retries billing", async () => {
		const fetchMock = vi.fn(async (url: string) => {
			const href = String(url)
			if (href.includes("oauth2/token")) {
				return jsonResponse({ access_token: "rotated-access-token", expires_in: 3600 })
			}
			if (href.includes("/billing")) {
				const auth = String(
					(fetchMock.mock.calls.at(-1)?.[1] as RequestInit | undefined)?.headers &&
						((fetchMock.mock.calls.at(-1)?.[1] as RequestInit).headers as Record<string, string>)
							.Authorization,
				)
				if (auth.includes("rotated-access-token")) return jsonResponse(weeklyCreditsResponse())
				return new Response("expired", { status: 401 })
			}
			if (href.includes("/settings")) return jsonResponse(grokSettingsResponse())
			return new Response("not found", { status: 404 })
		})
		vi.stubGlobal("fetch", fetchMock)

		const usage = await fetchGrokUsage(grokAuthRecord("/tmp"))
		expect(usage.percent).toBe(42.5)
		expect(
			fetchMock.mock.calls.some(([url]) => String(url).includes("oauth2/token")),
		).toBe(true)
	})

	it("throws when config is missing", async () => {
		vi.stubGlobal("fetch", mockGrokFetch({}))

		await expect(fetchGrokUsage(grokAuthRecord("/tmp"))).rejects.toThrow(
			"grok usage response missing config",
		)
	})

	it("throws when no period or percent can be derived", async () => {
		vi.stubGlobal("fetch", mockGrokFetch({ config: { onDemandCap: { val: 0 } } }))

		await expect(fetchGrokUsage(grokAuthRecord("/tmp"))).rejects.toThrow(
			"grok usage response missing quota windows",
		)
	})
})

describe("parseGrokUsage", () => {
	it("labels a monthly period from the typed currentPeriod", () => {
		const usage = parseGrokUsage(
			{
				config: {
					creditUsagePercent: 10,
					currentPeriod: {
						type: "USAGE_PERIOD_TYPE_MONTHLY",
						start: "2026-08-01T00:00:00Z",
						end: "2026-09-01T00:00:00Z",
					},
				},
			},
			{ subscription_tier_display: "SuperGrok Heavy" },
		)

		expect(usage.percent).toBe(10)
		expect(usage.level).toBe("SuperGrok Heavy")
		expect(usage.windowSeconds).toBe(31 * 24 * 60 * 60)
	})
})

describe("resolveXaiAuth", () => {
	beforeEach(async () => {
		homeDir = await mkdtemp(testRootPrefix)
		await mkdir(path.join(homeDir, ".pi", "agent"), { recursive: true })
		process.env["HOME"] = homeDir
	})

	afterEach(async () => {
		vi.unstubAllEnvs()
		delete process.env["HOME"]
		delete process.env["GROK_HOME"]
		await rm(homeDir, { recursive: true, force: true })
	})

	it("reads the xai OAuth entry from pi's auth.json", async () => {
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({
				xai: {
					type: "oauth",
					access: "pi-xai-access-token",
					refresh: "pi-xai-refresh-token",
					expires: 1787482117501,
				},
			}),
			"utf-8",
		)

		expect(await resolveXaiAuth()).toEqual({
			path: path.join(homeDir, ".pi", "agent", "auth.json"),
			accessToken: "pi-xai-access-token",
			refreshToken: "pi-xai-refresh-token",
			expires: 1787482117501,
		})
	})

	it("ignores an xai API key and falls back to the Grok CLI auth file", async () => {
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({ xai: { type: "api_key", key: "xai-api-key-value" } }),
			"utf-8",
		)
		const grokHome = path.join(homeDir, "grok-home")
		await mkdir(grokHome, { recursive: true })
		await writeFile(
			path.join(grokHome, "auth.json"),
			JSON.stringify({
				"https://auth.x.ai::oidc": {
					key: "grok-cli-access-token",
					refresh_token: "grok-cli-refresh-token",
					expires_at: 1787482117501,
				},
			}),
			"utf-8",
		)
		vi.stubEnv("GROK_HOME", grokHome)

		expect(await resolveXaiAuth()).toEqual({
			path: path.join(grokHome, "auth.json"),
			accessToken: "grok-cli-access-token",
			refreshToken: "grok-cli-refresh-token",
			expires: 1787482117501,
		})
	})

	it("returns null when no subscription auth is configured", async () => {
		expect(await resolveXaiAuth()).toBeNull()
	})
})

describe("buildWidgetLines", () => {
	const theme = { fg: (_tone: string, text: string) => text } as {
		fg: (tone: string, text: string) => string
	}

	const goSnapshot = {
		rolling: { status: "ok", percent: 2, resetsAt: null },
		weekly: { status: "ok", percent: 22, resetsAt: null },
		monthly: { status: "ok", percent: 43, resetsAt: null },
	}

	it("skips providers with no usable quota data instead of n/a lines", () => {
		const lines = buildWidgetLines(theme, {
			go: goSnapshot,
			codex: { rate_limit: { primary_window: { used_percent: 86 } } },
			zai: null,
			grok: null,
		})

		expect(lines).toHaveLength(2)
		expect(lines[0]).toContain("go ")
		expect(lines[1]).toContain("codex ")
		expect(lines.join("\n")).not.toContain("n/a")
	})

	it("returns an empty array when nothing is displayable", () => {
		expect(
			buildWidgetLines(theme, { go: null, codex: null, zai: null, grok: null }),
		).toEqual([])

		expect(
			buildWidgetLines(theme, {
				go: null,
				codex: { rate_limit: {} },
				zai: null,
				grok: null,
			}),
		).toEqual([])
	})

	it("keeps providers that have data, including all four", () => {
		const lines = buildWidgetLines(theme, {
			go: goSnapshot,
			codex: { rate_limit: { primary_window: { used_percent: 86 } } },
			zai: { fiveHour: { percent: 10, resetAtMs: null }, weekly: null, monthlyTools: null },
			grok: { percent: 5, resetAtMs: null, windowSeconds: 7 * 24 * 60 * 60 },
		})

		expect(lines).toHaveLength(4)
		expect(lines.join("\n")).not.toContain("n/a")
	})

	it("adds the Nexus plan line with its rolling window and monthly included usage", () => {
		const lines = buildWidgetLines(theme, {
			go: null,
			codex: null,
			zai: null,
			grok: null,
			nexus: {
				rolling: { percent: 1.7, resetAtMs: Date.parse("2026-12-20T23:52:13Z"), windowSeconds: 5 * 60 * 60 },
				monthly: { percent: 0.34, resetAtMs: Date.parse("2026-12-28T00:00:00Z"), windowSeconds: 8 * 24 * 60 * 60 },
			},
		})

		expect(lines).toHaveLength(1)
		expect(lines[0]).toContain("nexus 5h 2%")
		expect(lines[0]).toContain("8d 0%")
	})
})

describe("Nexus plan usage", () => {
	const nexusPlanUsageResponse = (): unknown => ({
		monthly: { startTime: "2026-12-20T00:00:00Z", endTime: "2026-12-28T00:00:00Z", usedPercent: 0.34 },
		rollingWindow: { startTime: "2026-12-20T18:52:13Z", endTime: "2026-12-20T23:52:13Z", usedPercent: 1.7 },
	})

	beforeEach(async () => {
		homeDir = await mkdtemp(testRootPrefix)
		await mkdir(path.join(homeDir, ".pi", "agent"), { recursive: true })
		await mkdir(path.join(homeDir, ".nexus"), { recursive: true })
		process.env["HOME"] = homeDir
	})

	afterEach(async () => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
		delete process.env["HOME"]
		await rm(homeDir, { recursive: true, force: true })
	})

	it("parses both windows and derives their lengths from start and end", () => {
		const usage = parseNexusUsage(nexusPlanUsageResponse())

		expect(usage.rolling).toEqual({
			percent: 1.7,
			resetAtMs: Date.parse("2026-12-20T23:52:13Z"),
			windowSeconds: 5 * 60 * 60,
		})
		expect(usage.monthly).toEqual({
			percent: 0.34,
			resetAtMs: Date.parse("2026-12-28T00:00:00Z"),
			windowSeconds: 8 * 24 * 60 * 60,
		})
	})

	it("ignores windows without a percentage", () => {
		expect(parseNexusUsage({ monthly: { startTime: "2026-12-20T00:00:00Z" } })).toEqual({
			rolling: null,
			monthly: null,
		})
		expect(parseNexusUsage(null)).toEqual({ rolling: null, monthly: null })
	})

	it("fetches the plan usage with the signed-in user resource", async () => {
		const fetchMock = vi.fn(async () => jsonResponse(nexusPlanUsageResponse()))
		vi.stubGlobal("fetch", fetchMock)

		const usage = await fetchNexusUsage({
			key: "fw_test_key_value",
			userName: "accounts/dev-kimuson/users/dev-kimuson",
		})

		expect(usage.rolling?.percent).toBe(1.7)
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
		expect(url).toBe(
			"https://api.fireworks.ai/v1/accounts/dev-kimuson/users/dev-kimuson/nexusPlanUsage",
		)
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer fw_test_key_value")
	})

	it("throws when the response has no usable window", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({})))

		await expect(
			fetchNexusUsage({ key: "fw_test_key_value", userName: "accounts/a/users/u" }),
		).rejects.toThrow("nexus usage response missing quota windows")
	})

	it("reads the user resource from Nexus's minted key record", async () => {
		const key = "fw_test_key_value"
		const fingerprint = createHash("sha256").update(key).digest("hex")
		await writeFile(
			path.join(homeDir, ".pi", "agent", "auth.json"),
			JSON.stringify({ fireworks: { type: "api_key", key } }),
			"utf-8",
		)
		await writeFile(
			path.join(homeDir, ".nexus", "minted-key.json"),
			JSON.stringify({ userName: "accounts/dev-kimuson/users/dev-kimuson", keyFingerprint: fingerprint }),
			"utf-8",
		)

		expect(await resolveNexusAuth()).toEqual({
			key,
			userName: "accounts/dev-kimuson/users/dev-kimuson",
		})
	})

	it("returns null without a Fireworks key", async () => {
		expect(await resolveNexusAuth()).toBeNull()
	})

	it("records Nexus windows as quota observations and a subscription snapshot", () => {
		const observations = quotaObservations(
			{
				go: null,
				codex: null,
				zai: null,
				grok: null,
				nexus: parseNexusUsage(nexusPlanUsageResponse()),
			},
			"2026-12-20T19:00:00.000Z",
		)

		expect(observations).toEqual([
			{
				schemaVersion: 1,
				kind: "quota_observation",
				observedAt: "2026-12-20T19:00:00.000Z",
				provider: "nexus",
				accountAlias: "default",
				windows: [
					{ kind: "rolling-5h", usedPercent: 1.7, resetAt: "2026-12-20T23:52:13.000Z" },
					{ kind: "monthly", usedPercent: 0.34, resetAt: "2026-12-28T00:00:00.000Z" },
				],
			},
		])
		expect(subscriptionSnapshots(observations).map(({ name }) => name)).toEqual(["nexus"])
	})
})
