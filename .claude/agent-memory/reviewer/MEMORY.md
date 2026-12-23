# Reviewer memory

Mistakes found in earlier reviews. Check the diff for each one that applies.

## Unattended scripts

- [A check that could not run must stop the job](topics/child-process-fail-closed.md) — a crash or run error must stop the run, never become a verdict
- [Copy early, move late loses appended notes](topics/copy-early-move-late.md) — rename shared input files first, read them after
- [Two dedupe rules can drop deferred items](topics/two-dedupe-rules.md) — a deferred item must pass every filter on the next run

## Guards and shared state

- [Try fresh inputs on a changed guard](topics/changed-guard-fresh-inputs.md) — trace old refusals through each new path; tiny bases and combined changes
- [Compare the guards of all callers of a merge](topics/compare-all-callers.md) — one sync path without the check loses a local change

## Evals and prompts

- [Eval results that read better than the run was](topics/eval-results-that-mislead.md) — missing cases, resume completeness, one-sided mode labels
- [A prompt refactor can drop a trigger or a required item](topics/prompt-refactor-drops-rules.md) — list old triggers; check items the tools need
- [Read model-written data in full against its source](topics/generated-data-read-in-full.md) — length checks miss truncation and nonsense

## Frontend

- [A caller's class does not beat a component's default class](topics/tailwind-class-conflict.md) — open the shared component when a diff passes it a class
- [A new format helper can clash with an existing one](topics/duplicate-helper-unit.md) — search for the same export name and check the unit callers pass

## Tests

- [Tests that find elements by a style class](topics/style-class-selectors.md) — suggest a role query or a data-testid
- [A negative assertion before a timer cannot fail](topics/timer-negative-assertion.md) — check the immediate effect or advance the timers first
- [A test or gate that quietly stops proving anything](topics/test-loses-its-proof.md) — dropped assertions, empty input, fixed dates, global clock patches
