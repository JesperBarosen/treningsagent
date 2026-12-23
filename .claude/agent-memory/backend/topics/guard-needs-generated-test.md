---
id: guard-needs-generated-test
type: mistake
confidence: high
last-used: 2026-12-23
evidence: commit 4002cc0; backend/tests/test_value_text_labels.py:62; backend/tests/test_load_advice.py:873; commit 0ccbb1e
scope: general
---
# Write a generated test before the first review of a guard

Hand-picked examples missed holes in two guards, one on quoted text and one on plan changes, through several review rounds each. Write the generated test first.

- Text guard: cross nouns, lists, joiners and tails. Keep a floor of clear inputs that must pass. State what the test skips.
- Before/after guard: make random states and changes with fixed seeds, and judge them against the rule written a second time in plain words. Vary the order of the changes.
- Judge the absolute amount too. A percentage hides a jump when the base is tiny.
- Code cannot prove what a sentence means. Check only what is mechanical and show the user the evidence.

See also: [Give a new filter its own message](filter-needs-its-own-words.md), [Try fresh inputs on a changed guard](../../reviewer/topics/changed-guard-fresh-inputs.md)
