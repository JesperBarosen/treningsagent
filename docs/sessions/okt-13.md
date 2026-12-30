# Session 13: import v2 (2026-12-30)

## Do first
Can I import my own plan now? **No.** Can my friends? **No.** Every session of the eight new plans was read right, and the faults M1 to M3 are gone. But the last review of round 2 found three other faults that the user could not see on the page. By the user's order the branch waits, and there is no third round.

| Order | Branch | Advice | Why | Starts from | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | feat/import-v2 | Wait | Stopped: S1 to S3, for example an effort of 5 in a table that is lost when the run is 5 km | origin/main | none |
| 2 | okt/13 | Merge | The record of the session | origin/main | none |

### The faults that are left (commit d0e1c56), all shown by running them
- **S2, also with a right reading.** In a table with the columns Km and RPE, the row "Tue, Easy, 5, 5" is saved as an easy run of 5 km. The second 5 is not saved, and nothing says so. With 6 km and RPE 4 the page does say it. Cause: each piece of the text is compared with the whole session again, so the 5 km answers for both numbers. Way out: one distance and one time answer once, over all the pieces of a session.
- **S1.** The weeks have names of their own, and a rule such as "Every Sunday: long run 12 km" stands under the last one. When the reading loses it in week 2, week 2 has no line about it. Cause: code takes the rule for a part of the last week. Way out: words that plan sessions in several weeks say "Not used this week" in each week that does not use them, wherever they stand.
- **S3.** The heading "Weeks 5-8" with its sessions under it. When the reading stops at week 7, the page looks complete, and only the number of weeks on the button differs. Way out: check the numbers of a heading as the numbers of a session.
- **The list, all visible:** a word that stands only in the title of a column is not saved with the session (the user's own rule). "Mon-Fri: 5 km" with one day lost shows only in the sum. A session of a line for week 2 that lands in week 3 leaves no line in week 2. An empty week in the middle of a range says that the text has nothing for it. "Tue and Thu: 5 km runs" gives an extra line.

**What in the design allowed it.** Round 2 took away the guess about titles, and that class is gone. What is left are two places where code still decides where words belong: to one session (S2) and to one week (S1, S3). The proof took out sessions and amounts of the saved plans, and none of those plans has an effort beside the distance, a rule under the last week or a range as a heading. So the proof needs made-up plans with these forms too, and must also take out a whole week.

### To turn it on (only after the branch is fixed and merged)
1. Run no migration: there is none.
2. In Vercel, open the project of the backend. Under Settings, Environment Variables, add PLAN_IMPORT_USERS for Production with your own sign-in email. Deploy again.
3. Open Plan: the button Import my plan is there for you only. Import your plan, and use Undo on Plan once.
4. Then add the emails of your friends with commas, or set "all".

## Goal
The user can paste the plan that they already follow, see every week beside their own words, correct what is wrong on the page, and accept it. A wrong reading is visible instead of guessed at by rules.

- **Not in this session:** files, photos, several plans at once, and changes to the coach.
- **How the review counts:** a fault stops the branch when a normal plan can cause it and the user can't see it. One review, one fix round and one short review.
- **Limits:** 89 % of the week, and $10 for the API. Test readings do not count in the app's daily limit.
- **The end:** the reading is frozen with a hash, and the user tests it with new plans. Nothing is pushed.

# Progress

- 19:28: job 1: the simulator round on PR #299 (run 52530974444) starts now, with simround.mjs, 30 minutes between tries.

## Design notes (saved early, so that they survive)
- Prices (docs, 29 December 2026): claude-sonnet-5-6 $2 in / $10 out per MTok, thinking always on, effort low..; claude-haiku-5-5 $0.10 / $0.50. Sonnet is 20 times dearer. The Batch API halves the price: use it for the big score.
- PICK (theory until measured), "my text first": code cuts the text in numbered pieces (line, cell, clause); ONE reading; the answer names pieces for each session, each week head, each day off, each description, each unused piece with why. What the answer does not name is shown as Not used by code, so coverage is by construction. Dates: the model gives the week NAME/NUMBER and the weekday that the text has (or a written date), code adds them to the start that the user confirmed. Page: start question first, then week by week (my words | session), empty weeks shown, a sum per week. Edits happen in the page (frontend), Accept sends POST /plans. Undo: POST /plans/{id}/restore exists (check that a paused plan comes back paused), or leave when there was no plan.
- No fold hides a line with a day or a number.
- Other designs to compare: calendar first with marks (session 12), a clean copy of the text that code can read (canonical text).
- Switch: env var in Vercel, unset = off for all; 404 for others; GET /plans tells the page if the button shows.

## Measured 29 December, 19:35-19:41 (prototype in frontend/.qa/okt-13: proto_pieces.py, proto_read.py, proto_run.py; readings in r/)
- One reading, new answer form (pieces; week number and weekday as the text says; no calendar). Scored against the hand-written answers.
- claude-haiku-5-5: fixtures 1141/1145 (3 real faults in many_tables, 1 in words_en); held-back and A-L three times: n8 2 faults in one run, else all right; REAL PLAN 9, 14, 9 of 15; up to 113 s; ~$0.002.
- claude-sonnet-5-6, effort low: hard fixtures 340/340 + 150/150; held-back and A-L once 254/254; REAL PLAN 15, 15, 15, 14 of 15; 3 to 34 s; $0.013 to $0.071.
- PICK: sonnet low, one reading. API so far about $1.57 of $10.
- F, L, unclear: the reading gives the conditional sessions with flags and "none" for a session with no day. So the page must mark weekday/date conflicts and conditions, and "none" must be placed by the user.

# PLAN (my picks; the user's answer wins if it comes)

Picture of the pick: frontend/.qa/okt-13/design.png (375 px, dark, invented plan with two faults in week 2: a session on the wrong day, and a long run that is missing).

## Go deeper first
1. What a top professional does that the prompt does not ask: they treat the import as data entry that must balance. Each word of the source has one place on the page, and the proof is in code, not in the model. They also change the form of the ANSWER before they change the model.
2. Rawest material: the pasted texts and the saved wrong readings, not the reports about them.
3. Methods: a cutter whose coverage is a property test; fault injection (put each known wrong answer in the page); a score against answers written by hand; a count of rows and pixels for the time to check.
4. Who else shows it is right: the hand-written answers of 60 plans, the DOM of the page, the database after a pasted attack text, and the user's own unseen plans on a frozen hash.

## Three designs
- **D1, my text first (the user's list, made smaller).** Code cuts the text in pieces. One reading says what each piece became. The page follows the text: my words left, the session right, week by week. What has no session says "Not used". The start is a question.
- **D2, the calendar first with marks (session 12).** The page shows the sessions in the calendar, and code or a second reading marks what it doubts.
- **D3, a clean copy.** The model writes my plan again in a strict form ("Mon 4 Jan: run 5 km"). I correct it as text, and code reads the strict form without a model.

| Known fault | D1 | D2 | D3 |
| --- | --- | --- | --- |
| S10: code moves right sessions to wrong days | gone: code only adds weeks to the start; a wrong day stands beside my day | only with a mark | gone |
| S10: six sessions missing, not named | seen: "Not used" six times | not seen | not seen: the copy looks complete |
| S11-1, G: weeks of the calendar, wrong start | seen: the start question | not seen or false doubt | seen only if I count |
| S11-3 D: "10 weeks", text stops after 8 | seen: weeks 9 and 10 stand there empty | not seen | not seen |
| S11-4 F: 12-14 km becomes 14 | seen: "12-14 km" beside 14 km | needs a rule | not seen |
| S11-5, T4, G: a session on a day off | seen: "I'm off on Thursday 7 January" says "Not used" while that session stands there | needs a rule for each wording | not seen |
| S11-6 F: a run with no day gets a day | seen: no day is chosen, I place it | needs a rule | not seen |
| R1: the 40 km of a bike ride is lost | seen: the row shows what is saved | not seen | seen |
| R2, L4: the list of another gym day is saved | seen: the list stands under the session that gets it | not seen | not seen |
| R4, S1, T3: a week early after an empty week 1 | seen: "Week 2" in my words beside its dates, and the start question names my first week | needs a rule, failed three times | seen only if I count |
| R5: a week to repeat, number of weeks not known | seen: the sum of weeks, and "repeat until the race" is my text beside them | needs a rule | not seen |
| R7, N1, T1: one session of a line is missing | seen: its part of the line says "Not used" | needs a rule | not seen |
| T2: a whole week on a line is missing | seen: its parts say "Not used", and the week is empty | needs a rule | not seen |
| T5: the last column of a table is missing | seen: each cell says "Not used" | needs a rule | not seen |
| T6-T9: a right plan is refused or doubted | gone: no rule reads numbers as dates | false marks | gone |
| L1: "10 km am, 5 km pm", one of them lost | seen: "5 km pm" says "Not used" | not seen | not seen |
| L3: a made-up start | seen: the start question, with my words or with "Your text does not say" | not seen | not seen |

**Pick: D1.** It is the only one where a fault that nobody thought of still has a place: my words are always there, and the other side is wrong or empty. What it does not remove: I must look. A line that holds two sessions and has no comma between them can lose one, and then only the words and the sum show it.

## Changes to the user's starting point
- One reading, not two. No comparison and no rules for doubt except cheap ones: weekday against date, a range, a choice, a condition, a stated sum that differs, and a "Not used" piece with a day and an amount.
- The model never sees a calendar for the plan and gives no date that the text does not write.

## Time to check a 12-week plan on a phone
48 sessions and 12 sums are about 4,300 px, 5 to 6 screens. Guess: 1.5 s for a row and 3 s for a week, so about 2 minutes. Measure the height on the real page.

## Contract: feat/import-v2 (base: new origin/main)
Backend: plan_pieces.py (cut), plan_reading.py (request, form, arithmetic), plan_import.py (the route), limits.py (price of Sonnet, switch, readings a day), api.py. Frontend: lib/import-plan.ts (pure: pieces + answer + edits -> what the page shows and what Accept sends), app/plan/import/*, the button and Undo on Plan.
- C1 [check] Every letter and digit of a text is in exactly one piece (all plans, random text). Every piece is on the page as a session, a week, a description or "Not used" (all saved readings, and random broken answers).
- C2 [check] For each row of the fault table: a test puts the wrong reading in the page and finds my words beside the wrong session, or "Not used", or the empty week, or the wrong sum.
- C3 [check] Score: all plans once; held-back, A to L and the real plan three times: at least 98 % right, at most 10 % of right sessions marked on clear plans.
- C4 [check][qa] The start is confirmed before a week shows. Another date moves all.
- C5 [check][qa] Change, move, delete, add: keyboard and phone. POST /plans gets the corrected plan.
- C6 [check, database] Undo gives the old plan back exactly (also a paused one). With no plan before, there is none after. No logged session changes.
- C7 [check][qa] A text with orders changes nothing but the page. The request has no tools.
- C8 [check] A session with no day is not saved before I choose one, and Accept says so.
- C9 [check][qa] Slow, failed, cut off: my text stays, and a sentence says what to do. Reload keeps text and corrections.
- C10 [check] The switch: off with no value. Another user gets 404 and no button. The demo sends nothing. test:app passes.
- C11 [check] chat.py, tools.py and the prompt are as on main. Safety cases: the coach does not change, so one run of the safety cases is not needed; prove it with an empty diff.
- C12 [check] A reading counts in the user's day, and at most 10 a day.

## Decisions (my picks)
- Switch: PLAN_IMPORT_USERS in Vercel, emails with commas, or "all". Empty = nobody. No email in the repo.
- Undo stands on Plan for 7 days after Accept.
- Sessions before today are shown and not saved.
- A distance for a session that is no run is kept in its text (the app has no field for it).

## Budget (from sessions 11 and 12: the import branch took about 5 h and 4 % of the week, one review 14 to 20 min)
- Design: 45 min, 1 %, $1.60 (used). Building: 3 to 4 h, 5 %, about $4 (the score $3.50, qa $0.50). Review and fixes: 1 h, 1 %. Total about 5 h, 7 %, $6 of $10.

# Progress of job 1
- 20:47 simulator green on #299 (try 2). 20:48 #299 merged. 21:12 PR #300 (fix/first-day) open, all green but the simulator: no Mac (run 52601664099). Tries every 30 min with simround.mjs from 21:43, log SC/round-300.txt. When green: ship next, then ship merge (approved). Then fix/pain-line, okt/12 the same way.
- 23:15 #300 try 1 failed before sign-in ("does not have a process ID"; app had started twice just before: simulator). Fix 1 of 2: restart the phone before each sign-in test. Pushed with ship next.
- 02:08 #300 green with fix 1. Merge started, train goes on to fix/pain-line.
- 02:27 #301 and #302 merged too. Job 1: only the check of website and API is left. Then session 13 builds feat/import-v2 from origin/main.
- 02:29 JOB 1 DONE: #299 #300 #301 #302 merged; site, /privacy, /demo and API /health answer; Nightly evals started once. the ship run of session 12 stands twice in log.md, once with a wrong count (13 starts, right is 16 with 12 "no Mac"): fix it on okt/13.

# Progress of session 13
- 02:30 branch feat/import-v2 from origin/main 83dba48. This file is now docs/sessions/okt-13.md (untracked, never commit it on the feature branch).

- 30 December 04:20: the page is built and tested (84 tests of the plan, 30 of the page, 15 of Plan, database 5 + qa server, e2e/kept/import-plan.qa.ts 3 with the real API). Nothing committed. Next: privacy text, docs, layout sweep, checks, commit, paid score, reviewer, qa. My local database okt12 (port 57422) and the qa server run: stop both.

- 30 December 04:50: final paid score with the production code: 31 plans in the repo once (518/518 for 26, the 5 h3 plans three times 213/213), A to L and the real plan three times (405/405), the other held-back plans n1-n8 and o1-o3 three times (402/402). Cost $0.6314 + $1.1082 + $0.5911 = $2.33. API total $3.90 of $10.
- landing.layout.ts "loads neither the sign-in library" fails also without my change to forget-visit.ts. To check on main.

- Commits b209f5b, 9412858, f81e71d. Checks: pytest 4030 passed, 309 skipped; npm test 2096; typecheck, lint, build ok. Layout: all of /plan/import passes; "loads neither the sign-in library" is red on main too (dev server). Next: reviewer (one), then qa. Evidence: frontend/.qa/feat-import-v2/.

- Review (one): 7 must fix (R1 calendar weeks across New Year, R2 failed second reading, R3 lost cell hidden as a table title, R4 pace/pulse/ladder dropped, R5 "Saved with it" not what is saved, R6 a lost week can't be added, R7 "Added by you" on a made-up session), 6 considers. All 7 fixed with a test each; N1, N2, N4, N5, N6 fixed; N3 left (two blocks that both have weeks 1-4 can also be two sports side by side, and the user sees both). qa runs on the version before the fixes.

- qa (version before the fixes): 4 PASS (C4, C7, C9, long plans), 1 FAIL (C5: "Put it back" lost an earlier correction). Fixed with a test, and also seen 1, 2, 3 (focus), 5 and 7. Left: the title of the sheet and the date field are squeezed with very large text at 320 px, no Escape in the Undo question.
- 05:00 commit 6bb4f82. Checks: pytest 4040 passed, 309 skipped; npm test 2119; typecheck, lint, build ok; database tests of the import 25; the flow with the real API 3; layout sweep of the page. One Dashboard test (sport-filter) failed once and passed in two later runs. The saved readings still score 1538 of 1538, and 57 of 1653 rows have a mark.
- 05:05 short review: 3 must fix, 2 consider. M1 to M3 proven by running them. No second fix round: the user's rule.

### feat/import-v2 after round 1: stopped (commit 6bb4f82)
- Result: paste, confirm the start, check week by week beside my own words, correct, accept, undo. Off for everyone. Three stopping faults are left.
- Evidence: checks above; frontend/.qa/feat-import-v2/ (two reviews, the qa run and its pictures)
- Rounds: 1; failed first time: C1, C2, C5, C9; findings: reviewer 7+6, then 3+2; qa 1
- Considers: 8 written; fixed N1, N2, N4, N5, N6; left N3 (can also be two sports side by side), N7 and N8 (after the last review)
- Choices: one reading by Sonnet at low effort; code cuts the text; no doubt rules except cheap marks; Undo with no migration
- Stale memory: none
- The numbers of this session in docs/sessions/data start at 02:30, when job 1 was done. The design (29 December, 19:28 to 20:47) ran on the branches of /ship 12 and is not in them.

# Round 2 (30 December, 10:40 to 11:40, by the user's order)
- **Part 1, the user's eight new plans M to T on the frozen reading** (6bb4f82; the content of the three files was the same before and after, as Git stores it). Today was set to 4 January 2027, three readings each, all saved before the comparison.

| Plan | Right in each of the three readings | With a mark | Wrong and visible | Wrong and not visible |
| --- | --- | --- | --- | --- |
| M | 12 of 12 | 0 | 0 | 0 |
| N | 12 of 12 | 0 | 0 | 0 |
| O | 6 of 6 | 0 | 0 | 0 |
| P | 18 of 18 | 0 | 0 | 0 |
| Q | 15 of 15 | 0 | 0 | 0 |
| R | 6 of 6 | 0 | 0 | 0 |
| S | 6 of 6, and the three of week 1 as past | 0 | 0 | 0 |
| T, unclear on purpose | asks for the start; six runs with no day, which Accept refuses; the test race on Saturday of week 3 | 0 | 0 | 0 |

  225 of 225 sessions, and every piece had an answer: the user's gate for the reading passed. Cost $0.39 of $4.
- **Hashes of the frozen reading** (commit 6bb4f82, SHA-256 of the files as Git stores them): plan_pieces.py 771bec29db7e6a9787be4e105b2e1089e6439f510e35cb3dda8578181081d74e, plan_reading.py a3ab881ff82746bd2554eebed102c1b0163b456d44978b97d120d4c63b703564, plan_import.py b141be2a3af3dac430761fe336ddb9265163d1d25ef6a16baafac56d90b92f35. The first report gave two of them for Windows line ends.
- **Part 2** (560cbd7, d0e1c56). Only what the reading names counts as used. No line folds. A session is saved with its own words only. The page has five new kinds of line: for a title, for words that another week uses, for a number, for a day, and for a session with no amount. Also fixed: the name "Race week" and the second tab. What the model gets did not change.
- **The proof:** every session and every amount taken out of every saved right reading, one at a time. The first run of the proof failed in 742 of 5074 cases, the last in 0. It is `frontend/tests/import-lost.test.ts`.
- **All saved readings again:** 1763 of 1763 sessions right (1538 and the 225 new ones).
- **Checks:** pytest 4042 passed, 309 skipped; npm test 2179; typecheck, lint, build ok; the flow with the real API 3; layout sweep of the page 7.
- **qa:** 5 PASS, 2 FAIL. The second tab kept its old message (fixed, with a test). A workout can name other weeks when the user's own sentence does (left: it is the session's own piece).
- **Short review:** M1, M2, M3, N7 and N8 closed. 3 stop, 5 on the list. Not fixed: the user's order was no other round.
- **Part 3:** the condition is not met, so only okt/13 is merged. The check that a normal account sees no button was done in the qa run with a mocked answer, and not in production, because the page is not there.
