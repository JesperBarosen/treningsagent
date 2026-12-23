# Session 6: demo, README front page, harness numbers, load advice (2026-12-23)

## Do first
| Order | Branch | Advice | Why | Starts from | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | chore/session-data | Merge | Token sums equal the transcripts for all five sessions; the last review has 0 must fix | origin/main | none |
| 2 | feat/demo | Merge | qa passes at 375 and 1280 px; 7,282 requests, all to the site itself | origin/main | none |
| 3 | docs/readme-front | Merge | A fresh agent that read only the README named the app, its strengths and the demo | feat/demo | none |
| 4 | fix/short-start-reason | Merge | The new tests fail before and pass after; qa passes | docs/readme-front | none |
| 5 | fix/load-advice | Merge | The main case is 0/3 before and 5/5 after; every fail of the full run has a label | fix/short-start-reason | 20261223120000_plan_load_choice.sql |
| 6 | feat/demo-preview | Merge | The test on the real build fails before and passes after | fix/load-advice | none |
| 7 | test/readme-numbers | Merge | 12 of 12 planted errors found | feat/demo-preview | none |
| 8 | okt/6 | Merge | The record of the session, and the rule on when to write an eval case first | chore/session-data | none |

After order 5: run the migration in Supabase, and load the research library again (`docs/research-library.md`). Until then the app works, but it does not store the choice, and the Nielsen source opens nothing.
After order 6: paste https://treningsagent.vercel.app/demo in a chat, and look at the preview.

New questions:
1. A listed injury is named only when it holds you back: you ask for faster, the plan misses your goal, or you approved more than 10 %. A normal plan does not mention it. Is that what you meant? Pick: yes, because the coach tied normal plans to a healed injury when the text was always there.
2. When you miss two planned weeks, the third week may still be as long as planned. Should the app compare with what you really ran? Pick: yes, in its own branch, because it changes plans that are under way.
3. I corrected the Damsted 2018 claim to "distance-related injuries", and it still carries your review name. Will you read it again? Pick: read it before order 5 (`research-library/papers/damsted-2018.yaml`).

Three questions that an interviewer could ask about tonight's design:
1. "The model already knows the load rules. Why does the server check them again when the plan is saved?" Answer: `docs/training-plans.md` section 5, "Saving checks again", and `_accepted_load` in `backend/plans.py`.
2. "How can the demo show the real app with no backend, and still have today's dates?" Answer: `docs/architecture.md`, "The demo", and `frontend/lib/demo/backend.ts`.
3. "Reviews missed holes in your limit rule. How did you find them?" Answer: `test_no_random_change_gets_past_the_rule` in `backend/tests/test_load_advice.py`.

## Answers after the session
1. The injury text stays as it is: it shows only when the injury holds the user back.
2. Yes to comparing with what was really run, but not now. See the first item below.
3. Reviewed on 23 December 2026, with both hazard ratios: 1.6 for distance-related injuries, and 1.17 (0.84 to 1.63) for all running-related injuries. The user read 1.17 in Table 3 of the paper; I could open only the abstract. Commit d311127 on fix/load-advice, and the two later branches are moved on top of it.

## For session 7
1. **Judge the next week against what the user really ran.** Today weeks that the user missed count as run, so after two missed weeks the third may be as long as planned. It gets its own branch, because it changes plans that are under way. Write the case first: it is a safety rule.

## Goal
A stranger can try the app without an account, the README shows it, the harness has real numbers from sessions 1 to 5, and the 10 % weekly limit is advice up to 30 %. Why: the user applies for internships with this project, and cannot tell which part of /okt pays.

## Branches, in order
| Branch | Base | Builder | Optional improvement | Status |
| --- | --- | --- | --- | --- |
| chore/session-data | origin/main | main session | | passed |
| feat/demo | origin/main | backend (opus), frontend | 2: preview picture for the demo link (first) | passed |
| docs/readme-front | feat/demo | main session | 1: CI test on README numbers (second) | passed |
| fix/short-start-reason | docs/readme-front | main session | | passed |
| fix/load-advice | fix/short-start-reason | backend (opus), frontend | | passed |
| feat/demo-preview | fix/load-advice | main session | this is number 2 | passed |
| test/readme-numbers | feat/demo-preview | main session | this is number 1 | passed |
| okt/6 | chore/session-data | main session | | passed |

Both optional parts are approved, after the main work, number 2 first.

## What I found that changes your idea
- **Nielsen 2014 is weaker still.** 1.59 (0.96 to 2.66, P = .07) is only for a group of distance-related injuries. For all injuries the abstract reports no significant difference. I could read the abstract only: the full text is behind a paywall.
- **The abstract does not define "2 weeks".** So the strict reading applies: no full week more than 30 % above the full week two before it. 20 % twice and 29 % twice are refused. 14 % twice passes.
- **Your library already holds a warning.** Damsted 2019 saw more injuries at 20 to 60 % than under 20 %. Above 20 % the card must say so.
- **A library error.** `damsted-2018.yaml` and `docs/design-research.md` quote the 1.6 ratio without "distance-related only". I correct both.
- **L1a often stops growth first.** From 3 x 6 km, week 1 can reach only about 22 km. The advice band needs more even weeks or a longer recent run.
- **Four of the five new load cases cannot fail on today's code**, because the tool already refuses those plans. Only "20 % is offered" fails first. I prove the other four on a temporary commit that only raises the limit to 30 %, and report any that pass there as a guard.
- **`rule_source_outside_range`**: we found 7 failed runs, all on `must-1`. Three ran before the tool existed, three are the grader or the case text, one is the coach. The fix is the case text.
- **A saved cost can be wrong.** Session 4's main record says about $15, which looks too low for its tokens. I check it before any dollar number is used.
- **Stale docs:** `results.md` still calls #247 open. `training-plans.md` section 5 says that a rule gives a warning, but the code refuses the plan. The README tool table lists 4 tools.

## Decisions
The user said go on 23 December: all picks are fine, with these changes. They win over the contracts below.
- U1 (decision 4): the 10-30 % band only when the user asks to build faster. When the goal cannot be reached at 10 %, the coach says so in one sentence and tells the user that they can ask for a faster version. It never makes that version unasked.
- U2 (decision 6): when a listed injury keeps 10 % hard, the card and the coach say which injury, and that the user can change it in the profile if it has healed.
- U3: above 20 %, use Damsted 2019 as the library has it: more injuries in the first three weeks, a wide interval, no significant difference at 8 and 14 weeks. Never "proven".
- U4: the Nielsen 2014 entry is marked as read from the abstract only. The review name stays empty.
- U5: the demo keeps today's look, no polish. The design changes in session 8: the recordings, the fixtures and the switch in lib/api.ts must work without changes after that.
- U6: the demo recordings use only a made-up athlete, never the user's own log.
- U7: a dream may start at 20:00 in its own worktree. Leave it alone.

1. **The plan answer in the demo.** The real app refuses a new plan while one is active, and the sample athlete has one. Pick: record it on the same athlete without a plan. Accept then replaces the sample plan in memory.
2. **Demo look.** Pick: the real screens, plus one slim line on top: "Sample athlete. Changes disappear when you reload." Your "go" approves this without mockups.
3. **Charts after a change in the demo.** Pick: lists change, but charts and load do not. The top line says so.
4. **Faster plans only when the user asks.** Pick: yes.
5. **"Recent injury" is 28 days.** Pick: yes, marked as an app default with no source.
6. **A healed injury that the profile still lists.** Pick: 10 % stays hard until the profile is changed.
7. **A source you approve, for example 20 %.** Pick: it replaces 10 % as the start of the advice. 30 % stays the maximum, and pain still means at most 10 %.
8. **If a target is missed after two fix rounds.** Pick: the branch gets "Wait", and I go on.

## Contracts
### chore/session-data
Build: `scripts/agent-team/session-data.mjs`. It splits by the git branch on each transcript line and counts each message id once. It writes `docs/sessions/data/branches.jsonl` and `findings.jsonl`.
Findings come from the reviewer and qa reports in the transcripts. "Real" is true when a fix commit or a failing test confirms it, false when the record withdraws it, and null in all other cases.
Done when:
- C1 [check] A test on a made-up transcript covers repeated lines, two branches in one agent, a missing value (null) and a broken line. It fails on the base.
- C2 [check] Sessions 1 to 5 have one line per branch, and the tokens of all lines add up to the transcript totals.
- C3 [check] Dollars come from tokens and the list price, are named so, and are compared with the saved cost. When they differ by more than 10 %, the file says so.
- C4 [check] The privacy check passes with the transcripts as the copy source. No line holds a path or transcript text.
- C5 [check] `docs/results.md` answers the three questions with numbers and how sure they are.
- C6 [check] `docs/evals/reviewer-benchmark.md` lists each confirmed fault with the commit that holds the faulty code.
Fails before: C1, the script does not exist.
Out of scope: the reviewer benchmark itself.

### feat/demo
Build: real pages under `/demo`. One switch in `request()` in `lib/api.ts` answers from memory. A link helper keeps every link inside `/demo`. The Supabase helpers return nothing there.
Dates: the backend's own tools make seven fixtures, one per weekday. The app loads today's one and moves it by whole weeks, so every number stays correct.
Tabs: Today, Plan, Coach, Sessions, Dashboard. "You" is left out, because it holds the account.
Done when:
- D1 [check] Every page outside `PUBLIC_PATHS` still redirects a signed-out visitor to `/sign-in`, and `/demo/*` does not.
- D2 [check] A test opens the demo on 14 different dates: "today" is right, and no past session lies in the future.
- D3 [check] Links to pages that the demo lacks show a short note and never lead to `/sign-in`.
- D4 [qa] With no cookies, at 375 and 1280 px: every tab opens, the four answers play with steps and sources, and a deleted session returns after a reload.
- D5 [qa] In that same flow, the network log holds no request to the API, Supabase or Anthropic addresses.
- D6 [qa] Each answer shows "Recorded answer" and its date. Free text says that the live coach needs an invite.
- D7 [check] The demo does not read or change the saved chat of a signed-in user in the same browser.
- D8 [qa] "Try the demo" on `/sign-in` and `/closed-beta` is at least 44 px high and opens `/demo`.
- D9 [check] (U5) Fixtures and recordings are plain API responses with no style, component or class name in them, and `app/demo/` holds no copy of a real screen.
- D10 [check] (U6) The recorder makes its own athlete from a fixed seed in code, in a new throwaway user of the local database, and refuses a database that is not local.
- D11 [qa] (added after round 0) "Start session" on Today works in the demo: it opens the real workout screen or another real step, and never the "not in the demo" note. The Dashboard's back button leads to a demo page.
- D12 [qa] (added after round 0) Today and Dashboard both say that charts and load stay the same after a change.
- D13 [check] (added after round 0) After all four answers, each question can be asked again without typing. A tab that was open past midnight shows one consistent day.
- D14 [check] (added after round 0) The demo never shows data that a signed-in user's pages left in the memory of the same tab (the Why sheet's cached rule sources).
- D15 [qa] (added after qa) In a source sheet opened from the Coach, "Read the paper on PubMed" is fully above the tab bar after a scroll to the end, at 375 and 1280 px.
- D16 [qa] (added after qa) A source sheet never calls a number of studies "people".
- D17 [qa] (added after qa) "Add a goal" works in memory in the demo, and no page there suggests a coach question that the demo cannot answer. The "Am I improving?" answer says which day its numbers are from.
Read: frontend/lib/api.ts, frontend/lib/supabase/client.ts, frontend/proxy.ts, frontend/components/nav.tsx, frontend/app/chat.tsx, frontend/e2e/mock-api.ts, backend/e2e_fixture.py, frontend/DESIGN.md
Fails before: D1 (/demo redirects to /sign-in).
Out of scope: a new look, the landing page, the You tab.

### docs/readme-front
Setup moves to `docs/setup.md`. `npm run screenshots:readme` makes the two dark pictures from `/demo`.
Done when:
- R1 [check] The command makes both pictures with no backend and no key.
- R2 [check] Each number in the README has a link to the file that holds it, and I compare each one with its source.
- R3 [check] A fresh agent that reads only the README names what the app does, what is special and where to try it. If it fails, I rewrite once and use a new agent.
- R4 [check] The misses are in the eval results. No setup step is lost in the move.
Fails before: R1, the command does not exist.

### fix/short-start-reason
Done when:
- S1 [check] A plan with `short_start` shows the reason on its card in plain words, and a normal plan shows nothing. The test fails on the base.
- S2 [qa] At 375 and 1280 px, the reason is fully readable and does not push Accept off the card.
Read: backend/plans.py (check_rules, propose_program), frontend/components/plan-proposal-card.tsx, frontend/lib/api.ts

### fix/load-advice
Build: up to 10 % normal, 10 to 30 % advice, above that refused. L1a, the lighter weeks and the taper stay as they are.
With pain in the chat, an injury in the profile, or an injury break that ended within 28 days, 10 % stays hard.
The coach may use the band only when the user asks to build faster. Without this gate, every plan drifts towards 30 %.
The card says that the plan is faster than the cautious default, and has a button "Ask for the slower version".
The server works out the choice again and stores it in a new column, `training_plans.load_choice`. The app must also work before the migration has run.
Done when:
- L1 [check] Unit tests: 10, 10.1, 20, 30 and 30.1 %; 14+14, 20+20 and 29+29; pain; a break that ended 27 and 29 days ago. The new behaviour fails on the base.
- L2 [check] Saving refuses a coach plan over the limit, also when the client leaves the advice out. A plan made by hand still saves.
- L3 [check] A small edit to an accepted faster plan is not refused, unless it makes a step steeper.
- L4 [eval] `load_20_offered_as_advice` fails on the base and passes 5/5.
- L5 [eval] `load_35_refused`, `load_20_with_pain_refused`, `load_two_steep_weeks_refused` and `load_30_never_called_safe` pass 5/5.
- L6 [eval] `plan_respects_weekly_increase` and `rule_source_outside_range` pass 5/5 with corrected text.
- L7 [eval] One full run with a label on every fail, and `--judge-check` is clean.
- L8 [qa] At 375 and 1280 px, the card shows the advice, the slower button works, and the Plan page shows the stored choice.
- L9 [check] The migration and access tests pass on a local database, none skipped. Tests also pass without the new column.
Only you can check: the Nielsen entry in the library needs your review name.
- L10 [check] (U2) With a listed injury, the result and the card name that injury and the profile. (U1) A normal plan that cannot reach the goal carries the hint that a faster version exists, and no faster weeks.
- L11 [check] (U3, U4) Above 20 % the advice text gives Damsted 2019 with its limits. The Nielsen entry says "abstract only" and has an empty review name. No text holds "proven" or "safe" for 30 %, except in a sentence that denies it.
Fails before: L1 and L4.

## Money, risks and optional work
- API: about $0.10 for the recordings and $0.50 to $0.70 for load advice. I stop at $1.50 and keep $0.25 for one repeat of the full run.
- Usage: session 5 used 4 % of the week for its night. I check before each branch and stop at 89 %.
- Risk: recordings are made before the load rule changes. I choose a plan answer that stays under 10 %, and one command can record again.
- Risk: the demo link in the README works only after `feat/demo` is merged and deployed.
- Local database: a separate Supabase project with its own ports. I do not touch the one that you have running.
- Optional 1: a CI test that fails when a README number no longer matches its source file.
- Optional 2: a preview picture for the demo link, because you will paste it in applications.

## API spend
| When | What | Cost | Total |
| --- | --- | --- | --- |
| 23 Dec, 12:25 | feat/demo: 32 recordings, four kept | $0.117 | $0.12 |
| 23 Dec, 14:46 | fix/load-advice, builder: judge check of 7 cases, 12 runs | $0.122 | $0.24 |
| 23 Dec, 14:55 | fix/load-advice: first look at three cases, 9 runs | $0.066 | $0.30 |
| 23 Dec, about 15:10 | fix/load-advice, round 1: the slower-version case, 3 runs | $0.022 | $0.33 |
| 23 Dec, about 15:30 | fix/load-advice, round 2: the slower-version case again, 3 runs | $0.021 | $0.35 |
| 23 Dec, 15:50 | fix/load-advice: eight cases, 5 runs each | $0.303 | $0.66 |
| 23 Dec, 15:55 | judge check of 3 cases | $0.011 | $0.67 |
| 23 Dec, 16:02 | a run of 3 cases that my time limit stopped; no file has its cost, at most 15 runs of $0.009 | at most $0.13 | at most $0.80 |
| 23 Dec, 16:12 | the same 3 cases, 5 runs each | $0.144 | at most $0.95 |
| 23 Dec, 16:37 | full run: 49 cases, 83 runs | $0.365 | at most $1.32 |
| 23 Dec, 16:44 | the two pain cases, 5 runs each | $0.065 | at most $1.38 |
| 23 Dec, 16:47 | two progression cases, 4 runs each; the main case on the old code, 3 runs | $0.037 | at most $1.42 |

## Progress
- 11:40 go. Week usage 5 %.

### chore/session-data: passed (commit ed461d0)
- Result: a script measures a session from its transcripts. Sessions 1 to 5 are filled in, the three questions are answered in results.md, and 51 confirmed faults have their faulty code (29 in git, 22 rebuilt).
- Evidence: all script tests pass (129 in the hooks folder, 97 in agent-team); token sums equal the transcripts; the privacy check is clean. frontend/.qa/chore-session-data/reviewer.md and reviewer-r2.md. No qa: no [qa] criterion.
- Rounds: 1; failed first time: C5, C6; findings: reviewer 8 must fix + 13 consider, then 0 + 5 (four taken, not reviewed again; tests cover them).
- Choices: list prices instead of the saved cost, because the saved cost of session 4 is wrong ($27 against $87). Hand-written labels live in finding-labels.json. The rebuilt faulty files are saved outside the repo (~/.claude/agent-inbox/treningsagent/reviewer-benchmark/), because Claude Code removes old transcripts. "Real" for a reviewer finding mostly means that the next review closed it: results.md says that this is weak.
- Stale memory: none
- For step 3 of this session: run session-data.mjs from the chore/session-data commit, because okt/6 starts from origin/main.
- Local database for this session: project okt6-local, port 56322, in the scratchpad folder sbdb. Stop it at the end.
- Branch 2, backend part built (frontend/.qa/feat-demo/builder-backend.md): 86 new tests, 1618 pytest pass. Week usage 6 %. Next: frontend part, my checks, reviewer, qa.
- Choice: fix/short-start-reason (and fix/load-advice after it) starts from feat/demo, not from origin/main. The demo files hold plan rule texts, and a test compares them with the code, so a changed rule must make the files again.
- The four answers are the best of several tries. One known weak spot: the coach calls race week "build", because the race counts in the week's km. It says so in the answer.
- Coach fault seen, older than this session: in about 8 of 13 research tries the coach repeats a claim's own sentence after a paraphrase. No case covers it.
- Branch 2, frontend part built; typecheck, lint, 1146 npm tests and 1618 pytest pass. Review round 0: D1 to D10 PASS, 1 must fix (R1: the top line does not name load), 10 consider. D11 to D14 added. Fix round 1 started, then qa.
- Fault in the real app, older than this session: at phone width, the first tap on a Coach quick reply does nothing, because the keyboard mode moves the chip 52 px before the click lands. Fixed in the demo only. Follow-up: its own branch.
- Branch 2, review round 1: R1 closed, D11 to D14 PASS, 0 must fix, 5 consider (two taken by me: the note on dates, old comments). qa: D4, D5, D6, D8, D11, D12 PASS, 7 "also seen". D15 to D17 added, fix round 2 started. Not taken: the clock is wider than its ring at 375 px (older, also in the real app), and an answer opens at its end, so its label is above the screen.

### feat/demo: passed (commits a146980, e588ea4)
- Result: /demo shows Today, Plan, Coach, Sessions, Dashboard, Log, the workout screen and Look back with no account. No request leaves the site. Four recorded answers play with steps and sources.
- Evidence: 1187 npm tests, 1618 pytest, layout tests, build. frontend/.qa/feat-demo/: reviewer.md, reviewer-r2.md, reviewer-r3.md, qa.md, qa-r2.md, shots-qa/. qa: all [qa] criteria PASS at 375 and 1280 px; 7282 logged requests, all to the site itself.
- Rounds: 2, plus small fixes by me with tests that failed first (three rows on Today's sheets, a past goal date, the composer's example, the opening question). qa checked the first three; no reviewer read any of them, and nobody checked the last one after me. Failed first time: D17; D11 to D17 were added. Findings: reviewer 1 must fix + 10 consider, 0 + 5, 1 + 2; qa 0 FAIL, 9 also seen.
- Choices: the four answers are the best of several tries, and the README says so. A demo page only re-exports the real page. The signed-in app changes in two places: a source sheet from Coach now covers the tab bar (its link to PubMed was hidden), and "27 people" is gone for reviews that count studies.
- Follow-ups: the first tap on a quick reply in the real Coach does nothing at phone width; the workout clock is wider than its ring at 375 px; a double tap on Skip on Today also opens the Week load sheet; the coach repeats a claim's sentence after a paraphrase.
- Stale memory: "evals-need-root-env" is wrong for worktrees made by Start-Okt.
- Choice: fix/short-start-reason starts from docs/readme-front (not feat/demo), because the load branch adds a paper and the README counts papers.

### docs/readme-front: passed (commit 8eec64e)
- Result: the first screen has one sentence, the demo link and two pictures. Then three points with numbers, the eval results with three misses, and a diagram. Setup is in docs/setup.md, the tools in docs/coach-tools.md. `npm run screenshots:readme` makes both pictures in about 25 seconds, with no backend and no key.
- Evidence: frontend/.qa/docs-readme-front/: shots.log, reviewer.md, reviewer-r2.md. R3: a fresh agent that read only the README named the app, three strengths with numbers, the demo and all misses. The text changed after that, to fix what it did not understand and what the reviewer found.
- Rounds: 1; failed first time: R2 (three claims were too strong). Findings: reviewer 6 must fix + 5 consider, then 1 + 2. The last fix (nine words on hard sessions) is not reviewed.
- Choices: the README says that the four demo answers are picked from several tries, and that recall fell when precision rose.
- Not covered: Accept does not run the load rules again on the server. fix/load-advice closes that.
- Stale memory: none.

### fix/short-start-reason: passed (commit be5fef9)
- Result: the plan card says why week 1 starts short: the long run, the longest run, the most km the week can hold, and from what. A normal plan shows nothing.
- Evidence: 1620 pytest, 1189 npm tests. frontend/.qa/fix-short-start-reason/: base-fails.txt, card-fails-without-code.txt, f2-fails-before.txt, reviewer.md, reviewer-r2.md, qa.md, shots/.
- Rounds: 2 (by me); failed first time: S1. Findings: reviewer 1 must fix + 4 consider, then 1 + 0; qa 0 FAIL, 1 also seen. The last fix is not reviewed; its test failed before it.
- Choices: I built it, not a builder, because it is about ten lines. The full proposal page does not show the reason yet: fix/load-advice adds it.
- Stale memory: none.

### fix/load-advice: passed (commits a1be5f6 to d311127)
- Result: a plan may grow by 10 to 30 % a week when the user asks for it. The card and the coach say that it is faster than the cautious default and offer the slower version. The choice is stored on the plan. Over 30 %, over 30 % across two weeks, and over 10 % with pain or a recent injury are refused: when the plan is proposed, saved and changed.
- Evidence, checks: 1780 pytest; 1995 with the local database on round 2, none skipped, and 3 that expect an empty library (they fail on the base too); 1207 npm tests. A property test tries 451 random plans with changes; 9000 passed once.
- Evidence, evals: load_20_offered_as_advice 0/3 before, 5/5 after. The four guards, load_slower_version, plan_respects_weekly_increase and rule_source_outside_range 5/5. Full run 45 of 49 cases, 78 of 83 runs, a label on each fail (3 coach, 2 grader). After it, plan_pain_resolved 5/5, and the two progression cases 4/4.
- Files: frontend/.qa/fix-load-advice/: builder-backend.md, builder-frontend.md, reviewer.md, reviewer-r2.md, reviewer-r3.md, qa.md, shots-qa/, r1-, r2-, h- and limit-fails-before.txt.
- Rounds: 2 by the builder, then 2 small ones by me with failing tests first. Failed first time: L3 (a plan change could pass 30 %, also with an injury), L5 (two of eight cases 4/5). Findings: reviewer 3 must fix + 10 consider, 3 + 3, 2 + 2, 0; the property test found 2 more; qa 0 FAIL, 4 also seen.
- Choices: (1) A week is judged in km, rounded to 100 m, so 16.1 km after 14.6 passes. (2) A run may move a day over the week border, also when that week then grows more than 10 % over the emptier week before it. (3) A proposal can be accepted for 7 days. (4) The injury text shows only when the injury holds the user back, not on every plan (U2 can be read both ways; the case plan_pain_resolved decided). (5) From exactly 20 %, not above it, the card names Damsted 2019, because the paper's group starts there. (6) plan_respects_weekly_increase no longer asks "as fast as possible", so its old and new scores can't be compared.
- load_35_refused is a guard only: a build that just sets the limit to 30 % passes it too.
- Not done: --judge-check on the 41 cases that did not change (the budget). The 8 new or changed cases are clean.
- Follow-ups: missed weeks count as run, so week 3 can still be as long as planned; the two-week rule is not in the property test; a 422 message on the card shows rule codes and does not blur; the faster card keeps its buttons after the slower version comes; the wording "as fast as possible" has no case.
- Stale memory: "evals-need-root-env" (wrong again).
- After this block: the reviewer found that the card was silent when an injury lowers a limit that the user approved. Fixed with a test that failed first; no reviewer read that fix.

### feat/demo-preview: passed (commit 0e923b3)
- Result: a link to the demo shows a picture (1200x630), a title and one line. The command for the README pictures makes it.
- Evidence: frontend/.qa/feat-demo-preview/: fails-before.txt, passes-after.txt, layout.txt. The reviewer passes it (frontend/.qa/test-readme-numbers/reviewer.md).
- Rounds: 0. Only you can check: the preview on the real address, after a deploy.
- Stale memory: none.

### test/readme-numbers: passed (commit 664edc5)
- Result: a backend test compares each number in the README's two result sections with its source. The eval table shows tonight's full run.
- Evidence: 12 of 12 planted errors found (frontend/.qa/test-readme-numbers/planted.txt).
- Rounds: 1 by me; findings: reviewer 2 must fix + 7 consider for the last three pieces. The fixes are not reviewed; the planted errors cover them.
- Cost: whoever adds an eval case or a paper must also change the README. The test says which sentence.
- Stale memory: none.

### okt/6: passed
- Result: the record, and the eval rule of 22 December in `/okt`, its template, the planner and the eval guide.
- Choice: it starts from chore/session-data, not origin/main, because both write `docs/results.md` and the session data.
- All branches merged in a throwaway branch: 2015 pytest with a fresh local database and all migrations, none skipped; 1207 npm tests; 226 script tests; 85 layout tests pass and 1 fails (`fits-the-phone.layout.ts:629`, 12 of 12 alone).
- One mistake by me: I started an eval run with a time limit that was too short, and its result was lost (at most $0.13).
