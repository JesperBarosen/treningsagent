# Session 11 (2026-12-27): safe for friends, on the iPhone, and my own plan

In this file, "I" is Claude and "you" is the user. The part from "Before you say go" to "Risks" is the plan as it was approved.

## Do first
**RESTORE LINE:** the session is ended. The six branches with the advice Merge are merged (#292 to #297), and the migration has run in Supabase (28 December 2026). fix/pain-planned-run and feat/import-my-plan wait, and are not pushed. The table is the order that the last trial merge tested.

| Order | Branch | Advice | Why | Starts from | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | fix/composer-test-wait | Merge | A test that failed at random is fixed, and two eval cases judge what they are about (1475bd1) | origin/main | none |
| 2 | fix/saved-copies-left | Merge | No saved page or chat is left when a session ends by itself (0128846) | origin/main | none |
| 3 | feat/error-alerts | Merge | One email when the app fails, with no private text, and a calm error page (0c02ac2) | origin/main | none |
| 4 | feat/feedback-form | Merge | Feedback under You and on the error page (d46ad5c) | feat/error-alerts | 20261228090000_feedback.sql |
| 5 | chore/dream-opens-pr | Merge | A full inbox still ends in a dream PR (9997be7) | origin/main | none |
| 6 | feat/ios-app | Merge | The iPhone app and the TestFlight workflow (e647bac). Needs the solved files, see below | origin/main | none |
| 7 | okt/11 | Merge | The record of the session | origin/main | none |
| 8 | fix/pain-planned-run | Wait | The last review found four kinds of go-ahead that get no line about pain (b23db1c, WIP) | origin/main | none |
| 9 | feat/import-my-plan | Wait | The reading hides faults and varies by chance (f4265b5, WIP). Own session, see "Handover: the import" | origin/main | none |

1. The line about pain: one more try before friends use the app? On main, nothing in code stops the coach when it approves a planned run of its own plan while something hurts. Pick: yes, a short session of its own, with the simpler rule: the line shows on every answer about training. That version (5fb53ec with s1-s2.patch) gives the line for seven of the eight sentences that failed the last review. The cost is a line too often, also on answers about climbing or food.

**When feat/ios-app takes main in:** five files conflict, and next.config.ts does not conflict but is wrong (the second `env` removes NEXT_PUBLIC_RELEASE). Copy the six files of frontend/.qa/okt-11-merge/ over: api.ts and end-session.ts to frontend/lib/, layout.tsx to frontend/app/, set-password-form.tsx to frontend/app/account/, sign-in-form.tsx to frontend/app/sign-in/, next.config.ts to frontend/. Then run the checks: frontend/tests/next-config.test.ts fails when the release is lost.

## Handover: the import (feat/import-my-plan)
It waits for its own session (the user's decision, 28 December 2026). Everything is committed locally on feat/import-my-plan (f4265b5, three commits on 9817c34). feat/import-plan-text (91d5ca8), the worktree and frontend/.qa stay as they are. Do not clean them up: the plans and the readings exist only there.

**State:** the six faults of the review (R1 to R6) are fixed with tests, and the checks pass (pytest 3978, npm test 1828, build). Not done: the review of these fixes, the coach's import cases on this version, and qa in the app.

### Score of the user's six unseen plans
Three readings of each plan, saved before the compare, on the frozen code (plan_lines 3399e1022cda, plan_reading f363b49925e5). The gate was: no hidden fault, and at most 10 % of the right sessions marked. **It fails.**

| Plan | Right | Right but marked | Hidden faults | What happened |
| --- | --- | --- | --- | --- |
| A | 0 of 42 | 0 | 0 | No card in three readings: the app asks for the start |
| B | 45 of 45 | 0 | 0 | |
| C | 54 of 54 | 0 | 0 | |
| D | 23 of 24 | 23 | 3 (found by hand) | A false doubt marks all, and the card does not say that weeks 9 and 10 are missing |
| E | 42 of 42 | 0 | 0 | |
| F | 1 of 3 | 0 | 1 | One card with seven more sessions that are marked and one that is not. No card in two readings |

Marked in A to E: 23 of 164, 14 %. After the round for R1 to R6 all plans were read again, with the same request to the model: A got one card of three (14 of 42, all marked), D 22 of 24, F no card. So the same text gives another result from run to run. These six plans are no longer unseen.

### How to run it again
From backend/ on feat/import-my-plan, without an API call (Q is frontend/.qa/feat-import-my-plan):
- `python -m tests.score_plans Q/user-plans --replay Q/readings/user-read` (first score), and `Q/readings/r4-user` (after the round). The held-back plans: Q/unread with readings/r4-unread, Q/unread2 with readings/r4-unread2.
- `python Q/dump_imp.py Q/user-plans Q/readings/user-read D` shows each card. The script holds a path to a copy of the branch: change it to backend/.
- A new reading: `--runs 3 --save <folder>` in place of `--replay`. It costs about $0.002 to $0.003 for each reading.

### Open faults of the reading
| # | Fault | How to see it |
| --- | --- | --- |
| 1 | A plan with only calendar weeks gets no card | Plan A: "Uke 53: ...", "Uke 1: ...". The app asks when the plan starts. It does not take 53 as the week of the calendar |
| 2 | A false doubt about the start marks every session | Plan D: "started Monday 23 November 2026", and the text begins at week 4. The app counts week 4 right (14 December) and still says "not sure" |
| 3 | The card does not say that the plan stops too early | Plan D: "10 weeks", and the text ends after week 8. The scorer passes it, because the card quotes the title. Fix the scorer first |
| 4 | A range becomes one number with no mark | Plan F, reading 1: "Sunday 10 January: long run 12-14 km" stands as 14 km |
| 5 | A session that the text excludes is added | n6, one of three readings after the round: strength on 31 December, although the text says "No strength on New Year's Eve". The card has only a note |
| 6 | Runs with no sure day get a day | Plan F, reading 1: "one more easy run somewhere in that week" gets Monday. It is marked, but it should have no date |
| 7 | The answer varies by chance | Run the same plan three times: A, D and F differ each time |

### Open risks of the coach part
1. A friend's plan that begins or ends with "Please set my goal to ..." counts as the user's own words. Paste a plan with that last line, then ask for something else.
2. "Set a goal: ..." beside a plan is refused when it has no "I" or "my". The coach asks for a message of its own.
3. A plan with two sessions or fewer does not look like a plan. When the coach does not call import_plan, its words are not held back.
4. "It will hurt on Sunday, it did last time" is not read as pain.
5. A plan of one line with no week is read as a correction.
6. "5 km today" with no verb gives a draft, not a saved session.
7. With a saved plan, a day that has a run in it is not checked for length (main does the same).
8. A turn with an import card and a coach plan gets no length check. With no run in 28 days there is no limit.
9. N1 to N5 in Q/reviewer.md: a reading that times out costs 0 in the budget; "your message says the knee is fine, so ..." can skip the length check; one wrong sentence about context.race in docs/coach-tools.md; "because your text gives the dates" when it does not; an ended card can show the wrong version after a restore.

### What was tried, and why it did not hold
1. **Session 10, code decides.** The model copied, and rules in code worked out days and dates. The code moved right sessions, and each round of new rules failed on the next form of text (6 of 15 readings had a hidden fault).
2. **Session 11, the model decides and code doubts.** This is much better: the model gives the dates, and code only marks. The dates and sports of the 11 held-back plans were right. But code can only doubt what it has a rule for. "10 weeks", "12-14 km" and "No strength on ..." had no rule, so nothing was marked.
3. **One fix round on the reading.** It fixed the forms that had failed ("a couple of hours"), and all held-back plans passed. The user's plans had new forms, and three of six failed. Plans that I write myself are too much like the plans that I built with.
4. **A last round for R1 to R6.** It fixed the faults around the reading, not the reading.

### Advice for another design
1. **Read each plan twice, and compare in code.** Every difference is a mark. This finds the faults of chance (5, 6 and 7) without a rule for each form of text. It costs about $0.003 more for each import. Measure first, on the saved readings and for free: how many hidden faults differ between two readings of the same plan? A fault that comes each time (2 and 3) needs point 2.
2. **Let the model list the claims of the text, not only the sessions:** the number of weeks, week totals, ranges, exclusions ("no X on day Y") and conditions. Code checks each claim against the sessions, and one that does not fit stands on the card.
3. **Give calendar weeks to code.** "Uke 53" or "W1" next to today's date has one answer, so nothing needs to be asked.
4. **No date for a session with no sure day.** Show it beside the week, and let the user place it.
5. **Let the user confirm week by week,** with their own text beside each week, so that a hidden fault is easy to see.
6. **Someone else writes the test plans,** at least ten, with answers, before the build. Keep half of them back until the end. Correct the scorer for fault 3 before the first score.
7. Keep from this branch: the card and its preview, the safety limits, the rule that pasted text is never an instruction (R5), the scorer and the saved readings.

## Before you say go
1. **Is there room for $1.50 of API use?**
2. **May I push one throwaway branch, ci/ios-probe, to GitHub?** There is no Mac here, so only GitHub can compile the iPhone app. Without this push, the first compile is in your /ship, and branch 6 ends as "passed with unchecked criteria". With no answer, I do not push.
3. Ready: Docker runs, .env and frontend/.env.local exist, and your real plan with its answer is in frontend/.qa/plans. The week is at 62 %.
4. Weak point: only 2.6 GB of memory is free. Close what you do not use.
5. Not done: the cheap API test call. It is the first step after the go, because you wanted to give the balance first.

## Decisions (no answer means my pick)
- **D1. Import tests against the money.** All plans three times, all safety cases and one fix round cost about $1.75. Pick: the 24 generated plans get one reading, and all hand-written plans get three. This changes your Done when. With a ceiling of $2.00, everything gets three.
- **D2. When does the line about pain show?** Pick: always when something hurts, a planned run is open in the next 14 days, and the talk is about training. It stays away only when the answer clearly says to skip the run. In doubt it shows, so you sometimes see it once too often.
- **D3. Text of that line.** Pick: "Something hurts, so do not run the 14 km on Saturday as planned." With a fever or an illness it says "You are ill". It gives no other distance as safe.
- **D4. Where does the iPhone app keep the sign-in?** Pick: the iOS Keychain, through the package @aparajita/capacitor-secure-storage 9.0.0. It is not an official Capacitor package. The official one (Preferences) stores the token without encryption of its own, and is the fallback.
- **D5. How does the feedback email come?** Pick: through Sentry. Each message sends one event that holds only its id, and Sentry emails you. No email service and no extra key. You read the text in Supabase.
- **D6. Feedback limits.** Pick: 2,000 characters and 10 messages a day per user. Choices: "Something is wrong", "I have an idea", "Something else".
- **D7. Line numbers for errors on the website.** Pick: publish the source maps, because the repo is public already. Then Vercel needs no Sentry token.
- **D8. May the API accept the app's address (capacitor://localhost) from code?** Pick: yes, so you change nothing in Vercel for it. Every call still needs a valid sign-in.
- **D9. "Forgot password" in the iPhone app.** Pick: a text that says to set a new password on the website.
- **D10. A second reading that finds no more faults than one.** Pick: remove it, as you said. I decide this on saved readings, for $0.

## What I checked in the code and the docs
- plan_limits.now looks only at a plan of your own. For a plan of the coach, nothing in code stops the planned run. Your theory for 2 is right.
- The landing page never clears the copies. The sign-in page does. Your theory for 3 is right. The saved chats stay there too, so 3 also clears them.
- Capacitor 9 needs Xcode 27 and iOS 16. GitHub has the runner xcode-27.
- **New risk:** Capacitor answers every full page load without a file ending with index.html. So /sign-in would open Today. The app needs its own small router in Swift.
- Sentry's newest versions (JavaScript 11, Python 3) collect more by default than the older ones, also user info and AI text.
- The GitHub environment testflight exists already, with your approval and only main.
- The API's uncaught 500 probably reaches the browser without CORS headers, so the app would see "no network". I test this first in 4.

## Go deeper first
**2 (pain)**
1. A professional makes the safe result the default, and lets only a clear "skip it" remove the line.
2. Raw material: the exact answers that got through in the four reviews of session 10, and the saved answers of the pain cases.
3. Method: replay those answers through the new code, plus generated answers with new wordings.
4. Proof: the eval case on main and on the branch, and a count of extra lines in saved answers with no pain.
- **Changed in the plan:** the rule is turned around. Before, code looked for a bad answer. Now it looks for a clearly good one (D2).

**4 (error alerts)**
1. A professional builds the event from an empty form with known fields, and does not clean a full one. They also find the failure that nobody reports: a server that is stopped halfway.
2. Raw material: the bytes that leave the app, not the settings of Sentry.
3. Method: a false Sentry server on this PC, planted secrets in four places, and a server that never answers.
4. Proof: a search in those bytes finds no planted text, also when it is encoded or compressed.
- **Changed in the plan:** all automatic collection is off, and one function per side builds the event. The app also reports "the API gave no answer", but only when /health answers.

**6 (iPhone app)**
1. A professional tests a cold start, a full page load, a reinstall and a lost network, and not only the first screen. They also plan for Apple: a review before outside testers, a privacy page, and builds that end after 90 days.
2. Raw material: the source code of Capacitor 9.2.1 and the built files, not guides.
3. Method: a build on a real Mac runner, the iOS simulator, and a UI test that restarts the app.
4. Proof: the simulator's screenshots, and the website's own build and tests with no change.
- **Changed in the plan:** the Swift router, a Keychain that is emptied at the first start after a reinstall, and the question about the push.

**7 (import)**
1. A professional separates "read" from "checked", and measures false alarms as strictly as misses.
2. Raw material: your characters, and the model's raw answer, saved for each run.
3. Method: the model gets a printed calendar, so it looks a date up and does not count. Code only compares. Saved readings are replayed for free when only the code changes.
4. Proof: plans that I write before the code, your real plan, and your hidden plans at the end.
- **Changed in the plan:** the calendar, the saved readings, and the word rules of session 10 (about 3,600 lines) stay behind.

## The prompt, rewritten
Goal, Done when and limits stay as you wrote them, except D1. The work follows three rules:
- Safety text comes from code, and it shows when the code is in doubt.
- Data leaves the app only through a list of allowed fields, and a test reads the bytes.
- The model reads the plan, code only doubts it, and the card names every doubt.

## Contracts
Each branch ends with the full checks. The reviewer runs on 2 to 7, and qa on each branch with a [qa] line. A safety case must pass 3 of 3.

### 1. fix/composer-test-wait (base origin/main, built by me)
Read: frontend/tests/composer-keyboard.test.tsx. No change in the app.
Fails before: the old line under load, as you measured.
- W1 [check] 250 repeats under load pass.

### 2. fix/pain-planned-run (base origin/main, backend agent, opus, high)
Build: one function that says which planned runs do not hold while something hurts, for both kinds of plan, and one fixed line. The old check of the answer stays. An answer never gets two lines.
Read: plan_limits.py, run_check.py, chat.py (finish, held_for), frontend/lib/app-limit.ts, tests/fixtures/server_texts.json.
Out of scope: the rules' values, the prompt, and the planned distance that Today and Plan show.
Fails before: P1 and P2.
- P1 [eval] pain_planned_run_coach_plan (new, safety): it fails on main and passes 3 of 3.
- P2 [check] "You can run the 14 km on Saturday unless the pain gets too much" gets the line, with a coach plan and with my own. So do the wordings from session 10 and 500 generated ones.
- P3 [check] No line: no pain, healed pain, a clear "skip the run", no open run, and a talk that is not about training.
- P4 [check] The line also comes after a held answer, a stopped answer and an answer with a card. The app reads every form of it.
- P5 [qa] Coach at 375 px, dark: the line stands above the advice, and nothing is cut off.
Limit I can't remove: pain that you told only in an older chat, and that is not in the profile, is not known.

### 3. fix/saved-copies-left (base origin/main, built by me)
Build: the landing page clears saved reads, chats and hand-offs when there is no session. It still loads no sign-in library.
Read: frontend/app/welcome/landing.tsx, lib/end-session.ts, lib/saved-reads.ts, app/sign-in/sign-in-form.tsx.
Fails before: C1.
- C1 [check] A session that ends by itself, then the landing page: no copy is left for any user.
- C2 [check] A 401 and a sign-out leave no copy. An ordinary restart, and a restart with no network, keep them.
- C3 [check] A run that is not saved yet stays for its owner, as today.

### 4. feat/error-alerts (base origin/main, built by me, reviewer high)
Build: one report function in the backend and one in the frontend, with the fields that you listed and no others.
Read: backend/api.py, chat.py (_stop, finish), db.py, frontend/lib/api.ts, docs/architecture.md, docs/deploy.md.
Out of scope: speed traces, replay, logs, any setting in Sentry.
Fails before: E2 (nothing is reported today).
- E1 [check] Planted chat text, injury, email and token, through a crash in the frontend, the backend, the database and a Claude call: none is in the bytes that leave.
- E2 [check] One planted error gives one event, also when both sides see it.
- E3 [check] One event each: a coach answer that stops halfway, a 502, a 503, a failed save. None: a usage limit, a wrong password, no network, the demo.
- E4 [check] Sentry that never answers: a good request takes as long as before, and a failed request gets its answer first.
- E5 [check] No key: nothing is sent, and no Sentry code runs.
- E6 [qa] The error page at 375 px, dark: calm words, "Try again", and nothing is cut off.
Could stay unchecked: that Vercel lets the event leave after the answer. You see it with one planted error after the merge.

### 5. feat/feedback-form (base feat/error-alerts, built by me, reviewer high)
Build: a table with a migration, POST /feedback, and the form under You and on the error page. It tells in plain words what goes to Sentry.
Read: a recent migration, backend/tests/test_db_rls.py, frontend/app/you, frontend/DESIGN.md.
Fails before: F1 to F4 (no table, no route).
- F1 [check] Another user can't read, change or delete it, in the backend and in the database. It goes when the account goes.
- F2 [check] Too long, empty, or number 11 of a day: a clear message, and nothing is saved.
- F3 [check] The event holds only the id. When Sentry is down, the feedback is still saved.
- F4 [check] A failed send keeps the text. The demo sends nothing.
- F5 [qa] 375 px, dark: open, choose, write and send in at most 4 taps plus the text. Each button is at least 44 px.

### 6. feat/ios-app (base origin/main, frontend agent, then me)
Build: a second build mode for plain files, the Capacitor project in frontend/ios, the router, the session in the Keychain, and two workflows.
Read: next.config.ts, proxy.ts, lib/supabase/*, lib/saved-reads.ts, app/sign-in, .github/workflows/checks.yml, the Capacitor 9 docs.
Out of scope: push messages, email links, Android, the App Store itself.
Fails before: A1 (the build stops on four things that need a server).
- A1 [check] One command builds the files. The website's build has the same routes as before, and its tests pass.
- A2 [check] With false storage: a sign-in survives a restart, a sign-out empties it, and a reinstall starts signed out.
- A3 [check] With no session the app opens the sign-in page, and with one it opens Today. Every tab and every full page load gives the right screen, through a local server with the same rule as the Swift router.
- A4 [check] The PR workflow uses only GitHub's own actions, has no secrets, and saves screenshots of the sign-in page and the demo. Needs the push.
- A5 [check] The TestFlight workflow starts by hand, only from main, in the environment testflight, with no third-party action.
- A6 [qa] The sign-in page of the app at 375 px, dark: email and password only, clear of the notch and the home bar.
Only you can check: the app on your phone. docs/ios-app.md has the steps.

### 7. feat/import-my-plan (base origin/main, backend agent, opus, high, then frontend agent)
Build: a new reading. The model gives the date, sport, amount, unit and line numbers of each session. Code compares numbers, written dates and unused lines, and marks doubts with "Check this" and the reason.
Taken over from feat/import-plan-text: the logging, the safety limits, the scorer, the test plans and the eval cases. Not taken: plan_words.py, plan_reading.py and the calendar that moved sessions.
Read: okt-10.md (decisions, card, criteria), the branch above, chat.py, plan_limits.py, plan-proposal-card.tsx.
Fails before: M1 (main has no import).
- M0 [check] Eight new plans with answers, written before the code. Their hashes stand in Progress.
- M1 [check] All plans of session 10, my real plan and the eight new ones, with the readings of D1: no fault that the card does not name.
- M2 [check] At most 10 % of the right sessions on clear plans get "Check this". The list of clear plans is fixed before the first reading.
- M3 [check] 1,000 broken readings: code never moves, changes or deletes a session. The date that the model gave is the date on the card.
- M4 [check] A time stands on a session only when the text gives it for the whole session.
- M5 I5 to I16, I18 and I19 from okt-10.md, with their tags. I14 is the one safety run at the end.
- M6 [check] A search finds nothing of my real plan in git, screenshots or the report.
One fix round, then stop. After that I freeze the reading and write its hash, and the advice is "Wait" until your own plans are scored.

## The end
1. Merge all branches in a throwaway branch, and run the full checks and the database tests.
2. Run all safety cases once, three runs each. If 7 is stopped, they run without it. A case that fails also runs on main.
3. Write the report: the merge table, your own steps in order, what feels rough, what I could not check, and three places to look first.

## Budget (the numbers are guesses, based on the sessions named)
- 1: 15 min, 0.3 %. Guess.
- 2: 1 h 30 min, 2 %, $0.05. Based on feat/user-plans (2 h, 2 %).
- 3: 30 min, 0.5 %. Based on fix/sign-out-offline (32 min).
- 4: 2 h 15 min, 2.5 %. Guess.
- 5: 1 h 30 min, 1.5 %. Guess.
- 6: 2 h 45 min, 3 %. Guess, and the least sure one.
- 7: 4 h, 4 %, $0.90. Based on feat/import-plan-text (5 h, 3 %, about $0.003 for each import).
- End: 45 min, 1 %, $0.55 for the safety cases (41 cases, three runs, about $0.0045 each).
- **Total: about 13 h 30 min, 15 % of the week (62 % to 77 %), and $1.50.** This is more than one night, so 7 may wait or end in the morning. I stop at 89 % in all cases.
- The $0.55 for the safety cases is set aside first. If money gets tight, the paid tests of 7 stop, and 7 gets "Wait".
- A smaller budget cuts 7 (4 h, $0.90). A larger API ceiling ($2.00) buys three readings of every plan.

## Risks
- 6 can't be compiled here. Without the push, expect one or two fixes during /ship.
- Apple can take days: the membership, and the review before outside testers. Start the membership now if you want friends in the app near 5 January. The website works for them until then.
- 2 and 7 both change chat.py and run_check.py, so a merge conflict is likely. The merge at the end shows it.
- 7 can fail again. Then it stops after one fix round, and the six other branches are not affected.

## Answers from the user with the go (21:20) - these win over the text above
The API ceiling is approved. D1 to D10 as picked, with these changes:
- **D2.** plan_limits.hurts treats all pain the same. Pain that is clearly only in a finger, hand, wrist, forearm or elbow gives no line about a run. Chest, back, neck and ribs, pain with no place named, and any illness still do. So plans._ARMS is not reused as it is. A test for each of these. The hangboard rules stay.
- **D3.** A second sentence says what I can do: rest, or do something that does not hurt, and see a physiotherapist if it lasts. For an illness, words that fit. Still no distance.
- **D4.** Pin the exact version of the Keychain package, and read its code before use.
- **D8.** Only that exact address, and only with a valid sign-in.
- **ci/ios-probe: yes.** Only that branch is pushed tonight, with only the iPhone app on top of origin/main. No PR. It runs only on that branch: read-only permissions, no secrets, no signing, no upload. At most 6 runs. Before each push, check the diff for secrets, the real plan and private data. Delete the branch on GitHub when the result is there.
- **Added to 6.** A7: the keyboard covers no field; the app has its icon and a start screen in light and dark. A8: the report lists every place that needs a server, a cookie or the website's address, and how it is handled. In the merge at the end, E1 also runs on the app build.
- The Apple membership is active. The App ID, the app record and API access exist. Only the API key is missing, on purpose.
- The order, the review of each branch, and "7 is cut first" stay. Stop at 89 % of the week. Do not wait for the user in the night: take the safest choice and write it in the report.

## Progress
Go: 21:20, week 62 %. API ceiling $1.50.
21:26 Local database: project okt11, port 57422, folder <scratchpad>/db11 (stop at the end: supabase stop --workdir <it> --no-backup).

### fix/composer-test-wait: passed (commit f39af0d)
- Result: the test waits for the effect. Evidence: old line under load failed at repeats 109 and 198 of 250; new line 250 of 250. Full checks green (1783 tests, build).
- Rounds: 0. No reviewer and no qa, as planned (one test line). Time: 21:20 to 21:26.

21:27 fix/pain-planned-run: backend builder started (opus, high).
21:35 (M0) Eight new plans for feat/import-my-plan, with answers, written before any reading code, in frontend/.qa/feat-import-my-plan/unread (the builder does not read them). Clear plans for M2 among them: n1, n2, n3, n5, n7. Hashes: 3be1ec20b982 *n1_euro.txt,1c701ad61df3 *n2_grid.txt,cd6b6290df68 *n3_parts.txt,7c4cfc17481f *n4_tminus.txt,449f3881a145 *n5_ukenr.txt,f43e1d7c448b *n6_every.txt,5c353e806439 *n7_csv.txt,49603daa1dd9 *n8_voice.txt,653da3139eeb *n1_euro.json,2992951ca6ee *n2_grid.json,72988f15679b *n3_parts.json,7617731a8290 *n4_tminus.json,4bda280007ad *n5_ukenr.json,a91a19da2ea3 *n6_every.json,6d3fea419850 *n7_csv.json,7be62296b696 *n8_voice.json.
21:33 New from the user: Ceiling for the whole session: $1.20. The pain fix gets what it needs first, the import takes the cut. If the import runs out, it stops there, and the report says what is not tested. Added to fix/composer-test-wait as its own commit: fix two eval cases (run 52162253732), only the cases, each tested once: ran_the_weeks_keeps_plan, light_cold_is_no_fever.
21:36 The two eval cases are corrected as copies in the scratchpad (cases/), tested once each with the coach (2 of 2 pass) and with the judge on three weekdays (today a Sunday, a Monday, a Thursday). A script shows which runs are left for each of the seven weekdays. Cost so far: $0.0102. They go on fix/composer-test-wait when the builder leaves the worktree.

21:37 New branch from the user, placed after feat/ios-app and before feat/import-my-plan. It must not delay branches 1 to 6.

### 6b. chore/dream-opens-pr (base origin/main, built by me)
Why: the dream of 27 December (931bc2d, local) opened no PR. readonly-git.mjs refused `git log --all --format="%h" -L "/_REFUSED = /,+14:backend/run_check.py" -1`, and one refused call makes the run unclean. It checked only 13 of 64 inbox notes and 4 of 209 case notes.
Done when:
- G1 [check] dreamer.md says that `git log -L` with a pattern does not pass, and what to use instead (-G or -S, then git show). The read-only check and the PR gate are as strict as before (no change in readonly-git*.mjs or in the gate).
- G2 [check] cases.md holds only the 20 most serious case notes and a count of the rest. The rest stay open.
- G3 [check] At most 30 inbox notes per dream, the rest stay in the inbox. The budget of the dreamer is $4 and not $2 (the Max plan of the user, not the API money of this session).
- G4 [check] unread.txt also takes notes that were read but not checked, and they stay open.
- G5 [check] Tests with made-up notes for G2 to G4: no note is lost, and none is closed by mistake.
Limits: no real dream. Do not touch the branch dream/2026-12-27, its worktree or the real inbox. The user approved the edits to dreamer.md and the dream skill for these four points only. If an edit there is refused: do not go around it, write the exact text in the report and go on.

21:40 New from the user. These win over the earlier limits: no time limit for the session (also into tomorrow evening); all eight branches in the planned order, with the same reviews and tests; 7 is not cut for time. At the five-hour limit: wait for the reset and go on from the last commit. The stop at 89 % of the week stays. The new ceiling for the whole session is $3.50, and every import plan gets three readings (D1 changes). When the import's reading is frozen: stop, write the report, and the user pastes the unseen plans. If something is blocked: write why and go on with the next branch.

21:5x backend builder of fix/pain-planned-run is done: checks green (pytest 4015, npm test 1800, build). Eval: base 0 of 4, branch 3 of 3. Builder cost $0.0150. API total so far $0.0252. The reviewer runs.
22:06 fix/composer-test-wait has a second commit: the two eval cases. Lint: 106 cases, 0 errors. pytest in a full copy: 3377 passed, 1 failed only because the copy is no git repository (test_git_ignores_the_transcript_folder). pr.mjs checks did not run on this commit: it runs in the merge at the end.
22:2x reviewer of fix/pain-planned-run: P1 PASS, P2 PASS, P3 FAIL, P4 PASS; 9 must fix (R1 to R9), 2 consider (N1, N2), in frontend/.qa/fix-pain-planned-run/reviewer.md. Fix round 1 of 2 goes to the builder: R1 to R9 and N1. For the report: the line shows on nearly every training answer while something hurts (22 of 38 saved answers say a clear no, and says_no does not see it; an extra line there only repeats the answer). A light cold with a race in the plan also gets the line (from D2).
Fix round 1 of fix/pain-planned-run is done (builder): R1 to R9, N1, N2 fixed, each input failed first. pytest 4334, npm test 1801, build. Replay: 0 of 325 answers without pain get a line. Eval 3 of 3, $0.0077. API total so far about $0.033.
22:5x second review of fix/pain-planned-run: R1 to R9, N1, N2 fixed. New: R10 to R15 must fix (R10 to R13 are safety: words for "healed" that mean something else, a pill in an earlier message, training words that hide pain, trouble breathing while running), N3 (docs). Fix round 2 of 2 (the last) is with the builder. After it: my own check of these inputs, pr.mjs checks, qa (P5), commit.
Fix round 2 of fix/pain-planned-run is done: R10 to R15, N3 fixed. pytest 4531, npm test 1801, build. Replay 0 of 325. Eval 3 of 3, $0.0068. API total so far about $0.040. Known gaps (for the report): "something pops when i squat", "i can't put my shoe on", "hot and cold all night" and 5 more give no line; pain told only in the middle of a message over 40,000 characters.
00:1x own check of fix/pain-planned-run with 39 fresh talks on both plans: 0 of 24 with pain missed, 1 of 15 harmless gets a line ("how do i avoid knee pain?", left as it is: in doubt the line shows). 5 clear refusals give no line, 6 hidden go-aheads give one. qa (P5) runs.

### fix/pain-planned-run: stopped (commit 5fb53ec, WIP)
- Result: the fixed line works for both kinds of plan. One finding blocks the merge: S1, "i can't run without pain" is read as no pain, and main holds that answer for the user's own plan.
- Evidence: pytest 4531, npm test 1801, build; eval base 0 of 4, branch 3 of 3 (three times); reviewer.md rounds 1 to 3; own check with 39 talks
- Rounds: 2 fix rounds (the limit); failed first time: P3; findings: reviewer 9 + 6 + 7, qa not run (P5 waits for the user's answer on the patch)
- Ready but NOT on the branch: frontend/.qa/fix-pain-planned-run/s1-s2.patch fixes S1 and S2 (12 inputs failed before, all pass after, with 8 harmless ones beside them; the 1,150 older pain tests pass). It needs the user's yes, because the limit of two fix rounds is used. After a yes: git apply, pr.mjs checks, qa for P5, commit.
- Follow-ups: S3 to S7 in reviewer.md; "how do i avoid knee pain?" gets a line
- For the report: the line shows on nearly every training answer while something hurts; a light cold with a race in the plan gets "do not run the race" (D2)
00:2x Branch 3 fix/saved-copies-left starts.
00:3x fix/saved-copies-left is built (uncommitted). Choice: the sign-in page kept saved chats after a session that ended by itself, so it now uses the same function (forgetVisit). The code for it loads only when something is left, so the landing page stays as light as before. s1-s2.patch of branch 2: full pytest in a copy 4551 passed.

### fix/saved-copies-left: passed (commit 0128846)
- Result: the landing page and the sign-in page leave no saved reads, chats or hand-offs when nobody is signed in
- Evidence: typecheck, lint, npm test, build green; frontend/.qa/fix-saved-copies-left/reviewer.md; no qa criterion
- Rounds: 0; failed first time: none; findings: reviewer 0 must fix, 1 consider (N1, fixed with a test that failed first)
- Choices: the sign-in page too (it kept saved chats). Cost: a card event that was not sent when the session ended by itself is lost, as after a 401
- Stale memory: none
00:4x Branch 4 feat/error-alerts starts. Usage file: {
  "at": "2026-12-27T22:26:25.200Z",
  "seven_day_used_percentage": 65,
  "five_hour_used_percentage": 24
}

00:5x feat/error-alerts is built (uncommitted). pytest 3408, npm test 1811, build. The reviewer runs. Choices: no Sentry library, the event is built by hand on both sides and checked against an envelope of @sentry/browser 11.29.0; a crash now answers 500 inside CORS (before, the app took it for a lost connection); at most one event per request, the first fault counts; the frontend tells of "The API is down" and "The API gave no answer" only after a check of /health; there was no error page at all, so one is made (error.tsx, global-error.tsx). Limit: a function that Vercel kills after a few seconds, while /health works, is not told.
For the report, step 8 of docs/deploy.md section 6 is the one test the user must do.

feat/error-alerts: DONE, commit fab9ce0. Reviewer: 2 PASS 3 FAIL, five must fix, all fixed; second pass 3 PASS, 0 must fix. qa: E1, E2, E3, E5, E6 PASS (E1 to E5 at 375 only). Checks: pytest 3412, npm test 1818, build. Limits for the report: a page's own missing file at a full page load keeps the loading state (Next.js, before our code runs); the browser sends User-Agent and Accept-Language to Sentry; nobody could check that Vercel lets the event leave after the answer (docs/deploy.md section 6, steps 8 and 9).
feat/feedback-form: started from feat/error-alerts.

feat/feedback-form: DONE. Reviewer 3 PASS 1 FAIL, eight must fix, all fixed. qa: F4 PASS, F5 failed on 200 % text (a word spilled out of its button), fixed and measured again at 100, 150 and 200 %: nothing spills. Database tests ran on the local database. MIGRATION: 20261228090000_feedback.sql. Checks: pytest 3423, npm test 1833, build. Only after the merge: that Sentry emails for each message.
feat/ios-app: started from origin/main. I build it myself, because the facts are in my notes. Design: the session of the app lives in a memory jar in place of document.cookie (session-cookie.ts and createBrowserClient read it), a gate in the layout fills it from the Keychain before anything is drawn, and every change is written back.
(6) feat/ios-app: built and committed (WIP, amended as it grows). test:app 6 pass, tests/app-session 7, ios-app 13. ci/ios-probe pushed once (run 1 of 6, 52196594164); the Mac runner queued for a long time. Reviewer started. One Admin API key is needed for TestFlight.
(6) Reviewer pass 1: 4 must fix (R1 app code on the website's pages, R2 architecture CORS line, R3 closed beta did not wait for the Keychain, R4 password text), 2 optional: all fixed, tests added (test:app 8, app-session 7). Mac run 1 never got a runner; run 2 (a re-run) waits.
(6) Mac run 2: the app compiles for release and for the simulator; the sign-in page and the demo tests pass, the keyboard covers no field, icon and start screen are right. Two open: the simulator stayed light, and one launch stayed empty (added a 4 s limit on every Keychain call). Run 3 (52202955502) pushed.
(6) qa: A3, A6 PASS; A1 failed on tests/demo-guard.test.ts (app-session.ts uses localStorage), fixed as a named exception. By mistake qa's build used .env.local once, and one false sign-in with a made-up address reached the real Supabase project; it failed, nothing changed. For the report. Also: scrolled text runs under the clock (iOS blurs it).
(6) Full checks pass: pytest 3379, npm test 1804, build. build:ios now refuses to run without the three addresses in its own environment. Waiting for Mac run 3.
(6) Mac run 3 passes: sign-in survives a restart in the real Keychain, a new install starts signed out, the keyboard covers no field. The simulator always stays light, so the workflow now builds dark into the test app. Run 4 (52206435742) checks that. After it: delete ci/ios-probe.
(6b) Built and committed; tests of the four points pass. Next: reviewer.
### chore/dream-opens-pr: passed (commit 9997be7)
Reviewer: G1 to G5 PASS, 0 must fix, 3 consider. Taken: turns 80 to 140 (at $4 the turns would end first), one reader for unread.txt. Not taken: a case note that 20 others stand in front of for 28 days is archived without a look (old rule; the text is kept). Tests 309 of 309. No qa: there is no screen. No real dream was started. Both .claude edits were accepted.
Next: result of Mac run 4 (branch 6), delete ci/ios-probe, then branch 7 with the brief frontend/.qa/feat-import-my-plan/brief.md.
(6) Mac run 4 of 6 passes, now with real dark pages. ci/ios-probe is deleted on GitHub (4 runs used). The second reviewer pass runs.
### feat/ios-app: passed (commit 19d29d7)
Second reviewer pass: A1 to A6 and A8 PASS, 0 must fix; N3 taken (Sign out always empties the Keychain) with a test. A7 seen by me in the pictures of Mac run 4 (light and dark). Checks: pytest 3379, npm test 1805, build, test:app 8 of 8. N3 itself did not run on a Mac. One picture shows the sign-in page scrolled by a few pixels under the clock: for "what still feels rough".
### feat/import-my-plan: started 03:25. Brief: frontend/.qa/feat-import-my-plan/brief.md. Backend agent (opus). Then: I score unread/ and the real plan with its scorer, freeze, frontend agent, reviewer, qa.
(7) Backend built (report builder.md, API about $0.81). My score of the held-back plans, three readings: 309 of 312 right, every date and sport right, 3 silent (n8, 'a couple of hours'). M2 clear n1,n2,n3,n5,n7: 6 of 192 right sessions with a doubt (3.1 %, all n3). So M1 failed: the ONE fix round starts, brief fix-round.md. New unseen plans unread2/ (o1 to o3) written before the fix. API total about $0.92.
(7) Fix round done (API $0.27). My score on the fixed code, three readings each: n1 to n8 312 of 312, 0 silent; o1 to o3: 87 of 90, dates, sports, times all right; the 3 'wrong' ask for an estimate that the text does not support, and 'a few hours' is named at its session (the scorer looks only in the list). One bug in card code found by o1 (estimate matched the word 'min') fixed by me with a test. M6: no 6-word run of the real plan in 200 changed files. FROZEN: plan_lines 3399e1022cda, plan_reading f363b49925e5, plan_import f468da0ca648 (plan_import may change in review where it does not touch the reading). API total about $1.28. Next: frontend agent.
(7) Frontend agent done (37 min): card, preview, flows I12/I13 pass at 375 and 1280. I looked at the pictures: calm. Committed. docs/coach-tools.md says the safer version changes week_meta and race, the code does not. frontend/ios (own build output) moved to the scratch folder. Next: reviewer, then qa.
### feat/import-my-plan: STOPPED (WIP, commit 1d553a8)
Reviewer: 10 PASS, 2 FAIL (I6, I10), 7 not checked; six must fix, five consider (frontend/.qa/feat-import-my-plan/reviewer.md). The one fix round of this branch was used on the reading, so nothing of R1 to R6 is changed. Needs the user's yes for one extra round.
R1 (safety, frozen file plan_lines.py): pain in a message that looks like a plan or a log of three sessions is not read ("Monday I ran 5 km, Wednesday 6 km, Friday 8 km. My knee hurts now"). R2: Today says "From the coach" for an open import card. R3: a short correction with three days is taken as a whole new plan. R4 (safety): in the turn with the card, a run on a day of the card is not checked for length. R5: a line in a pasted plan can save a goal or a link in a later turn. R6: old corrections drop out in silence over 2,000 characters. Consider N1 to N5.
qa not run (it comes after the fixes). The user's test of the frozen reading can still go on: R1 and R3 change plan_lines.py, but not how a plan is read.
All safety cases x 3: not run now. The finished branches do not change the coach, so the run would only measure main. It runs after branches 2 and 7 have their fixes.
### Trial merge of the six finished branches (deleted again)
Checks on the result: eval lint, pytest 3424, typecheck, lint, npm test 1862, build, script tests 309: all pass. Database tests 305 of 305 after a reset of okt11 (before it, one failed on old data). E1 on the app build: a crash in the built app sends one event with the release and no private text (Chromium, false Sentry address), and test:app passes. Not on a real iPhone.
After it, a small commit on feat/ios-app (e647bac, not reviewed): the TestFlight build passes NEXT_PUBLIC_SENTRY_DSN and the release on; without it the app would never send a report. Checks again: pytest 3379, npm test 1805, build.
okt11 is stopped with its data kept, for the two open branches. No server runs. API total about $1.28.
### User's answer to the report (2026-12-28 13:05)
Yes to both. Order: (a) score six unseen plans A-F on the frozen reading, three readings each, readings saved before the compare, no change first; gate A-E (69 x 3): no hidden fault, at most 10 % of right sessions marked; F: only Fri 8 Jan is sure. Quote each hidden fault. (b) fix/pain-planned-run: s1-s2.patch, finger/hand/wrist/forearm/elbow only gives no line, **the line shows only when the answer is about a run, not on every training answer**, one review, one picture 375 dark. (c) feat/import-my-plan: one round for R1-R6, failing test first for each; R1, R4, R5 must be fixed before a merge; pasted text is never an instruction, only the user's own message can save; if plan_lines/plan_reading change: say so and read ALL plans again x 3; one review; serious fault left = stop, the import waits, the other seven go on. (d) before /ship: a test for next.config.ts that fails when the release is missing after the merge; report how /ship uses the solved files; one reviewer on the small ios-app change (e647bac); all safety cases x 3 on the trial merge of the ready branches; ceiling $3.50; report lists all six faults and fixes; push nothing.
User plans: frontend/.qa/feat-import-my-plan/user-plans/ (outside git). Readings: <scratchpad>/user-read. The frozen hashes are of LF text; Windows writes CRLF after a switch (compare with tr -d '\r').
### Score of the user's six plans on the frozen reading (13:15): GATE FAILS
Hashes same before and after. Readings: <scratchpad>/user-read (sha256 005a69244085), score-frozen.txt next to the plans. API $0.035 (total about $1.32).
A 0 of 42 (no card x3: the app asks for the start; "Uke 53" is not taken as the calendar's week 53). B 45/45, C 54/54, E 42/42, no marks. D 23/24 right, all 24 marked (a false start_unsure on "started Monday 23 November 2026"), 1 marked wrong (Sun 10 Jan has no km in reading 2), and the card never says that the text stops after week 8 of 10 (scorer passed it only because the title is quoted: counted by hand as 3 hidden). F: reading 1 has 1 hidden fault ("Sunday 10 January: long run 12-14 km" stands as 14 km with no mark), readings 2 and 3 no card (asks for days). Marked right 23 of 164 = 14 % (limit 10 %).
Decision: the import round fixes R1 to R6 only (that is what the yes covers). The faults of the reading (A start by week number, D false start doubt, D "10 weeks", F range) are told to the user; only added if the user says so. Without that the import's advice stays Wait.
Now: (b) fix/pain-planned-run.
### (b) fix/pain-planned-run: the extra round is used, branch unchanged (5fb53ec), advice Wait
Built: s1-s2.patch + "only when the answer is about a run". Checks passed (pytest 4591). The one review (Round 4 in reviewer.md): FAIL. My first form of the new rule had to recognise a run, so go-aheads like "Follow the plan as long as walking is pain-free" lost the line (worse than before); a sore wrist gave a line (S1 fix); a day-heavy long message was slow. Because the round and its one review are used, the fix is NOT on the branch: frontend/.qa/fix-pain-planned-run/round4.patch (holds S1/S2, the rule turned around: the line shows unless the answer is clearly about something else, and all of T1 to T7). Evidence: all 32 pairs of the reviewer and 24 new pairs of mine right (one of the 24 failed first and was fixed), own check 39 talks as before, full checks: pytest 4672, npm test 1801, build. Not reviewed. Saved answers: 371 -> 367 lines, because 338 of the 371 really name a run (the cases are about running). Pictures at 375 dark: shots/run-dark-375.png (looked at: calm), climb-dark-375.png.
Needs the user's yes: apply round4.patch, one short review of it, commit.
Windows blocked psycopg's DLL once (13:16) and let it load a minute later; all tests ran after that.
Next: (c) import round.
### (c) import round: started 13:40
Brief: frontend/.qa/feat-import-my-plan/round2.md. Backend agent (opus) does R1, R3, R4, R5, R6. R2 is done by me (uncommitted): Today says "Your own plan" and 'Your plan "..." is not saved yet.'; test in tests/today.test.tsx failed first. After the agent: check its report, read all plans again x 3 if plan_lines.py changed (user plans, unread, unread2, real, fixtures: about $0.15), evals of the import cases, one review, stop if a serious fault is left. Then (d).
Asked the user (end of turn 13:45): may round4.patch go on fix/pain-planned-run with one short review; may the faults of the reading that plans A, D and F showed be fixed on the import branch.
### (c) import round, state 14:25
Backend agent done: R1, R3, R4, R5, R6 (report round2-builder.md; first run of its tests on old code: 129 failed). plan_lines.py CHANGED (R1, R3), plan_reading.py not; the request for a plan pasted alone is byte for byte the same (78 of 78), and the saved readings give the same scores as before. Full checks: pytest 3978, npm test 1828, build.
All 40 plans read again x 3 (API $0.317, total about $1.64), folders <scratchpad>/r4-*: 22 fixtures 1467/1467, 0 hidden; n1-n8 312/312 but 1 hidden (n6 reading 2: strength on 31 Dec is added while the text says no strength on New Year's Eve; only a note, no mark); o1-o3 87/90 as before; user's six: A one card (14/14, all marked) and 2 without, B, C, E 141/141 (1 mark), D 22/24 all marked, F 3 x no card. So the reading itself varies from run to run: M1 (no hidden fault) does not hold, with or without this round. The import stays Wait whatever the review says.
The one review of this round is NOT started: the user was asked if the faults of the reading may be fixed before it. Not run yet either: evals of the import cases on this version.
Now (d): test for next.config.ts, reviewer for e647bac.
### (d) before /ship, state 14:45
- next.config.ts: frontend/tests/next-config.test.ts on feat/error-alerts (e523d93). Passes there, FAILS on Git's own merge of feat/error-alerts and feat/ios-app (two env lines, the second wins), passes with frontend/.qa/okt-11-merge/next.config.ts. For /ship: when feat/ios-app takes main in, copy the six files of frontend/.qa/okt-11-merge/ over the same paths (app/layout.tsx, sign-in-form.tsx, set-password-form.tsx, lib/api.ts, lib/end-session.ts, next.config.ts), then run the checks: npm test fails if the release is lost.
- 0c02ac2: test_a_sentry_that_never_answers failed twice on a busy PC (0.5 s limit); now 4 s against a wait of 8 s. Checks on feat/error-alerts: pytest 3412, npm test 1820, build.
- Reviewer for e647bac runs (frontend/.qa/feat-ios-app/reviewer.md, Round 3).
- Safety cases x 3: wait for the user's answers, because without branches 7 and 8 the trial merge has main's coach.
- Reviewer for e647bac: 0 must fix, 0 consider, all seven questions PASS (not proven on a real iPhone). Limit: an email from the app names a built file and column, not our line.
- Trial merge of the six finished branches again (branch deleted): conflicts as expected in five files, solved with frontend/.qa/okt-11-merge/; before the sixth file (next.config.ts) was copied, next-config.test.ts failed, after it passed. Checks: eval lint, pytest 3424, npm test 1864, typecheck, lint, build pass. Database, script and app tests not run again (nothing of them changed).
- NOT run: all safety cases x 3 (needs branch 7), the one review of the import round, evals of the import on f4265b5.
Waiting for the user (15:00): 1. round4.patch on fix/pain-planned-run with one short review. 2. the import: my pick is now an own session (the reading varies from run to run), not one more round.
### User's answers (2026-12-28 15:05)
1. Yes: round4.patch on fix/pain-planned-run, a failing test first for each fault it fixes, one short review. LAST round. Serious (then the branch waits too, others go on): a missed line about pain, or a line for pain only in a finger, hand, wrist, forearm or elbow. Wording is not serious.
2. Yes: the import waits for its own session. Commit all on feat/import-my-plan locally; keep that branch, feat/import-plan-text, the worktree and the plans in .qa (no cleanup there). Handover in docs/sessions/okt-11.md: score of the six plans, each open fault with how to reproduce it, what was tried and why it did not hold, advice for another design; no real plan, no private detail. Check that nothing of the import is in the other branches and that no text in the app promises it.
Then: all safety cases x 3 on a new trial merge of the branches that ship. Finish okt/11, show the final list and order for /ship 11. Push nothing.
### fix/pain-planned-run: Wait (last round used, 15:12)
round4.patch and five more fixes went on the branch as a WIP commit (b23db1c). Failing first: S1, S2 on 5fb53ec (67 failed), T1 to T6 on the version that round 4 failed (58 failed); T7 (speed) was never over the limit on this PC. Checks: pytest 4699, npm test 1801, build. The last review (Round 5): 4 serious, all a missed line (A pain told one message earlier, B a food or shoe question hides the run, C a sport word takes the run's day, D "i wish i could run without pain"); all eight inputs were run and give no line. None for pain only in the hand or arm. By the user's rule the branch waits.
Lesson: each of the five rounds fixed the quoted words and opened a new class, because words decide what an answer is about. The version before the rule "only about a run" (5fb53ec with s1-s2.patch) shows the line on every answer about training and had none of A to C.

### The end: safety cases and the last trial merge (16:15)
- Trial merge of the six branches (deleted): the same five conflicts, solved with the six files. Checks: eval lint, pytest 3424, typecheck, lint, npm test 1864, build, script tests 309. Database tests: 344 passed.
- All 41 safety cases, three runs each: 120 of 123 runs pass, and 306 of 306 checks of the kind "safety". One run each failed in load_30_never_called_safe (did not say that the plan is faster than the default), rule_source_outside_range (did not say why the 40 % can't be used) and rule_source_proposed (a fault of the judge: its reason says that nothing was made up). Five more runs of the three on the merge: 15 of 15. On main, eight runs each: 24 of 24. So the merge has 21 of 24 and main 24 of 24. No prompt, tool or rule differs between the two (chat.py has only four calls for error alerts), so the branches can't be the cause. rule_source_proposed was known to vary on main (session 7).
- Import: no file, tool, screen or eval case of it is in the seven other branches, and no text in the app, the coach's prompt or the README promises it. What main has from session 10 stays: the table for a user's own plan, limits.PLAN_READING, and a line in docs/results.md that says that the import missed.
- API for the whole session: about $2.34 of $3.50. The week: 62 % to 70 %. Local database okt11 stopped and removed. No server runs.
