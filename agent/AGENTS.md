# Pi Agent System

> **Conventions only.** Architecture and wiring facts live in the repository
> [`README.md`](../README.md): agent precedence and merge rules, model tiers,
> pipeline/loop chaining, the extension tool list, and the extension runtime
> dependency steps.
>
> The delegation guidance, agent roster, intent routing, and tool-selection advice
> are generated at startup by `register-agents.ts` from the agent `.md` files and
> injected at the top of the system prompt. They are deliberately **not** repeated
> here — a second copy in different words is a second thing to keep in sync.
> To change an agent's model, tools, or connector, edit its `.md` file in
> `extensions/agents/`.

## Available Skills

Skills load on-demand when a task matches their description. Use `read` to load a
skill's `SKILL.md` for full instructions. Resolve relative paths in skill files
against the skill directory.

| Skill | Purpose |
|---|---|
| `create-pr` | GitHub PR creation with generated title/body from `git diff` |
| `git-commit` | Conventional Commits workflow — load before any `git commit` |
| `hallmark` | Anti-AI-slop design for pages, audits, redesigns |
| `handoff` | Compact conversation into a handoff document for another agent |
| `init` | Scan a project and generate or update its `AGENTS.md` |
| `plan-clarifier` | Interactive plan clarification with multiple-choice UI |
| `release-notes` | Generate release notes and publish via `gh release create` |

Skills are unavailable inside subagents — pi-subagents spawns children with
`--no-skills`. Anything skill-driven has to happen in the main agent.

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
it validates against an allowlist and parses JSON. The `worker` subagent is the only
agent with `safe_bash`, so route shell-driven GitHub work there.

Common subcommands: `gh pr create|list|view|edit`, `gh issue`, `gh repo`, `gh api`.

### Skill Dedup

Before recording a new skill, check existing skills to avoid duplicates:

- List installed skills: `ls ~/.pi/agent/skills/`
- Match on functional overlap, not exact name. `git-commit` covers commit workflows → discard `commit-message`.
- Only record when no existing skill covers the workflow.
