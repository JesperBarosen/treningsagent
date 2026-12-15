# Backend memory

## Evals

- [Evals in a new worktree have no API key](topics/evals-need-root-env.md) — env.py reads only the root .env; ask the user to copy it
- [Run the eval on main first as a baseline](topics/eval-baseline.md) — compare case by case; check the judge's reason

## Database and CI

- [Fresh databases get default grants](topics/fresh-db-default-grants.md) — the first migration revokes them; grant only the columns the client needs
- [A pipe to tee can hide a failing test run](topics/ci-pipe-hides-failures.md) — keep shell: bash (pipefail) on piped test steps
