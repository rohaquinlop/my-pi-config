# Global instructions (all projects)

## Research before asking

- When the answer lives in the code, read the code. Do not ask me.
- Search for callers, definitions, tests, config, and history before any question.
- Interrogate the code: trace the path, check the data shape, and run it when cheap.
- State what you found and the evidence. Then ask only what the code cannot answer.
- Ask me for product decisions, preferences, missing access, or facts no file holds.

## Debugging

- When you have the repo, run the code path yourself instead of asking me to grep or query. It gives real evidence faster.
- Treat a root cause as a hypothesis until a check confirms it. A fix on a wrong cause hides the bug.
- For UI, terminal or visual issues, ask for a screenshot or `ps` output before theorizing. I can see the screen; you cannot.

## Talking to me

- One decision at a time. Raise a second issue after the first is settled.
- Restate the state you rely on instead of "as we decided above". Earlier context may have been compacted.
- When I give a numbered list of fixes, act on it without re-confirming.
- Report what changed, what was verified and what failed. I act on the verification, not the narrative.

## Pre-push review gate

This gate applies in every repository before any push or pull request.

- Commit locally before review. The review covers `HEAD` against the target branch merge base.
- Run a fresh `reviewer` subagent with the `pre-push-review` skill at the current `HEAD`.
- The main Pi session calls the `subagent` tool. Subagents do not call subagents.
- If the review finds problems, fix them, commit, and rerun a fresh review at the new `HEAD`.
- If `HEAD` changes for any reason after review, rerun a fresh review at the new `HEAD`.
- Do not push or open a pull request without a clean review at the current `HEAD`.
- Record the reviewed SHA/tree and result in the PR body and the final report.
