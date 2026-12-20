# Backend memory

## Evals

- [Evals in a new worktree have no API key](topics/evals-need-root-env.md) — env.py reads only the root .env; ask the user to copy it
- [Baseline and fixes need repeats, not one run](topics/eval-baseline.md) — repeat the baseline too; call a case fixed only after --repeat 3 on final code
- [Write judge checks that the Haiku judge reads one way](topics/judge-check-wording.md) — separate must and must_not; confirm with --judge-check
- [Read the tool inputs and fixtures before blaming the prompt](topics/eval-inputs-and-fixtures.md) — results file inputs; realistic recorded abstracts

## Prompt and tools

- [Rewrite a prompt rule without losing what a tool needs](topics/keep-tool-required-items.md) — keep the condition and every required input; diff against main
- [Where the coach reads a rule](topics/rule-placement.md) — tool description, result note fields, leaking prompt examples
- [Measure a tool's real size before you set a target](topics/measure-tool-size-first.md) — result_chars first; test tool removal with one real call

## Shell on this PC

- [Never pipe a script into Python here](topics/no-stdin-python.md) — use Edit or a scratch .py file; no python -c with backticks

## Database and CI

- [Fresh databases get default grants](topics/fresh-db-default-grants.md) — the first migration revokes them; grant only the columns the client needs
- [A pipe to tee can hide a failing test run](topics/ci-pipe-hides-failures.md) — keep shell: bash (pipefail) on piped test steps
