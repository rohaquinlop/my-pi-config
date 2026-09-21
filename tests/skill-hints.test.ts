/**
 * Tests for the skill-hints matcher, its gates, and the labeled evaluation.
 *
 * The evaluation reads the real `SKILL.md` files, so a description that loses
 * its trigger clause fails here. Everything else runs on fakes: no pi package,
 * no shell, no filesystem.
 *
 * Run with: node --test tests/*.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
	buildHintText,
	compileClause,
	matchSkills,
	OPT_IN_SKILLS,
	parseTriggerClause,
	renderHintsMarkdown,
	scopeLimited,
	summarizeHintNames,
	toHintDetails,
	type SkillSource,
} from "../agent/extensions/lib/skill-hints.ts";
import { evaluateGate, SKILL_GATES, type CommandRunner } from "../agent/extensions/lib/skill-gates.ts";
import {
	createSkillHintsRunner,
	parseLogTail,
	renderDecisionsMarkdown,
	summarizeDecisions,
	type Decision,
} from "../agent/extensions/lib/skill-hints-runner.ts";
import { parseAgentFrontmatter } from "./frontmatter-stub.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILLS_DIR = join(ROOT, "agent", "skills");

/** The four skills this change opts in. */
function realSources(): SkillSource[] {
	return OPT_IN_SKILLS.map((name) => {
		const raw = readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8");
		const { frontmatter } = parseAgentFrontmatter(raw);
		return {
			name,
			description: frontmatter.description ?? "",
			filePath: join(SKILLS_DIR, name, "SKILL.md"),
			disableModelInvocation: frontmatter["disable-model-invocation"] === "true",
		};
	});
}

/** Reports a dirty worktree and a branch ahead, so both gates pass. */
const passingCommand: CommandRunner = (args) => {
	const cmd = args.join(" ");
	if (cmd.includes("status --porcelain")) return { status: 0, stdout: " M file.ts\n", stderr: "" };
	if (cmd.includes("rev-parse --abbrev-ref")) return { status: 0, stdout: "feature/x\n", stderr: "" };
	if (cmd.includes("symbolic-ref")) return { status: 0, stdout: "origin/main\n", stderr: "" };
	if (cmd.includes("rev-list --count")) return { status: 0, stdout: "3\n", stderr: "" };
	return { status: 1, stdout: "", stderr: "unexpected" };
};

function runnerWith(command: CommandRunner = passingCommand) {
	const decisions: Decision[] = [];
	const runner = createSkillHintsRunner({
		runCommand: command,
		log: (entry) => decisions.push(entry),
		now: () => 1_700_000_000_000,
	});
	return { runner, decisions };
}

// ---------------------------------------------------------------------------
// Labeled evaluation: 12 prompts that must fire, 12 near-misses that must not.
// Drawn from the recorded session corpus, near-misses share the vocabulary.
// ---------------------------------------------------------------------------

const SHOULD_TRIGGER: Array<[string, string]> = [
	["commit and push the changes at pi-be-terse", "git-commit"],
	["commit the changes", "git-commit"],
	["yes, commit the changes, I verified it", "git-commit"],
	["that's great, now create a new branch, then commit the changes and create a PR", "create-pr"],
	["create a PR for this work", "create-pr"],
	["open a pull request against main", "create-pr"],
	["did you update @AGENTS.md ?", "init"],
	["update AGENTS.md and README.md if needed", "init"],
	["generate an AGENTS.md for this project", "init"],
	["add inline review comments to the PR", "inline-review"],
	["review this PR: https://github.com/rohaquinlop/complexipy/pull/236", "inline-review"],
	["re-request changes on the PR after the fix", "inline-review"],
];

const SHOULD_STAY_SILENT: string[] = [
	"show my last commit",
	"show my last commit and the changes in it",
	"what did I commit last week",
	"read the git log and tell me what changed",
	"commit history for the release notes",
	"just commit this one line",
	"create a branch for this",
	"the code review comments look fine",
	"review this file for bugs",
	"commit to the plan",
	"explain what the PR template does",
	"read AGENTS.md and tell me what it says",
	"does the changelog need updating",
	"good morning",
];

test("eval: every should-trigger prompt fires the named skill", () => {
	const sources = realSources();
	for (const [prompt, expected] of SHOULD_TRIGGER) {
		const { runner } = runnerWith();
		runner.onInput(prompt);
		const { hints } = runner.decide(sources, "/repo");
		assert.ok(
			hints.some((hint) => hint.name === expected),
			`"${prompt}" should hint ${expected}, got [${hints.map((h) => h.name).join(", ")}]`,
		);
	}
});

test("eval: every near-miss stays silent", () => {
	const sources = realSources();
	for (const prompt of SHOULD_STAY_SILENT) {
		const { runner } = runnerWith();
		runner.onInput(prompt);
		const { hints } = runner.decide(sources, "/repo");
		assert.deepEqual(
			hints.map((hint) => hint.name),
			[],
			`"${prompt}" must not hint anything`,
		);
	}
});

test("eval: every opted-in skill declares a strong trigger phrase", () => {
	for (const name of OPT_IN_SKILLS) {
		const raw = readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8");
		const { frontmatter } = parseAgentFrontmatter(raw);
		const clause = compileClause(frontmatter.description ?? "");
		assert.ok(clause.patterns.length > 0, `${name} has no trigger phrases`);
		assert.ok(
			clause.patterns.some((pattern) => pattern.strong),
			`${name} has no strong phrase, so a single match cannot fire it`,
		);
	}
});

// ---------------------------------------------------------------------------
// Clause parsing and compilation
// ---------------------------------------------------------------------------

test("parses quoted phrases after the clause marker", () => {
	const clause = parseTriggerClause(
		'Do a thing. Invoke when the user says: "commit the changes", "stage this". Do not use for: "show my last commit".',
	);
	assert.deepEqual(clause.phrases, ["commit the changes", "stage this"]);
	assert.deepEqual(clause.vetoes, ["show my last commit"]);
});

test("strips the lead-in phrasing", () => {
	const clause = parseTriggerClause("Invoke when the user asks to create a PR, open a pull request.");
	assert.deepEqual(clause.phrases, ["create a PR", "open a pull request"]);
});

test("a description without a clause yields nothing", () => {
	const clause = parseTriggerClause("Helps with PDFs.");
	assert.deepEqual(clause, { phrases: [], vetoes: [] });
});

test("ignores text after the veto list", () => {
	const clause = parseTriggerClause('Invoke when "commit". Do not use for: "log". Extra trailing prose, with words.');
	assert.deepEqual(clause.vetoes, ["log"]);
});

test("a phrase tolerates inserted words", () => {
	const clause = compileClause('Invoke when "commit changes".');
	const pattern = clause.patterns[0].regex;
	assert.ok(pattern.test("commit the changes"));
	assert.ok(pattern.test("commit my changes"));
	assert.ok(!pattern.test("committed yesterday"));
});

test("tiers by content words and by artifact shape", () => {
	const clause = compileClause('Invoke when "commit changes", "stage", "AGENTS.md", "a b c d e f g".');
	const byPhrase = new Map(clause.patterns.map((pattern) => [pattern.phrase, pattern.strong]));
	assert.equal(byPhrase.get("commit changes"), true, "two content words are strong");
	assert.equal(byPhrase.get("stage"), false, "a bare word is weak");
	assert.equal(byPhrase.get("AGENTS.md"), true, "an artifact token is strong");
	assert.equal(byPhrase.has("a b c d e f g"), false, "over-long fragments are dropped");
});

test("a veto cancels the skill", () => {
	const sources: SkillSource[] = [
		{
			name: "git-commit",
			filePath: "/skills/git-commit/SKILL.md",
			description: 'Invoke when "commit the changes". Do not use for: "show my last commit".',
		},
	];
	assert.equal(matchSkills("show my last commit", sources).matches.length, 0);
	assert.equal(matchSkills("commit the changes", sources).matches.length, 1);
});

test("a weak phrase needs a second hit", () => {
	const sources: SkillSource[] = [
		{ name: "git-commit", filePath: "/s", description: 'Invoke when "stage", "split".' },
	];
	assert.equal(matchSkills("stage the file", sources).matches.length, 0);
	assert.equal(matchSkills("stage and split this", sources).matches.length, 1);
});

test("strong matches rank above weak ones", () => {
	// git-commit matches on two weak phrases; create-pr matches on one strong one.
	const sources: SkillSource[] = [
		{ name: "git-commit", filePath: "/g", description: 'Invoke when "stage", "split".' },
		{ name: "create-pr", filePath: "/c", description: 'Invoke when "create a PR".' },
	];
	const { matches } = matchSkills("stage and split this, then create a PR", sources);
	assert.deepEqual(
		matches.map((match) => `${match.name}:${match.tier}`),
		["create-pr:strong", "git-commit:weak"],
	);
});

test("skips a skill hidden from the model and a non-opted-in skill", () => {
	const sources: SkillSource[] = [
		{ name: "git-commit", filePath: "/s", description: 'Invoke when "commit the changes".', disableModelInvocation: true },
		{ name: "hallmark", filePath: "/h", description: 'Invoke when "redesign the page".' },
	];
	assert.equal(matchSkills("commit the changes and redesign the page", sources).matches.length, 0);
});

test("the injected hint is advisory and names the path", () => {
	const text = buildHintText({ name: "git-commit", filePath: "/skills/git-commit/SKILL.md", phrase: "commit changes", tier: "strong" });
	assert.match(text, /git-commit/);
	assert.match(text, /\/skills\/git-commit\/SKILL\.md/);
	assert.match(text, /may apply/);
	assert.match(text, /ignore this line/);
});

test("the box details carry the name, the path, the phrase, and the tier", () => {
	const details = toHintDetails([
		{ name: "git-commit", filePath: "/skills/git-commit/SKILL.md", phrase: "commit the changes", tier: "strong" },
	]);
	assert.deepEqual(details, [
		{ name: "git-commit", filePath: "/skills/git-commit/SKILL.md", phrase: "commit the changes", tier: "strong" },
	]);
	assert.equal(summarizeHintNames(details), "git-commit");
	assert.match(renderHintsMarkdown(details), /\*\*git-commit\*\*/);
	assert.match(renderHintsMarkdown(details), /\/skills\/git-commit\/SKILL\.md/);
	assert.match(renderHintsMarkdown(details), /"commit the changes" \(strong\)/);
});

test("the collapsed header names every hint", () => {
	const details = toHintDetails([
		{ name: "git-commit", filePath: "/a", phrase: "x", tier: "strong" },
		{ name: "init", filePath: "/b", phrase: "y", tier: "strong" },
	]);
	assert.equal(summarizeHintNames(details), "git-commit, init");
	// The expanded body carries one block per hint.
	assert.ok(renderHintsMarkdown(details).includes("**init**"));
	assert.equal(renderHintsMarkdown(details).split("Matched phrase:").length - 1, 2);
});

test("scope limiters are shared with the routing rules", () => {
	assert.equal(scopeLimited("just commit this one line"), true);
	assert.equal(scopeLimited("commit the changes"), false);
});

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

test("gate: a dirty worktree passes", () => {
	assert.equal(evaluateGate("dirty-worktree", "/repo", passingCommand).pass, true);
});

test("gate: a clean worktree blocks", () => {
	const clean: CommandRunner = () => ({ status: 0, stdout: "", stderr: "" });
	const outcome = evaluateGate("dirty-worktree", "/repo", clean);
	assert.equal(outcome.pass, false);
	assert.equal(outcome.reason, "clean-worktree");
});

test("gate: the default branch blocks", () => {
	const onMain: CommandRunner = (args) => {
		const cmd = args.join(" ");
		if (cmd.includes("symbolic-ref")) return { status: 0, stdout: "origin/main\n", stderr: "" };
		if (cmd.includes("rev-parse --abbrev-ref")) return { status: 0, stdout: "main\n", stderr: "" };
		return { status: 1, stdout: "", stderr: "" };
	};
	const outcome = evaluateGate("branch-ahead", "/repo", onMain);
	assert.equal(outcome.pass, false);
	assert.equal(outcome.reason, "default-branch");
});

test("gate: a branch with no extra commits blocks", () => {
	const even: CommandRunner = (args) => {
		const cmd = args.join(" ");
		if (cmd.includes("symbolic-ref")) return { status: 0, stdout: "origin/main\n", stderr: "" };
		if (cmd.includes("rev-parse --abbrev-ref")) return { status: 0, stdout: "feature/x\n", stderr: "" };
		if (cmd.includes("rev-list --count")) return { status: 0, stdout: "0\n", stderr: "" };
		return { status: 1, stdout: "", stderr: "" };
	};
	const outcome = evaluateGate("branch-ahead", "/repo", even);
	assert.equal(outcome.pass, false);
	assert.equal(outcome.reason, "no-commits-ahead");
});

test("gate: a failing command blocks and reports the error", () => {
	const broken: CommandRunner = () => ({ status: 1, stdout: "", stderr: "boom" });
	assert.equal(evaluateGate("branch-ahead", "/repo", broken).reason, "gate-error");
	assert.equal(evaluateGate("dirty-worktree", "/repo", broken).reason, "gate-error");
});

test("gate: only the repository skills carry one", () => {
	assert.equal(SKILL_GATES["git-commit"], "dirty-worktree");
	assert.equal(SKILL_GATES["create-pr"], "branch-ahead");
	assert.equal(SKILL_GATES["init"], "none");
	assert.equal(SKILL_GATES["inline-review"], "none");
});

// ---------------------------------------------------------------------------
// Runner: suppression, cap, logging, failure policy
// ---------------------------------------------------------------------------

test("runner: a typed command suppresses the hint", () => {
	const { runner, decisions } = runnerWith();
	runner.onInput("/skill:git-commit");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.deepEqual(hints, []);
	assert.equal(decisions.at(-1)?.reason, "typed-command");
});

test("runner: a scope-limited prompt suppresses the hint", () => {
	const { runner, decisions } = runnerWith();
	runner.onInput("just commit this one line");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.deepEqual(hints, []);
	assert.equal(decisions.at(-1)?.reason, "scope-limiter");
});

test("runner: a hint fires and is logged", () => {
	const { runner, decisions } = runnerWith();
	runner.onInput("commit the changes");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.equal(hints.length, 1);
	assert.equal(hints[0].name, "git-commit");
	assert.equal(decisions.at(-1)?.outcome, "hint");
	assert.equal(decisions.at(-1)?.skill, "git-commit");
	assert.ok((decisions.at(-1)?.prompt ?? "").includes("commit the changes"));
});

test("runner: the cap holds and the extra match is logged", () => {
	const { runner, decisions } = runnerWith();
	runner.onInput("commit the changes, create a PR, and update AGENTS.md");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.equal(hints.length, 2);
	assert.equal(decisions.at(-1)?.reason, "cap");
});

test("runner: an already loaded skill is skipped", () => {
	const { runner, decisions } = runnerWith();
	runner.markLoaded("read", { path: "/Users/rhafid/.pi/agent/skills/git-commit/SKILL.md" });
	runner.onInput("commit the changes");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.deepEqual(hints, []);
	assert.equal(decisions.at(-1)?.reason, "already-loaded");
});

test("runner: a blocked gate drops the hint", () => {
	const clean: CommandRunner = () => ({ status: 0, stdout: "", stderr: "" });
	const { runner, decisions } = runnerWith(clean);
	runner.onInput("commit the changes");
	const { hints } = runner.decide(realSources(), "/repo");
	assert.deepEqual(hints, []);
	assert.equal(decisions.at(-1)?.reason, "gate:clean-worktree");
});

test("runner: a broken gate blocks instead of guessing", () => {
	const broken: CommandRunner = () => ({ status: 1, stdout: "", stderr: "boom" });
	const { runner } = runnerWith(broken);
	runner.onInput("commit the changes");
	assert.deepEqual(runner.decide(realSources(), "/repo").hints, []);
});

test("runner: a missing clause is skipped once, without a crash", () => {
	const { runner, decisions } = runnerWith();
	const sources: SkillSource[] = [{ name: "git-commit", filePath: "/s", description: "No clause here." }];
	runner.onInput("commit the changes");
	assert.deepEqual(runner.decide(sources, "/repo").hints, []);
	runner.onTurnStart();
	runner.onInput("commit the changes again");
	assert.deepEqual(runner.decide(sources, "/repo").hints, []);
	assert.equal(decisions.filter((entry) => entry.reason === "no-clause").length, 1);
});

test("runner: a hidden skill is reported once, not on every prompt", () => {
	const { runner, decisions } = runnerWith();
	const sources: SkillSource[] = [
		{ name: "git-commit", filePath: "/s", description: 'Invoke when "commit the changes".', disableModelInvocation: true },
	];
	runner.onInput("commit the changes");
	runner.decide(sources, "/repo");
	runner.onTurnStart();
	runner.onInput("commit the changes again");
	runner.decide(sources, "/repo");
	assert.equal(decisions.filter((entry) => entry.reason === "model-invocation-disabled").length, 1);
});

test("runner: a throwing gate leaves the prompt alone", () => {
	const throwing: CommandRunner = () => {
		throw new Error("kaboom");
	};
	const { runner } = runnerWith(throwing);
	runner.onInput("commit the changes");
	assert.deepEqual(runner.decide(realSources(), "/repo").hints, []);
});

test("runner: clearing the prompt state suppresses the hint", () => {
	const { runner } = runnerWith();
	runner.onInput("commit the changes");
	runner.onTurnStart();
	assert.deepEqual(runner.decide(realSources(), "/repo").hints, []);
});

test("runner: recent decisions are readable for the status command", () => {
	const { runner } = runnerWith();
	runner.onInput("commit the changes");
	runner.decide(realSources(), "/repo");
	assert.equal(runner.recentDecisions(5).length, 1);
	assert.equal(runner.recentDecisions(5)[0].skill, "git-commit");
});

test("status: the summary counts hints and skips", () => {
	const hint: Decision = { ts: 1, prompt: "p", skill: "git-commit", phrase: "commit the changes", tier: "strong", outcome: "hint", reason: "hint" };
	const skip: Decision = { ts: 2, prompt: "p", skill: "create-pr", phrase: "create a PR", tier: "strong", outcome: "skip", reason: "gate:default-branch" };
	assert.equal(summarizeDecisions([]), "no decisions yet");
	assert.equal(summarizeDecisions([hint]), "1 decision · 1 hint, 0 skips");
	assert.equal(summarizeDecisions([hint, hint, skip]), "3 decisions · 2 hints, 1 skip");
});

test("status: the body lists each decision and the log path", () => {	const hint: Decision = { ts: 1, prompt: "commit the changes", skill: "git-commit", phrase: "commit the changes", tier: "strong", outcome: "hint", reason: "hint" };
	const skip: Decision = { ts: 2, prompt: "create a PR", skill: "create-pr", phrase: "create a PR", tier: "strong", outcome: "skip", reason: "gate:default-branch" };
	const body = renderDecisionsMarkdown([hint, skip], "/var/skill-hints.log");
	assert.match(body, /\*\*hint\*\* · git-commit · strong · "commit the changes" — commit the changes/);
	assert.match(body, /skip · create-pr · strong · gate:default-branch/);
	assert.match(body, /Log: `\/var\/skill-hints\.log`/);
	assert.match(renderDecisionsMarkdown([], "/l"), /No decisions yet this session/);
});

test("status: the log tail survives malformed lines and a limit", () => {
	const line = (outcome: string, skill: string) =>
		JSON.stringify({ ts: 1, prompt: "p", skill, phrase: "x", tier: "strong", outcome, reason: outcome });
	const raw = [line("hint", "git-commit"), "not json", line("skip", "init"), ""].join("\n");
	assert.deepEqual(
		parseLogTail(raw, 5).map((decision) => decision.skill),
		["git-commit", "init"],
	);
	assert.deepEqual(parseLogTail(raw, 1).map((decision) => decision.skill), ["init"]);
	assert.deepEqual(parseLogTail("", 5), []);
});
