---
id: no-stdin-python
type: mistake
confidence: high
last-used: 2026-12-20
evidence: docs/prompt-template.md:30; commit 0795fca
---
# Never pipe a script into Python here

A command that sent a script to `python -` on stdin hung the shell during a frontend fix round. The backend agent hit the same hang (0795fca session). On this PC, write a scratch file and run it, use node, or use the Edit tool.

See also: [Backend: same rule](../../backend/topics/no-stdin-python.md); [Find elements in tests by role or test id](test-selectors.md)
