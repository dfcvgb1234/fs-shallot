#!/usr/bin/env bash
# Validate a git branch name against the repository's naming convention.
# Usage: check-branch-name.sh <branch-name>
# Exit 0 if valid, 1 with a reason on stderr otherwise.
set -euo pipefail

name="${1:-}"
if [[ -z "$name" ]]; then
  echo "usage: $0 <branch-name>" >&2
  exit 2
fi

# Long-lived and environment-assigned branches are exempt.
case "$name" in
  main|master|develop|staging|production|release/*|claude/*) exit 0 ;;
esac

types='feat|fix|refactor|perf|docs|test|chore|ci|build|hotfix'
pattern="^(${types})/([A-Za-z]+-[0-9]+-|[0-9]+-)?[a-z0-9]+(-[a-z0-9]+)+$"

if [[ ! "$name" =~ $pattern ]]; then
  echo "Branch name '$name' does not follow <type>/<short-kebab-description>." >&2
  echo "  type: ${types//|/, }" >&2
  echo "  description: lowercase kebab-case, at least 2 words, e.g. feat/add-donor-csv-export" >&2
  exit 1
fi

if (( ${#name} > 60 )); then
  echo "Branch name '$name' is ${#name} characters; keep it to 60 or fewer." >&2
  exit 1
fi

desc="${name#*/}"
if [[ "$desc" =~ (^|-)(wip|temp|tmp|new|final|stuff|misc|test[0-9]+)(-|$) ]]; then
  echo "Branch name '$name' uses a vague word (${BASH_REMATCH[2]}); describe the change instead." >&2
  exit 1
fi

exit 0
