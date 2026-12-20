---
id: evals-need-root-env
type: source
confidence: med
last-used: 2026-12-20
evidence: backend/env.py:1-14; #221 (session on refactor/append-only-session)
---
# Evals in a new worktree have no API key

`backend/env.py` loads settings only from the `.env` at the repo root, a fixed path. A new worktree has no `.env`, so the evals and any live probe there have no Anthropic key. The guard hook blocks you from reading or copying `.env`. Tell the main session early to ask the user to copy the file into the worktree, and to remove it with the worktree. Unit tests with fakes do not need the key.

See also: [Run the eval on main first as a baseline](eval-baseline.md)
