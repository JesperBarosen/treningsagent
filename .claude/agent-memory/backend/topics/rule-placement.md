---
id: rule-placement
type: pattern
confidence: med
last-used: 2026-12-20
evidence: commit d8608db; backend/tools.py:1279; commit 33157d6; test:test_with_claims_and_live_papers_the_note_lets_both_be_cited
---
# Where the coach reads a rule

The coach weighs text by where it sits:

- A rule about what to say after a tool call works best in that tool's description. In d8608db the tags rule scored 5/5 there, against 1/3 in a field description.
- A note field in a tool result beats the tool description. Print the real result for the case seed before you edit the prompt.
- An example in `SYSTEM_PROMPT` leaks into other answers. When a case fails on a phrase no tool returned, search the prompt examples for it first, and add one scoping line (33157d6).

See also: [Rewrite a prompt rule without losing what a tool needs](keep-tool-required-items.md)
