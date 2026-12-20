---
id: prompt-refactor-drops-rules
type: mistake
confidence: high
last-used: 2026-12-20
evidence: backend/chat.py:74; backend/plans.py:1092; commit 6d55b84; commit 57fedf6
---
# A prompt refactor can drop a trigger or a required item

Two reviews of the prompt-vs-tools branch found the same class of fault. When copies of the safety rule were merged, illness lost its guard against medical advice (now fixed, chat.py:74). When a plan rule was narrowed for one eval case, injury dropped from the ask list, though `propose_program` still needs it (plans.py:1092). For a prompt diff:

- List every trigger word of each old copy and check that the new text covers it.
- Check each dropped item against other cases and the tool that needs it.
- Check that a `known_bad` targets the reworded check.

See also: [Eval results that read better than the run was](eval-results-that-mislead.md)
