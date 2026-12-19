#!/usr/bin/env sh
# Validates the current git branch name.
# Format: <type>/issue-<id>/<short-description>
# Example: feat/issue-1/acp-agent-runtime

branch=$(git symbolic-ref --short HEAD 2>/dev/null || true)

if [ -z "$branch" ]; then
  exit 0
fi

case "$branch" in
  main|master|develop) exit 0 ;;
esac

pattern='^(feat|fix|chore|refactor|docs|test|ci|build|perf|style)/issue-[0-9]+/[a-z0-9][a-z0-9._-]*$'

if ! printf '%s' "$branch" | grep -Eq "$pattern"; then
  cat >&2 <<EOF
Invalid branch name: $branch

Expected: <type>/issue-<id>/<short-description>
Types:    feat | fix | chore | refactor | docs | test | ci | build | perf | style
Example:  feat/issue-1/acp-agent-runtime

Rename with:
  git branch -m feat/issue-1/short-description
EOF
  exit 1
fi

exit 0
