/**
 * Trigger-clause parsing and matching for the skill-hints extension.
 *
 * Pure: no pi import, no filesystem, no clock. `tests/skill-hints.test.ts`
 * drives every branch. The extension supplies the parsed skill descriptions.
 *
 * The trigger phrases come from the same `description` string the model reads
 * in its skill list, so a phrase edit needs no second file. `description` is
 * the only field that reaches both consumers.
 */

/**
 * The skills this extension may hint. The order doubles as the ranking order
 * inside a tier, so it stays fixed and readable.
 */
export const OPT_IN_SKILLS: readonly string[] = ["git-commit", "create-pr", "init", "inline-review"];

/** One loaded skill, in the shape the extension reads from the prompt options. */
export interface SkillSource {
	name: string;
	description: string;
	filePath: string;
	disableModelInvocation?: boolean;
}

export interface TriggerClause {
	phrases: string[];
	vetoes: string[];
}

export interface CompiledPattern {
	/** The clause fragment this pattern came from, for the log. */
	phrase: string;
	regex: RegExp;
	/** A strong pattern matches alone. A weak one needs a second hit. */
	strong: boolean;
}

export interface CompiledClause {
	patterns: CompiledPattern[];
	vetoes: CompiledPattern[];
}

export interface SkillMatch {
	name: string;
	filePath: string;
	phrase: string;
	tier: "strong" | "weak";
}

/** A candidate that did not become a hint, with the phrase that got it that far. */
export interface SkillSkip {
	name: string;
	reason: string;
	phrase?: string;
}

/** Clause markers, checked in this order. The first one found wins. */
const CLAUSE_MARKERS = ["invoke whenever", "invoke when", "use when"] as const;
const VETO_MARKER = "do not use for:";

/**
 * Words that carry no trigger signal. Dropping them is what lets one pattern
 * cover "commit changes", "commit the changes", and "commit my changes".
 * Question words and pronouns stay, so a pattern never widens too far.
 */
const FUNCTION_WORDS = new Set([
	"a", "an", "the", "my", "your", "our", "their", "its",
	"this", "that", "these", "those", "of", "to", "for", "in",
	"on", "at", "and", "or", "with", "via", "from", "it",
	"is", "are", "was", "were", "be", "been", "has", "have", "had",
]);

const MAX_PHRASE_WORDS = 6;
const MIN_PHRASE_CHARS = 3;
/** Up to two words may sit between two phrase words, after the mandatory space. */
const GAP = "\\s+(?:\\w+\\s+){0,2}";

const LEAD_INS = [
	/^the user says:?\s*/i,
	/^the user asks to\s*/i,
	/^the user asks\s*/i,
	/^the user writes:?\s*/i,
	/^setting up\s*/i,
	/^to\s*/i,
];

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Take the quoted spans of a fragment when it holds any. */
function quotedSpans(text: string): string[] {
	return [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

function cleanFragment(fragment: string): string {
	let value = fragment.trim().replace(/[.;:]+$/, "").trim();
	for (const lead of LEAD_INS) {
		const next = value.replace(lead, "");
		if (next !== value) value = next.trim();
	}
	return value.replace(/^["']|["']$/g, "").trim();
}

function splitFragments(text: string): string[] {
	const fragments: string[] = [];
	for (const chunk of text.split(";")) {
		const quoted = quotedSpans(chunk);
		if (quoted.length > 0) {
			fragments.push(...quoted);
			continue;
		}
		for (const part of chunk.split(/,|\s+or\s+/)) {
			const cleaned = cleanFragment(part);
			if (cleaned) fragments.push(cleaned);
		}
	}
	return fragments;
}

/**
 * Read the trigger clause of a description. The clause starts at the first
 * marker and the veto list starts at `Do not use for:`. Text after the veto
 * list is ignored.
 */
export function parseTriggerClause(description: string): TriggerClause {
	const lowered = description.toLowerCase();
	let start = -1;
	let markerLength = 0;
	for (const marker of CLAUSE_MARKERS) {
		const index = lowered.indexOf(marker);
		if (index !== -1 && (start === -1 || index < start)) {
			start = index;
			markerLength = marker.length;
		}
	}
	if (start === -1) return { phrases: [], vetoes: [] };

	const head = description.slice(start + markerLength);
	const vetoIndex = head.toLowerCase().indexOf(VETO_MARKER);
	const phraseText = vetoIndex === -1 ? head : head.slice(0, vetoIndex);
	const vetoText = vetoIndex === -1 ? "" : head.slice(vetoIndex + VETO_MARKER.length);

	return { phrases: splitFragments(phraseText), vetoes: splitFragments(vetoText) };
}

/** Compile one fragment into an anchored pattern with a gap allowance. */
export function compilePhrase(phrase: string): CompiledPattern | undefined {
	const tokens = phrase.toLowerCase().match(/[a-z0-9][a-z0-9._/-]*/g) ?? [];
	const content = tokens.filter((token) => !FUNCTION_WORDS.has(token));
	if (tokens.length === 0 || tokens.length > MAX_PHRASE_WORDS) return undefined;
	if (content.length === 0) return undefined;
	if (content.join("").length < MIN_PHRASE_CHARS) return undefined;

	const body = content.map(escapeRegex).join(GAP);
	try {
		return {
			phrase,
			regex: new RegExp(`\\b${body}\\b`),
			// A filename or a slash command carries enough signal on its own.
			strong: content.length >= 2 || /[._/-]/.test(content[0]),
		};
	} catch {
		return undefined;
	}
}

export function compileClause(description: string): CompiledClause {
	const clause = parseTriggerClause(description);
	return {
		patterns: clause.phrases.map(compilePhrase).filter((pattern): pattern is CompiledPattern => pattern !== undefined),
		vetoes: clause.vetoes.map(compilePhrase).filter((pattern): pattern is CompiledPattern => pattern !== undefined),
	};
}

/**
 * Prompts that bound their own scope. A limiter suppresses every hint: the
 * work is already small enough that reading a `SKILL.md` costs more than it
 * saves.
 */
export const SCOPE_LIMITERS: RegExp[] = [
	/\b(this|that|the)\s+(line|function|method|variable|import|typo|comment|string)\b/,
	/\b(one|single|1)\s+(line|file|function|change)\b/,
	/\b(quick|quickly|just|simply|small|tiny|trivial|minor)\b/,
	/\b(rename|typo|indent|formatting|whitespace)\b/,
];

/** True when the prompt bounds its own scope, so no hint is warranted. */
export function scopeLimited(prompt: string): boolean {
	const lowered = prompt.toLowerCase();
	return SCOPE_LIMITERS.some((limiter) => limiter.test(lowered));
}

/**
 * Match a prompt against the opted-in skills. A veto cancels a skill. A strong
 * phrase matches alone. A weak phrase needs a second weak hit. Strong matches
 * rank first; inside a tier the opt-in order decides.
 */
export function matchSkills(
	prompt: string,
	sources: SkillSource[],
): { matches: SkillMatch[]; skips: SkillSkip[] } {
	const lowered = prompt.toLowerCase();
	const matches: SkillMatch[] = [];
	const skips: SkillSkip[] = [];

	for (const name of OPT_IN_SKILLS) {
		const source = sources.find((candidate) => candidate.name === name);
		if (!source) continue;
		if (source.disableModelInvocation) {
			skips.push({ name, reason: "model-invocation-disabled" });
			continue;
		}

		const clause = compileClause(source.description);
		if (clause.patterns.length === 0) {
			skips.push({ name, reason: "no-clause" });
			continue;
		}

		// Match before vetoing: a veto on a skill that never matched is noise in
		// the log, and the log is how the false-positive rate gets judged.
		const strong = clause.patterns.find((pattern) => pattern.strong && pattern.regex.test(lowered));
		const weak = strong ? [] : clause.patterns.filter((pattern) => !pattern.strong && pattern.regex.test(lowered));
		const hit = strong ?? (weak.length >= 2 ? weak[0] : undefined);
		if (!hit) continue;

		if (clause.vetoes.some((veto) => veto.regex.test(lowered))) {
			skips.push({ name, reason: "veto", phrase: hit.phrase });
			continue;
		}

		matches.push({
			name,
			filePath: source.filePath,
			phrase: hit.phrase,
			tier: strong ? "strong" : "weak",
		});
	}

	matches.sort((left, right) => {
		const rank = (match: SkillMatch) => (match.tier === "strong" ? 0 : 1);
		return rank(left) - rank(right) || OPT_IN_SKILLS.indexOf(left.name) - OPT_IN_SKILLS.indexOf(right.name);
	});

	return { matches, skips };
}

/** The line the model reads. Advisory wording: a wrong hint costs a read. */
export function buildHintText(match: SkillMatch): string {
	return (
		`Skill hint: \`${match.name}\` may apply to this request. ` +
		`Read ${match.filePath} before you act on it. ` +
		"If it does not apply, ignore this line."
	);
}

/** What the collapsed box header shows. */
export interface SkillHintDetail {
	name: string;
	filePath: string;
	phrase: string;
	tier: string;
}

/** The structured payload a renderer needs, kept out of the model-facing text. */
export function toHintDetails(matches: SkillMatch[]): SkillHintDetail[] {
	return matches.map((match) => ({
		name: match.name,
		filePath: match.filePath,
		phrase: match.phrase,
		tier: match.tier,
	}));
}

/** `git-commit, init` — the names on the collapsed header line. */
export function summarizeHintNames(hints: SkillHintDetail[]): string {
	return hints.map((hint) => hint.name).join(", ");
}

/** The expanded box body: one block per hint, with the path and the matched phrase. */
export function renderHintsMarkdown(hints: SkillHintDetail[]): string {
	return hints
		.map((hint) =>
			[
				`**${hint.name}**`,
				"",
				`Read \`${hint.filePath}\` before you act on the request.`,
				"",
				`Matched phrase: "${hint.phrase}" (${hint.tier}).`,
			].join("\n"),
		)
		.join("\n\n");
}
