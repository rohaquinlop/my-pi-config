/**
 * Tests for the pure pi-hooks output shaping module.
 *
 * The collapsed message rendering depends on these numbers: the summary line
 * tells the user how much output a hook produced, and the cap decides what
 * reaches the model. Both must agree with the delivered content.
 *
 * Run with: node --test tests/*.test.ts
 * No dependencies: Node strips TypeScript types directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
	buildHookOutput,
	countLines,
	summarizeBlocks,
	type HookOutputChunk,
} from "../agent/extensions/lib/hook-output.ts";

function chunk(label: string, text: string, header?: string): HookOutputChunk {
	return header === undefined ? { label, text } : { label, text, header };
}

test("countLines ignores blank-only output", () => {
	assert.equal(countLines(""), 0);
	assert.equal(countLines("   \n\t\n"), 0);
	assert.equal(countLines("one"), 1);
	assert.equal(countLines("one\n"), 1);
	assert.equal(countLines("one\ntwo"), 2);
});

test("joins chunks oldest first with a blank line", () => {
	const { content, blocks, dropped, clipped } = buildHookOutput(
		[chunk("eslint", "first", "[postToolUse eslint]"), chunk("tsc", "second", "[postToolUse tsc]")],
		1000,
	);

	assert.equal(content, "[postToolUse eslint]\nfirst\n\n[postToolUse tsc]\nsecond");
	assert.deepEqual(dropped, 0);
	assert.equal(clipped, false);
	assert.deepEqual(blocks, [
		{ label: "eslint", lines: 1, chars: 5 },
		{ label: "tsc", lines: 1, chars: 6 },
	]);
});

test("summarizes the hook stdout, not the delivered header", () => {
	const { blocks } = buildHookOutput([chunk("eslint", "a\nb\nc", "[postToolUse eslint]")], 1000);
	assert.deepEqual(blocks, [{ label: "eslint", lines: 3, chars: 5 }]);
});

test("drops the oldest chunks once the cap is reached", () => {
	const chunks = [chunk("old", "x".repeat(40)), chunk("mid", "y".repeat(40)), chunk("new", "z".repeat(40))];
	const { content, blocks, dropped, clipped } = buildHookOutput(chunks, 90);

	// Newest two fit (40 + 2 + 40 = 82), the oldest does not.
	assert.equal(dropped, 1);
	assert.equal(clipped, false);
	assert.deepEqual(
		blocks.map((block) => block.label),
		["mid", "new"],
	);
	assert.ok(content.startsWith("y"));
	assert.ok(content.endsWith("z".repeat(40)));
});

test("clips the newest chunk when it alone exceeds the cap", () => {
	const { content, blocks, dropped, clipped } = buildHookOutput(
		[chunk("old", "x".repeat(50)), chunk("new", "y".repeat(500))],
		100,
	);

	assert.equal(clipped, true);
	assert.equal(dropped, 1);
	assert.equal(content.length, 100);
	assert.equal(content, "y".repeat(100));
	// The summary reports the hook's true size; `clipped` flags the truncation.
	assert.deepEqual(blocks, [{ label: "new", lines: 1, chars: 500 }]);
});

test("an uncapped build keeps every chunk", () => {
	const chunks = [chunk("a", "x".repeat(1000)), chunk("b", "y".repeat(1000))];
	const { content, blocks, dropped, clipped } = buildHookOutput(chunks, Number.POSITIVE_INFINITY);

	assert.equal(dropped, 0);
	assert.equal(clipped, false);
	assert.equal(blocks.length, 2);
	assert.ok(content.includes("x".repeat(1000)));
	assert.ok(content.includes("y".repeat(1000)));
});

test("summarizeBlocks renders labels, sizes and dropped count", () => {
	assert.equal(summarizeBlocks([], 0), "no output");
	assert.equal(summarizeBlocks([{ label: "eslint", lines: 1, chars: 12 }], 0), "eslint (1 line)");
	assert.equal(
		summarizeBlocks(
			[
				{ label: "eslint", lines: 42, chars: 900 },
				{ label: "tsc", lines: 12, chars: 300 },
			],
			0,
		),
		"eslint (42 lines), tsc (12 lines)",
	);
	assert.equal(summarizeBlocks([{ label: "eslint", lines: 42, chars: 900 }], 3), "eslint (42 lines) · 3 dropped");
});
