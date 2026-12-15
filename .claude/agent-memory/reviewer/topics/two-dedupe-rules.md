---
id: two-dedupe-rules
type: mistake
confidence: med
last-used: 2026-12-15
evidence: scripts/agent-team/run-dream.mjs (commit 9f8845f, since defaulted to lastDream); scripts/agent-team/digest.mjs:144-146; fix in commit eb16a22
---
# Two dedupe rules can drop deferred items

The digest skips a session by a date cutoff and also by a processed list. The first orchestrator set the cutoff to the last dream date, so a session left over by the budget was older than the next cutoff and was never read. When a job defers items and uses two filters, check that a deferred item passes both filters on the next run. The fix kept only the processed list unless the user gives a date.

See also: [A crashed child step must not read as "no change"](child-process-fail-closed.md)
