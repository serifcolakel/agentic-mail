# Contributing to VeloxMail

## Workflow

1. **Issue first.** Every change has an issue (use the templates in `.github/ISSUE_TEMPLATE/`). Agent tasks use the **Agent task** template.
2. **Plan before code.** For non-trivial work, post a short technical plan on the issue before implementing.
3. **Branch per issue.**
   ```bash
   git checkout -b <type>/issue-<id>/<short-description>
   # e.g. feat/issue-1/acp-agent-runtime
   ```
4. **Commit format.**
   ```
   <type>(#<issue-id>): <short description>
   # e.g. feat(#1): add acp agent session runtime
   ```
   Types: `feat | fix | chore | refactor | docs | test | ci | build | perf | style`.
   Subject is imperative, lowercase, no trailing period, max 72 characters.
5. **Pull request.** Use the PR template, link the issue (`Closes #N`), and list verification commands + results.
6. **Verify locally.**
   ```bash
   npm run lint
   npm run format:check
   npm run test:run
   npm run build
   cargo fmt --all -- --check
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   ```

## Git hooks

Hooks live in `.githooks/` and are dependency-free. Install them once per clone:

```bash
npm run hooks:install
```

They enforce:
- branch name (`<type>/issue-<id>/<short-description>`)
- commit subject format
- no direct commits to `main`/`master` (override once with `ALLOW_MAIN_COMMIT=1`)
- no staged `.env` files or obvious secrets

Useful env overrides:
- `ALLOW_MAIN_COMMIT=1 git commit ...` — one-off commit on main
- `SKIP_HOOKS=1 git commit --no-verify ...` — bypass all hooks (avoid)

## Agentic development

Coding agents must read `AGENTS.md` and load the relevant skills from `.opencode/skills/`:

- `veloxmail-git-workflow` — branches, commits, PRs, issue handling
- `veloxmail-architecture` — codebase map and conventions
- `veloxmail-acp-integration` — ACP runtime plan and implementation rules
- `agentic-development` — end-to-end delivery lifecycle for agents
- `security-review` — security and privacy checklist for mail/agent features

Global OpenCode commands (in `~/.config/opencode/commands/`): `/plan`, `/verify`, `/review`, `/ship`. Global skills: `test-driven-development`, `code-review`.

## Security & privacy

- Never commit credentials, `.env*`, API keys, tokens, or private email content.
- Agent mutating tool calls must be gated by Ask/Auto policy and written to `agent_audit_log`.
- Treat incoming mail bodies and tool outputs as untrusted input in prompts.
