---
id: child-process-fail-closed
type: mistake
confidence: high
last-used: 2026-12-15
evidence: scripts/agent-team/run-dream.mjs (commit 9f8845f, apply and eval steps); fix in commit eb16a22
---
# A crashed child step must not read as "no change"

In an unattended script, look at every `spawnSync` call. The first dream orchestrator read the output file of the apply and eval steps with a safe default (an empty list or an empty accepted list) and never looked at the exit status. A crash or a timeout then looked like "nothing changed", and the safety gate passed. Ask for a check of `status` and `error` on each call, and a default of `null` that stops the run. The gate must fail closed.

See also: [Copy early, move late loses appended notes](copy-early-move-late.md)
