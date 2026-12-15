# Reviewer memory

Mistakes found in earlier reviews. Check the diff for each one that applies.

## Unattended scripts

- [A check that could not run must stop the job](topics/child-process-fail-closed.md) — a crash or run error must stop the run, never become a verdict
- [Copy early, move late loses appended notes](topics/copy-early-move-late.md) — rename shared input files first, read them after
- [Two dedupe rules can drop deferred items](topics/two-dedupe-rules.md) — a deferred item must pass every filter on the next run

## Frontend

- [A caller's class does not beat a component's default class](topics/tailwind-class-conflict.md) — open the shared component when a diff passes it a class
- [A new format helper can clash with an existing one](topics/duplicate-helper-unit.md) — search for the same export name and check the unit callers pass

## Tests

- [Tests that find elements by a style class](topics/style-class-selectors.md) — suggest a role query or a data-testid
- [A negative assertion before a timer cannot fail](topics/timer-negative-assertion.md) — check the immediate effect or advance the timers first
