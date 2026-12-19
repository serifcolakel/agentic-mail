#!/usr/bin/env sh
# Blocks committing on main/master and obvious secrets in staged files.

allow_main="${ALLOW_MAIN_COMMIT:-0}"
branch=$(git symbolic-ref --short HEAD 2>/dev/null || true)

if [ "$branch" = "main" ] || [ "$branch" = "master" ]; then
  if [ "$allow_main" != "1" ]; then
    cat >&2 <<EOF
Direct commits to '$branch' are blocked.

Create a branch for the issue instead:
  git checkout -b <type>/issue-<id>/<short-description>
Example:
  git checkout -b feat/issue-1/acp-agent-runtime

To override once: ALLOW_MAIN_COMMIT=1 git commit ...
EOF
    exit 1
  fi
fi

sh "$(git rev-parse --show-toplevel)/scripts/validate-branch-name.sh" || exit 1

staged=$(git diff --cached --name-only --diff-filter=ACM)
if [ -z "$staged" ]; then
  exit 0
fi

if printf '%s\n' "$staged" | grep -Eq '(^|/)\.env(\.|$)'; then
  echo "Refusing to commit an .env file. Keep secrets out of git." >&2
  exit 1
fi

# Scan added lines only for common secret patterns.
if git diff --cached -U0 --diff-filter=ACM | grep -E '^\+' | grep -Ev '^\+\+\+' | grep -Eq \
  'AKIA[0-9A-Z]{16}|-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----|(sk|pk)_(live|test)_[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}'; then
  echo "Potential secret detected in staged diff. Remove it before committing." >&2
  exit 1
fi

exit 0
