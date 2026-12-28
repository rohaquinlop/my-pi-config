# Pi Configuration

Personal configuration for [Pi Coding Agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent), kept in Git so it can be installed on multiple machines.

## Contents

```text
~/.pi/
├── README.md
├── .gitignore
└── agent/
    ├── AGENTS.md
    ├── settings.json
    ├── agents/
    │   └── reviewer.md
    ├── extensions/
    │   ├── tokens-per-second.ts
    │   └── subagent/
    │       ├── README.md
    │       ├── agents.ts
    │       ├── index.ts
    │       └── readonly-bash.ts
    └── skills/
        ├── autonomous-delivery/SKILL.md
        ├── benchmark-checklist/SKILL.md
        ├── blast-radius/SKILL.md
        ├── create-pr/SKILL.md
        ├── git-commit/SKILL.md
        ├── handoff/SKILL.md
        ├── pr-review/SKILL.md
        ├── pre-push-review/SKILL.md
        ├── tdd/SKILL.md
        └── why/SKILL.md
```

## Configuration

- `agent/AGENTS.md`: global agent instructions.
- `agent/settings.json`: provider and model defaults, compaction settings, and Pi packages. It contains no credentials.
- `agent/agents/reviewer.md`: read-only reviewer role for the pre-push review gate. It uses `high` thinking, a 20-minute timeout, and an 80-turn cap.
- `agent/extensions/tokens-per-second.ts`: shows live generation speed and last-message speed in the status line.
- `agent/extensions/subagent/`: runs delegated tasks in separate Pi processes with isolated context. It enforces a read-only tool set for the `reviewer` role and supports per-agent thinking, timeout, and turn cap.
- `agent/skills/`: skills loaded on demand by intent.

Pi installs the git packages listed in `settings.json` on startup.

## Skills

| Skill | Purpose |
|---|---|
| `autonomous-delivery` | Runs issues and PRs to merges without user input after one decision gate. |
| `benchmark-checklist` | Vets a performance measurement before reporting or acting on it. |
| `blast-radius` | Finds what a change could break elsewhere and proves it with real code. |
| `create-pr` | Creates a GitHub PR or writes a PR description from the git diff. |
| `git-commit` | Applies Conventional Commits and git commit execution rules. |
| `handoff` | Compacts the conversation into a handoff document for another agent. |
| `pr-review` | Reviews a PR with a bundle, triage, and approval-gated comments. |
| `pre-push-review` | Reviews the branch locally before pushing or opening a PR. |
| `tdd` | Adds a failing regression test before fixing a bug when a cheap test path exists. |
| `why` | Answers design rationale questions from commits, PRs, and other records. |

## Setup on a new machine

1. Install Pi Coding Agent:

   ```bash
   npm install -g @earendil-works/pi-coding-agent
   ```

2. Clone this repository as the Pi config directory:

   ```bash
   git clone https://github.com/rohaquinlop/my-pi-config.git ~/.pi
   ```

3. Start Pi:

   ```bash
   pi
   ```

   Pi installs the configured git packages on first startup.

4. Authenticate inside Pi:

   ```text
   /login
   ```

   Use an API key for your provider. Run `/model` if you want a different model.

## Security

Secrets and machine state are ignored by Git. Do not commit API keys. Keys belong in `agent/auth.json` or environment variables.

Ignored paths include `agent/auth.json`, `agent/models-store.json`, `agent/sessions/`, `agent/git/`, and `agent/extensions/deepseek-cache/`.
