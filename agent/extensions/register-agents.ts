/**
 * Subagent Delegation Guidance — pi adapter.
 *
 * Injects delegation and tool-selection guidance into the main agent's system
 * prompt, and emits an advisory routing hint when a prompt clearly matches an
 * agent.
 *
 * This file owns the pi wiring only:
 *
 * 1. Agent discovery — reads the same directories pi-subagents reads, using
 *    pi's `parseFrontmatter`, and mirrors pi-subagents' acceptance rule (name,
 *    description, tools, model and thinking all required) so the prompt never
 *    advertises an agent the runtime did not load. Registration itself belongs
 *    to pi-subagents: it already discovers `extensions/agents/` as its
 *    USER_AGENTS_DIR and merges it over its built-ins, parsing every field
 *    including `connector`. Nothing here re-registers an agent.
 *
 * 2. System prompt injection (before_agent_start) — prepends the rendered
 *    guidance. The block is turn-invariant, so the cached prompt prefix stays
 *    stable.
 *
 * 3. Input pre-processor (input event) — conservative keyword matching,
 *    suppressed when the prompt bounds its own scope. The hint goes out on the
 *    message channel, never into the system prompt, because it varies per turn.
 *
 * 4. Turn boundary tracking (turn_start) — clears a stale routing decision.
 *
 * Rendering and matching live in `./lib/delegation-guidance.ts`, which has no pi
 * import and is covered by `tests/`. Edit `extensions/agents/*.md` to change an
 * agent; the guidance follows automatically.
 *
 * Nothing here is enforced — no tool is ever blocked.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import {
	buildToolRestrictions,
	generateDelegationRules,
	matchRoutingRule,
	mergeAgents,
	readAgentDir,
	ROUTING_LABELS,
	type AgentMeta,
} from "./lib/delegation-guidance.ts";

const EXT_DIR = path.dirname(fileURLToPath(import.meta.url));

/** User agent definitions — pi-subagents' USER_AGENTS_DIR. */
const USER_AGENTS_DIR = path.join(EXT_DIR, "agents");

/**
 * pi-subagents' own `agents/` directory, holding the built-ins that user files
 * override by name. Probed rather than resolved: this extension is loaded by
 * jiti, so `require.resolve` is not reliably available, and the package may sit
 * under either the npm or git install root.
 */
const BUILTIN_AGENT_DIR_CANDIDATES = [
	path.join(EXT_DIR, "..", "npm", "node_modules", "@rohaquinlop", "pi-subagents", "agents"),
	path.join(EXT_DIR, "..", "node_modules", "@rohaquinlop", "pi-subagents", "agents"),
	path.join(EXT_DIR, "..", "git", "github.com", "rohaquinlop", "pi-subagents", "agents"),
];

let cachedAgents: AgentMeta[] | null = null;
let cachedDelegationRules: string | null = null;
let pendingRoutingAgent: string | null = null;

/** Adapter that lets the pure reader use pi's frontmatter parser. */
function parseAgentFile(raw: string): { frontmatter: Record<string, string> } {
	return parseFrontmatter<Record<string, string>>(raw);
}

/** Load agents the way pi-subagents does: built-ins first, user files override. */
function loadAllAgents(): AgentMeta[] {
	if (cachedAgents) return cachedAgents;

	const builtinDir = BUILTIN_AGENT_DIR_CANDIDATES.find((dir) => fs.existsSync(dir));
	const builtins = builtinDir ? readAgentDir(builtinDir, parseAgentFile) : [];
	const user = readAgentDir(USER_AGENTS_DIR, parseAgentFile);

	cachedAgents = mergeAgents(builtins, user);
	return cachedAgents;
}

export default function (pi: ExtensionAPI) {

	pi.on("session_start", async () => {
		// Invalidate caches so reloads pick up new agent files
		cachedAgents = null;
		cachedDelegationRules = null;
		pendingRoutingAgent = null;
	});

	// Input pre-processor: detect routing intent. The hint is emitted from
	// before_agent_start, where the message channel is available.
	pi.on("input", (event) => {
		// Only route for interactive user input, not for extension-sent messages
		if (process.env.PI_IS_SUBAGENT === "1") return;
		if (event.source !== "interactive") return;

		pendingRoutingAgent = matchRoutingRule(event.text);
		return { action: "continue" as const };
	});

	// Track turn boundaries for routing state cleanup
	pi.on("turn_start", () => {
		if (process.env.PI_IS_SUBAGENT === "1") return;
		pendingRoutingAgent = null; // Clear stale routing decision
	});

	pi.on("before_agent_start", async (event) => {
		// Skip delegation rules in child processes — they have their own tool
		// allowlist and the rules would only waste their limited context.
		if (process.env.PI_IS_SUBAGENT === "1") return;

		if (!cachedDelegationRules) {
			cachedDelegationRules = generateDelegationRules(loadAllAgents());
		}

		// Prepend guidance BEFORE the existing system prompt. Both blocks are
		// turn-invariant, which keeps the cached prefix stable.
		const systemPrompt = cachedDelegationRules + "\n\n" + buildToolRestrictions() + "\n\n" + event.systemPrompt;

		// Suggest a route if the input matched a routing rule.
		//
		// This goes in the message channel, NOT the system prompt: the hint varies
		// per turn, and prepending it to the system prompt would change the cached
		// prefix on exactly the turns it fires, forfeiting the prompt cache.
		let routingMessage = undefined;
		if (pendingRoutingAgent) {
			const agent = pendingRoutingAgent;
			pendingRoutingAgent = null;

			const pattern = ROUTING_LABELS[agent] || "specialized";

			routingMessage = {
				customType: "register-agents-routing",
				content:
					`Routing hint: this reads like a ${pattern} task, which \`agent: ${agent}\` handles. ` +
					`Use it if the scope warrants a spawn; if the work is small enough to do directly, do that instead.`,
				display: false,
				details: { agent },
			};
		}

		return {
			message: routingMessage,
			systemPrompt,
		};
	});

}
