---
name: VeloxMail Git Workflow
description: Branch naming, commit message format, issue and PR workflow for VeloxMail, including hook validation and overrides.
---

# VeloxMail Git Workflow

Use this skill whenever you create a branch, commit, open a PR, or update an issue in this repository.

## Branch names

Format:

```
<type>/issue-<id>/<short-description>
```

Allowed types: `feat`, `fix`, `chore`, `refactor`, `docs`, `test`, `ci`, `build`, `perf`, `style`.

Example:

```
feat/issue-1/acp-agent-runtime
fix/issue-1/restore-needed-flag
```

Rules:
- `short-description` is lowercase kebab/snake text, no spaces.
- One issue per branch; base new branches on `main`.
- Exempt branches: `main`, `master`, `develop`.

## Commit messages

Format:

```
<type>(#<issue-id>): <short description>
```

Example:

```
feat(#1): add acp agent session runtime
```

Rules:
- Type: `feat | fix | chore | refactor | docs | test | ci | build | perf | style`.
- Scope must be an issue reference `(#<id>)`.
- Description: imperative, starts lowercase, no trailing period, subject <= 72 chars.
- Body (optional): explain **why**, then what changed and how it was verified.
- Merge, `Revert`, `fixup!`, and `squash!` subjects are allowed by the hook.

## Hooks

Hooks live in `.githooks/` and are wired via `core.hooksPath`:

```bash
npm run hooks:install
```

- `pre-commit`: blocks direct commits on `main`/`master`, validates branch name, blocks `.env` files and obvious secrets.
- `commit-msg`: validates commit subject format.

Overrides:
- One-off main commit: `ALLOW_MAIN_COMMIT=1 git commit ...`
- Bypass hooks only when truly necessary: `git commit --no-verify`

## Issue & PR flow

1. Confirm or create an issue using the templates in `.github/ISSUE_TEMPLATE/`.
2. Post a short technical plan on the issue before implementation for non-trivial work.
3. Branch from `main`, implement, verify, commit with the required format.
4. Open a PR using `.github/PULL_REQUEST_TEMPLATE.md`, link `Closes #<id>`, list verification commands and results.
5. Keep PRs scoped; do not mix unrelated refactors with feature work.
