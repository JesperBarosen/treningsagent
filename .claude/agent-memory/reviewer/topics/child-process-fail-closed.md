---
id: child-process-fail-closed
type: mistake
confidence: high
last-used: 2026-12-23
evidence: scripts/agent-team/run-dream.mjs (bug in commit 9f8845f, fix in commit eb16a22); scripts/agent-team/eval.mjs:127 (fix in commit 6dec775)
---
# A check that could not run must stop the job

In an unattended script, find every path where a step can crash, time out or not start. Then follow its result to the decision it feeds. The same mistake appeared twice in the dream scripts. First, the orchestrator read a crashed apply or eval step as "no change" and the gate passed (fixed in eb16a22). Second, an eval where every case was a run error returned a "do not keep" verdict, so memory was reverted and the inbox still marked done (fixed in 6dec775). Ask for a check of `status` and `error` on each child process, and for an error that stops the run, not a verdict. The gate must fail closed.

See also: [Copy early, move late loses appended notes](copy-early-move-late.md)
