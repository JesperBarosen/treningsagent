# Branches

One line per branch of the `/okt` sessions. `python -m evals.trend` (from `backend/`) reads this table. The numbers come from the okt files, `log.md` and, for session 1, `okt-1.md` in commit fe8818d.

- **not recorded**: no file gives the value. We never estimate one, and we never divide a session's total over its branches. The session totals are in [log.md](log.md).
- **Eval-first**: the branch used the flow from session 5 (the case exists and fails before the code, each failed run has a transcript and a label). That flow did not exist in sessions 1 to 4, so they all say "no".
- **Cases before code**: new coach cases that failed before the code was written. 0 means that the branch added no coach case.
- **Fix rounds**: rounds after the first build, without small corrections by the main session.
- **Agent, Case, Grader, Infra**: how many failed runs got each label. A branch counts only when all fails of a full run were labelled.
- **Guide lessons**: lessons in [the eval guide](../evals/eval-guide.md) whose source is this branch.

| Session | Branch | Eval-first | Cases before code | Fix rounds | Agent | Case | Grader | Infra | Guide lessons | Usage | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `chore/session-harness` | no | 0 | not recorded | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 1 | `feat/log-button-reach` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | 47 % to 51 % | 36 min |
| 1 | `okt/1` | no | 0 | not recorded | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 2 | `eval/retrieval-baseline` | no | not recorded | 1 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 2 | `fix/tool-outputs` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 2 | `refactor/prompt-vs-tools` | no | not recorded | 3 | not recorded | not recorded | not recorded | not recorded | 4 | not recorded (follow-ups: 71 % to 75 %, 76 % to 77 %, 80 % to 85 %) | not recorded (first build 100 min, follow-ups 45 and 70 min) |
| 2 | `fix/eval-failures` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 1 | 85 % to 86 % | about 30 min |
| 2 | `okt/2` | no | 0 | not recorded | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 3 | `chore/memory-as-theories` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 3 | `feat/claim-context` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 3 | `fix/tags-not-causes` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 3 | `feat/rerank-threshold` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 3 | `feat/search-result-citations` | no | 0 | 1 | 3 | 0 | 1 | 0 | 4 | not recorded | not recorded |
| 3 | `okt/3` | no | 0 | not recorded | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 4 | `fix/coach-honesty` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 2 | not recorded | not recorded |
| 4 | `feat/rule-proposals` | no | 2 | 3 | not recorded | not recorded | not recorded | not recorded | 3 | not recorded | not recorded |
| 4 | `chore/agent-training` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 4 | `feat/library-intake` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 1 | not recorded | not recorded |
| 4 | `okt/4` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |

Notes:

- `feat/log-button-reach` was the only branch that session 1 built, so the session's usage and time are its own.
- `refactor/prompt-vs-tools`: one fix round in each of its two follow-ups and one in the finish. Its first usage (part of 59 % to 71 %) and the time of the finish are not recorded per branch.
- `fix/tags-not-causes`: the main session did its fix round after the review.
- `okt/1` to `okt/3`: their commits change only `docs/sessions/` (the okt file and `log.md`), so they added no coach case. `okt/1` is commit fe8818d, `okt/2` is PR #231 and `okt/3` is PR #237.
- `feat/search-result-citations`: the labels are from the triage of its full run (35/39) in `okt-3.md`.
- `feat/rule-proposals`: the third round is the extra one that the user allowed. PR #240 labels one later fail as "grader", but not every fail of the branch has a label.
- `fix/coach-honesty`: one existing case was corrected and measured before the code (1/3). It is not a new case, so it does not count.
