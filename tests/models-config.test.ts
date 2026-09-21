/**
 * Tests for this setup's provider config: no hook may write an invalid
 * `models.json`, and pi must start without a `models.json error`.
 *
 * Run with: node --test tests/*.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { probePiModels } from "./pi-models-probe.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_DIR = join(ROOT, "agent");
const MODELS_JSON = join(AGENT_DIR, "models.json");
const HOOKS_JSON = join(AGENT_DIR, "hooks.json");
const SYNC_SCRIPT = join(AGENT_DIR, "bin", "sync-deepseek-models.py");
const SYNC_STATE = join(AGENT_DIR, "var", "deepseek-sync.json");

/** Keys that make pi accept a provider block that lists no models. */
const ACCEPT_KEYS = ["baseUrl", "headers", "compat", "modelOverrides", "apiKey", "oauth", "authHeader"];

interface HookEntry {
	id?: string;
	command?: string | string[];
}

function readHooks(): HookEntry[] {
	const parsed = JSON.parse(readFileSync(HOOKS_JSON, "utf8")) as { hooks?: HookEntry[] };
	return parsed.hooks ?? [];
}

function hookCommand(hook: HookEntry): string {
	return Array.isArray(hook.command) ? hook.command.join(" ") : (hook.command ?? "");
}

test("no hook writes models.json", () => {
	for (const hook of readHooks()) {
		assert.ok(
			!hookCommand(hook).includes("models.json"),
			`hook '${hook.id ?? "(unnamed)"}' names models.json; pi rejects an empty provider block at startup`,
		);
	}
});

test("the deepseek model sync script and its state are gone", () => {
	assert.ok(
		!existsSync(SYNC_SCRIPT),
		"agent/bin/sync-deepseek-models.py exists; the writer that left an empty provider block must stay retired",
	);
	assert.ok(!existsSync(SYNC_STATE), "agent/var/deepseek-sync.json exists; retire the sync state with the script");
});

test("any models.json provider block is one pi accepts", (t) => {
	if (!existsSync(MODELS_JSON)) {
		t.skip("agent/models.json is absent; pi loads an empty provider config");
		return;
	}

	const parsed = JSON.parse(readFileSync(MODELS_JSON, "utf8")) as {
		providers?: Record<string, Record<string, unknown> | undefined>;
	};
	for (const [id, config] of Object.entries(parsed.providers ?? {})) {
		const models = config?.models;
		const hasModels = Array.isArray(models) && models.length > 0;
		const hasAcceptKey = ACCEPT_KEYS.some((key) => config?.[key] !== undefined);
		assert.ok(
			hasModels || hasAcceptKey,
			`provider '${id}' is empty; pi rejects it: must specify "baseUrl", "headers", "compat", "modelOverrides", or "models"`,
		);
	}
});

test("pi starts without a models.json error", (t) => {
	const output = probePiModels();
	if (output === undefined) {
		t.skip("pi is not on PATH; skipping the startup check");
		return;
	}

	const offenders = output
		.split("\n")
		.filter((line) => line.includes("models.json"))
		.join("\n");
	assert.ok(offenders === "", `pi reports a models.json problem:\n${offenders}`);
});
