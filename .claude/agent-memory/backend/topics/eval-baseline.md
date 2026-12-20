---
id: eval-baseline
type: pattern
confidence: high
last-used: 2026-12-18
evidence: #221; commit 417926f; commit 6544739; commit d8608db; backend/evals/run.py:608
---
# Baseline and fixes need repeats, not one run

One eval run per case is noise. A case passed once on the baseline and then failed every repeat on the same code (417926f). A fix that passed in one to three runs later fell to one of four (6544739). Do this:

- Before you call a branch failure a regression, run that case with `--repeat 3` (or 5) on the baseline code too.
- Say a case is fixed only after `--repeat 3` on the final code, and give the run count.
- Read the judge's reason on each failure; some fails are judge errors.
- When a run stops on a network or database fault, finish it with `--resume <label>`.

See also: [Rewrite a prompt rule without losing what a tool needs](keep-tool-required-items.md)
