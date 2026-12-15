---
id: copy-early-move-late
type: mistake
confidence: high
last-used: 2026-12-15
evidence: scripts/agent-team/run-dream.mjs (commit 9f8845f, inbox copy and final rename); fix in commit eb16a22
---
# Copy early, move late loses appended notes

The first dream orchestrator copied the inbox files at the start of a long run and renamed the originals to a done folder at the end. A note that an agent appended during the run went to done without being read. When a batch job reads files that other sessions append to, look for this pattern. The fix: rename the files into a processing folder first, then read them, and put them back if the run stops.

See also: [Two dedupe rules can drop deferred items](two-dedupe-rules.md)
