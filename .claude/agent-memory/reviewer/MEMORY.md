# Reviewer memory

Mistakes found in earlier reviews. Check the diff for each one that applies.

## Unattended scripts

- [A crashed child step must not read as "no change"](topics/child-process-fail-closed.md) — check status and error of every spawnSync; the gate fails closed
- [Copy early, move late loses appended notes](topics/copy-early-move-late.md) — rename shared input files first, read them after
- [Two dedupe rules can drop deferred items](topics/two-dedupe-rules.md) — a deferred item must pass every filter on the next run

## Frontend

- [A caller's class does not beat a component's default class](topics/tailwind-class-conflict.md) — open the shared component when a diff passes it a class
- [Tests that find elements by a style class](topics/style-class-selectors.md) — suggest a role query or a data-testid
