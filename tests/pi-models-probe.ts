/**
 * Shared `pi --list-models` probe for the test suite.
 *
 * Returns the merged stdout and stderr when pi answers with exit code 0, or
 * `undefined` when pi is missing or exits non-zero — callers then skip their
 * model-listing check instead of failing.
 */
import { spawnSync } from "node:child_process";

const TIMEOUT_MS = 60_000;

export function probePiModels(): string | undefined {
	const probe = spawnSync("pi", ["--list-models"], { encoding: "utf8", timeout: TIMEOUT_MS });
	if (probe.error || probe.status !== 0) return undefined;
	return `${probe.stdout ?? ""}${probe.stderr ?? ""}`;
}
