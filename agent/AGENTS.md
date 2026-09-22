# Pi Agent System

> **Conventions only.** Architecture and wiring facts live in the repository
> [`README.md`](../README.md): the extension tool list and the extension runtime
> dependency steps.

## Agent Conventions

### Implementation Completeness

When implementing a requested change, do the full high-quality implementation the codebase needs, not only the narrow visible patch.

- If you discover that another improvement is necessary to make the requested implementation correct, robust, maintainable, or production-ready, implement that improvement too.
- Do NOT leave known-necessary work as a "note", "next polish", TODO, or follow-up suggestion when it is within the current task's natural scope.
- Do NOT ship a weaker first pass while explicitly knowing the better implementation is needed.
- Expand scope proactively for supporting refactors, resolver precision, tests, types, error handling, state modeling, imports, local-scope handling, and similar enabling work.
- Only defer work when it is genuinely unrelated, risky/destructive, requires a product decision, or would be disproportionately large. In that case, say clearly why it was not done.
- Prefer fewer, complete, well-designed changes over quick partial patches.

### Committing changes

Only commit changes when asked for, never do it by your own if there's no explicit instruction by the user or skill mention.

Never commit `.sdd/` directory, only when asked to do it, if the directory exists don't commit it if your weren't asked to.

### Execution Continuity

See [`APPEND_SYSTEM.md`](./APPEND_SYSTEM.md) for the DONE/BLOCKED/FAILED response contract and continuation rules. Response style is owned by `pi-be-terse`; adjust it with `/be-terse:mode`.

### Python Workflow

Prefer `uv` whenever working with Python, if available. See [`UV.md`](./UV.md) for the full command reference.

### GitHub CLI

`gh` is available and authenticated. Prefer the `gh_cli` tool over raw `gh` in bash —
it validates against an allowlist and parses JSON.

Common subcommands: `gh pr create|list|view|edit`, `gh issue`, `gh repo`, `gh api`.

### Skill Dedup

Before recording a new skill, check existing skills to avoid duplicates:

- List installed skills: `ls ~/.pi/agent/skills/`
- Match on functional overlap, not exact name. `git-commit` covers commit workflows → discard `commit-message`.
- Only record when no existing skill covers the workflow.
