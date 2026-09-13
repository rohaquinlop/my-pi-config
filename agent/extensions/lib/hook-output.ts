/**
 * Pure output shaping for the pi-hooks extension.
 *
 * pi-hooks delivers hook stdout to the model as a custom message and renders
 * it collapsed in the TUI. This module owns both halves of that contract:
 * the delivered text (with its per-hook header, capped so a noisy hook cannot
 * flood the context window) and the per-hook size summary the collapsed view
 * shows.
 *
 * Kept free of `@earendil-works/*` imports so the unit tests can load it with
 * plain Node type stripping (`node --test tests/`).
 */

/** One hook's captured stdout, ready to be delivered. */
export interface HookOutputChunk {
	/** Hook id or command name, shown in the summary. */
	label: string;
	/** Raw hook stdout (already trimmed). Summarized in the collapsed view. */
	text: string;
	/** Header line prepended to the text in the delivered content, or "". */
	header?: string;
}

/** Per-hook size summary of the output carried by a pi-hooks message. */
export interface HookOutputBlock {
	/** Hook id or command name. */
	label: string;
	/** Lines in the hook's own stdout. */
	lines: number;
	/** Characters in the hook's own stdout. */
	chars: number;
}

export interface HookOutput {
	/** Delivered text: headers plus stdout, blocks joined by a blank line, oldest first. */
	content: string;
	/** One summary per delivered chunk, in the same order as `content`. */
	blocks: HookOutputBlock[];
	/** Chunks dropped because the cap was reached. */
	dropped: number;
	/** True when the newest chunk alone exceeded the cap and was clipped. */
	clipped: boolean;
}

export function countLines(text: string): number {
	const trimmed = text.trim();
	return trimmed === "" ? 0 : trimmed.split("\n").length;
}

function summarize(chunk: HookOutputChunk): HookOutputBlock {
	return { label: chunk.label, lines: countLines(chunk.text), chars: chunk.text.trim().length };
}

function delivered(chunk: HookOutputChunk): string {
	return chunk.header ? `${chunk.header}\n${chunk.text}` : chunk.text;
}

/**
 * Build the delivered content and its summary. The cap keeps the newest
 * chunks and drops the oldest; a single chunk larger than the cap is clipped
 * to fit. The summary always counts the hook's own stdout, so a clipped chunk
 * reports its true size and is flagged via `clipped`.
 */
export function buildHookOutput(chunks: HookOutputChunk[], maxChars: number): HookOutput {
	let content = "";
	let clipped = false;
	const blocks: HookOutputBlock[] = [];
	for (let index = chunks.length - 1; index >= 0; index--) {
		const chunk = chunks[index]!;
		const text = delivered(chunk);
		if (content.length + text.length + 1 > maxChars) {
			// The newest chunk alone exceeds the cap: truncate it.
			if (content === "") {
				content = text.slice(0, maxChars);
				blocks.unshift(summarize(chunk));
				clipped = true;
			}
			break;
		}
		content = content ? `${text}\n\n${content}` : text;
		blocks.unshift(summarize(chunk));
	}
	return { content, blocks, dropped: chunks.length - blocks.length, clipped };
}

/** `eslint (42 lines), tsc (12 lines)` — the collapsed-message payload. */
export function summarizeBlocks(blocks: HookOutputBlock[], dropped: number): string {
	if (blocks.length === 0) return "no output";
	const labels = blocks.map((block) => `${block.label} (${block.lines} ${block.lines === 1 ? "line" : "lines"})`);
	const summary = labels.join(", ");
	return dropped > 0 ? `${summary} · ${dropped} dropped` : summary;
}
