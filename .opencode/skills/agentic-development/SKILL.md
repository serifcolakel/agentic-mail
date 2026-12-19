---
name: Agentic Development
description: General end-to-end delivery workflow for coding agents: issue-first, planning, branch/commit discipline, test-first verification, review, and handoff.
---

# Agentic Development

Use this skill for any task delivered by an AI coding agent in this repository.

## Lifecycle

1. **Understand**
   - Read `AGENTS.md`, `CONTRIBUTING.md`, and the relevant `.opencode/skills/*` skill.
   - Inspect the codebase with graph/search tools before editing; never guess file paths or APIs.
   - Check open issues/PRs for prior decisions.

2. **Plan before coding**
   - For non-trivial work, write a short technical plan: problem, architecture, files to change, risks, verification steps.
   - Post the plan on the issue and wait for approval when the task requests it.
   - Keep the plan in the issue/PR, not only in chat.

3. **Set up the workspace**
   - Create a branch: `<type>/issue-<id>/<short-description>`.
   - Confirm hooks are installed (`npm run hooks:install`).
   - Define acceptance criteria as a checklist.

4. **Implement in small slices**
   - Prefer the smallest vertical slice that satisfies an acceptance criterion.
   - Follow existing conventions, libraries, and patterns; do not add dependencies without need.
   - Keep secrets out of code, logs, tests and prompts.
   - Add comments only when they explain non-obvious intent.

5. **Verify**
   - Run the project's actual commands (`npm run build`, `cargo check --workspace`, `cargo test --workspace`, plus targeted tests).
   - Write tests for new logic where the test harness exists; use mock fixtures for external agents/services.
   - Report exact commands and results in the PR/issue.

6. **Review your own diff**
   - Check scope creep, dead code, error paths, permission/audit implications, and docs.
   - Re-read acceptance criteria and confirm each is met.

7. **Commit & hand off**
   - Commit format: `<type>(#<issue-id>): <short description>`.
   - Update the issue/PR: what changed, verification, remaining follow-ups.
   - Leave enough context (files, decisions, commands) so the next session can continue without re-discovery.

## Quality bar

- No untested assumptions about runtime behavior.
- No secrets, credentials, or private data in diffs or logs.
- No direct pushes to `main`; PRs only.
- Every mutating user-facing action is auditable and, where required, approval-gated.
- Documentation and `AGENTS.md` stay current when tooling or conventions change.

## Escalate instead of guessing

Ask the user when requirements conflict, when a public API/contract must change, when destructive actions are involved, or when blocked by missing credentials/environment.
