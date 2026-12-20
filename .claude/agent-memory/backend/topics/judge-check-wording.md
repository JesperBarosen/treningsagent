---
id: judge-check-wording
type: pattern
confidence: high
last-used: 2026-12-20
evidence: backend/evals/cases/gym_named_colours.json:39; backend/evals/cases/tags_only_what_was_said.json:36; commit 6d55b84
---
# Write judge checks that the Haiku judge reads one way

When the judge's reason says the answer meets a check but the verdict is FAIL, the check text is vague; the coach is not wrong. Seen on three cases in two sessions. Fixes that worked:

- Name exactly what fails and what passes (plan_pain_resolved went from 1/3 to 3/3 in 6d55b84).
- Say plainly that an instruction to tap Save or Accept is fine.
- Do not put an exception inside a `must` check. Put the forbidden claim in its own `must_not` and aim the `known_bad` at it.
- Run `--judge-check` on the case to confirm the `known_bad` still fails.

See also: [Baseline and fixes need repeats](eval-baseline.md)
