---
id: eval-baseline
type: pattern
confidence: low
last-used: 2026-12-15
evidence: #221 (commits bddae4d, 4245fb2); follow-up issue #220
---
# Run the eval on main first as a baseline

Before a change to `backend/chat.py`, the full eval on `main` failed 3 of 36 cases, and the branch also failed 3, but other ones. Without the baseline the branch failures would look like regressions. Run the eval on `main` first, then on the branch, and compare case by case. Read the judge's reason on each failure: some were judge errors where the reason said the check passed. A case that fails twice on the branch and passes on `main` needs a follow-up issue. The full eval run can run out of memory on this PC.

See also: [Evals in a new worktree have no API key](evals-need-root-env.md)
