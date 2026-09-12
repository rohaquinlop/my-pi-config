/**
 * Minimal frontmatter parser for tests.
 *
 * Production code passes pi's `parseFrontmatter` into `readAgentDir`; tests pass
 * this stub so the suite runs without the pi package or any dependency.
 * It understands the subset the agent files use: flat `key: value` lines.
 */

export function parseAgentFrontmatter(raw: string): { frontmatter: Record<string, string> } {
	const frontmatter: Record<string, string> = {};
	if (!raw.startsWith("---\n")) return { frontmatter };

	const rest = raw.slice(4);
	const end = rest.indexOf("\n---");
	const head = end === -1 ? rest : rest.slice(0, end);

	for (const line of head.split("\n")) {
		if (!line.trim() || line.startsWith("#") || /^\s/.test(line)) continue;
		const idx = line.indexOf(":");
		if (idx === -1) continue;
		const key = line.slice(0, idx).trim();
		let value = line.slice(idx + 1).trim();
		if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
			value = value.slice(1, -1);
		}
		frontmatter[key] = value;
	}

	return { frontmatter };
}
