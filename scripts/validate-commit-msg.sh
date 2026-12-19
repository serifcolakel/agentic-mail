#!/usr/bin/env sh
# Validates commit message subjects.
# Format: <type>(#<issue-id>): <short description>
# Example: feat(#1): add acp agent session runtime

msg_file="$1"
if [ -z "$msg_file" ] || [ ! -f "$msg_file" ]; then
  echo "validate-commit-msg: commit message file not provided" >&2
  exit 1
fi

subject=$(head -n 1 "$msg_file" | tr -d '\r')

case "$subject" in
  Merge\ *|Revert\ *|fixup!\ *|squash!\ *) exit 0 ;;
esac

pattern='^(feat|fix|chore|refactor|docs|test|ci|build|perf|style)\(#[0-9]+\): [a-z0-9][^[:cntrl:]]*$'

if ! printf '%s' "$subject" | grep -Eq "$pattern"; then
  cat >&2 <<'EOF'
Invalid commit subject.

Expected: <type>(#<issue-id>): <short description>
Types:    feat | fix | chore | refactor | docs | test | ci | build | perf | style
Example:  feat(#1): add acp agent session runtime

Rules:
  - type must be one of the allowed types
  - scope must be an issue reference like (#1)
  - description starts lowercase, no trailing period
  - total subject length <= 72 characters
EOF
  exit 1
fi

len=$(printf '%s' "$subject" | wc -c | tr -d ' ')
if [ "$len" -gt 72 ]; then
  echo "Commit subject is ${len} chars; keep it <= 72." >&2
  exit 1
fi

last_char=$(printf '%s' "$subject" | tail -c 1)
if [ "$last_char" = "." ]; then
  echo "Commit subject must not end with a period." >&2
  exit 1
fi

exit 0
