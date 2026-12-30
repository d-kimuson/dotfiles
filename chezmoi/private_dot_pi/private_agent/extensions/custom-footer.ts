// Replaces Pi's built-in footer with a Claude Code-style status line:
//   ~/path (branch)
//   🧠 ████░░░░░░ 41% | ↑99k ↓38k R3.3M CH98.9% $0.048          auto • high
//   ⚡ 128 tok/s  (extension statuses set with ctx.ui.setStatus())
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const CONTEXT_BAR_WIDTH = 10;
// Extension status key set by response-speed.ts; rendered inline with the context bar
const SPEED_STATUS_KEY = "response-speed";
const ESC = String.fromCharCode(27);
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, "g");
const ANSI_TOKEN_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m|[^${ESC}]+`, "g");
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const isZeroWidth = (codePoint: number): boolean =>
	(codePoint >= 0x0300 && codePoint <= 0x036f) ||
	(codePoint >= 0x200b && codePoint <= 0x200f) ||
	(codePoint === 0x200d) ||
	(codePoint >= 0xfe00 && codePoint <= 0xfe0f);

const isWide = (codePoint: number): boolean =>
	(codePoint >= 0x1100 && codePoint <= 0x115f) ||
	(codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
	(codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
	(codePoint >= 0xf900 && codePoint <= 0xfaff) ||
	(codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
	(codePoint >= 0xff00 && codePoint <= 0xff60) ||
	(codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
	(codePoint >= 0x1f000 && codePoint <= 0x1faff) ||
	(codePoint >= 0x2600 && codePoint <= 0x27bf) ||
	(codePoint >= 0x2b00 && codePoint <= 0x2bff);

const segmentWidth = (segment: string): number => {
	const codePoint = segment.codePointAt(0) ?? 0;
	if (isZeroWidth(codePoint)) return 0;
	if (segment.includes("\uFE0F")) return 2;
	return isWide(codePoint) ? 2 : 1;
};

export const visibleWidth = (text: string): number => {
	let width = 0;
	for (const { segment } of graphemeSegmenter.segment(text.replace(ANSI_PATTERN, ""))) {
		width += segmentWidth(segment);
	}
	return width;
};

export const truncateToWidth = (text: string, maxWidth: number, ellipsis = ""): string => {
	if (visibleWidth(text) <= maxWidth) return text;
	const limit = Math.max(0, maxWidth - visibleWidth(ellipsis));
	let result = "";
	let width = 0;
	for (const match of text.matchAll(ANSI_TOKEN_PATTERN)) {
		const token = match[0];
		if (token.startsWith(ESC)) {
			result += token;
			continue;
		}
		for (const { segment } of graphemeSegmenter.segment(token)) {
			const segmentCells = segmentWidth(segment);
			if (width + segmentCells > limit) return `${result}${ESC}[0m${ellipsis}`;
			result += segment;
			width += segmentCells;
		}
	}
	return result;
};

type Usage = {
	readonly input?: number;
	readonly output?: number;
	readonly cacheRead?: number;
	readonly cacheWrite?: number;
	readonly cost?: { readonly total?: number };
};

type UsageTotals = {
	readonly input: number;
	readonly output: number;
	readonly cacheRead: number;
	readonly cacheWrite: number;
	readonly cost: number;
};

type LatestModel = {
	readonly provider: string;
	readonly model: string;
};

type SessionStats = {
	readonly usage: UsageTotals;
	readonly latestCacheHitRate: number | undefined;
	readonly latestModel: LatestModel | undefined;
};

type EntryLike = {
	readonly type?: string;
	readonly usage?: Usage;
	readonly message?: {
		readonly role?: string;
		readonly usage?: Usage;
		readonly provider?: string;
		readonly model?: string;
		readonly responseModel?: string;
	};
};

type ModelLike = {
	readonly id?: string;
	readonly provider?: string;
	readonly reasoning?: boolean;
};

export const formatTokens = (count: number): string => {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
};

export const collectSessionStats = (entries: readonly EntryLike[]): SessionStats => {
	const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
	let latestCacheHitRate: number | undefined;
	let latestModel: LatestModel | undefined;

	const add = (usage: Usage | undefined) => {
		if (!usage) return;
		totals.input += usage.input ?? 0;
		totals.output += usage.output ?? 0;
		totals.cacheRead += usage.cacheRead ?? 0;
		totals.cacheWrite += usage.cacheWrite ?? 0;
		totals.cost += usage.cost?.total ?? 0;
	};

	for (const entry of entries) {
		if (entry.type === "usage") {
			add(entry.usage);
			continue;
		}
		if (entry.type !== "message") continue;
		if (entry.message?.role === "assistant") {
			add(entry.message.usage);
			const usage = entry.message.usage;
			const promptTokens = (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);
			// Aborted or failed responses report no prompt tokens; keep the last known rate
			if (promptTokens > 0) latestCacheHitRate = ((usage?.cacheRead ?? 0) / promptTokens) * 100;
			if (entry.message.provider && (entry.message.responseModel ?? entry.message.model)) {
				latestModel = {
					provider: entry.message.provider,
					model: entry.message.responseModel ?? entry.message.model ?? "",
				};
			}
			continue;
		}
		if (entry.message?.role === "toolResult") {
			add(entry.message.usage);
		}
	}
	return { usage: totals, latestCacheHitRate, latestModel };
};

export const formatProgressBar = (percent: number, width = CONTEXT_BAR_WIDTH): string => {
	const clamped = Math.max(0, Math.min(100, percent));
	const filled = Math.floor((clamped * width) / 100);
	return `${"█".repeat(filled)}${"░".repeat(width - filled)}`;
};

export const formatContextSegment = (percent: number | null | undefined): string => {
	if (percent === null || percent === undefined || !Number.isFinite(percent)) return "🧠 ?";
	return `🧠 ${formatProgressBar(percent)} ${Math.floor(percent)}%`;
};

export const formatStatsParts = (stats: SessionStats): readonly string[] => {
	const { usage, latestCacheHitRate } = stats;
	const parts: string[] = [];
	if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
	if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
	if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
	if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
	if ((usage.cacheRead > 0 || usage.cacheWrite > 0) && latestCacheHitRate !== undefined) {
		parts.push(`CH${latestCacheHitRate.toFixed(1)}%`);
	}
	if (usage.cost) parts.push(`$${usage.cost.toFixed(3)}`);
	return parts;
};

export const formatCwd = (cwd: string, home: string | undefined): string => {
	if (!home) return cwd;
	const resolvedCwd = resolve(cwd);
	const resolvedHome = resolve(home);
	const relativeToHome = relative(resolvedHome, resolvedCwd);
	const isInsideHome =
		relativeToHome === "" ||
		(relativeToHome !== ".." && !relativeToHome.startsWith(`..${sep}`) && !isAbsolute(relativeToHome));
	if (!isInsideHome) return cwd;
	return relativeToHome === "" ? "~" : `~${sep}${relativeToHome}`;
};

export const formatModelLabel = (
	model: ModelLike | undefined,
	thinkingLevel: string | undefined,
	includeProvider: boolean,
	latestModel?: LatestModel,
): string => {
	let label = model?.id ?? "no-model";
	if (model?.reasoning) {
		const level = thinkingLevel ?? "off";
		label += level === "off" ? " • thinking off" : ` • ${level}`;
	}
	if (includeProvider && model?.provider) {
		label = `(${model.provider}) ${label}`;
	}
	// A virtual model (for example Nexus auto) routes each request; show where the last one went
	if (latestModel && (latestModel.model !== model?.id || latestModel.provider !== model?.provider)) {
		label += ` → ${latestModel.model}`;
	}
	return label;
};

const sanitizeStatusText = (text: string): string =>
	text
		.replace(/[\r\n\t]/g, " ")
		.replace(/ +/g, " ")
		.trim();

export const __customFooterInternals = {
	formatTokens,
	collectSessionStats,
	formatProgressBar,
	formatContextSegment,
	formatStatsParts,
	formatCwd,
	formatModelLabel,
	visibleWidth,
	truncateToWidth,
};

export default function customFooterExtension(pi: ExtensionAPI) {
	// Session totals only change when entries grow, the leaf moves, or the model changes
	let cached: { readonly key: string; readonly stats: SessionStats } | null = null;

	const statsFor = (ctx: ExtensionContext): SessionStats => {
		const sessionManager = ctx.sessionManager;
		const entries = sessionManager.getEntries();
		const key = `${sessionManager.getSessionId()}:${entries.length}:${sessionManager.getLeafId()}:${ctx.model?.id ?? ""}`;
		if (cached?.key === key) return cached.stats;
		const stats = collectSessionStats(entries as readonly EntryLike[]);
		cached = { key, stats };
		return stats;
	};

	pi.on("session_start", async (_event, ctx) => {
		cached = null;
		ctx.ui.setFooter((tui, theme, footerData) => {
			const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
			return {
				dispose: unsubscribe,
				invalidate() {},
				render(width: number): string[] {
					const stats = statsFor(ctx);
					const contextUsage = ctx.getContextUsage();
					const percent = contextUsage?.percent ?? null;
					const contextPlain = formatContextSegment(percent);
					let contextStyled = contextPlain;
					if (percent === null) {
						contextStyled = theme.fg("dim", contextPlain);
					} else if (percent > 90) {
						contextStyled = theme.fg("error", contextPlain);
					} else if (percent > 70) {
						contextStyled = theme.fg("warning", contextPlain);
					}

					const statuses = footerData.getExtensionStatuses();
					const speed = statuses.get(SPEED_STATUS_KEY);
					const statsText = formatStatsParts(stats).join(" ");
					const tailParts = [
						...(speed ? [sanitizeStatusText(speed)] : []),
						...(statsText ? [statsText] : []),
					];
					const tailText = tailParts.join(" | ");
					const leftPlain = tailText ? `${contextPlain} | ${tailText}` : contextPlain;
					const leftStyled = tailText
						? `${contextStyled}${theme.fg("dim", ` | ${tailText}`)}`
						: contextStyled;

					const includeProvider = footerData.getAvailableProviderCount() > 1 && ctx.model !== undefined;
					const rightPlain = formatModelLabel(ctx.model, ctx.thinkingLevel, includeProvider, stats.latestModel);
					const minPadding = 2;
					const availableForRight = width - visibleWidth(leftPlain) - minPadding;
					let statsLine: string;
					if (availableForRight >= visibleWidth(rightPlain)) {
						const padding = " ".repeat(width - visibleWidth(leftPlain) - visibleWidth(rightPlain));
						statsLine = `${leftStyled}${padding}${theme.fg("dim", rightPlain)}`;
					} else if (availableForRight > 0) {
						const truncatedRight = truncateToWidth(rightPlain, availableForRight, "");
						const padding = " ".repeat(Math.max(0, width - visibleWidth(leftPlain) - visibleWidth(truncatedRight)));
						statsLine = `${leftStyled}${padding}${theme.fg("dim", truncatedRight)}`;
					} else {
						statsLine = leftStyled;
					}

					const branch = footerData.getGitBranch();
					const pwd = formatCwd(ctx.cwd, process.env.HOME || process.env.USERPROFILE);
					const pwdText = branch ? `${pwd} (${branch})` : pwd;
					const lines = [
						truncateToWidth(statsLine, width, theme.fg("dim", "...")),
						truncateToWidth(theme.fg("dim", pwdText), width, theme.fg("dim", "...")),
					];

					const otherStatuses = Array.from(statuses.entries())
						.filter(([key]) => key !== SPEED_STATUS_KEY)
						.sort(([a], [b]) => a.localeCompare(b))
						.map(([, text]) => sanitizeStatusText(text));
					if (otherStatuses.length > 0) {
						lines.push(truncateToWidth(otherStatuses.join(" "), width, theme.fg("dim", "...")));
					}
					return lines;
				},
			};
		});
	});
}
