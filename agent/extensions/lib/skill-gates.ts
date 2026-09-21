/**
 * Repository gates for the skill-hints extension.
 *
 * A prompt pattern alone can be right about the intent and wrong about the
 * moment: "commit the changes" against a clean worktree needs no commit skill.
 * These gates read repository state instead of guessing, following Cursor and
 * Cline, which gate on file context rather than prompt semantics.
 *
 * The command runner is injected, so `tests/skill-hints.test.ts` covers every
 * branch without touching git.
 */

export type GateKind = "none" | "dirty-worktree" | "branch-ahead";

/** Which opted-in skill carries which gate. */
export const SKILL_GATES: Record<string, GateKind> = {
	"git-commit": "dirty-worktree",
	"create-pr": "branch-ahead",
	init: "none",
	"inline-review": "none",
};

export interface CommandResult {
	status: number | null;
	stdout: string;
	stderr: string;
}

export type CommandRunner = (args: string[], cwd: string, timeoutMs: number) => CommandResult;

export interface GateOutcome {
	pass: boolean;
	reason: string;
}

/** A gate that cannot answer must not guess. */
const ERROR_OUTCOME: GateOutcome = { pass: false, reason: "gate-error" };

function run(args: string[], cwd: string, runCommand: CommandRunner, timeoutMs: number): string | undefined {
	const result = runCommand(["git", ...args], cwd, timeoutMs);
	if (result.status !== 0) return undefined;
	return result.stdout.trim();
}

/**
 * Resolve the default branch. The remote head is authoritative; `main` and
 * `master` are the fallbacks.
 */
function defaultBranch(cwd: string, runCommand: CommandRunner, timeoutMs: number): string | undefined {
	const remoteHead = run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], cwd, runCommand, timeoutMs);
	if (remoteHead) return remoteHead.replace(/^origin\//, "");

	for (const candidate of ["main", "master"]) {
		const verified = run(["rev-parse", "--verify", "--quiet", candidate], cwd, runCommand, timeoutMs);
		if (verified) return candidate;
	}
	return undefined;
}

export function evaluateGate(kind: GateKind, cwd: string, runCommand: CommandRunner, timeoutMs = 400): GateOutcome {
	if (kind === "none") return { pass: true, reason: "no-gate" };

	try {
		if (kind === "dirty-worktree") {
			const status = run(["status", "--porcelain"], cwd, runCommand, timeoutMs);
			if (status === undefined) return ERROR_OUTCOME;
			return status === "" ? { pass: false, reason: "clean-worktree" } : { pass: true, reason: "dirty-worktree" };
		}

		const base = defaultBranch(cwd, runCommand, timeoutMs);
		if (!base) return ERROR_OUTCOME;

		const branch = run(["rev-parse", "--abbrev-ref", "HEAD"], cwd, runCommand, timeoutMs);
		if (branch === undefined) return ERROR_OUTCOME;
		if (branch === base) return { pass: false, reason: "default-branch" };

		const count = run(["rev-list", "--count", `${base}..HEAD`], cwd, runCommand, timeoutMs);
		if (count === undefined) return ERROR_OUTCOME;
		const ahead = Number.parseInt(count, 10);
		if (!Number.isFinite(ahead)) return ERROR_OUTCOME;
		return ahead > 0 ? { pass: true, reason: "branch-ahead" } : { pass: false, reason: "no-commits-ahead" };
	} catch {
		return ERROR_OUTCOME;
	}
}
