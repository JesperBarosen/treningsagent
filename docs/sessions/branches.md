# Branches

One line per branch of the `/okt` sessions. `python -m evals.trend` (from `backend/`) reads this table. The numbers come from the okt files, `log.md` and, for session 1, `okt-1.md` in commit fe8818d.

- **not recorded**: no file gives the value. We never estimate one, and we never divide a session's total over its branches. The session totals are in [log.md](log.md).
- **Eval-first**: the branch used the flow from session 5 (the case exists and fails before the code, each failed run has a transcript and a label). That flow did not exist in sessions 1 to 4, so they all say "no". Session 5 built the flow, but the API credit ran out before a new case could fail first, so its branches say "no" too. The cases ran on the base code afterwards.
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
| 5 | `chore/eval-driven` | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 18 % to 20 % | about 70 min |
| 5 | `feat/durable-session` | no | 0 | 4 | 3 | 0 | 0 | 0 | 0 | 20 % to 20 % | about 115 min |
| 5 | `feat/claim-facets` | no | 0 | 1 | 1 | 0 | 0 | 0 | 0 | 20 % to 21 % | about 40 min |
| 5 | `fix/quote-value-span` | no | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 21 % to 21 % | about 25 min |
| 5 | `chore/dream-auto-pr` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | 21 % to 22 % | about 55 min |
| 5 | `okt/5` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | 22 % to 22 % | not recorded |
| 5 | `fix/runs-counted-twice` | yes | 1 | 4 | 2 | 0 | 0 | 0 | 0 | not recorded | not recorded |
| 6 | `chore/session-data` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | 5 % to 6 % | about 26 min |
| 6 | `feat/demo` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | 6 % to 7 % | about 115 min |
| 6 | `docs/readme-front` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | 7 % to 7 % | about 16 min |
| 6 | `fix/short-start-reason` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | 7 % to 8 % | about 13 min |
| 6 | `fix/load-advice` | no | 0 | 2 | 3 | 0 | 2 | 0 | 0 | 8 % to 9 % | about 126 min |
| 6 | `feat/demo-preview` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | 9 % to 9 % | about 3 min |
| 6 | `test/readme-numbers` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | 9 % to 9 % | about 16 min |
| 6 | `okt/6` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | 9 % to 9 % | not recorded |
| 7 | `fix/coach-from-reading` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | 52 min |
| 7 | `fix/missed-weeks` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | 23 min |
| 7 | `feat/coach-memory` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | 90 min |
| 7 | `feat/coach-profile` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | 33 min |
| 7 | `chore/dream-auto-pr-private` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 30 min |
| 7 | `okt/7` | no | 0 | not recorded | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 8 | `feat/design-base` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | 23 % to 25 % | about 1 h 40 min |
| 8 | `feat/design-every-day` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 2 h 30 min |
| 8 | `feat/design-coach` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 2 h 5 min |
| 8 | `feat/design-session` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 2 h 30 min |
| 8 | `feat/design-rest` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 3 h 45 min |
| 8 | `feat/landing-page` | no | 0 | 3 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | about 4 h 30 min |
| 8 | `chore/okt-waiting` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 8 | `okt/8` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 9 | `feat/research-batch-3` | no | 0 | 1 | 0 | 0 | 0 | 0 | 0 | not recorded | not recorded |
| 9 | `fix/no-overstating` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 9 | `fix/memory-from-reading` | yes | 3 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 9 | `fix/sign-out-offline` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 9 | `chore/prompt-lessons` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 10 | `feat/user-plans` | no | 0 | 2 | 0 | 0 | 1 | 0 | 0 | 48 % to 50 % | about 2 h |
| 10 | `feat/import-plan-text` | no | 10 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | 50 % to 53 % | about 5 h |
| 10 | `okt/10` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `fix/composer-test-wait` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `fix/saved-copies-left` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `feat/error-alerts` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `feat/feedback-form` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `chore/dream-opens-pr` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `feat/ios-app` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `fix/pain-planned-run` | yes | 1 | 4 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `feat/import-my-plan` | no | 10 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 11 | `okt/11` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `ci/iphone-check` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `fix/pain-note` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `fix/first-day` | no | 0 | 1 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `feat/import-plan-page` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `fix/pain-line` | no | 0 | 2 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `fix/pain-note-simple` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 12 | `okt/12` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 13 | `feat/import-v2` | no | 0 | 3 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |
| 13 | `okt/13` | no | 0 | 0 | not recorded | not recorded | not recorded | not recorded | 0 | not recorded | not recorded |

Notes:

- Session 6: `fix/load-advice` wrote five new cases before the code. The main one fails on the base code (0/3) and passes after (5/5), but this was measured after the code, so it says "no" and 0. The other four are guards. Its fix rounds are the builder's: the main session did three small ones after them, each with a failing test first. Most branches did not change the coach, so they have no labels.
- Session 5: the labels are from the first complete full run of each branch, in session 5b. Usage and time are from the night run only. `fix/quote-value-span` wrote one coach case, and it fails on the base code (1/5) and passes after (5/5), but this was measured after the code. `feat/claim-facets` wrote four, and all four pass on the base code, so they are regression cases.
- `fix/runs-counted-twice`: the first part has unit tests only, and 15 of 26 failed before the code. The second part (the shorter week 1 start) has one coach case, written first: 0/3 before the code and 5/5 after. The labels are from the full run on the final code.
- `feat/log-button-reach` was the only branch that session 1 built, so the session's usage and time are its own.
- `refactor/prompt-vs-tools`: one fix round in each of its two follow-ups and one in the finish. Its first usage (part of 59 % to 71 %) and the time of the finish are not recorded per branch.
- `fix/tags-not-causes`: the main session did its fix round after the review.
- `okt/1` to `okt/3`: their commits change only `docs/sessions/` (the okt file and `log.md`), so they added no coach case. `okt/1` is commit fe8818d, `okt/2` is PR #231 and `okt/3` is PR #237.
- `feat/search-result-citations`: the labels are from the triage of its full run (35/39) in `okt-3.md`.
- `feat/rule-proposals`: the third round is the extra one that the user allowed. PR #240 labels one later fail as "grader", but not every fail of the branch has a label.
- `fix/coach-honesty`: one existing case was corrected and measured before the code (1/3). It is not a new case, so it does not count.
- Session 7: the API account was closed, so no case could fail before the code. The branches wrote 7, 2 and 8 new coach cases, and they ran the day after. On 24 December the pattern case became two cases, and two more were added (a race far off, and a card that must exist). The times are the active minutes from `data/branches.jsonl`.
- Session 8 changed no coach text and no plan rule, so it has no coach case and no eval run. Its small fixes by the main session after a review are not counted as fix rounds.
- Session 9: the one full eval run was on all five branches together (91 of 103, labels: 7 coach, 5 grader), so no branch has label counts of its own. `fix/no-overstating` wrote six cases that passed on the base code too. `fix/memory-from-reading` wrote four: three failed on the base code (2, 3 and 3 of 5), and the fourth is the counterpart. The times are in `data/branches.jsonl`.
- Session 10: `feat/import-plan-text` is stopped and has no PR. Its ten cases need a tool that main does not have, so they can't pass there; they did not run on main. The last small fix of `feat/user-plans` (R11 and R12) was made by the main session after the last review.
- Session 11: the times are in `data/branches.jsonl`. `fix/pain-planned-run` (its case failed 4 of 4 on the base code) and `feat/import-my-plan` are stopped and have no PR. The ten import cases need a tool that main does not have, so they can't pass there; they did not run on the last version of the branch. All safety cases ran on a trial merge of the other six: three failed runs, labels 2 coach and 1 grader, and none belongs to one branch.
- Session 12: no text, tool or rule of the coach changed on the three branches that passed, so no eval case ran except one cheap check of the API. `fix/pain-note`, `fix/pain-note-simple` and `feat/import-plan-page` are stopped and have no PR. The times are in `data/branches.jsonl`.
- Session 13: the coach did not change, so no eval case ran. `feat/import-v2` passed in its third round. The times are in `data/branches.jsonl`.
