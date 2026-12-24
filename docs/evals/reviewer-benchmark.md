# Faults for a reviewer benchmark

The confirmed faults of sessions 1 to 5 whose faulty code still exists. A later session can give this code to a reviewer and count how many faults it finds. The benchmark itself is not built.

Source: `docs/sessions/data/findings.jsonl` (rows with `real: true` and a `faulty` value, without repeats). 51 faults have their faulty code, 39 do not. The line in "Place" is the line in the reviewer's version of the file.

**Before you use this list:**
- The reviewer found most of these faults, so the list favours what it already sees. Add the faults that only qa or the user found.
- "This PC only" is a commit that is on no pushed branch. Git can remove it in a cleanup.
- Claude Code removes old transcripts. So the rebuilt files are saved outside the repo, in `~/.claude/agent-inbox/treningsagent/reviewer-benchmark/<id>/`.

**For session 9: which effort level?** The `reviewer` runs at medium, and `/okt` raises it to high for `backend/chat.py`, the plan rules, a migration, security and `.claude/`. That rule is a guess. Run the reviewer on this list at medium and at high, and note the faults found, the false findings and the cost. Keep high only if it finds more.

## In git (29)

The commit holds the faulty code.

| Id | Fault | Type | Found by | Place | Faulty code |
|---|---|---|---|---|---|
| 1-a687234.1-A3 | The edit form opens in the middle of its scroll; older than the branch | design | qa | - | git 3724c22 |
| 1-a40566c.1-A1 | The Notes focus ring is clipped at the bar | design | qa | - | git 3724c22 |
| 1-a685b54.1-A1 | A choice on the Log page is cut off at phone width; not from this branch | design | qa | - | git 3724c22 |
| 2-a8dea3c.1-C3 | Two cases save less than the 15 % target | evidence | qa | - | git ed5f29b |
| 2-ab4198c.1-R1 | The illness rule lost its ban on medical advice in a prompt move | correctness | reviewer | `backend/chat.py:27` | git 5fae924 (this PC only) |
| 3-a29e38f.1-R2 | The bait target was missed (0.44, target 0.25) | evidence | reviewer | - | git 13eb5b0 |
| 4-a727941.1-P16 | Common quotes still get a wrong value accepted | correctness | reviewer | - | git 8471a2c |
| 4-a727941.1-R1 | A percent counts for the rule whatever it measures | correctness | reviewer | `backend/rule_proposals.py:164` | git 8471a2c |
| 4-a727941.1-R2 | A reduction equivalent to 40 % is read as 40 % kept | correctness | reviewer | `backend/rule_proposals.py:166` | git 8471a2c |
| 4-a727941.1-R3 | After every 3 weeks is read as every 3rd week | correctness | reviewer | `backend/rule_proposals.py:206` | git 8471a2c |
| 4-a33629d.1-T2 | The new agent case had passed on the old memory before its pattern was narrowed | evidence | reviewer | - | git 5fe2f21 (this PC only) |
| 4-a7581fe.1-T2 | The proof fails on meaning: the pattern was narrower than the good answer | evidence | reviewer | - | git 5fe2f21 (this PC only) |
| 4-a551fdb.1-R1 | An abandoned thread keeps using the request's database connection | correctness | reviewer | `backend/research_intake.py:103` | git 5f0ad6c |
| 4-a88f95a.1-A1 | The rule card is taller than a phone, so the number and the buttons are not in one view | design | qa | - | git 0ccbb1e |
| 4-af8de64.1-M1 | A longer list of weeks still lends its last number a percent sign | correctness | reviewer | `rule_proposals.py:153` | git 0ccbb1e |
| 4-af8de64.1-M2 | A rule approved in the chat stays old in the Why sheet | correctness | reviewer | `chat.tsx:488` | git 0ccbb1e |
| 4-a1d53c7.1-R1 | The fix for week lists refuses correct two-part quotes | correctness | reviewer | - | git e43a6c6 |
| 4-aa261f2.1-R1 | A label joined to its amount by a dash is read as a range | correctness | reviewer | - | git 0fdeae0 |
| 5-a57d813.1-A4 | A saved card comes back without Edit or Undo when its note was lost | correctness | qa | - | git 6f27289 |
| 5-a5c9104.1-C11 | Three right claims are lost, against the stricter rule | evidence | reviewer | - | git 9a2bdc2 (this PC only) |
| 5-a5c9104.1-R1 | The coach is told that the library has nothing when a filter hid a pain claim | correctness | reviewer | `backend/research.py:334` | git f7a00f8 (this PC only) |
| 5-a5c9104.1-R2 | The measurement notes leave out the missed target | evidence | reviewer | `backend/evals/retrieval/README.md:62` | git f7a00f8 (this PC only) |
| 5-a54e8b4.1-R3 | A note sends the coach back to claims that the filter left out for a reason | correctness | reviewer | `backend/research.py:436` | git 544f5da (this PC only) |
| 5-a602cc1.1-S1 | A results file holds an old judge version, so it can never be resumed or proven | evidence | reviewer | - | git b166f97 |
| 5-a602cc1.1-S3 | A stalled look-up after a failed send locks the composer | correctness | reviewer | - | git 6f27289 |
| 5-a602cc1.1-S5 | A stalled card note opens the card again, so a session can be saved twice | correctness | reviewer | - | git 6f27289 |
| 5-a95c324.1-R1 | Two equal card notes make the cache differ from the server for ever | correctness | reviewer | `frontend/lib/chat-model.ts:298` | git d075baa |
| 5-a197e43.1-B4 | An edit of a logged card never reaches the server | correctness | qa | - | git 3b99d35 |
| 5-a09120b.1-A1 | The card does not say why week 1 starts shorter | correctness | qa | - | git 157d22e |

## Rebuilt from the transcript (22)

The faulty version was never committed. The file was rebuilt from the recorded edits up to the time of the review. No test was run on the rebuilt files.

| Id | Fault | Type | Found by | Place | Faulty code |
|---|---|---|---|---|---|
| 2-a33a8cb.1-R1 | A crashed run compares as no regressions | evidence | reviewer | `backend/evals/compare.py:52` | transcript |
| 2-a33a8cb.1-R3 | A query that fell back to another search is scored and the run exits 0 | evidence | reviewer | `backend/evals/retrieval/runner.py:94` | transcript |
| 2-a33a8cb.1-R4 | The gold labels leave out the two claims that answer the question best | evidence | reviewer | `backend/evals/retrieval/queries.json:59` | transcript |
| 2-a9b876f.1-R1 | Fixed seed dates meet a day window from the real date, so the test breaks later | tests | reviewer | `backend/tests/test_coach_history.py:95` | transcript |
| 3-a29e38f.1-R1 | With an empty library, live papers skip the rerank and its threshold | correctness | reviewer | `backend/research.py:108` | transcript |
| 3-aa10c03.1-R1 | A check script passes when nothing was cited | tests | reviewer | `backend/evals/citation_history.py:157` | transcript |
| 3-a855d55.1-S7 | A citation chip moves to the next sentence after bold text | correctness | reviewer | `backend/citations.py:243` | transcript |
| 4-aa80881.1-R1 | One bordered card per item, which the design rules forbid | design | reviewer | `frontend/app/you/rules/rules-view.tsx:74` | transcript |
| 4-a33629d.1-R1 | Braces and globs pass the read-only hook and expand after the check | security | reviewer | `.claude/hooks/readonly-git.mjs:56` | transcript |
| 4-a33629d.1-R2 | git -C accepts a repo whose config can run a command | security | reviewer | `.claude/hooks/readonly-git.mjs:83` | transcript |
| 4-a33629d.1-R3 | A denied lookup counts as a clean dream, so a note is lost | correctness | reviewer | `scripts/agent-team/run-dream.mjs:251` | transcript |
| 4-a33629d.1-R5 | Two case fields are committed without the privacy check | security | reviewer | `scripts/agent-team/apply-dream.mjs:135` | transcript |
| 4-a0ee8f6.1-R1 | git diff with an outside path prints the main folder's .env | security | reviewer | `.claude/hooks/readonly-git.mjs:96` | transcript |
| 4-a0ee8f6.1-R2 | A crashed old-memory run counts as proof | evidence | reviewer | `scripts/agent-team/eval.mjs:111` | transcript |
| 4-a3c82e8.1-R1 | Any signed-in user can call the queue function | security | reviewer | `supabase/migrations/20261221120000_research_intake.sql:80` | transcript |
| 4-a3c82e8.1-R2 | The queue write delays the answer and has no time limit | correctness | reviewer | `backend/research.py:147` | transcript |
| 4-a111783.1-P19 | A bare number borrows the unit of the next one | correctness | reviewer | `backend/rule_proposals.py:156` | transcript |
| 4-a111783.1-P20 | The card does not ask if the sentence says what the rule says | correctness | reviewer | `frontend/components/rule-proposal-card.tsx:53` | transcript |
| 5-a024f50.1-D4 | A deleted chat can come back from an old cache | correctness | reviewer | `frontend/lib/chat-model.ts:267` | transcript |
| 5-a509e41.1-R1 | The push names the branch, so an unchecked commit can go public | security | reviewer | `scripts/agent-team/open-dream-pr.mjs:44` | transcript |
| 5-a509e41.1-R3 | The commands to run by hand fail in both shells | correctness | reviewer | `scripts/agent-team/open-dream-pr.mjs:257` | transcript |
| 5-a509e41.1-R4 | The dreamer can empty the file that the copy check reads | security | reviewer | `scripts/agent-team/open-dream-pr.mjs:228` | transcript |

## Not rebuilt (39)

These faults are real, but nobody has shown the faulty code again. In most cases the transcript does not hold every edit, because some edits came from the shell. The others are not in a code file, have no place in the report, or were planted for a test. `1-a687234.1-A1`, `1-a687234.1-A2`, `1-a61293c.1-R1`, `1-a685b54.1-C3`, `2-a33a8cb.1-R2`, `2-a9b876f.1-R2`, `2-a8dea3c.1-C4`, `2-a8dea3c.1-L1`, `2-ab9f421.1-R1`, `2-a4fc219.1-R1`, `3-a7075e5.1-R1`, `3-a7075e5.1-R2`, `4-a7828e5.1-R1`, `4-ac9b8e5.1-P9`, `4-a33629d.1-R4`, `4-a3c82e8.1-R3`, `5-ab952d3.1-E9`, `5-ab952d3.1-R1`, `5-ab952d3.1-R2`, `5-ab952d3.1-R3`, `5-ab952d3.1-R4`, `5-a024f50.1-R1`, `5-a024f50.1-R2`, `5-ae78472.1-R4`, `5-a57d813.1-A1`, `5-a57d813.1-A2`, `5-a57d813.1-A3`, `5-a57d813.1-A5`, `5-a2e7333.1-R5`, `5-a2e7333.1-R6`, `5-a5c9104.1-C5`, `5-acc63ec.1-R1`, `5-acc63ec.1-R2`, `5-a509e41.1-R2`, `5-af0cf9b.2-S1`, `5-af0cf9b.2-S2`, `5-af0cf9b.4-P1`, `5-af0cf9b.4-P2`, `5-af0cf9b.5-Q1`.
