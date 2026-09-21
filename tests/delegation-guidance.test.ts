/**
 * Tests for the pure delegation guidance module.
 *
 * Run with: node --test tests/*.test.ts
 * No dependencies: Node strips TypeScript types directly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
	buildToolRestrictions,
	generateDelegationRules,
	matchRoutingRule,
	mergeAgents,
	readAgentDir,
	ROUTING_RULES,
	type AgentMeta,
} from "../agent/extensions/lib/delegation-guidance.ts";
import { parseAgentFrontmatter } from "./frontmatter-stub.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AGENTS_DIR = join(ROOT, "agent", "extensions", "agents");

const agents = readAgentDir(AGENTS_DIR, parseAgentFrontmatter);
const block = generateDelegationRules(agents);
const tools = buildToolRestrictions();

test("reads every user agent definition", () => {
	assert.equal(agents.length, 5);
	assert.deepEqual(
		agents.map((a) => a.name).sort(),
		["planner", "researcher", "reviewer", "scout", "worker"],
	);
});

test("agent reader mirrors the pi-subagents acceptance rule", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-agents-"));
	try {
		writeFileSync(
			join(dir, "good.md"),
			"---\nname: good\ndescription: d\ntools: read\nmodel: $deep\nthinking: high\n---\nbody\n",
		);
		// Missing tools, model and thinking — pi-subagents would skip it too.
		writeFileSync(join(dir, "bad.md"), "---\nname: bad\ndescription: d\n---\nbody\n");
		writeFileSync(join(dir, "plain.md"), "no frontmatter here\n");

		assert.deepEqual(readAgentDir(dir, parseAgentFrontmatter).map((a) => a.name), ["good"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("user agents override built-ins by name", () => {
	const builtin: AgentMeta[] = [
		{ name: "scout", description: "builtin", tools: ["read"] },
		{ name: "worker", description: "builtin", tools: ["read"] },
	];
	const user: AgentMeta[] = [
		{ name: "scout", description: "user", tools: ["read", "ffgrep"] },
		{ name: "planner", description: "user only", tools: ["read"] },
	];

	const merged = mergeAgents(builtin, user);
	assert.deepEqual(merged.map((a) => a.name), ["scout", "worker", "planner"]);
	assert.equal(merged[0].description, "user");
	assert.deepEqual(merged[0].tools, ["read", "ffgrep"]);
});

test("guidance lists every loaded agent", () => {
	for (const agent of agents) {
		assert.ok(block.includes(`\`agent: ${agent.name}\``), `missing ${agent.name} in the table`);
	}
});

test("guidance never assigns shell work to scout", () => {
	// The prose may name a command to keep it out of scout's column; a table row
	// is where an assignment would live, so only rows are checked.
	const shellTokens = ["node -e", "python3", "npx tsx", "`bash`", "cat |"];
	for (const line of block.split("\n")) {
		if (!line.startsWith("|") || !line.includes("scout")) continue;
		for (const token of shellTokens) {
			assert.ok(!line.includes(token), `a table row routes shell work to scout: ${line}`);
		}
	}
});

test("guidance states the scout limitation", () => {
	assert.match(block, /Scout is read-only: it has no shell tool\./);
});

test("guidance states the reviewer handoff requirement", () => {
	assert.match(block, /Include the diff or the file list in the task/);
});

test("tool guidance ranks the search tools", () => {
	assert.match(tools, /Prefer them over `grep` \/ `find`/);
});

test("routing rules cover every dispatchable agent", () => {
	const covered = new Set(ROUTING_RULES.map((rule) => rule.agent));
	for (const name of ["scout", "researcher", "planner", "reviewer", "worker"]) {
		assert.ok(covered.has(name), `no routing rule for ${name}`);
	}
});

test("routing matches unknown-location phrasing", () => {
	assert.equal(matchRoutingRule("where is the retry logic defined"), "scout");
	assert.equal(matchRoutingRule("which files handle auth"), "scout");
});

test("routing matches implementation phrasing", () => {
	assert.equal(matchRoutingRule("implement retry with backoff"), "worker");
	assert.equal(matchRoutingRule("refactor the parser"), "worker");
});

test("specific intents win over broad ones", () => {
	assert.equal(matchRoutingRule("review the changes in src/"), "reviewer");
	assert.equal(matchRoutingRule("create a plan for the migration"), "planner");
});

test("scope limiters suppress the routing hint", () => {
	assert.equal(matchRoutingRule("fix this typo"), null);
	assert.equal(matchRoutingRule("quickly review this"), null);
	assert.equal(matchRoutingRule("rename the variable"), null);
});

test("unmatched prompts produce no hint", () => {
	assert.equal(matchRoutingRule("good morning"), null);
});

test("guidance is deterministic for a fixed agent set", () => {
	assert.equal(block, generateDelegationRules(agents));
	assert.equal(tools, buildToolRestrictions());
});

test("guidance degrades to empty when no agent is loadable", () => {
	assert.equal(generateDelegationRules([]), "");
});
