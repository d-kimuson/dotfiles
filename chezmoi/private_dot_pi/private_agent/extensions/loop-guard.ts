// Aborts a response whose streamed text or thinking degenerates into a
// repeating pattern (e.g. "< < < < ..." or one sentence repeated hundreds of
// times). DeepSeek models on Fireworks occasionally fall into this loop; the
// guard stops the run before it burns the whole output budget.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "loop-guard";

/** Only the tail is inspected, so the check costs the same on a long reply. */
const WINDOW = 4000;
/** A repetition must cover at least this many characters to count as runaway. */
const MIN_SPAN = 800;
/** ...and repeat at least this many times. */
const MIN_REPEATS = 12;
const MAX_PERIOD = 400;

export type Repetition = { readonly period: number; readonly span: number; readonly repeats: number };

/**
 * Finds a periodic tail: the smallest `period` (1..MAX_PERIOD) whose pattern
 * repeats to the end of `text` for at least MIN_REPEATS repetitions and
 * MIN_SPAN characters. Undefined when the tail is not periodic enough.
 */
export const findRunawayRepetition = (text: string): Repetition | undefined => {
	const tail = text.length > WINDOW ? text.slice(-WINDOW) : text;
	if (tail.length < MIN_SPAN) return undefined;
	const maxPeriod = Math.min(MAX_PERIOD, Math.floor(tail.length / MIN_REPEATS));
	for (let period = 1; period <= maxPeriod; period += 1) {
		let matched = 0;
		for (let i = tail.length - 1; i >= period; i -= 1) {
			if (tail[i] !== tail[i - period]) break;
			matched += 1;
		}
		const span = matched + period;
		const repeats = Math.floor(span / period);
		if (repeats >= MIN_REPEATS && span >= MIN_SPAN) return { period, span, repeats };
	}
	return undefined;
};

export const __loopGuardInternals = { findRunawayRepetition };

export default function loopGuardExtension(pi: ExtensionAPI) {
	let aborted = false;

	const reset = () => {
		aborted = false;
	};

	const abortOnLoop = (ctx: ExtensionContext, text: string, kind: "text" | "thinking"): boolean => {
		if (aborted) return true;
		const repetition = findRunawayRepetition(text);
		if (repetition === undefined) return false;
		aborted = true;
		const detail = `${kind} repeats every ${repetition.period} chars (${repetition.repeats}x)`;
		ctx.ui.setStatus(STATUS_KEY, `loop detected: ${detail}`);
		ctx.ui.notify(`Stopped a repeating response: ${detail}.`, "warning");
		ctx.abort();
		return true;
	};

	pi.on("session_start", async (_event, ctx) => {
		reset();
		ctx.ui.setStatus(STATUS_KEY, undefined);
	});

	pi.on("message_start", async (event) => {
		if (event.message.role === "assistant") reset();
	});

	pi.on("message_update", async (event, ctx) => {
		const assistantEvent = event.assistantMessageEvent;
		if (assistantEvent.type !== "text_delta" && assistantEvent.type !== "thinking_delta") return;
		const block = assistantEvent.partial?.content?.[assistantEvent.contentIndex];
		if (block === undefined) return;
		if (block.type === "thinking") {
			abortOnLoop(ctx, block.thinking, "thinking");
		} else if (block.type === "text") {
			abortOnLoop(ctx, block.text, "text");
		}
	});
}
