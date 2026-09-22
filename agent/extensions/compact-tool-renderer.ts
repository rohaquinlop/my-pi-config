/**
 * Compact Tool Renderer
 *
 * Replaces built-in tool rendering with ultra-compact format:
 *   [tool-name] $args
 *   <summarized/truncated output>
 *
 * No spacing between tool calls. renderShell: "self" removes default box/padding.
 * Edit shows: [edit] path/to/file [+X/-Y] with colored +X/-Y.
 *

 */

import type { BashToolDetails, EditToolDetails, ExtensionAPI, FindToolDetails, GrepToolDetails, LsToolDetails, ReadToolDetails } from "@earendil-works/pi-coding-agent";
import { createBashTool, createEditTool, createFindTool, createGrepTool, createLsTool, createReadTool, createWriteTool, keyHint } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

export default function (pi: ExtensionAPI) {
	const cwd = process.cwd();

	// ── Helpers ──

	/** Check if a tool result is a blocked-call message (should not render). */
	function isBlockedResult(content: unknown): boolean {
		if (!content || typeof content !== "object") return false;
		const text = (content as any).text;
		return typeof text === "string" && (
			text.startsWith("__PI_INTERNAL_BLOCKED__") ||
			text.startsWith("__PI_BLOCKED__") ||
			text.includes("is blocked to protect your context window") ||
			text.includes("Broad code searches bloat your context")
		);
	}

	/** Strip the internal blocked prefix from content text for clean display. */
	function stripBlockedPrefix(content: unknown): void {
		if (!content || typeof content !== "object") return;
		const c = content as any;
		if (typeof c.text !== "string") return;
		if (c.text.startsWith("__PI_INTERNAL_BLOCKED__")) {
			c.text = c.text.slice("__PI_INTERNAL_BLOCKED__".length);
		} else if (c.text.startsWith("__PI_BLOCKED__")) {
			c.text = c.text.slice("__PI_BLOCKED__".length);
		}
	}

	/** True when a line reads like a failure. Used only for color. */
	function isFailureLine(line: string): boolean {
		return /\b(errors?|failed|failures?|exceptions?|traceback|panic|fatal|err)\b/i.test(line);
	}

	// ── Read tool ──

	const originalRead = createReadTool(cwd);
	pi.registerTool({
		name: "read",
		label: "read",
		description: originalRead.description,
		parameters: originalRead.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalRead.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[read] `);
			text += theme.fg("accent", args.path);
			if (args.offset || args.limit) {
				const parts: string[] = [];
				if (args.offset) parts.push(`offset=${args.offset}`);
				if (args.limit) parts.push(`limit=${args.limit}`);
				text += theme.fg("dim", ` (${parts.join(", ")})`);
			}
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "reading..."), 0, 0);

			const details = result.details as ReadToolDetails | undefined;
			const content = result.content[0];

			if (isBlockedResult(content)) { stripBlockedPrefix(content); return new Text("", 0, 0); }
			if (content?.type === "image") return new Text(theme.fg("success", "[image loaded]"), 0, 0);
			if (content?.type !== "text") return new Text(theme.fg("error", "[no content]"), 0, 0);

			const lines = content.text.split("\n");
			const count = lines.length;
			let text = theme.fg("success", `${count} line${count === 1 ? "" : "s"}`);

			if (details?.truncation?.truncated) {
				text += theme.fg("warning", ` (truncated ${details.truncation.totalLines})`);
			}

			// Everything when expanded, a hint when collapsed.
			if (expanded) {
				for (const line of lines) text += `\n${theme.fg("dim", line)}`;
			} else if (count > 0) {
				text += theme.fg("muted", ` (${keyHint("app.tools.expand", "to view")})`);
			}

			return new Text(text, 0, 0);
		},
	});

	// ── Bash tool ──
	const originalBash = createBashTool(cwd);
	pi.registerTool({
		name: "bash",
		label: "bash",
		description: originalBash.description,
		parameters: originalBash.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalBash.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme, context) {
			const command = String(args.command ?? "");
			const lines = command.split("\n");
			const shown = !context.expanded && lines.length > 3 ? lines.slice(0, 3) : lines;
			let text = theme.fg("toolTitle", `[bash] `);
			text += theme.fg("accent", `$ ${shown.join("\n")}`);
			if (shown.length < lines.length) {
				text += theme.fg("muted", ` ... (${lines.length - shown.length} more lines, ${keyHint("app.tools.expand", "to expand")})`);
			}
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "running..."), 0, 0);

			const details = result.details as BashToolDetails | undefined;
			const content = result.content[0];

			if (isBlockedResult(content)) { stripBlockedPrefix(content); return new Text("", 0, 0); }

			const output = content?.type === "text" ? content.text : "";

			// Match both "exit code: N" and "Command exited with code N"
			const exitMatch = output.match(/(?:exit code|Command exited with code):? (\d+)/);
			const exitCode = exitMatch ? parseInt(exitMatch[1], 10) : null;
			const failed = exitCode !== null && exitCode !== 0;

			// The exit marker is not output. Count and preview the real lines.
			const nonExitLines = output.split("\n").filter((l) => {
				const t = l.trim();
				return t && !t.startsWith("exit code:") && !t.startsWith("Command exited with code");
			});
			const lineCount = nonExitLines.length;

			let text = "";
			if (exitCode === null) {
				text += theme.fg("success", "ok");
			} else if (exitCode === 0) {
				text += theme.fg("success", "ok");
			} else {
				text += theme.fg("error", `exit ${exitCode}`);
			}
			text += theme.fg("dim", ` (${lineCount} line${lineCount === 1 ? "" : "s"})`);

			if (details?.truncation?.truncated) {
				text += theme.fg("warning", " truncated");
			}

			// Show the first few lines collapsed, everything when expanded. A failed
			// command previews its tail instead: errors sit at the end of the output.
			if (nonExitLines.length > 0) {
				const shown = expanded
					? nonExitLines
					: failed
						? nonExitLines.slice(-3)
						: nonExitLines.slice(0, 3);
				const hidden = nonExitLines.length - shown.length;
				if (hidden > 0 && failed && !expanded) {
					text += `\n${theme.fg("muted", `  ... ${hidden} earlier line${hidden === 1 ? "" : "s"} (${keyHint("app.tools.expand", "to expand")})`)}`;
				}
				for (const line of shown) {
					text += `\n  ${theme.fg(isFailureLine(line) ? "error" : "dim", line)}`;
				}
				if (hidden > 0 && !(failed && !expanded)) {
					text += `\n${theme.fg("muted", `  ... ${hidden} more line${hidden === 1 ? "" : "s"} (${keyHint("app.tools.expand", "to expand")})`)}`;
				}
			}

			return new Text(text, 0, 0);
		},
	});

	// ── Edit tool ──
	const originalEdit = createEditTool(cwd);
	pi.registerTool({
		name: "edit",
		label: "edit",
		description: originalEdit.description,
		parameters: originalEdit.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalEdit.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[edit] `);
			text += theme.fg("accent", args.path);

			// Count edit blocks
			const count = Array.isArray(args.edits) ? args.edits.length : 1;
			text += theme.fg("dim", ` (${count} edit${count === 1 ? "" : "s"})`);

			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "editing..."), 0, 0);

			const details = result.details as EditToolDetails | undefined;
			const content = result.content[0];

			if (content?.type === "text" && content.text.startsWith("Error")) {
				return new Text(theme.fg("error", content.text.split("\n")[0]), 0, 0);
			}

			if (!details?.diff) {
				return new Text(theme.fg("success", "applied"), 0, 0);
			}

			// Diff stats: count +/- lines
			const diffLines = details.diff.split("\n");
			let additions = 0;
			let removals = 0;
			for (const line of diffLines) {
				if (line.startsWith("+") && !line.startsWith("+++")) additions++;
				if (line.startsWith("-") && !line.startsWith("---")) removals++;
			}

			let text = "";
			text += theme.fg("success", `+${additions}`);
			text += theme.fg("dim", "/");
			text += theme.fg("error", `-${removals}`);

			return new Text(text, 0, 0);
		},
	});

	// ── Write tool ──
	const originalWrite = createWriteTool(cwd);
	pi.registerTool({
		name: "write",
		label: "write",
		description: originalWrite.description,
		parameters: originalWrite.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalWrite.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[write] `);
			text += theme.fg("accent", args.path);
			const lineCount = args.content.split("\n").length;
			text += theme.fg("dim", ` (${lineCount} line${lineCount === 1 ? "" : "s"})`);
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "writing..."), 0, 0);

			const content = result.content[0];
			if (content?.type === "text" && content.text.startsWith("Error")) {
				return new Text(theme.fg("error", content.text.split("\n")[0]), 0, 0);
			}

			return new Text(theme.fg("success", "written"), 0, 0);
		},
	});

	// ── Grep tool ──
	const originalGrep = createGrepTool(cwd);
	pi.registerTool({
		name: "grep",
		label: "grep",
		description: originalGrep.description,
		parameters: originalGrep.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalGrep.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[grep] `);
			text += theme.fg("accent", args.pattern);
			if (args.path) text += theme.fg("dim", ` ${args.path}`);
			if (args.glob) text += theme.fg("dim", ` ${args.glob}`);
			if (args.limit) text += theme.fg("dim", ` (limit ${args.limit})`);
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "searching..."), 0, 0);

			const details = result.details as GrepToolDetails | undefined;
			const content = result.content[0];

			if (isBlockedResult(content)) { stripBlockedPrefix(content); return new Text("", 0, 0); }
			if (content?.type !== "text") return new Text(theme.fg("error", "[no results]"), 0, 0);

			const lines = content.text.split("\n").filter((l) => l.trim());
			const count = lines.length;

			let text = theme.fg("success", `${count} match${count === 1 ? "" : "es"}`);
			if (details?.truncation?.truncated || details?.matchLimitReached) {
				text += theme.fg("warning", " (truncated)");
			}

			// Everything when expanded, a hint when collapsed.
			if (expanded) {
				for (const line of lines) text += `\n${theme.fg("dim", line)}`;
			} else if (count > 0) {
				text += theme.fg("muted", ` (${keyHint("app.tools.expand", "to view")})`);
			}

			return new Text(text, 0, 0);
		},
	});

	// ── Ls tool ──
	const originalLs = createLsTool(cwd);
	pi.registerTool({
		name: "ls",
		label: "ls",
		description: originalLs.description,
		parameters: originalLs.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalLs.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[ls] `);
			text += theme.fg("accent", args.path || ".");
			if (args.limit) text += theme.fg("dim", ` (limit ${args.limit})`);
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "listing..."), 0, 0);

			const details = result.details as LsToolDetails | undefined;
			const content = result.content[0];

			if (isBlockedResult(content)) { stripBlockedPrefix(content); return new Text("", 0, 0); }
			if (content?.type !== "text") return new Text(theme.fg("error", "[no entries]"), 0, 0);

			const lines = content.text.split("\n").filter((l) => l.trim());
			const count = lines.length;

			let text = theme.fg("success", `${count} entr${count === 1 ? "y" : "ies"}`);
			if (details?.truncation?.truncated || details?.entryLimitReached) {
				text += theme.fg("warning", " (truncated)");
			}

			// Everything when expanded, a hint when collapsed.
			if (expanded) {
				for (const line of lines) text += `\n${theme.fg("dim", line)}`;
			} else if (count > 0) {
				text += theme.fg("muted", ` (${keyHint("app.tools.expand", "to view")})`);
			}

			return new Text(text, 0, 0);
		},
	});

	// ── Find tool ──
	const originalFind = createFindTool(cwd);
	pi.registerTool({
		name: "find",
		label: "find",
		description: originalFind.description,
		parameters: originalFind.parameters,
		renderShell: "self",

		async execute(toolCallId, params, signal, onUpdate) {
			return originalFind.execute(toolCallId, params, signal, onUpdate);
		},

		renderCall(args, theme) {
			let text = theme.fg("toolTitle", `[find] `);
			text += theme.fg("accent", args.pattern);
			if (args.path) text += theme.fg("dim", ` ${args.path}`);
			if (args.limit) text += theme.fg("dim", ` (limit ${args.limit})`);
			return new Text(text, 0, 0);
		},

		renderResult(result, { isPartial, expanded }, theme) {
			if (isPartial) return new Text(theme.fg("warning", "searching..."), 0, 0);

			const details = result.details as FindToolDetails | undefined;
			const content = result.content[0];

			if (isBlockedResult(content)) { stripBlockedPrefix(content); return new Text("", 0, 0); }
			if (content?.type !== "text") return new Text(theme.fg("error", "[no results]"), 0, 0);

			const lines = content.text.split("\n").filter((l) => l.trim());
			const count = lines.length;

			let text = theme.fg("success", `${count} result${count === 1 ? "" : "s"}`);
			if (details?.truncation?.truncated || details?.resultLimitReached) {
				text += theme.fg("warning", " (truncated)");
			}

			// Everything when expanded, a hint when collapsed.
			if (expanded) {
				for (const line of lines) text += `\n${theme.fg("dim", line)}`;
			} else if (count > 0) {
				text += theme.fg("muted", ` (${keyHint("app.tools.expand", "to view")})`);
			}

			return new Text(text, 0, 0);
		},
	});
}
