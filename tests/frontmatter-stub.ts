/**
 * Minimal frontmatter parser for tests.
 *
 * Production code passes pi's `parseFrontmatter` into `readAgentDir`; tests pass
 * this stub so the suite runs without the pi package or any dependency.
 * It understands the subset the prompt files use: flat `key: value` lines and
 * the `>` folded block scalar that the longer descriptions rely on.
 */

export function parseAgentFrontmatter(raw: string): { frontmatter: Record<string, string> } {
	const frontmatter: Record<string, string> = {};
	if (!raw.startsWith("---\n")) return { frontmatter };

	const rest = raw.slice(4);
	const end = rest.indexOf("\n---");
	const head = end === -1 ? rest : rest.slice(0, end);
	const lines = head.split("\n");

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (!line.trim() || line.startsWith("#") || /^\s/.test(line)) continue;
		const idx = line.indexOf(":");
		if (idx === -1) continue;
		const key = line.slice(0, idx).trim();
		let value = line.slice(idx + 1).trim();

		// A folded block scalar: `key: >` plus the indented lines below it.
		if (value === ">" || value === ">-" || value === "|" || value === "|-") {
			const block: string[] = [];
			for (let j = i + 1; j < lines.length; j++) {
				if (!/^\s/.test(lines[j]) || !lines[j].trim()) break;
				block.push(lines[j].trim());
			}
			frontmatter[key] = block.join(" ");
			continue;
		}

		if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.slice(1, -1);
		}
		frontmatter[key] = value;
	}

	return { frontmatter };
}
