#!/usr/bin/env bash
# PreToolUse hook for Bash: blocks git commands that create a branch whose
# name breaks the convention in .claude/skills/branch-naming/SKILL.md.
# Reads the hook JSON on stdin; exit 2 blocks the call and shows stderr to Claude.
set -uo pipefail

input="$(cat)"
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Branch names never contain quotes or spaces, so matching the raw JSON is enough.
names="$(printf '%s' "$input" | grep -oE \
  'git( +-C +[^ "]+)? +(checkout +-[bB]|switch +(-c|-C|--create)|worktree +add +-[bB]|branch) +[^- "\\;&|][^ "\\;&|]*' \
  | grep -oE '[^ ]+$' || true)"

status=0
for name in $names; do
  case "$name" in -*) continue ;; esac   # a flag, e.g. `git branch -a`
  if ! msg="$(bash "$dir/check-branch-name.sh" "$name" 2>&1)"; then
    echo "$msg" >&2
    status=2
  fi
done

if (( status != 0 )); then
  echo "Pick a name that follows the branch-naming skill (.claude/skills/branch-naming/SKILL.md) and try again." >&2
fi
exit $status
