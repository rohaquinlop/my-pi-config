/**
 * Read-only command tool for the reviewer role.
 * Registers `readonly_bash`, which executes allowlisted read-only git and rg
 * commands without a shell.
 */

import { spawn } from "node:child_process";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MAX_OUTPUT_BYTES = 100 * 1024;
const COMMAND_TIMEOUT_MS = 15_000;

const GIT_SUBCOMMANDS = new Set([
	"cat-file",
	"describe",
	"diff",
	"for-each-ref",
	"grep",
	"log",
	"ls-files",
	"merge-base",
	"name-rev",
	"rev-parse",
	"show",
	"status",
]);

const GIT_FORBIDDEN_OPTIONS = [
	/^--output(?:=|$)/,
	/^--ext-diff(?:=|$)/,
	/^--textconv(?:=|$)/,
	/^--filters(?:=|$)/,
	/^--open-files-in-pager(?:=|$)/,
	/^-o(?:=|$)/,
	/^-[^-]*O/,
];

const RG_FORBIDDEN_OPTIONS = [
	/^--pre(?:=|$)/,
	/^--pre-glob(?:=|$)/,
	/^--search-zip(?:=|$)/,
	/^--hostname-bin(?:=|$)/,
	/^-[^-]*z/,
];

export function tokenizeCommand(command: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;
	let started = false;

	for (let i = 0; i < command.length; i++) {
		const ch = command[i];
		if (ch === "\n" || ch === "\r" || ch === "\0") {
			throw new Error("Control characters are not allowed.");
		}

		if (quote) {
			if (ch === quote) {
				quote = null;
				continue;
			}
			if (quote === '"' && ch === "\\") {
				const next = command[++i];
				if (next === undefined) throw new Error("Unterminated escape.");
				if (next === '"' || next === "\\" || next === "$" || next === "`") current += next;
				else current += `\\${next}`;
				started = true;
				continue;
			}
			current += ch;
			started = true;
			continue;
		}

		if (ch === "'" || ch === '"') {
			quote = ch;
			started = true;
			continue;
		}
		if (ch === "\\") {
			const next = command[++i];
			if (next === undefined) throw new Error("Unterminated escape.");
			current += next;
			started = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (started) {
				tokens.push(current);
				current = "";
				started = false;
			}
			continue;
		}
		current += ch;
		started = true;
	}

	if (quote) throw new Error("Unterminated quote.");
	if (started) tokens.push(current);
	if (tokens.length === 0) throw new Error("Empty command.");
	return tokens;
}

function validateOptions(args: string[], patterns: RegExp[]): void {
	let afterDoubleDash = false;
	for (const arg of args) {
		if (afterDoubleDash) continue;
		if (arg === "--") {
			afterDoubleDash = true;
			continue;
		}
		if (arg.startsWith("-") && patterns.some((pattern) => pattern.test(arg))) {
			throw new Error(`Option not allowed: ${arg}`);
		}
	}
}

function buildGitInvocation(tokens: string[]): string[] {
	const subcommand = tokens[1];
	if (!subcommand || subcommand.startsWith("-")) {
		throw new Error("Git options before the subcommand are not allowed.");
	}
	if (!GIT_SUBCOMMANDS.has(subcommand)) {
		throw new Error(`Git subcommand not allowed: ${subcommand}`);
	}

	const rest = tokens.slice(2);
	validateOptions(rest, GIT_FORBIDDEN_OPTIONS);

	const args = ["-c", "core.fsmonitor=false", "-c", "core.pager=cat"];
	if (subcommand === "diff" || subcommand === "show" || subcommand === "log") {
		args.push(subcommand, "--no-ext-diff", "--no-textconv", ...rest);
	} else {
		args.push(subcommand, ...rest);
	}
	return args;
}

function buildRgInvocation(tokens: string[]): string[] {
	const rest = tokens.slice(1);
	validateOptions(rest, RG_FORBIDDEN_OPTIONS);
	return ["--no-config", ...rest];
}

export function buildInvocation(tokens: string[]): { executable: string; args: string[] } {
	if (tokens[0] === "git") {
		return { executable: "git", args: buildGitInvocation(tokens) };
	}
	if (tokens[0] === "rg") {
		return { executable: "rg", args: buildRgInvocation(tokens) };
	}
	throw new Error(`Command not allowed: ${tokens[0]}`);
}

function commandEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	delete env.GIT_EXTERNAL_DIFF;
	delete env.RIPGREP_CONFIG_PATH;
	env.GIT_OPTIONAL_LOCKS = "0";
	env.GIT_PAGER = "cat";
	env.PAGER = "cat";
	return env;
}

function truncateOutput(text: string): string {
	const bytes = Buffer.byteLength(text, "utf8");
	if (bytes <= MAX_OUTPUT_BYTES) return text;
	const slice = Buffer.from(text, "utf8").subarray(0, MAX_OUTPUT_BYTES).toString("utf8");
	return `${slice}\n\n[Output truncated]`;
}

function runCommand(
	executable: string,
	args: string[],
	cwd: string,
	signal: AbortSignal | undefined,
): Promise<{ exitCode: number | null; output: string }> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("Command aborted."));
			return;
		}

		const child = spawn(executable, args, {
			cwd,
			env: commandEnv(),
			shell: false,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
		let killTimer: ReturnType<typeof setTimeout> | undefined;
		const append = (chunk: Buffer) => {
			if (output.length < MAX_OUTPUT_BYTES + 4096) output += chunk.toString("utf8");
		};
		const cleanup = () => {
			if (timeoutTimer) clearTimeout(timeoutTimer);
			if (killTimer) clearTimeout(killTimer);
			signal?.removeEventListener("abort", onAbort);
		};
		const terminate = () => {
			child.kill("SIGTERM");
			if (!killTimer) {
				killTimer = setTimeout(() => {
					if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
				}, 1000);
			}
		};
		const onAbort = () => terminate();

		child.stdout.on("data", append);
		child.stderr.on("data", append);
		child.on("error", (error) => {
			cleanup();
			reject(error);
		});

		timeoutTimer = setTimeout(terminate, COMMAND_TIMEOUT_MS);
		if (signal?.aborted) terminate();
		else signal?.addEventListener("abort", onAbort, { once: true });

		child.on("close", (code) => {
			cleanup();
			resolve({ exitCode: code, output });
		});
	});
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "readonly_bash",
		label: "Readonly Bash",
		description:
			"Run a read-only git or rg command without a shell. Allowed git subcommands: status, diff, log, show, rev-parse, merge-base, ls-files, grep, cat-file, describe, name-rev, for-each-ref. No shell operators or variables are expanded.",
		promptSnippet: "Run read-only git or rg commands for inspection",
		promptGuidelines: [
			"Use readonly_bash for read-only git and rg inspection commands. Do not pass shell variables or shell operators.",
		],
		parameters: Type.Object({
			command: Type.String({ description: "Read-only git or rg command to run" }),
		}),

		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			try {
				const tokens = tokenizeCommand(params.command);
				const { executable, args } = buildInvocation(tokens);
				const result = await runCommand(executable, args, ctx.cwd, signal);
				const text = truncateOutput(result.output.trimEnd());
				const exitNote = result.exitCode === 0 ? "" : `\n[exit code ${result.exitCode ?? "unknown"}]`;
				return {
					content: [{ type: "text", text: `${text}${exitNote}`.trim() || "(no output)" }],
					details: { exitCode: result.exitCode },
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					content: [{ type: "text", text: `Blocked: ${message}` }],
					details: { blocked: true },
				};
			}
		},
	});
}
