/**
 * skill-hints — an advisory hint when a prompt matches an opted-in skill.
 *
 * pi lists every skill with its description, and the model decides whether to
 * read the `SKILL.md`. It often does not: across 660 recorded prompts, the
 * user forced `git-commit` 57 times while the model loaded it alone 22 times.
 * Claude Code's own skill eval scored 0-11% recall, so this is harness
 * behavior rather than a local misconfiguration.
 *
 * This extension adds a collapsible box per matching skill: the names when
 * collapsed, the `SKILL.md` paths when expanded, plus the hidden line that
 * tells the model to read them. It never forces a load, never injects a
 * `SKILL.md` body, and never blocks a prompt. A wrong hint costs one read.
 *
 * Matching rules live in `./lib/skill-hints.ts`, repository gates in
 * `./lib/skill-gates.ts`, and the decision path in
 * `./lib/skill-hints-runner.ts`. All three are pure and covered by `tests/`.
 *
 * Fail policy: any error means no hint. The prompt always proceeds untouched.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import type { ExtensionAPI, EntryRenderer, MessageRenderer } from "@earendil-works/pi-coding-agent";
import { getAgentDir, getMarkdownTheme, keyHint } from "@earendil-works/pi-coding-agent";
import { Box, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import {
	buildHintText,
	renderHintsMarkdown,
	summarizeHintNames,
	toHintDetails,
	type SkillHintDetail,
	type SkillSource,
} from "./lib/skill-hints.ts";
import {
	createSkillHintsRunner,
	parseLogTail,
	renderDecisionsMarkdown,
	summarizeDecisions,
	type Decision,
} from "./lib/skill-hints-runner.ts";

const CUSTOM_TYPE = "skill-hints";
const STATUS_TYPE = "skill-hints-status";
const LOG_PATH = path.join(getAgentDir(), "var", "skill-hints.log");
const GATE_TIMEOUT_MS = 400;
const STATUS_LINES = 10;

interface SkillHintsDetails {
	hints: SkillHintDetail[];
}

/** The status command's payload. An entry, not a message: it stays out of LLM context. */
interface SkillHintsStatus {
	decisions: Decision[];
	logPath: string;
}

/**
 * The box the user sees, shaped like pi's skill-invocation block: a bold label,
 * the skill names, and a ctrl+o hint when collapsed. Expanding shows each
 * skill's `SKILL.md` path and the phrase that matched.
 *
 * Display only — the text that reaches the model is unchanged.
 */
const renderSkillHintsMessage: MessageRenderer<SkillHintsDetails> = (message, { expanded, outputPad }, theme) => {
	const hints = message.details?.hints ?? [];
	const summary = hints.length > 0 ? summarizeHintNames(hints) : CUSTOM_TYPE;

	let header = theme.fg("customMessageLabel", theme.bold(`[skill hint]`));
	header += theme.fg("muted", ` ${summary}`);
	if (!expanded) header += ` ${theme.fg("muted", "·")} ${keyHint("app.tools.expand", "to expand")}`;

	const box = new Box(outputPad, 1, (text) => theme.bg("customMessageBg", text));
	box.addChild(new Text(header, 0, 0));
	if (!expanded) return box;

	box.addChild(new Spacer(1));
	box.addChild(
		new Markdown(renderHintsMarkdown(hints), 0, 0, getMarkdownTheme(), {
			color: (text) => theme.fg("customMessageText", text),
		}),
	);
	return box;
};

/**
 * The status entry, collapsed like the hint box. `ui.notify` draws a transient
 * status line that the next notification replaces, so a multi-line report has
 * to be an entry: durable in the transcript, and outside the model's context.
 */
const renderSkillHintsStatus: EntryRenderer<SkillHintsStatus> = (entry, { expanded }, theme) => {
	const decisions = entry.data?.decisions ?? [];

	let header = theme.fg("customMessageLabel", theme.bold(`[skill hints]`));
	header += theme.fg("muted", ` ${summarizeDecisions(decisions)}`);
	if (!expanded) header += ` ${theme.fg("muted", "·")} ${keyHint("app.tools.expand", "to expand")}`;

	const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
	box.addChild(new Text(header, 0, 0));
	if (!expanded) return box;

	box.addChild(new Spacer(1));
	box.addChild(
		new Markdown(renderDecisionsMarkdown(decisions, entry.data?.logPath ?? ""), 0, 0, getMarkdownTheme(), {
			color: (text) => theme.fg("customMessageText", text),
		}),
	);
	return box;
};

/** `git` calls for the repository gates. Synchronous: the gate must answer within a turn. */
function runCommand(args: string[], cwd: string, timeoutMs: number) {
	try {
		const result = spawnSync(args[0], args.slice(1), {
			cwd,
			encoding: "utf8",
			timeout: timeoutMs,
			stdio: ["ignore", "pipe", "pipe"],
		});
		return {
			status: result.error ? null : result.status,
			stdout: result.stdout ?? "",
			stderr: result.stderr ?? "",
		};
	} catch {
		return { status: null, stdout: "", stderr: "spawn failed" };
	}
}

/** One JSON line per decision. The log is the measurement surface. */
function appendLog(entry: Decision): void {
	try {
		fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
		fs.appendFileSync(LOG_PATH, `${JSON.stringify(entry)}\n`, "utf8");
	} catch {
		// A log failure must never disturb a prompt.
	}
}

/** The tail of the decision log. A read failure means the session buffer decides. */
function readLogTail(limit: number): Decision[] {
	try {
		return parseLogTail(fs.readFileSync(LOG_PATH, "utf8"), limit);
	} catch {
		return [];
	}
}

function toSources(skills: unknown): SkillSource[] {	if (!Array.isArray(skills)) return [];
	return skills
		.filter((skill): skill is Record<string, unknown> => Boolean(skill) && typeof skill === "object")
		.map((skill) => ({
			name: String(skill.name ?? ""),
			description: String(skill.description ?? ""),
			filePath: String(skill.filePath ?? ""),
			disableModelInvocation: skill.disableModelInvocation === true,
		}))
		.filter((skill) => skill.name.length > 0);
}

export default function (pi: ExtensionAPI) {
	// The hint is collapsible, like every other block in pi. Display only: the
	// content the model reads does not change.
	pi.registerMessageRenderer<SkillHintsDetails>(CUSTOM_TYPE, renderSkillHintsMessage);
	pi.registerEntryRenderer<SkillHintsStatus>(STATUS_TYPE, renderSkillHintsStatus);

	const runner = createSkillHintsRunner({
		runCommand,
		log: appendLog,
		timeoutMs: GATE_TIMEOUT_MS,
	});

	const isSubagent = () => process.env.PI_IS_SUBAGENT === "1";

	pi.on("session_start", async () => {
		if (isSubagent()) return;
		runner.reset();
	});

	// Capture the raw prompt: pi expands `/skill:name` after this event, so the
	// typed command is visible here and the hint can stand down.
	pi.on("input", (event) => {
		if (isSubagent()) return { action: "continue" as const };
		if (event.source !== "interactive") return { action: "continue" as const };
		runner.onInput(event.text);
		return { action: "continue" as const };
	});

	pi.on("turn_start", () => {
		if (isSubagent()) return;
		runner.onTurnStart();
	});

	// A model read of a SKILL.md retires that skill for the session.
	pi.on("tool_result", (event) => {
		if (isSubagent()) return;
		runner.markLoaded(event.toolName, event.input);
	});

	pi.on("before_agent_start", async (event) => {
		if (isSubagent()) return;

		const options = event.systemPromptOptions as { skills?: unknown; cwd?: string } | undefined;
		const sources = toSources(options?.skills);
		if (sources.length === 0) return;

		const cwd = options?.cwd ?? process.cwd();
		const { hints } = runner.decide(sources, cwd);
		if (hints.length === 0) return;

		return {
			message: {
				customType: CUSTOM_TYPE,
				content: hints.map(buildHintText).join("\n"),
				display: true,
				details: { hints: toHintDetails(hints) } satisfies SkillHintsDetails,
			},
		};
	});

	pi.registerCommand("skill-hints:status", {
		description: "Show the last skill-hint decisions",
		handler: async () => {
			// The log outlives the session, so it answers after a reload. The
			// in-session buffer covers a log that is missing or unreadable.
			const decisions = readLogTail(STATUS_LINES);
			pi.appendEntry<SkillHintsStatus>(STATUS_TYPE, {
				decisions: decisions.length > 0 ? decisions : runner.recentDecisions(STATUS_LINES),
				logPath: LOG_PATH,
			});
		},
	});
}
