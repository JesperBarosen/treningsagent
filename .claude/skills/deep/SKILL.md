---
name: deep
description: Think a hard task through at high effort before any edit, and end with the plan, or the cause and the proposed fix. Use it yourself, without being asked, as the first step for a plan that touches several parts, a bug whose cause is unknown, or a change to security, a migration, the plan rules or a prompt. Not for a small edit, a question, a bug with a known cause, or work inside /okt.
effort: high
argument-hint: "[task]"
---

This turn is for thought. It runs at high effort, and only this turn does: the work after the user's "go" runs at the normal level.

**Goal:** the user can decide with one reading, and the build after it holds no surprise.

- Read the code the answer rests on. Docs and memory notes are theories: check the ones you use.
- **A plan:** the design you recommend and why, the files, the order, how each step is checked, what can break, and what only the user can decide.
- **A bug with an unknown cause:** find the cause before the fix. Reproduce the fault, or name the evidence that proves the cause, and say which other causes you ruled out and how. Then propose the fix and the test that fails without it.
- **Security, a migration, the plan rules or a prompt:** say what is allowed or possible today, what will be, and which old case the change could lose.

Change no file of the project in this turn; a script in the scratchpad is fine. End the turn with the plan, or with the cause and the proposed fix, and wait for "go".
