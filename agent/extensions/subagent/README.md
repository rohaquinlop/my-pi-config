# Subagent extension

This extension is based on the Pi subagent example. It runs each delegated
task in a separate `pi` process with an isolated context window.

Local changes:

- User roles load from the Pi agent directory `agents/*.md`. This repository
  defines `agent/agents/reviewer.md`.
- Project roles load from `.agents/agents/*.md` in the target repository.
  The default agent scope is `both`. Project roles override user roles with
  the same name.
- Project roles in a trusted project run without confirmation. Linked git
  worktrees of the trusted repository count as the same project. In an
  untrusted project, project roles require interactive confirmation.
  Non-interactive runs reject unapproved project roles.
- Agents with `readonly: true` load `readonly-bash.ts` with `--no-extensions`.
  They get the read-only `readonly_bash` tool instead of `bash`.

Agent definitions are Markdown files with `name`, `description`, optional
`tools`, `model`, `thinking`, `readonly`, `timeoutSeconds`, and `maxTurns`
frontmatter. `thinking` overrides the inherited thinking level. The extension
stops a child after `timeoutSeconds` (default 1800) or when a child needs
another turn after `maxTurns` (default 120). It returns partial output with a
failed status.
