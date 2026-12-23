---
id: no-stdin-python
type: mistake
confidence: high
last-used: 2026-12-23
evidence: commit 0795fca; backend/evals/results.py:12; docs/prompt-template.md:30
---
# Never pipe a script into Python here

On this PC the venv launcher starts a base Python that waits on stdin. A heredoc into `python -` hung the agent until the orchestrator stopped it (0795fca session). The same mistake hung a frontend fix round. Also, `python -c` inside double quotes in Bash runs every backticked word as a command, so a text replace missed without an error (results.py:12).

Use the Edit tool, or write a scratch `.py` file and run it. To change eval case JSON, edit the block as text; `json.dumps` reformats the whole file.

See also: [Baseline and fixes need repeats](eval-baseline.md); [Frontend: same rule](../../frontend/topics/no-stdin-python.md)
