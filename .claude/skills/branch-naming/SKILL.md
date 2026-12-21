---
name: branch-naming
description: Naming convention for git branches and pull request titles in this repository. Use whenever you are about to create a git branch (git checkout -b, git switch -c, git branch, git worktree add -b), push a new branch, or open a pull request, so the branch name and PR title describe the feature or fix.
---

# Branch and pull request naming

Every new branch and pull request in this repository gets a name that says what kind of change it is and what it does.

## Branch names

Format:

```
<type>/<short-description>
<type>/<ticket>-<short-description>
```

**type** is one of:

| type       | use for                                             |
|------------|-----------------------------------------------------|
| `feat`     | a new feature or user-visible capability            |
| `fix`      | a bug fix                                           |
| `refactor` | restructuring code without changing behaviour       |
| `perf`     | a performance improvement                           |
| `docs`     | documentation only                                  |
| `test`     | adding or fixing tests only                         |
| `chore`    | dependency bumps, tooling, housekeeping             |
| `ci`       | CI/CD pipeline changes                              |
| `build`    | build system or packaging                           |
| `hotfix`   | an urgent fix that goes straight to production      |

**ticket** (optional) is an issue or ticket reference, e.g. `123` or `PROJ-123`. Include it when the work comes from a known issue.

**short-description** rules:
- lowercase kebab-case: `a-z`, `0-9` and `-` only
- 2 to 6 words, about 50 characters at most
- describe the change, not the activity: `add-csv-export`, not `working-on-stuff`
- start with a verb in the imperative where it reads naturally: `add-`, `remove-`, `handle-`, `support-`
- no names, dates, `wip`, `temp`, `test2`, `new`, `final` or random suffixes

Examples:

| good                                    | bad                         |
|-----------------------------------------|-----------------------------|
| `feat/add-donor-csv-export`             | `feature`                   |
| `fix/123-null-date-on-signup`           | `fix-bug`                   |
| `refactor/extract-payment-service`      | `Refactor_PaymentService`   |
| `chore/bump-node-to-22`                 | `sebastian/updates`         |
| `docs/document-deploy-steps`            | `wip-2026-12-21`            |

## Choosing the name

1. Read the user's request and, if code already changed, `git diff --stat` / `git status`.
2. Pick the **type** from the table: the primary purpose of the change decides it. A feature that also adds tests is `feat`.
3. Write the description from the outcome the user asked for, in 2 to 6 words.
4. If the user mentioned an issue number or ticket, include it.
5. Check the name: `bash .claude/skills/branch-naming/scripts/check-branch-name.sh <name>`.
6. Check it does not already exist locally or on the remote (`git branch -a --list '*<name>*'`). If it does, make the description more specific rather than adding `-2`.

If the scope is unclear and the name would be a guess, ask the user in one short question before creating the branch.

## Pull request titles

Use Conventional Commits style, matching the branch type:

```
<type>: <imperative summary, sentence case not required, no trailing period>
<type>(<scope>): <summary>
```

Examples: `feat: add CSV export for donors`, `fix(signup): handle null birth date`.

- At most about 70 characters.
- If there is a ticket, reference it in the PR body (`Closes #123`), not only the title.
- The PR body starts with a short summary of *why*, then *what* changed.

## When the branch name is assigned for you

Some environments (for example Claude Code cloud sessions) are told to develop on a specific, pre-assigned branch such as `claude/<random-name>`. Those instructions win: do not rename or abandon that branch on your own. Still give the pull request a proper title as above, and if the user wants a descriptive branch name, ask before pushing to a different branch.
