/**
 * The stateful half of the skill-hints extension: it remembers the current
 * prompt, the skills already loaded this session, and the gate results, then
 * turns them into at most two hints.
 *
 * Every dependency is injected, so `tests/skill-hints.test.ts` runs the whole
 * decision path with fakes. The extension file stays a thin adapter over pi.
 */
import { matchSkills, scopeLimited, type SkillMatch, type SkillSource } from "./skill-hints.ts";
import { evaluateGate, SKILL_GATES, type CommandRunner, type GateOutcome } from "./skill-gates.ts";

export interface Decision {
	ts: number;
	/** Capped excerpt: the only way to judge a false positive later. */
	prompt: string;
	skill: string | null;
	phrase: string | null;
	tier: string | null;
	outcome: "hint" | "skip";
	reason: string;
}

export interface SkillHintsDeps {
	runCommand: CommandRunner;
	log?: (decision: Decision) => void;
	now?: () => number;
	timeoutMs?: number;
	gateCacheMs?: number;
	maxHints?: number;
}

const PROMPT_EXCERPT_CHARS = 120;
const RECENT_LIMIT = 50;

function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** `3 decisions · 2 hints, 1 skip` — the collapsed header of the status entry. */export function summarizeDecisions(decisions: Decision[]): string {
	if (decisions.length === 0) return "no decisions yet";
	const hints = decisions.filter((decision) => decision.outcome === "hint").length;
	const skips = decisions.length - hints;
	return `${plural(decisions.length, "decision")} · ${plural(hints, "hint")}, ${plural(skips, "skip")}`;
}

function decisionLine(decision: Decision): string {
	const parts = [decision.outcome === "hint" ? "**hint**" : "skip", decision.skill ?? "-"];
	if (decision.tier) parts.push(decision.tier);
	if (decision.outcome === "skip") parts.push(decision.reason);
	if (decision.phrase) parts.push(`"${decision.phrase}"`);
	return `- ${parts.join(" · ")} — ${decision.prompt}`;
}

/** The expanded status body: one line per decision, then the log path. */
export function renderDecisionsMarkdown(decisions: Decision[], logPath: string): string {
	const body = decisions.length
		? decisions.map(decisionLine).join("\n")
		: "No decisions yet this session. Send a prompt that matches a skill, or type /skill:name.";
	return `${body}\n\nLog: \`${logPath}\``;
}

/**
 * The tail of the decision log, so the status command survives a reload.
 * Malformed lines are skipped: the log is append-only JSON, and a partial
 * write must not hide the rest.
 */
export function parseLogTail(raw: string, limit: number): Decision[] {
	const decisions: Decision[] = [];
	for (const line of raw.split("\n").filter((entry) => entry.trim())) {
		try {
			decisions.push(JSON.parse(line) as Decision);
		} catch {
			// Skip the unreadable line and keep the rest.
		}
	}
	return decisions.slice(-limit);
}

function excerpt(prompt: string): string {
	const flat = prompt.replace(/\s+/g, " ").trim();
	return flat.length <= PROMPT_EXCERPT_CHARS ? flat : `${flat.slice(0, PROMPT_EXCERPT_CHARS - 1)}…`;
}

export function createSkillHintsRunner(deps: SkillHintsDeps) {
	const now = deps.now ?? (() => Date.now());
	const timeoutMs = deps.timeoutMs ?? 400;
	const gateCacheMs = deps.gateCacheMs ?? 20_000;
	const maxHints = deps.maxHints ?? 2;

	let pending: { text: string; commanded: boolean } | null = null;
	let loaded = new Set<string>();
	/** Setup gaps are a per-session fact, not a per-prompt one. */
	let reportedSetupGaps = new Set<string>();
	let gateCache = new Map<string, { at: number; outcome: GateOutcome }>();
	let recent: Decision[] = [];

	function record(entry: Decision): void {
		recent.push(entry);
		if (recent.length > RECENT_LIMIT) recent = recent.slice(-RECENT_LIMIT);
		deps.log?.(entry);
	}

	/** A gate result is reused for a short window: one shell call per turn, not per prompt. */
	function gate(name: string, cwd: string): GateOutcome | undefined {
		const kind = SKILL_GATES[name] ?? "none";
		if (kind === "none") return undefined;

		const key = `${kind}:${cwd}`;
		const cached = gateCache.get(key);
		const at = now();
		if (cached && at - cached.at < gateCacheMs) return cached.outcome;

		let outcome: GateOutcome;
		try {
			outcome = evaluateGate(kind, cwd, deps.runCommand, timeoutMs);
		} catch {
			outcome = { pass: false, reason: "gate-error" };
		}
		gateCache.set(key, { at, outcome });
		return outcome;
	}

	return {
		/** A fresh session starts with no history. */
		reset(): void {
			pending = null;
			loaded = new Set();
			reportedSetupGaps = new Set();
			gateCache = new Map();
			recent = [];
		},

		/** The raw prompt, before pi expands a `/skill:` command. */
		onInput(text: string): void {
			pending = { text, commanded: text.trimStart().startsWith("/skill:") };
		},

		/** Clear the prompt at the turn boundary so a stale match cannot leak. */
		onTurnStart(): void {
			pending = null;
		},

		/** A model read of a `SKILL.md` marks that skill as loaded for the session. */
		markLoaded(toolName: string, input: unknown): void {
			if (toolName !== "read") return;
			if (!input || typeof input !== "object" || !("path" in input)) return;
			const path = (input as { path?: unknown }).path;
			if (typeof path !== "string" || !path.endsWith("SKILL.md")) return;
			const parts = path.split("/");
			const name = parts[parts.length - 2];
			if (name) loaded.add(name);
		},

		/** Decide the hints for the recorded prompt. Never throws. */
		decide(sources: SkillSource[], cwd: string): { hints: SkillMatch[]; decisions: Decision[] } {
			const decisions: Decision[] = [];

			if (!pending) return { hints: [], decisions };
			const prompt = pending.text;

			const collect = (reason: string, target?: { name?: string; phrase?: string; tier?: string }) => {
				const entry: Decision = {
					ts: now(),
					prompt: excerpt(prompt),
					skill: target?.name ?? null,
					phrase: target?.phrase ?? null,
					tier: target?.tier ?? null,
					outcome: reason === "hint" ? "hint" : "skip",
					reason,
				};
				record(entry);
				decisions.push(entry);
			};

			if (pending.commanded) {
				collect("typed-command");
				return { hints: [], decisions };
			}
			if (scopeLimited(prompt)) {
				collect("scope-limiter");
				return { hints: [], decisions };
			}

			try {
				const { matches, skips } = matchSkills(prompt, sources);

				for (const entry of skips) {
					// A skill that cannot be used is a setup gap, not a per-prompt event.
					const setupGap = entry.reason === "no-clause" || entry.reason === "model-invocation-disabled";
					if (setupGap) {
						if (reportedSetupGaps.has(entry.name)) continue;
						reportedSetupGaps.add(entry.name);
					}
					collect(entry.reason, { name: entry.name, phrase: entry.phrase });
				}

				const hints: SkillMatch[] = [];
				for (const match of matches) {
					if (loaded.has(match.name)) {
						collect("already-loaded", match);
						continue;
					}
					const outcome = gate(match.name, cwd);
					if (outcome && !outcome.pass) {
						collect(`gate:${outcome.reason}`, match);
						continue;
					}
					if (hints.length >= maxHints) {
						collect("cap", match);
						continue;
					}
					hints.push(match);
					collect("hint", match);
				}

				return { hints, decisions };
			} catch {
				// Fail open: a matcher fault must never disturb the prompt.
				collect("matcher-error");
				return { hints: [], decisions };
			}
		},

		/** The tail of the decision log, for the status command. */
		recentDecisions(limit = 20): Decision[] {
			return recent.slice(-limit);
		},
	};
}
