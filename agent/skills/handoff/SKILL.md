---
name: handoff
description: Compact the current conversation into a handoff document for another agent to pick up. Use when the user says "handoff", asks to save context for the next session, or needs to pass work to a fresh agent.
---

Write a handoff document summarising the current conversation so a fresh agent can continue the work. Save it to `~/.pi/handoffs/<slug>.md` (create the directory if needed) — not the current workspace, and not a session-specific scratchpad, since a future session must be able to find it by a stable path. Pick `<slug>` from the task at hand. State the full saved path in your final response.

Include a "suggested skills" section in the document, which suggests skills that the agent should invoke.

Do not duplicate content already captured in other artifacts (PRDs, plans, ADRs, issues, commits, diffs). Reference them by path or URL instead.

Redact any sensitive information, such as API keys, passwords, or personally identifiable information.

If the user passed arguments, treat them as a description of what the next session will focus on and tailor the doc accordingly.
