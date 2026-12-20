import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_KEY = "tokens-per-second";
const LIVE_UPDATE_INTERVAL_MS = 250;
const CHARS_PER_TOKEN = 4;

function formatSpeed(tps: number): string {
	if (!Number.isFinite(tps) || tps <= 0) return "—";
	if (tps >= 100) return tps.toFixed(0);
	return tps.toFixed(1);
}

function formatStatus(text: string): string {
	return `↓ ${text}`;
}

function showLastMessageSpeed(ctx: ExtensionContext): void {
	const branch = ctx.sessionManager.getBranch();
	for (let i = branch.length - 1; i >= 0; i--) {
		const entry = branch[i];
		if (entry?.type !== "message" || entry.message.role !== "assistant") continue;

		const message = entry.message as AssistantMessage;
		const outputTokens = message.usage?.output ?? 0;
		const durationMs = message.durationMs;
		if (outputTokens > 0 && durationMs && durationMs > 0) {
			const tps = outputTokens / (durationMs / 1000);
			ctx.ui.setStatus(
				STATUS_KEY,
				ctx.ui.theme.fg("dim", formatStatus(`${formatSpeed(tps)} tok/s · ${outputTokens} tok`)),
			);
		} else {
			ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("dim", formatStatus("— tok/s")));
		}
		return;
	}
	ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("dim", formatStatus("— tok/s")));
}

export default function (pi: ExtensionAPI) {
	let startPerf: number | null = null;
	let firstDeltaPerf: number | null = null;
	let streamedChars = 0;
	let lastLiveUpdate = 0;

	function resetStreamState(): void {
		startPerf = null;
		firstDeltaPerf = null;
		streamedChars = 0;
		lastLiveUpdate = 0;
	}

	pi.on("session_start", async (_event, ctx) => {
		resetStreamState();
		showLastMessageSpeed(ctx);
	});

	pi.on("message_start", async (event, ctx) => {
		if (event.message.role !== "assistant") return;
		resetStreamState();
		startPerf = performance.now();
		ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("dim", formatStatus("… tok/s")));
	});

	pi.on("message_update", async (event, ctx) => {
		if (event.message.role !== "assistant") return;

		const streamEvent = event.assistantMessageEvent;
		if (
			streamEvent.type !== "text_delta" &&
			streamEvent.type !== "thinking_delta" &&
			streamEvent.type !== "toolcall_delta"
		) {
			return;
		}

		const now = performance.now();
		if (firstDeltaPerf === null) firstDeltaPerf = now;
		streamedChars += streamEvent.delta.length;

		if (now - lastLiveUpdate < LIVE_UPDATE_INTERVAL_MS) return;
		lastLiveUpdate = now;

		const seconds = (now - firstDeltaPerf) / 1000;
		const estimatedTokens = streamedChars / CHARS_PER_TOKEN;
		const tps = seconds > 0 ? estimatedTokens / seconds : 0;
		ctx.ui.setStatus(
			STATUS_KEY,
			ctx.ui.theme.fg(
				"dim",
				formatStatus(`~${formatSpeed(tps)} tok/s · ~${Math.round(estimatedTokens)} tok`),
			),
		);
	});

	pi.on("message_end", async (event, ctx) => {
		if (event.message.role !== "assistant") return;

		const message = event.message as AssistantMessage;
		const outputTokens = message.usage?.output ?? 0;
		let durationMs = message.durationMs;

		// Prefer decode speed (excluding time to first token) when we observed
		// the first streamed delta and the measured duration is usable.
		if (durationMs && firstDeltaPerf !== null && startPerf !== null) {
			const timeToFirstTokenMs = firstDeltaPerf - startPerf;
			const decodeMs = durationMs - timeToFirstTokenMs;
			if (decodeMs > 50) durationMs = decodeMs;
		}

		if (outputTokens > 0 && durationMs && durationMs > 0) {
			const tps = outputTokens / (durationMs / 1000);
			ctx.ui.setStatus(
				STATUS_KEY,
				ctx.ui.theme.fg("dim", formatStatus(`${formatSpeed(tps)} tok/s · ${outputTokens} tok`)),
			);
		} else {
			ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg("dim", formatStatus("— tok/s")));
		}

		resetStreamState();
	});
}
