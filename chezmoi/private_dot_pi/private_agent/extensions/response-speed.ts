// Shows the latest assistant response's generation speed in the footer status line.
// The speed is output tokens per second between the first streamed token and message end.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "response-speed";

export const computeTokensPerSecond = (
	outputTokens: number,
	firstTokenAt: number,
	endedAt: number,
): number | undefined => {
	if (!Number.isFinite(outputTokens) || outputTokens <= 0) return undefined;
	const elapsedMs = endedAt - firstTokenAt;
	if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return undefined;
	return outputTokens / (elapsedMs / 1000);
};

export const formatSpeed = (tokensPerSecond: number): string => {
	const rounded = tokensPerSecond >= 100 ? Math.round(tokensPerSecond) : tokensPerSecond.toFixed(1);
	return `⚡ ${rounded} tok/s`;
};

export const __responseSpeedInternals = { computeTokensPerSecond, formatSpeed };

export default function responseSpeedExtension(pi: ExtensionAPI) {
	// Timestamps for the assistant message currently streaming
	let streamStartedAt: number | null = null;
	let firstTokenAt: number | null = null;

	const reset = () => {
		streamStartedAt = null;
		firstTokenAt = null;
	};

	pi.on("session_start", async (_event, ctx) => {
		reset();
		ctx.ui.setStatus(STATUS_KEY, undefined);
	});

	pi.on("message_start", async (event) => {
		if (event.message.role !== "assistant") return;
		streamStartedAt = performance.now();
		firstTokenAt = null;
	});

	pi.on("message_update", async (event) => {
		if (event.message.role !== "assistant") return;
		if (firstTokenAt !== null) return;
		firstTokenAt = performance.now();
	});

	pi.on("message_end", async (event, ctx) => {
		if (event.message.role !== "assistant") return;
		const endedAt = performance.now();
		// Providers that answer without streaming have no message_update events
		const startedAt = firstTokenAt ?? streamStartedAt;
		reset();
		const speed =
			startedAt === null ? undefined : computeTokensPerSecond(event.message.usage.output, startedAt, endedAt);
		if (speed !== undefined) {
			ctx.ui.setStatus(STATUS_KEY, formatSpeed(speed));
		}
	});
}
