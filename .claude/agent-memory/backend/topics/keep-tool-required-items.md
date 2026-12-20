---
id: keep-tool-required-items
type: mistake
confidence: high
last-used: 2026-12-20
evidence: commit 451c19f; commit 57fedf6; commit 6d55b84; backend/plans.py:1092; backend/chat.py:74
---
# Rewrite a prompt rule without losing what a tool needs

Twice in the prompt-vs-tools work a moved or shortened rule broke a plan case. First, a rule moved to a general section lost its condition, and the coach asked about pain the user had already described (451c19f). Then a shorter rule dropped injury or pain from the ask list, but `propose_program` refuses a plan without `injury_or_pain` (plans.py:1092). When you move or narrow a rule:

- Keep its condition: ask only for what is missing.
- Keep every input the tool requires.
- Diff the rule against main (`git show main:backend/chat.py`) before you invent new text.
- Run the `plan_*` cases with `--repeat 3` before you commit.

See also: [Where the coach reads a rule](rule-placement.md)
