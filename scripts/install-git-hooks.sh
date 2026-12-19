#!/usr/bin/env sh
# Installs the repository git hooks (commit-msg, pre-commit) without extra dependencies.
set -eu
root=$(git rev-parse --show-toplevel)
cd "$root"

chmod +x .githooks/commit-msg .githooks/pre-commit scripts/*.sh
git config core.hooksPath .githooks

echo "Git hooks installed (core.hooksPath=.githooks)."
echo "Rules: branch <type>/issue-<id>/<desc>, commit <type>(#<id>): <desc>"
