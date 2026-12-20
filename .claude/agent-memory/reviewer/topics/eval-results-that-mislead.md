---
id: eval-results-that-mislead
type: mistake
confidence: med
last-used: 2026-12-20
evidence: backend/evals/compare.py:52; backend/evals/run.py:617; backend/evals/retrieval/runner.py:99
---
# Eval results that read better than the run was

Three eval diffs in two days could report a good result from a bad run:

- A compare step that skips cases missing from the after file turns a crash into no regressions. Ask that a missing case count as worse.
- A `--resume` flag that also took case ids could mark a file complete with cases missing. Ask that complete come from coverage, or that conflicting arguments be refused (run.py:617 now refuses them).
- A mode label taken from one side of a pipeline (query embedded) hid that claims had no embeddings. Check that a label reflects both inputs.

See also: [A check that could not run must stop the job](child-process-fail-closed.md)
