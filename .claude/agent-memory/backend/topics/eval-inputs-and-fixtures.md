---
id: eval-inputs-and-fixtures
type: pattern
confidence: med
last-used: 2026-12-20
evidence: backend/evals/cases/research_live_when_library_empty.json:6; commit 33157d6; commit 13eb5b0
---
# Read the tool inputs and fixtures before blaming the prompt

When a research case fails, read the stored `search_research` input and sources in the results file first (added in 13eb5b0). When a tool result changes shape, re-run the live-paper cases and read the answers. In 33157d6 a case fell to 0/4 because the recorded Europe PMC abstracts were placeholder text that the coach would not report. Realistic abstracts gave 3/3.

See also: [Baseline and fixes need repeats](eval-baseline.md)
