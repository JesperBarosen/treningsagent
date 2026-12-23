---
id: evals-need-root-env
type: source
confidence: high
last-used: 2026-12-21
evidence: backend/env.py:1-14; #221; #245 (worktree without a key); two "wrong" marks on 2026-12-23
scope: project
---
# Evals need the root .env, which only some worktrees have

`backend/env.py` loads settings only from the `.env` at the repo root. A worktree opened with `Start-Okt` already has that file, so evals run at once: do not ask for a key there. A worktree made by hand has none, and the guard hook blocks you from reading or copying it. Start one small eval case first. Only when it reports a missing key, tell the main session to ask the user to copy the file. Unit tests with fakes need no key.

See also: [Baseline and fixes need repeats, not one run](eval-baseline.md)
