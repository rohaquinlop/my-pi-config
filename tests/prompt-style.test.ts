/**
 * Tests for repository-level prompt ownership.
 *
 * Run with: node --test tests/*.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("no prompt file duplicates the response style", () => {
	// pi-be-terse owns the reply rules. A second copy here would be a second
	// thing to keep in sync, and the two copies would drift.
	for (const file of ["APPEND_SYSTEM.md", "AGENTS.md"]) {
		const body = readFileSync(join(ROOT, "agent", file), "utf8");
		assert.ok(!/Simplified Technical English/i.test(body), `${file} restates the pi-be-terse style`);
		assert.ok(!/^## Reply style/m.test(body), `${file} restates the reply-style section`);
	}
});
