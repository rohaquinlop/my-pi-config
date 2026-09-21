# Pi Configuration

Personal configuration for [Pi Coding Agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent), kept in Git so it can be shared across multiple machines.

This repository contains global Pi agent settings, instructions, extensions, skills, and prompt workflows.

## Contents

```text
~/.pi/
├── README.md                                 # This file
├── .gitignore                                # Ignored: sessions, node_modules, auth, MEMORY
│
├── bootstrap.sh                              # Fresh-machine setup
│
├── tests/                                    # Guidance unit tests (node --test tests/*.test.ts)
│   ├── delegation-guidance.test.ts           # Rendering, matching, determinism
│   ├── pi-hooks-output.test.ts               # Hook output capping + collapsed summary
│   ├── agent-setup.test.ts                   # Agent files, prompt ownership, model tiers
│   └── models-config.test.ts                 # Provider config, retired sync hook, startup check
│
└── agent/
    ├── settings.template.json                # Tracked, portable settings (no provider/model pinned)
    ├── settings.json                         # Per-machine, gitignored; seeded by bootstrap.sh
    ├── pi-subagents.config.json              # Subagent model tiers ($fast / $deep)
    ├── AGENTS.md                             # Agent conventions only
    ├── APPEND_SYSTEM.md                      # Execution continuity contract
    ├── UV.md                                 # Python uv workflow guide
    │
    ├── extensions/                           # Loaded at Pi startup
    │   ├── compact-tool-renderer.ts          # Ultra-compact tool call/result TUI rendering
    │   ├── working-words.ts                  # Real-time tool activity status display
    │   ├── plan-clarifier-ui.ts              # Interactive plan clarification TUI (↑↓/Space/Enter)
    │   ├── herdr-agent-state.ts              # Vendor-managed herdr integration (do not edit)
    │   ├── register-agents.ts                # Injects subagent delegation guidance (pi wiring)
    │   ├── pi-hooks.ts                       # Shell-command lifecycle hooks (hooks.json)
    │   ├── skill-hints.ts                    # Advisory skill hint on a matching prompt
    │   ├── deepseek-balance.ts               # DeepSeek account balance in the footer
    │   ├── lib/                              # Support modules, not auto-loaded by pi
    │   │   ├── delegation-guidance.ts        # Pure rendering + routing matcher (unit-tested)
    │   │   ├── hook-output.ts                # Pure hook output capping + summary (unit-tested)
    │   │   ├── skill-hints.ts                # Trigger-clause compiler + matcher (unit-tested)
    │   │   ├── skill-gates.ts                # Repository gates, injected runner (unit-tested)
    │   │   └── skill-hints-runner.ts         # Hint decision path + session state (unit-tested)
    │   ├── agents/                           # Agent definitions (override pi-subagents built-ins)
    │   │   ├── planner.md                    # Implementation planning
    │   │   ├── reviewer.md                   # Code and plan review
    │   │   ├── researcher.md                 # Web research
    │   │   ├── scout.md                      # Codebase recon
    │   │   └── worker.md                     # General-purpose implementation
    │   ├── fff/                              # ffgrep, fffind, fff-multi-grep (npm package)
    │   ├── gh-cli/                           # gh_cli tool (npm package)
    │   ├── web-research/                     # web_search, web_fetch, web_research (npm package)
    │   ├── pdf-reader/                       # read_pdf with page selection (npm package)
    │   └── deepseek-cache/                   # Cache telemetry written by pi-deepseek-cache (gitignored)
    │
    ├── skills/                               # Loaded on demand by intent
    │   ├── bro/                 SKILL.md     # Restate the last message in plain language
    │   ├── create-pr/           SKILL.md     # PR creation with generated title/body
    │   ├── git-commit/          SKILL.md     # Conventional Commits workflow
    │   ├── hallmark/            SKILL.md     # Anti-AI-slop design guidance
    │   ├── handoff/             SKILL.md     # Compact conversation into handoff document
    │   ├── init/                SKILL.md     # Scan project and generate AGENTS.md
    │   ├── inline-review/       SKILL.md     # Post inline PR review comments
    │   ├── plan-clarifier/      SKILL.md     # Plan clarification with multiple-choice UI
    │   └── release-notes/       SKILL.md     # Generate release notes via gh release
    │
    ├── npm/                                  # npm-installed pi packages (gitignored)
    └── git/                                  # Git-backed pi packages
```

## Extensions

| Extension | Description |
|---|---|
| `compact-tool-renderer.ts` | Overrides default `read`/`bash`/`edit`/`write`/`grep`/`ls`/`find` tool output with a single-line compact format, removing default box/padding for a cleaner TUI. |
| `working-words.ts` | Displays a real-time animated status line showing the current tool activity (e.g. "Reading file.ts", "Running npm test"). Controlled by `/working-words on\|off\|default`. |
| `plan-clarifier-ui.ts` | Registers the `clarification_ui` tool with ↑↓ keyboard navigation, Space/Enter selection, custom typed answers, dig-deeper follow-up, and leave-to-agent delegation. |
| `herdr-agent-state.ts` | Vendor-managed integration that reports agent state (working/blocked/idle) to herdr over a unix socket. Overwritten on herdr reinstall — don't edit. |
| `register-agents.ts` | Generates subagent delegation guidance and injects it at the top of the system prompt: when delegation pays for itself, which patterns are worth a spawn, intent → agent routing, and tool-selection advice. All derived from the agent `.md` frontmatter. It registers nothing and blocks nothing — pi-subagents owns agent parsing and registration. Also emits an advisory routing hint via the message channel when a prompt matches one of the five agents and hasn't bounded its own scope. Rendering and matching live in `extensions/lib/delegation-guidance.ts` and are unit-tested in `tests/`. |
| `agents/` | Agent definitions in Markdown with YAML frontmatter, read by pi-subagents from its `USER_AGENTS_DIR`. Files here override the package's built-ins by name. Each declares tools, model, thinking level, connector, and spawn permissions. |
| `fff/` | npm package registering `ffgrep`, `fffind`, and `fff-multi-grep` — frecency-ranked, typo-tolerant search. |
| `gh-cli/` | npm package registering `gh_cli` — allowlisted `gh` subcommands with JSON parsing and field extraction. |
| `web-research/` | npm package registering 3 tools: `web_search` (Brave Search / DuckDuckGo fallback), `web_fetch` (URL → Markdown via Readability), `web_research` (search + fetch top sources → research bundle). |
| `pdf-reader/` | npm package registering `read_pdf` tool — extracts text from PDFs with page selection, max-page limit, and truncation with temp-file fallback. |
| `pi-hooks.ts` | Declarative shell-command hooks for pi's lifecycle: `preToolUse` (block/mutate), `postToolUse` (report), `userPromptSubmit` (block/inject), `sessionStart`, `sessionEnd`. Config in `~/.pi/agent/hooks.json` (global) and `.pi/hooks.json` (project). Hook output renders collapsed (ctrl+o expands). See [Pi Hooks](#pi-hooks) below. |
| `deepseek-balance.ts` | Shows the DeepSeek account balance in the footer when a DeepSeek model is active. Reads `auth.json` or `DEEPSEEK_API_KEY`, throttled to one request per minute. |
| `skill-hints.ts` | Adds a collapsible hint box when a prompt clearly asks for a skill workflow, so the model reads the `SKILL.md` without a typed `/skill:name`. The box names the skill and expands to its path, like pi's skill-invocation block. Matching, gates, and the decision path live in `extensions/lib/skill-hints*.ts` and `skill-gates.ts`, unit-tested in `tests/`. Controlled by `/skill-hints:status`. See [Skill hints](#skill-hints) below. |

### Extension-provided tools

| Tool | Provided by |
|---|---|
| `ffgrep`, `fffind`, `fff-multi-grep` | `fff/` |
| `gh_cli` | `gh-cli/` |
| `web_search`, `web_fetch`, `web_research` | `web-research/` |
| `read_pdf` | `pdf-reader/` |
| `clarification_ui` | `plan-clarifier-ui.ts` |
| `safe_bash` | pi-subagents (worker children) |
| `subagent`, `pipeline`, `loop` | pi-subagents |

The display and telemetry extensions add no tools: `compact-tool-renderer.ts`,
`working-words.ts`, `deepseek-balance.ts`, `pi-hooks.ts` (hooks only),
`skill-hints.ts` (one command), and the vendor-managed `herdr-agent-state.ts`.

### Skill hints

pi lists every skill with its description and leaves the load decision to the
model. It often skips it, so a typed `/skill:name` is the only reliable path.
`skill-hints.ts` closes that gap without taking the decision away.

- On a match it adds a collapsible box naming the skill, plus the line that
  tells the model to read it. Collapsed, the box reads
  `[skill hint] git-commit · (ctrl+o to expand)`; expanded, it shows each
  skill's `SKILL.md` path and the phrase that matched. It never forces a read,
  never injects the skill body, never blocks.
- Two hints per turn at most, one line each.
- Candidates come from the description's trailing clause, so one string serves
  both the model and the matcher.
- Repository skills carry a gate: `git-commit` needs a dirty worktree,
  `create-pr` needs a branch ahead of the default one.
- Suppressed when the prompt bounds its own scope, when the user typed
  `/skill:name`, or when the session already read that `SKILL.md`.
- Any error means no hint. The prompt always proceeds untouched.
- Every decision lands in `agent/var/skill-hints.log`; `/skill-hints:status`
  appends a collapsible entry with the last 10 log lines and the log path.

**Writing the trigger clause.** A skill opts in by ending its `description`
with quoted user phrasings and an optional veto list:

```yaml
description: >
  Generic git commit workflow and commit message conventions. Invoke when the
  user says: "commit the changes", "commit and push", "stage the changes".
  Do not use for: "show my last commit", "commit history".
```

Quoted phrases are taken verbatim, tolerate up to two words between their own
words, and tier by length: two words or more is strong and matches alone, one
word is weak and needs a second hit. A token that looks like a filename, such
as `AGENTS.md`, counts as strong. A `Do not use for:` hit cancels the skill.

Adding a skill to `OPT_IN_SKILLS` in `extensions/lib/skill-hints.ts` is the
only code change a new opt-in needs.

### Pi Hooks

`pi-hooks.ts` adds Claude-Code-style lifecycle hooks implemented as plain shell
commands, configured as JSON. Each matched hook gets a JSON payload on stdin.

**Config locations** (merged; project overrides global by `id`):

- `~/.pi/agent/hooks.json` — global, all projects
- `.pi/hooks.json` — project, trusted projects only

A commented starting point lives at `agent/hooks.example.json`. Config files
are re-read when their mtime changes — edits apply to the next event without
restarting pi.

**Events:**

| Event | Pi event | Power |
|---|---|---|
| `preToolUse` | `tool_call` | block the tool, patch its input |
| `postToolUse` | `turn_end` (once per turn, coalesced) | report-only; non-empty stdout is delivered as a visible message |
| `userPromptSubmit` | `input` + `before_agent_start` | block the prompt, inject context |
| `sessionStart` | `session_start` | report-only |
| `sessionEnd` | `session_shutdown` | report-only |

**Schema** (per entry): `id`, `event`, `matcher` (tool name, optionally with a
path glob — `write|edit(*.rs)`; path globs match the tool's `path` input, `*`
crosses directories), `command` (string run via `/bin/sh -c`, or array
spawned directly), `timeoutMs` (default 10000), `onError` (`"allow"` default
or `"block"` for `preToolUse` / `userPromptSubmit`).

**Decision protocol:** if stdout parses as JSON it is the decision —
`{"action":"block","reason":"..."}`, `{"action":"mutate","input":{...}}`
(`preToolUse` only), or `{"action":"continue"}`. Otherwise exit code 0 = allow
and non-zero = block with stdout as the reason. On `userPromptSubmit`, plain
non-JSON stdout is injected into the next model request as visible context.
On `postToolUse`, plain non-JSON stdout is delivered as a visible message
(stored in the session, sent to the model on the next LLM call) — print
failures, stay silent on success. `postToolUse` hooks run once per turn, not
once per tool call: all edits in the turn are collected and passed in one
payload (`toolNames`, `editedPaths`, `inputs`). Combined output per turn is
capped at 20 KB, newest blocks first.

**Rendering:** hook output is delivered as a `pi-hooks` custom message and
renders collapsed — one header line with the event, the hooks that fired, and
how much each produced (`eslint (42 lines)`), plus a `ctrl+o` hint. `ctrl+o`
(`app.tools.expand`) expands pi-hooks messages together with tool output. The
collapsed view is display-only: the message stored in the session, and thus
the text the model reads, is always the full output (truncated only by the
20 KB cap, which the header reports as `dropped` / `truncated`).

**Environment:** hooks get `PI_HOOK_EVENT`, `PI_HOOK_TOOL` (tool events),
`PI_SESSION_ID`, `PI_SESSION_FILE`, `PI_PROVIDER`, `PI_MODEL`, and
`PI_REASONING_LEVEL`. Hooks run in the current project directory.

**Safety:** hook crashes and timeouts fail open (`onError: "allow"`) with a
notification; set `"block"` to fail closed. Project hooks never run in
untrusted projects.

### Subagent Architecture

Agents come from two directories, merged by `@rohaquinlop/pi-subagents` at startup:

| Source | Agents | Location |
|---|---|---|
| **Package built-ins** | `scout`, `researcher`, `worker` | `npm/node_modules/@rohaquinlop/pi-subagents/agents/` |
| **This repo** | `planner`, `reviewer`, plus overrides of all three built-ins | `extensions/agents/` |

A user file replaces the built-in of the same name. This applies to nested
subagent processes too, restricted by the `PI_SUBAGENT_ALLOWED` allowlist. The
package owns all agent parsing; `register-agents.ts` only reads the files to
describe the agents in the prompt.

#### Model tiers

Models are chosen by tier rather than pinned per agent. `pi-subagents.config.json`
maps each tier to a concrete model:

| Tier | Resolves to | Used by |
|---|---|---|
| `$deep` | `inherit` — the session model, following `/model` switches | `planner`, `reviewer`, `worker` |
| `$fast` | `deepseek/deepseek-flash` | `scout`, `researcher` |

A tier must name a model that `pi --list-models` reports. pi-subagents passes the
value as `--models <spec>`; an unmatchable pattern makes pi warn and fall back to
its own default model instead of failing. Switching providers is a one-line edit
here. Requires pi-subagents ≥ 0.6.1, which reads config from `~/.pi/agent/`
rather than from inside `node_modules`.

#### Chaining agents

Beyond one-shot `subagent` dispatch, two tools compose agents:

| Situation | Tool |
|---|---|
| Multi-step sequential work (scout → plan → implement → review) | `pipeline` |
| Iterative refinement with quality gating (draft → review → polish) | `loop` |

`pipeline` chains agents with automatic context passing via `{previous}`, framed
by each agent's `connector` template. `loop` re-runs one agent with accumulated
prior outputs and can stop early once a `judge` agent is satisfied. Both are worth
reaching for only when the work justifies several spawns.

#### Delegation is advisory

Direct tools are the default; a subagent is worth its spawn cost only when it
absorbs high-volume output the main agent would otherwise carry — an unbounded
search, an unfamiliar dependency chain. Nothing is blocked, and the routing hint
explicitly defers to doing small work directly.

### LED Status Indicator

`pi-led-status` (git package) blinks the ThinkPad mic-mute LED while Pi works:
medium while running, fast when Pi needs input, slow for 12 s when a turn
finishes. It calls `sudo -n /usr/local/bin/led-notify <state>`; the driver
lives at [rohaquinlop/led-notify](https://github.com/rohaquinlop/led-notify)
(MIT) and needs a one-time root install, because the LED sysfs attributes are
root-owned.

Run the installer as your normal user (it calls sudo itself):

```bash
./agent/bin/install-led-notify.sh
```

The wrapper clones or pulls the driver into the gitignored
`agent/var/led-notify/`, then runs its installer. That installer puts the
driver at `/usr/local/bin/led-notify`, writes an argument-restricted
`/etc/sudoers.d/led-notify` validated with `visudo -c`, loads the
`ledtrig_timer` module (persisted in `/etc/modules-load.d/ledtrig-timer.conf`),
and blinks the LED once to verify. Manual equivalent:

```bash
sudo install -o root -g root -m 0755 ~/.pi/agent/var/led-notify/led-notify /usr/local/bin/led-notify
cat > /tmp/led-notify.sudoers <<'EOF'
rohaquinlop ALL=(root) NOPASSWD: /usr/local/bin/led-notify running, /usr/local/bin/led-notify waiting, /usr/local/bin/led-notify done, /usr/local/bin/led-notify off
EOF
sudo visudo -c -f /tmp/led-notify.sudoers
sudo install -o root -g root -m 0440 /tmp/led-notify.sudoers /etc/sudoers.d/led-notify && rm /tmp/led-notify.sudoers
sudo -n /usr/local/bin/led-notify waiting && sleep 2 && sudo -n /usr/local/bin/led-notify off
```

The driver arms a deadman watchdog on every non-`off` state; if Pi crashes
without sending `off`, the LED restores itself after 15 minutes (`done`
restores after 12 seconds). Without the install the extension disables itself
silently and Pi behavior is unchanged. The package's own end-to-end check is
`cd agent/git/github.com/rohaquinlop/pi-led-status && bun run tests/drive-states.ts`.

## Skills

| Skill | Auto-loaded | Purpose |
|---|---|---|
| `bro` | When the user says "bro" or asks for a plain-language restatement | Restates the last message in plain human language, no jargon. |
| `create-pr` | When user says "create a PR" or "summarize branch changes" | Creates a GitHub PR with title/body generated from `git diff <base>...HEAD`, writes `PR_DESCRIPTION.md` with title/what/why/changes sections. |
| `git-commit` | When user asks to inspect, stage, split, or commit changes | Conventional Commits format with structured types/scopes, grouping guidelines, and execution rules. |
| `hallmark` | When user asks to build or redesign a page, or invokes it by name | Anti-AI-slop design guidance — genres, macrostructures, component cookbook, and an audit/redesign workflow. |
| `handoff` | When user says "handoff" or needs to pass context to another agent | Compacts conversation into a structured handoff document with summary, decisions, and remaining tasks. |
| `init` | When user says "init", "generate AGENTS.md", or "set up agents" | Scans the project to generate or update an `AGENTS.md` with tech stack, commands, conventions, and structure. |
| `inline-review` | When user asks to add inline review comments, review a PR with line comments, or regenerate/post a PR review-comments file | Reviews a PR and posts line-anchored comments as one review via the `gh-inline-review-comments` extension. |
| `plan-clarifier` | When user says "clarify this plan" or pastes an unclear spec | Reviews implementation plans, detects missing context, asks targeted multiple-choice questions via `clarification_ui`. |
| `release-notes` | When user says "release notes" or "create a release" | Generates release notes from merged PRs and publishes via `gh release create`. |

## Setup on a new machine

1. Install Pi Coding Agent:

   ```bash
   npm install -g @earendil-works/pi-coding-agent
   ```

2. Clone this repository as the Pi config directory:

   ```bash
   git clone <repo-url> ~/.pi
   ```

3. Run the setup script. It seeds `agent/settings.json` from the tracked
   template, installs dependencies for every tracked package (root `agent/`
   and each extension subpackage — `fff/`, `web-research/`, `pdf-reader/`,
   `gh-cli/`), and runs `pi install` for each pi package in the template:

   ```bash
   cd ~/.pi && ./bootstrap.sh
   ```

4. Set up provider authentication and pick a model:

   ```bash
   # In pi: /login → "Use an API key" → select your provider → paste your key
   # Then: /model → pick a default model
   ```

   No provider or model is pinned in the tracked config — the harness is
   provider-neutral by design.

5. Start or reload Pi:

   ```bash
   pi
   # or in Pi: /reload
   ```

## Important notes

- `agent/sessions/`, `agent/node_modules/`, `agent/auth.json`, `agent/MEMORY.md`, `agent/trust.json`, `agent/models-store.json`, `agent/models.json`, and `agent/skill-scout.json` are gitignored (per-machine state/secrets). `agent/models.json` is optional per-machine provider config — absent unless a custom provider is added; the pi.dev model catalog supplies ids such as `deepseek-flash` on its own.
- `agent/settings.json` is **not** tracked — it accumulates per-machine provider/model state. The tracked file is `agent/settings.template.json`, which holds only the portable subset (theme, thinking level, `packages`, retry policy) and deliberately pins **no** provider or model. `bootstrap.sh` copies it to `settings.json` on a fresh clone; pick a provider with `/login` and a model with `/model`.
- pi does **not** auto-install the packages named in `settings.json` — it only resolves them from disk. `bootstrap.sh` runs `pi install` for each one; without that step the subagent runtime is missing and every `subagent` dispatch fails.
- Extension sources resolve third-party imports (`jsdom`, `pdf-parse`, `turndown`, `@mozilla/readability`) by walking up to `~/.pi/agent/node_modules`. That directory is a plain `npm ci` install declared by `agent/package.json` — nothing regenerates it automatically. Reinstall with `cd ~/.pi/agent && npm ci`. When adding a runtime dependency to an extension, declare it there too and refresh the lockfile with `npm install --package-lock-only`.
- `agent/pi-subagents.config.json` **is** tracked — it holds the model tiers and no secrets. It lives here rather than in the package's own `config.json` because that path is inside `node_modules` and gets replaced on every update (requires pi-subagents ≥ 0.6.1).
- Each extension subpackage (`fff/`, `gh-cli/`, `web-research/`, `pdf-reader/`) owns its dependencies and its `package-lock.json`. There is deliberately no root `agent/package.json` — it previously duplicated every subpackage dependency while `agent/node_modules` didn't even exist.
- Do **not** commit secrets or machine-specific credentials. Authentication tokens belong in `auth.json` (gitignored).
- After changing extensions, run `/reload` in Pi.
- After changing `AGENTS.md` or `APPEND_SYSTEM.md`, start a new session for changes to take effect.
- `AGENTS.md` holds conventions only; `APPEND_SYSTEM.md` holds the execution contract only. Response style comes from `pi-be-terse`. Architecture and wiring facts belong in this README.

## Commands

- `/effort [off|minimal|low|medium|high|xhigh|max|current]` — set/show reasoning effort (pi built-in).
- `/working-words [on|off|default]` — toggle real-time tool activity display.
- `/skill-hints:status` — append a collapsible entry with the last skill-hint decisions from the log, plus its path. The entry stays out of the model's context.
- `/be-terse:mode [ste|caveman|noterse]` — set the response-style mode (pi-be-terse).
- `/compact` — compact the conversation.
- `/reload` — reload extensions and configuration.

Tests for the generated guidance run with Node's built-in runner — no install step, no dependencies. Node 22.18 or newer is required, because the runner executes TypeScript through native type stripping:

```bash
node --test tests/*.test.ts
```

## Purpose

This repo is not a standalone application. It is a portable Pi Coding Agent configuration, meant to maintain consistent agent behavior, custom tooling, and workflow skills across every machine I work on.