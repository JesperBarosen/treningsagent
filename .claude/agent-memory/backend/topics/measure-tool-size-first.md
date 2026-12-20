---
id: measure-tool-size-first
type: mistake
confidence: med
last-used: 2026-12-20
evidence: commit ed5f29b; backend/tools.py:1281
---
# Measure a tool's real size before you set a target

A target of 30 % smaller `get_history` output was set before measurement and could not be met: the remaining fields were all in use (ed5f29b). Measure first (`result_chars` in the results file), then set the target. Count the tool description too; a longer description can cost more tokens than the smaller result saves.

Before you remove a tool that old chat histories call, make one small real API call with that `tool_use` in the history and the tool left out. In Dec 2026 the API accepted it. Keep the loop's refusal as a safety net.

See also: [Where the coach reads a rule](rule-placement.md)
