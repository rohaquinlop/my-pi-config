/**
 * Delegation guidance — pure logic.
 *
 * Renders the two blocks that `register-agents.ts` injects at the top of the
 * main agent's system prompt, and matches routing intents. This module has no
 * pi import and no third-party import: the extension passes pi's
 * `parseFrontmatter`, and the test suite passes its own stub.
 *
 * Design notes:
 *
 * - The rendered guidance is turn-invariant. It is built once per session from
 *   the agent `.md` files, so the provider prefix cache stays warm. Per-turn
 *   text (the routing hint) travels on the message channel instead.
 * - Guidance is advisory. Nothing here blocks a tool or forces a spawn.
 * - Child subagent processes never see these blocks: their extension load is
 *   restricted by pi-subagents, and the blocks would only waste their context.
 *
 * Agent file format (frontmatter + markdown body) — parsed by pi-subagents:
 *   ---
 *   name: agent-name
 *   description: What the agent does
 *   tools: comma, separated, tool, names
 *   model: provider/model-id          (required)
 *   thinking: off|low|medium|high     (required)
 *   subagent_agents: comma, separated, agent, names   (optional)
 *   connector: "## Header\n\n{output}"                 (optional)
 *   ---
 *   System prompt body...
 */
import * as fs from "node:fs";
import * as path from "node:path";

export interface AgentMeta {
	name: string;
	description: string;
	tools: string[];
	subagentAgents?: string[];
}

/** Frontmatter parser contract, satisfied by pi's `parseFrontmatter`. */
export type FrontmatterParser = (raw: string) => { frontmatter: Record<string, string> };

export function splitList(raw: string | undefined): string[] {
	return (raw || "").split(",").map((t) => t.trim()).filter(Boolean);
}

/**
 * Read agent `.md` files from one directory.
 *
 * Mirrors pi-subagents' `parseAgentMd` acceptance rule: name, description,
 * tools, model and thinking are all required, and a file missing any of them
 * is skipped there too. Keeping the rules aligned is what stops the generated
 * prompt from advertising an agent the runtime never loaded.
 */
export function readAgentDir(dir: string, parse: FrontmatterParser): AgentMeta[] {
	const agents: AgentMeta[] = [];
	if (!fs.existsSync(dir)) return agents;

	for (const entry of fs.readdirSync(dir)) {
		if (!entry.endsWith(".md")) continue;
		// Validation and output reports sometimes land here; they are not agents.
		if (entry.endsWith("-validation.md") || entry.endsWith("-output.md")) continue;

		const filePath = path.join(dir, entry);
		let content: string;
		try {
			content = fs.readFileSync(filePath, "utf-8");
		} catch {
			continue;
		}
		if (!content.startsWith("---\n")) continue;

		const { frontmatter } = parse(content);
		const { name, description, tools, model, thinking } = frontmatter;
		if (!name || !description || !tools || !model || !thinking) continue;

		const subagentAgents = splitList(frontmatter.subagent_agents);
		agents.push({
			name,
			description,
			tools: splitList(tools),
			...(subagentAgents.length ? { subagentAgents } : {}),
		});
	}

	return agents;
}

/**
 * Load the agent list the way pi-subagents does: built-ins first, then user
 * definitions overriding them by name.
 */
export function mergeAgents(builtinAgents: AgentMeta[], userAgents: AgentMeta[]): AgentMeta[] {
	const byName = new Map<string, AgentMeta>();
	for (const agent of builtinAgents) byName.set(agent.name, agent);
	for (const agent of userAgents) byName.set(agent.name, agent);
	return Array.from(byName.values());
}

/**
 * Phrases that signal the user has already bounded the scope.
 *
 * A keyword match alone cannot tell task size apart: "review this" is a direct
 * read on a ten-line diff and a `reviewer` dispatch on a fifteen-file change.
 * When the prompt names its own limits, suppress the routing hint and let the
 * model choose — a spawn for a one-line question costs more than it saves.
 */
export const SCOPE_LIMITERS: RegExp[] = [
	/\b(this|that|the)\s+(line|function|method|variable|import|typo|comment|string)\b/,
	/\b(one|single|1)\s+(line|file|function|change)\b/,
	/\b(quick|quickly|just|simply|small|tiny|trivial|minor)\b/,
	/\b(rename|typo|indent|formatting|whitespace)\b/,
];

/**
 * Routing rules for the input pre-processor.
 *
 * Order matters: the first match wins, so narrow intents (review, plan,
 * research) are checked before the broad implementation and location rules.
 * Each rule names the agent only — the purpose text comes from the agent
 * frontmatter, so it lives in one place.
 */
export const ROUTING_RULES: Array<{ keywords: string[]; agent: string }> = [
	{
		keywords: [
			"review the code", "review this", "code review", "review the changes",
			"review changes", "code audit", "validate the", "check for bugs",
			"security review", "performance impact", "code quality",
		],
		agent: "reviewer",
	},
	{
		keywords: [
			"create a plan", "plan the implementation", "plan this",
			"plan how to", "plan an", "implementation plan",
		],
		agent: "planner",
	},
	{
		keywords: [
			"search the web", "look up how", "find documentation for",
			"find docs for", "research how", "best practices for",
			"what is the latest", "how does it compare",
		],
		agent: "researcher",
	},
	{
		keywords: [
			"where is", "where are", "find where", "which files",
			"what files", "locate the", "map the", "trace the", "how does",
		],
		agent: "scout",
	},
	{
		keywords: [
			"implement", "refactor", "add support for",
			"fix the bug", "write the code", "build the",
		],
		agent: "worker",
	},
];

/** Phrase used in the routing hint, per agent. */
export const ROUTING_LABELS: Record<string, string> = {
	reviewer: "code review",
	planner: "implementation planning",
	researcher: "web research",
	scout: "codebase exploration",
	worker: "implementation",
};

/**
 * Match a user prompt against the routing rules.
 *
 * Returns the agent name, or null when the prompt is not a clear match or has
 * already bounded its own scope.
 */
export function matchRoutingRule(text: string): string | null {
	const lowered = text.toLowerCase();
	if (SCOPE_LIMITERS.some((re) => re.test(lowered))) return null;
	for (const rule of ROUTING_RULES) {
		if (rule.keywords.some((kw) => lowered.includes(kw))) return rule.agent;
	}
	return null;
}

/**
 * Generate the full delegation rules block.
 *
 * Fully dynamic: every rule derives from agent `.md` frontmatter, so adding a
 * new file to `agents/` updates the table and the detail section with no code
 * change here.
 */
export function generateDelegationRules(allAgents: AgentMeta[]): string {
	if (allAgents.length === 0) return "";

	const lines: string[] = [];

	// ════════════════════════════════════════════════
	// WHEN TO DELEGATE
	// ════════════════════════════════════════════════
	lines.push("## Subagent Delegation");
	lines.push("");
	lines.push(
		"**Direct tools are the default.** Delegating to a subagent costs a process spawn " +
		"plus that agent's own system prompt, tool schemas, and turns — a fixed overhead " +
		"you pay before it does any useful work. Below that threshold, doing the work " +
		"yourself is both cheaper and faster.",
	);
	lines.push("");
	lines.push(
		"Delegate when you expect to **generate output you will read once and discard**. " +
		"That is what a subagent buys you: it burns the intermediate volume in its own " +
		"isolated context and returns only the conclusion.",
	);
	lines.push("");
	lines.push("| Delegate when | Do it directly when |");
	lines.push("|---|---|");
	lines.push("| You don't yet know which files matter | You know the path |");
	lines.push("| The search space is open-ended (unfamiliar repo, untraced dependency chain) | The target is named or already located |");
	lines.push("| You'd skim many candidates to surface a few relevant ones | You'll reuse what you read across later turns |");
	lines.push("| The work needs a distinct skill set (web research, adversarial review) | The answer fits in a handful of bounded calls |");
	lines.push("");
	lines.push(
		"The predictor is **known vs. unknown target**, not file count. Reading five known " +
		"files is cheap and the content stays available for follow-ups; grepping one unknown " +
		"symbol across a large repo is expensive and disposable.",
	);
	lines.push("");
	lines.push(
		"When uncertain, start directly — you can always delegate once the work turns out " +
		"to be larger than expected. A wasted spawn is not recoverable.",
	);
	lines.push("");
	lines.push("### Available agents");
	lines.push("");
	lines.push("| Agent | Purpose | Tools & Capabilities |");
	lines.push("|---|---|---|");

	for (const agent of allAgents) {
		const capParts: string[] = [`Tools: ${agent.tools.join(", ")}`];
		if (agent.subagentAgents?.length) {
			capParts.push(`Can spawn: ${agent.subagentAgents.join(", ")}`);
		}
		lines.push(`| \`agent: ${agent.name}\` | ${agent.description} | ${capParts.join(". ")} |`);
	}

	lines.push("");

	// ════════════════════════════════════════════════
	// PATTERNS WORTH DELEGATING
	// ════════════════════════════════════════════════
	lines.push("## Patterns worth delegating");
	lines.push("");
	lines.push(
		"These generate high-volume output you read once and throw away \u2014 the case where " +
		"a subagent's overhead pays for itself:",
	);
	lines.push("");
	lines.push("| Pattern | Better as |");
	lines.push("|---|---|");
	lines.push("| Searching for a symbol whose location you don't know | `agent: scout` |");
	lines.push("| Tracing an unfamiliar dependency or call chain | `agent: scout` |");
	lines.push("| A `ffgrep` / `read` sweep across a tree you have not mapped yet | `agent: scout` |");
	lines.push("| Open-ended web research spanning several searches and pages | `agent: researcher` |");
	lines.push("| Reviewing a substantial change across multiple files | `agent: reviewer` |");
	lines.push("");
	lines.push(
		"The inverse also holds. Reading a file you can name, editing a location you have " +
		"already found, running a build, or answering from what is already in context are " +
		"cheaper done directly — spawning an agent for those spends tokens to save none.",
	);
	lines.push("");
	lines.push(
		"Shell exploration stays with you. No recon agent has a shell tool: `node -e`, " +
		"`python3 -c`, and `cat` piped into an analysis one-liner run in your own context. " +
		"Keep their output bounded.",
	);
	lines.push("");

	// ════════════════════════════════════════════════
	// ROUTING BY INTENT
	// ════════════════════════════════════════════════
	lines.push("## Routing by intent");
	lines.push("");
	lines.push(
		"When a task does clear the delegation threshold above, this is which agent fits. " +
		"Scale matters more than phrasing: \"review this\" on a ten-line diff is a direct " +
		"read, the same words on a fifteen-file change are a `reviewer` dispatch.",
	);
	lines.push("");
	lines.push("| Intent | Agent |");
	lines.push("|---|---|");
	lines.push("| Locate code in unfamiliar territory, map architecture, trace call paths | `agent: scout` |");
	lines.push("| Answer a question needing external sources | `agent: researcher` |");
	lines.push("| Produce an implementation plan for a substantial change | `agent: planner` |");
	lines.push("| Review a substantial change for correctness, security, quality | `agent: reviewer` |");
	lines.push("| Carry out a multi-step change that needs builds, tests, or git | `agent: worker` |");
	lines.push("");

	// ════════════════════════════════════════════════
	// DETAILED AGENT REFERENCE
	// ════════════════════════════════════════════════
	lines.push("## Subagent Reference");
	lines.push("");
	lines.push(
		"Subagents run in isolated pi processes, so their tool calls never enter your " +
		"context \u2014 only their final summary does. That isolation is the whole benefit, " +
		"and it is what you are paying the spawn overhead for.",
	);
	lines.push("");

	for (const agent of allAgents) {
		lines.push(`### ${agent.name}`);
		lines.push(`**${agent.description}**`);
		lines.push("");

		if (agent.subagentAgents?.length) {
			lines.push(`- Can delegate to: ${agent.subagentAgents.join(", ")}`);
		}
		lines.push(`- Tools: ${agent.tools.join(", ")}`);

		switch (agent.name) {
			case "scout":
				lines.push("- Use for: exploring unfamiliar code, tracing imports, searching for something whose location you don't know, understanding architecture.");
				lines.push("- Do NOT use for: reading files at known paths (use `read` directly — several known files are still cheaper than a spawn).");
				lines.push("- Scout is read-only: it has no shell tool. Never put `bash` work in a scout task.");
				break;
			case "researcher":
				lines.push("- Use for: open-ended questions needing multiple searches and page fetches, synthesized findings.");
				lines.push("- Do NOT use for: fetching a known URL (use `web_fetch` directly).");
				break;
			case "worker":
				lines.push("- Use for: code changes that need bash commands (builds, tests, installs, git).");
				lines.push("- Do NOT use for: simple text changes (use `edit`/`write` directly).");
				break;
			case "planner":
				lines.push("- Use for: changes whose shape isn't obvious yet — unclear blast radius, several plausible approaches, or unfamiliar subsystems. It scouts and researches, then returns a structured plan.");
				lines.push("- Do NOT use for: changes you can already describe step by step (just make them).");
				break;
			case "reviewer":
				lines.push("- Use for: reviewing a substantial change, or when a second independent pass on correctness and security is worth a spawn.");
				lines.push("- Do NOT use for: a diff small enough to read in full yourself.");
				lines.push("- Include the diff or the file list in the task: reviewer cannot run `git diff` or any command.");
				break;
			default:
				lines.push(`- Dispatch \`agent: ${agent.name}\` when the task matches its purpose.`);
				break;
		}
		lines.push("");
	}

	lines.push("### General Principles");
	lines.push("");
	lines.push("- **Parallelize** — dispatch multiple independent subagents in the same turn; they run concurrently.");
	lines.push("- **Chain** — planner → worker → reviewer is the shape for genuinely large work; skip straight to the step you need for anything smaller.");
	lines.push("- **Subagents have NO context from the current conversation** — include ALL necessary context in the task description.");

	return lines.join("\n");
}

/**
 * Build the tool-selection block.
 *
 * Guidance only — nothing here is enforced, and no tool is blocked. It exists to
 * make the cost of each option legible so the model can pick the cheap one, not
 * to funnel every operation through a subagent.
 */
export function buildToolRestrictions(): string {
	return [
		"## Tool Selection",
		"",
		"Every tool below is available to you directly. The question is never permission, only cost:",
		"a direct call costs what it returns, a subagent costs a spawn plus its own prompt and turns.",
		"Pick whichever is smaller for the task in front of you.",
		"",
		"### Usually cheapest done directly",
		"",
		"| Tool | Notes |",
		"|---|---|",
		"| `read` | Any file whose path you know. Several known files still beat a spawn, and what you read stays available for follow-ups. |",
		"| `ls` | Orientation in a known directory. |",
		"| `edit` | Targeted edits to located code. |",
		"| `write` | Creating or finalizing files. |",
		"| `bash` | Builds, tests, git, and other bounded commands. |",
		"| `web_fetch` | When you already have the URL. |",
		"| `ffgrep` / `fffind` | A bounded search with a known scope. Prefer them over `grep` / `find`: frecency-ranked, typo-tolerant, and ordered by relevance. Use `grep` / `find` only when you need exact byte-level behaviour. |",
		"",
		"### Usually cheaper as a subagent",
		"",
		"| Situation | Delegate to |",
		"|---|---|",
		"| Search whose scope you can't bound yet — unknown location, broad pattern, unfamiliar repo | `agent: scout` |",
		"| Iterative search: grep, read hits, refine, repeat | `agent: scout` |",
		"| `web_search` across several queries and pages | `agent: researcher` |",
		"",
		"The dividing line is whether you can predict the volume. One grep with an expected handful of",
		"hits is fine directly; a hunt that will take several rounds of grep-and-read belongs in a subagent.",
		"",
		"### Bash patterns that flood your context",
		"",
		"These tend to produce output far larger than the answer you want out of them:",
		"- `grep`, `rg`, `ag`, `ack`, `find` used to sweep an unbounded scope",
		"- `git grep` across a whole history or tree",
		"",
		"No recon agent can run them for you — scout is read-only. Run them yourself with bounded",
		"output: narrow the pattern, cap the results, or pipe through `head`. Delegate the *reading*",
		"that follows a sweep, not the sweep.",
		"",
		"None of this applies to subagent child processes: they have full tool access and no such guidance.",
		"",
	].join("\n");
}
