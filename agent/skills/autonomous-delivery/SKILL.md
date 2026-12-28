---
name: autonomous-delivery
description: >
  Run a batch of issues and pull requests to completion with minimal user input:
  collect product decisions once, work in isolated worktrees, open PRs, wait for
  CI, review, merge, and close issues. Use when the user explicitly grants
  autonomy over a repo's open issues or PRs, says to work without their input
  or merge approvals, or asks to close all issues autonomously.
---

# Autonomous delivery

This skill turns an explicit autonomy grant into a repeatable delivery loop. The user should need to answer only one message: the decision gate. After that, continue through implementation, PR creation, CI, merge, and issue closure without waiting for the user.

Use this skill only when the user grants autonomy. Examples: "work autonomously", "close all the issues without waiting for my merges", "you do not need my approval to merge". For a normal task, keep the default rules: do not commit, push, or merge unless asked.

Follow repo instructions first. Read `AGENTS.md`, project skills, and the repo workflow before running commands.

## Phase 1 — Recon

Read-only. Do not create branches or edit files.

1. Run `git status --short` and preserve unrelated changes.
2. Fetch and inspect open work:
   - open issues with bodies and comments
   - open PRs with base/head, mergeability, CI status, and review decision
   - stacks (`gh stack view` when available)
   - merge settings and recent merge commits (`gh repo view --json ...`; `git log --merges`)
3. Read the repo's check command, test policy, branch and PR conventions, and role list.
4. Map dependencies and conflicts between issues: shared files, stacked changes, order constraints.
5. Note the repo's release status and current conventions in instruction files. Do not invent breaking-change, version, or compatibility claims.

## Phase 2 — Decision gate

This is the only planned user input. Ask once, before implementation.

1. Collect every product decision that blocks any issue in scope. A decision is a user-facing default, scoring rule, compatibility choice, scope cut, or behavior choice that the repo docs and issues do not settle.
2. Do not ask for facts that code, issues, or history can answer. Research first.
3. Present all decisions in one message. For each item, give the issue number, the question, the options with trade-offs, your recommendation, and the evidence.
4. End with: "Answer each item by number or say `accept all recommendations`."
5. Wait for the answer. Do not start implementation before it arrives.
6. Record each settled decision durably before coding. Comment on the linked issue or write the decision into the run plan. Later readers must not depend on chat history.
7. This batch is the one exception to the global one-decision-at-a-time rule. Ask no other product questions during the run unless a stop condition occurs.

If the user gave no autonomy grant, stop here and ask for the grant.

## Phase 3 — Work plan and lanes

Write a short plan in chat before coding:

- Order issues by dependency. Merge foundational changes first.
- Put dependent issues in one stack; keep independent lanes separate.
- Use one isolated worktree per issue or lane, outside the main checkout (for example `/tmp/<repo>-<issue>`). Keep the main checkout on the default branch.
- Do not mix unrelated issues in one PR unless the repo uses umbrella PRs.
- Assign shared-file ownership. Keep one writer per shared file at a time.
- Use repo roles for delegation when available. The lead owns integration, verification, and the final report.
- Split an issue when one subagent brief cannot finish below its turn cap.
- Require a checkpoint commit before a subagent approaches its turn cap.

Create a branch per issue. Use branch names that match repo conventions.

## Phase 4 — Per-issue loop

Repeat until the issue is merged and closed, or a stop condition fires:

1. Read the issue body and comments. Read the recorded decisions.
2. Implement on the branch. Delegate scoped work when the repo has suitable roles. Give every brief the issue contract, allowed paths, required reads, and verification command. Give the subagent a stop condition and a checkpoint commit rule.
3. Add or update tests. Never edit fixtures or expectations to hide a failure.
4. Run the repo's full check command. Fix failures. Do not report completion without exit code 0. Redirect long logs and print only the failing lines or a short tail.
5. Inspect subagent handoffs and the actual diff. Do not trust a summary alone.
6. Commit locally with the repo's commit skill. Group changes by concern.
7. Run the pre-push review gate from `AGENTS.md` at current `HEAD` with a fresh `reviewer` subagent and the `pre-push-review` skill.
8. Fix all blocking findings in one commit. Rerun the check command. Run one fresh follow-up review with the last reviewed SHA, prior findings, and target branch.
9. Push the branch. Open the PR with the repo's `create-pr` skill. Link the issue. Record the reviewed SHA/tree, scope, result, and deferred findings in the PR body. File each deferred non-blocking finding as a new issue unless the user explicitly says not to, and add the issue number to the PR body.
10. Wait for CI in one bounded bash loop. Check status every 30–180 seconds until all checks complete. Treat a missing check list as pending. Do not spend one model turn per poll. Do not hammer the API.
11. On a CI failure: read the failed job log, fix the cause, rerun the check command, commit, and run a fresh pre-push review at the new `HEAD`. Push and update the PR body. Repeat until CI is green.
12. If the base branch moved, rebase or merge the base according to repo practice. Resolve conflicts, rerun the check command, and run a fresh review at the new `HEAD`. Push with `--force-with-lease` when history changed, and update the PR body SHAs.

Do not merge while any check is pending or failing. Do not merge while a blocking review finding is open at current `HEAD`. Do not merge a branch whose reviewed SHA/tree differs from its current SHA/tree.

## Token efficiency

Long context replays cost tokens on every turn. Apply these rules without skipping the review gate:

- Keep tool output small. Use filtered `rg`, range reads, `--stat`, and short tails.
- Batch independent read-only commands into one turn.
- Prefer one bounded wait command over repeated sleep turns.
- Keep each subagent brief small enough to finish below its turn cap.
- Keep reviewer independence. Do not lower reviewer quality to save tokens.
- Change compaction or thinking settings only after a bounded trial and user approval.
- Record failed subagent runs and retries in the final report.

## Token trial protocol

Use this protocol before changing compaction or thinking settings:

1. Pick two issues of similar size and file spread.
2. Measure the first run: prompt tokens, output tokens, cost, turns, review rounds, and failed runs.
3. Change one setting only: compaction threshold or thinking level.
4. Run the second issue with the same turn cap, check command, and review gate.
5. Keep the change only when cost falls and rework does not rise.
6. Revert the setting when the trial fails or is inconclusive.
7. Ask the user for approval before any global setting change.

## Phase 5 — Merge and close

Merge only when the PR is merge-ready:

- all required CI checks exist and pass
- the pre-push review is clean at the current `HEAD`
- the PR is mergeable with no conflicts
- no unresolved human change request blocks the merge
- the change follows the settled decisions

Use the merge method the repo uses. Read repo settings and recent merge commits first. For a stack, merge in order with the stack command when available. After each base merge, sync the next PR in the stack. If a merge creates a conflict, return to the rebase step for that PR.

After a merge:

1. Fast-forward the main checkout.
2. Verify the issue closed. If it did not, close it with a comment that names the PR.
3. Remove the merged worktree and prune stale worktrees.
4. Return to the next issue.

Record deferred non-blocking findings in the PR body. File each deferred non-blocking finding as a new issue unless the user explicitly says not to. Do not wait for the user to ask. Record each issue number in the PR body and final report. Do not lose them.

## Phase 6 — Final report

End the run with:

- merged PRs and closed issues, with numbers
- changed files or areas
- validation results, including CI and the final check command
- residual risks and deferred findings, with issue numbers

Also verify the main checkout is clean and matches the remote default branch.

## Stop conditions

Stop and ask one short question when:

- a missed product decision blocks implementation
- blocking review findings do not shrink after two finding rounds
- CI fails for a reason outside the repo, such as missing secrets or access
- a merge conflict needs a product decision
- branch protection, review rules, or permissions block the merge
- the user pushes or changes `HEAD` during the run
- work would require a destructive or irreversible action

State what you tried, the evidence, and the specific decision needed. Then wait.

## Hard rules

- Never merge red, unreviewed, or conflicting work.
- Never reuse an old review after `HEAD` changes.
- Never skip the check command or report a pass without running it.
- Never overwrite unrelated changes or another agent's work.
- Never force-push a shared branch without `--force-with-lease`.
- Never wait in an unbounded loop.
- Never dump a full log or file into the main context. Filter it first.
- Never give a subagent a brief that cannot finish below its turn cap.
- Never change global compaction or thinking settings without a bounded trial and user approval.
- Never ask a second batch of product questions without a stop condition.
- Keep the main checkout on the default branch and clean for fast-forwards.
- Keep one writer per shared file.
- Follow repo instructions when they differ from this skill.
