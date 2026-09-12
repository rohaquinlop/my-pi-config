/**
 * Tests for repository-level agent setup: agent files, prompt ownership, and
 * model tiers.
 *
 * Run with: node --test tests/
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseAgentFrontmatter } from "./frontmatter-stub.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AGENTS_DIR = join(ROOT, "agent", "extensions", "agents");

test("no subagent file references a skill", () => {
	for (const file of readdirSync(AGENTS_DIR)) {
		if (!file.endsWith(".md")) continue;
		const body = readFileSync(join(AGENTS_DIR, file), "utf8");
		assert.ok(!/skill/i.test(body), `${file} references a skill, but subagents run with --no-skills`);
	}
});

test("every agent file keeps its required frontmatter", () => {
	for (const file of readdirSync(AGENTS_DIR)) {
		if (!file.endsWith(".md")) continue;
		const { frontmatter } = parseAgentFrontmatter(readFileSync(join(AGENTS_DIR, file), "utf8"));
		for (const key of ["name", "description", "tools", "model", "thinking"]) {
			assert.ok(frontmatter[key], `${file} is missing the '${key}' field`);
		}
	}
});

test("APPEND_SYSTEM.md holds the execution contract only", () => {
	const body = readFileSync(join(ROOT, "agent", "APPEND_SYSTEM.md"), "utf8");

	assert.ok(!/Simplified Technical English/i.test(body), "response style belongs to pi-be-terse");
	assert.ok(!/^## Reply style/m.test(body), "the reply-style section belongs to pi-be-terse");
	assert.match(body, /`DONE`/);
	assert.match(body, /`BLOCKED`/);
	assert.match(body, /`FAILED`/);
});

test("AGENTS.md holds conventions only", () => {
	const body = readFileSync(join(ROOT, "agent", "AGENTS.md"), "utf8");

	for (const moved of ["## Agent Precedence", "### Model selection", "## Chaining Agents", "## Extension Tools"]) {
		assert.ok(!body.includes(moved), `AGENTS.md still contains '${moved}'`);
	}
	assert.ok(body.includes("Available Skills"), "AGENTS.md keeps the skills table");
});

test("README owns the wiring facts", () => {
	const body = readFileSync(join(ROOT, "README.md"), "utf8");

	for (const fact of ["#### Model tiers", "#### Chaining agents", "Extension-provided tools", "npm ci"]) {
		assert.ok(body.includes(fact), `README is missing '${fact}'`);
	}
});

test("the fast tier names a listed model", (t) => {
	const raw = readFileSync(join(ROOT, "agent", "pi-subagents.config.json"), "utf8");
	const config = JSON.parse(raw) as { modelTiers?: Record<string, string> };
	const fast = config.modelTiers?.fast;
	assert.equal(typeof fast, "string", "modelTiers.fast is missing");
	assert.match(fast!, /^[^/]+\/.+$/, "a tier must be written provider/id");

	const probe = spawnSync("pi", ["--list-models"], { encoding: "utf8", timeout: 60_000 });
	if (probe.error || probe.status !== 0) {
		t.skip("pi is not on PATH; skipping the model-listing check");
		return;
	}

	const modelId = fast!.split("/").slice(1).join("/");
	assert.ok(
		(probe.stdout ?? "").includes(modelId),
		`${fast} is not listed by pi --list-models`,
	);
});
