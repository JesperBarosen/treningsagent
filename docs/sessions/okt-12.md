# Session 12: before friends test the app (2026-12-28)

## Do first
Can friends start with this?
1. fix/pain-line: **yes**. The fixed line about pain is always there: in Coach, and on Today and Plan with a run. The coach itself works as on main, so its answer can still approve a planned run while something hurts.
2. fix/first-day: **yes**, after the list "Before you invite" below.
3. fix/pain-note-simple (the stronger note): **no**. The one review found eight safety faults. Friends can start without it.
4. feat/import-plan-page: **no**. Five hidden faults are left. The launch does not need it.

| Order | Branch | Advice | Why | Starts from | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | ci/iphone-check | Merge | The tests prove which files start the Mac. Its own PR starts the Mac once | origin/main | none |
| 2 | fix/first-day | Merge | The whole first day passes with the real API. Raise the Console limit before this merge | origin/main | none |
| 3 | fix/pain-line | Merge | The line is always there, on two lines at 375 px, and no code decides if it shows. The words are the user's | origin/main | none |
| 4 | fix/pain-note-simple | Wait | Stopped: S1 to S8, for example "jeg har astma" and "i have afib" give no note | fix/pain-line | none |
| 5 | feat/import-plan-page | Wait | Stopped: T1 to T5, for example a missing last week in a table with no mark | origin/main | none |
| 6 | okt/12 | Merge | The record of the session | origin/main | none |

fix/pain-note (0ce141e) is the older version of the note. fix/pain-note-simple takes its place.

Questions: none. The user answered both on 29 December: new words for the line, and the note and the import wait. See "What a new design must solve" at the end.

### Before you invite (in this order)
1. In the Anthropic Console, raise the monthly limit from $50 to $90. Do this before the merge of fix/first-day: the merge starts the new limits when Vercel has no value of its own.
2. In Vercel, look at GLOBAL_BUDGET_USD_PER_MONTH, GLOBAL_BUDGET_USD_PER_DAY and CHAT_TOKENS_PER_DAY. A value there wins over the code: set 50, 3 and 300000, or remove them.
3. In Vercel, set NEXT_PUBLIC_CONTACT_ADDRESS to an address that may be public. Add the same name as a repository variable in GitHub, for the TestFlight build. Deploy again. Then look at /privacy: the placeholder must be gone.
4. For TestFlight, give Apple the address of the website with /privacy at the end. Run the simulator test by hand if it did not run on the last frontend change.
5. Do the first day yourself on a real iPhone, with a new account.

A new friend (docs/setup.md, "Let a friend in"; write the email in lower case):
1. In Supabase, SQL editor: add the email to beta_invites.
2. Authentication > Users > Add user: the same email, a first password, and Auto Confirm User on.
3. Give the friend the address and the password yourself. They change it under You > Account.

Delete a friend (docs/setup.md, "Delete a friend and their data"; it can't be undone):
1. SQL editor: delete the email from beta_invites. One row must go.
2. Authentication > Users: delete the user. All their data in the database goes too.

## Goal
Friends can start to use the app after this session. A person who has pain can't miss that a planned run is not a go-ahead. A new friend gets through the first day alone. The user can paste their own plan, check it and accept it. The import is last: the launch does not wait for it. After this session, nothing more is built before friends use the app.

Not now: new features, PDF and Word, photos, "continue my plan", several plans at once. The import page keeps room for a file.

The user will look at: the pain note on Coach and Today; the first three screens of a new friend; the import page and card in dark mode at 375 px with a short plan, a busy week, and four sessions to check.

Later message from the user (it wins): the API ceiling is $5, with nothing to keep back. The daily limit is planned for $3 a day and $50 a month for all users.

## Go deeper first
1. **What a top professional would do that the prompt does not ask for.** They treat each safety text as a state with a source, a start and an end, and they test the states, not the words of an answer. They measure if a second reading finds faults before they trust it. They walk the first day with a real API and an empty account, not with mocks only. They also write the steps for the person who lets friends in, because a wrong step there stops a friend before the first screen.
2. **The rawest material.** The pain sentences from the five reviews (`frontend/.qa/fix-pain-planned-run/reviewer.md` and `pain_words.json`). The saved raw model readings of session 11 (`frontend/.qa/feat-import-my-plan/readings/`). The token counts of each model call in `2026-12-28-okt11-final-safety.json`. The code that sends data to Claude, Supabase and Sentry.
3. **Methods and tools.** A state table for the note. Replay of saved readings with no API cost. A pair test of two readings. Playwright with `tests/qa_server.py` on a local Supabase database at 375 px. Row-level security tests with two users. A comparison of the system prompt and the tools with main.
4. **What, other than the user or Claude, shows that it is right.** The scorer against answers that were written before the reading. The database, read after a pasted attack text. GitHub, which lists the jobs that started. The six new plans of the user, scored on a frozen reading with its hash in the report.

## What I measured for this plan
- **The daily limit.** One turn with the coach costs 14,100 weighted tokens on average and 11,000 in the middle case (123 safety runs, 28 December). So 50,000 tokens are 3 to 4 messages. 300,000 tokens are about 21 average messages. One average turn costs $0.0026 at the price in the docs. A friend who uses all 21 costs about $0.06 a day. $3 a day is room for about 50 such friends, and $50 a month for about 30 who do it each day. If all 300,000 were output tokens, one friend would cost $0.15 a day. Eval chats are short, so a long real chat gives fewer messages.
- **A second reading that is the same as the first is weak.** In all pairs of the saved readings, 14 faults had no mark. The second reading found 3 of them. In "o1" and "o2" both readings make the same fault each time.
- **A plain comparison marks too much.** On the real plan, 40 of 66 right sessions differ between two readings. Most of them are "minutes" that one reading gives and the other leaves out.
- **Pain with training days is seen on main.** `plan_limits.hurts` gives "pain" for 9 of 9 such messages, with a stubbed store. The fault R1 belonged to the import branch only. So no separate fix is planned; a test keeps it.
- **Pain in one message.** The detector of "fix/pain-planned-run" sees 129 of 129 sentences that hurt. It also sees 5 of 158 that do not. It misses "i wish i could run without pain" (finding D), which must be fixed.
- **The first tap on a quick reply** has a fix and a unit test since session 8 (`a23bb8a`). The entry in "Still open" is probably old. A browser test on a touch screen must prove it.
- **Checks before the build:** Docker runs. `.env` and `frontend/.env.local` exist. The API answers: one safety case passed 3 of 3 for $0.003 on our own local database `okt12` (port 57422, now stopped, data kept). No other database container runs. Free memory is only 2 GB. The week is at 72 %.

## Branches, in order

| Branch | Base | Builder | Optional improvement | Status |
| --- | --- | --- | --- | --- |
| ci/iphone-check | origin/main | main session | none | passed |
| fix/pain-note | origin/main | main session | none | stopped |
| fix/first-day | origin/main | frontend agent | none | passed |
| feat/import-plan-page | origin/main (planned: fix/pain-note) | backend agent (opus, high), then frontend agent | none | stopped |

No branch needs a migration.

## Decisions likely to come up

| # | Decision | Pick | Why | Your answer |
| --- | --- | --- | --- | --- |
| D1 | Where "It's better now" is stored | On the device, for each user. No migration | It fails safe: on a second device, or after sign-out, the note shows again. The other version is one small table and a migration, and one tap then counts on all devices | Yes. Store it per user, only for the pain known at that moment. New pain brings the note back. After sign-out it may show again. |
| D2 | Which messages count for the note | All chats of the last 28 days, not only the open chat | "New chat" must not remove the note. 28 days is RECENT_INJURY_DAYS in plans.py. After 28 days, pain from a message ends without a tap; the profile and a break do not | Yes. Today and Plan: at most one extra database trip for the note. Report what was measured. |
| D3 | "My knee is fine now" in a later message | The note stays until the tap | You said that only you can remove it. Healed pain inside one message gives no note | Yes. |
| D4 | Illness, chest pain and heart signs | They give the note too, with their own words from the old branch | The review sentences contain them, and a run is not a go-ahead there either | Yes. Illness from a message ends after 14 days, pain after 28. Chest pain, trouble breathing or a racing heart: do not train, get medical help, and call 113 if it is happening now. |
| D5 | Your own email link on the sign-in page | It moves to the address /sign-in?link. The normal page has only email and password | A friend never sees it, and your link still works | Yes. |
| D6 | The text about Claude and data | Its own calm step in Coach before the first message, with one button. The same page is under You | The intro shows only once for each device and only with an empty log, so it can be missed | Yes. |
| D7 | The new daily limit | CHAT_TOKENS_PER_DAY 300000, GLOBAL_BUDGET_USD_PER_DAY 3, GLOBAL_BUDGET_USD_PER_MONTH 50, all set by you in Vercel | See the measurement. limits.py says that the Anthropic Console stops at $10 a month, so check and raise that limit too | Yes. Also make them the defaults in limits.py, and correct the text there and in the docs about the $10 of the Console. The report lists the steps, the Console first, then Vercel. |
| D8 | The look of the import page | A: one column. The text box, then the card below it. The sessions to check come first, each with your own words under it | It works at 375 px and keeps the text in view for a correction. B: two views with a switch, "Your text" and "Your plan". B hides one side | Yes. |
| D9 | Does a reading count in the user's daily tokens | Yes. On main it does not count | You want both readings to fit in the daily limit. Two readings are roughly 20,000 tokens (a guess from their cost) | Yes. |
| D10 | One of the two readings fails | No card. The text stays, and the page says "Try again" | One reading alone would be a sure guess | Try the failed reading again once by itself, then show the message. Keep the pasted text on the device if the phone locks or the app closes, until Accept or sign-out. |
**Added by the user with "go" (28 December), part of the contracts:**
- Import: before the page is built, test the new second reading on the 14 known faults. If it finds fewer than 10, try up to two other forms and keep the best. The number goes in the report. The API budget may be used for this, up to $5.
- The monthly limit in the Anthropic Console is $50 now, and the user will raise it to $90. limits.py and the docs must say that instead of $10 (this wins over D7 where they differ).
- D6 (added after go): the page about data also opens without a sign-in, at /privacy on the website, so the user can give Apple the address for TestFlight. It says who is responsible, what is stored and where, who receives it, how long it is kept, and how to get it deleted. It has a clear placeholder for the contact address. The user's email must not be in the repo. Criterion F8 [check]: signed out, /privacy answers 200 with these five parts, in the website and in the app build, and a test finds no email address in the page's source. Fill in the placeholder goes in the user's list before the invites.
- If the 5-hour limit comes, wait and go on. Stop at 89 % of the week.
- The answers in the table win over the contract text below.

## Contracts

### ci/iphone-check
Build: move the job "simulator" from ios-app.yml to its own workflow with a narrow path list and a button (workflow_dispatch). The job "pages" stays on every PR that touches frontend/.
Read: .github/workflows/ios-app.yml, frontend/tests/ios-app.test.ts, frontend/ios/App/AppUITests, .claude/skills/ship/ship.mjs (checksState), .claude/hooks/ship.test.mjs, docs/ios-app.md
Path list, to check against the app and AppUITests: frontend/ios/**, capacitor.config.ts, next.config.ts, package.json, package-lock.json, scripts/build-ios.mjs, scripts/app-files.mjs, lib/app-session.ts, lib/is-app.ts, lib/supabase/**, lib/keyboard.ts, components/app-gate.tsx, components/nav.tsx, app/layout.tsx, app/sign-in/**, e2e/layout/mock-auth.ts, and the workflow itself.
Out of scope: testflight.yml, the Swift code.
Fails before: C1, because the simulator starts for each file in frontend/.
Done when:
- C1 [check] A test reads the workflow paths: a normal page and a normal component do not start the simulator job, and one file of each iPhone part does.
- C2 [check] The new workflow has no secrets, only read rights and only GitHub's own actions. It has workflow_dispatch.
- C3 [check] "pages" still starts on every change in frontend/.
- C4 [check] A test of checksState: the four required jobs passed and no simulator job is listed gives "green".
- C5 [check] docs/ios-app.md says: run the simulator test by hand before a TestFlight build if it did not run on the last frontend change. "Let friends in" says that friends get a first password, not an email link.
Only you can check: the button on GitHub, after the merge.

### fix/pain-note
Build: one state for "something hurts", computed on the server from the profile, a break and the user's messages. One note shows it. No code reads the coach's answer.
- Take only the detector of one message from backend/unwell.py on fix/pain-planned-run. Leave the part that ends pain across messages, and pain_line.py, behind. Reuse the sentences in pain_line._THEN.
- GET /pain-note returns the newest sign (id, kind, text) or nothing. The answer of POST /chat carries the same field, so the note comes together with the answer. The coach never sees it.
- The tap stores the id of the sign on the device (D1). A new sign has a new id, so the note comes back. A changed profile gives a new state.
- Text for pain: "Something hurts, so a planned run is not a go-ahead. Rest, or do something that does not hurt, and see a physiotherapist if it lasts." Button: "It's better now", at least 44 px high.
- Places: above the text box in Coach; on Today when the day has a planned run that is not done; on Plan when the week has one.
Read: backend/plan_limits.py (hurts), backend/api.py (/chat), backend/db.py (conversation_events), frontend/app/chat.tsx, today-view.tsx, plan-view.tsx, frontend/DESIGN.md, frontend/.qa/fix-pain-planned-run/reviewer.md
Out of scope: chat.py, tools.py, the system prompt, the plan rules.
Fails before: P1, because main has no note.
Done when:
- P1 [check] Every sentence that the five reviews found gives the note, also three messages later, and also after "only when I go downhill". Findings A to D of round 5 are in the test.
- P2 [check] No pain, pain that healed in the same message, and pain only in a finger, hand, wrist, forearm or elbow give no note. All "well" sentences in pain_words.json are listed; each one that still gives a note is named in the report.
- P3 [check] A finger and a knee together give the note. Pain in the profile and a break for an injury give it. A new chat does not remove it.
- P4 [check] After the tap the note is gone, also after a reload. New pain brings it back. Another user on the same device does not get the tap.
- P5 [check] The coach's answers are the same as before: the system prompt, the tools and the messages sent to Claude are equal to main for the same input, and chat.py and tools.py have no change.
- P6 [check] A user can't read another user's sign (row-level security test).
- P7 [qa] Coach, Today and Plan with a sore knee and a planned run, 375 and 1280 px, light and dark: one note on each, fully in view, not covered by the keyboard bar or tab bar, and the button is hit at its centre. Today with no run: no note.
- P8 [check] "My knee hurts" in a message that lists training days is still seen by plan_limits.hurts.
Only you can check: that the note is calm, and that you can't miss it.
If this branch stops: the import shows its own fixed line.

### fix/first-day
Build: walk through the first day as a new user, write down each stop in frontend/.qa/fix-first-day/walk.md, and fix those stops.
- **Sign-in.** A friend is never sent to wait for an email: not from "Forgot password", a wrong password or "Set password". The text says: ask the person who invited you for a new password. "Set password" with an old sign-in says: sign out, sign in again with your password, then set the new one. (Supabase asks for this only when the session is older than 24 hours and "Secure password change" is on. The error code is in our code; check it.)
- **The text about data (D6).** Plain sentences: what goes to Claude, made by Anthropic, together with the training data; where it is stored; what goes to Sentry; the coach is not a doctor; how to get everything deleted.
- **Known faults.** Sort "Still open" in docs/results.md into two groups with a reason. First group now: pain (branch 1), the first tap on a quick reply (prove it in a browser), a run stored twice. For the run: when an earlier save got no answer and a run is already there for that plan or day, the app asks "Is this the same run?" before it stores a second one. No migration.
- **Docs.** docs/setup.md gets the new limits (D7), the steps to let a friend in and the steps to delete one. The app has no button to delete an account: the text must say that a friend asks the user.
Read: frontend/app/sign-in/, app/account/, components/intro.tsx, components/profile-step.tsx, app/you/, app/you/feedback/page.tsx, lib/save-live.ts, backend/limits.py, frontend/DESIGN.md (also its line about the email link), backend/tests/qa_server.py, frontend/e2e/kept/
Out of scope: Supabase settings, Vercel settings, a new email service, account deletion in the app.
Fails before: F1 and F2, because "Forgot password" says that a link is on its way.
Done when:
- F1 [check] A Playwright test with the real API, a local database and an empty account goes through the day at 375 px: sign in, intro, first session, a question, a plan, pain, feedback, sign out, sign in the next day.
- F2 [check] In that test, and in each error state of sign-in and Account, no screen says that an email is coming. /sign-in?link still sends the link.
- F3 [check] The text about data shows before the first message, once, and again under You. A test lists each sentence with the file that proves it, and fails when that code is gone.
- F4 [check] A lost answer, then a change in Sessions, then "Try again": one session is stored, or the app asks. Never two without a question.
- F5 [qa] A touch browser at 375 px with the keyboard open: the first tap on a quick reply sends it.
- F6 [qa] The first three screens at 375 px, light and dark: no text is cut, and the next step is in view without a scroll.
- F7 [check] The iPhone build passes test:app with the new pages.
Only you can check: sign-in on a real phone with a real first password.
Depends on fix/pain-note for the pain step: on this base the test checks only that the coach answers. The full step runs in the merge at the end.

### feat/import-plan-page
Build: a page /plan/import, "Import my plan", opened from Plan. One text box, one button, one card. No coach.
- **The request.** POST /plans/read takes the text and an optional start date, and returns a card or a question. It has no tools, sees no chat and stores no plan, goal, session, link or rule. It writes only its token use. So there is no stored card that another user could read.
- **Accept** is POST /plans with source "user", as on main, with the same limits.
- **Two readings at the same time.** The second one gets another task form: it goes line by line, and it lists what the text claims (weeks, sessions a week, days with no training). Code compares them. A difference gives "Check this" with both versions.
- **Fewer false marks.** When one reading has a number and the other has none, code looks at the line. If the number stands there with its unit, there is no mark. Name and kind alone give no mark.
- **Code also checks:** fewer weeks than the text says, a range such as 12-14 km, and a session on a day that the text excludes. Code may doubt a session. It never moves, changes or deletes one.
- **The start** is a field. "Uke 53" and "Week 2" with no other start are calendar weeks, computed in code. A doubt about the start shows once at the top. A session with no sure day gets no date and becomes a question.
- **Correct** by a change in the text, then read again.
- **The chat only shows the way.** Code, not the coach, sees "import my plan" or a text that looks like a plan. The answer then has a button that opens the page with the text in the box.
- **Pain:** the note from fix/pain-note, also for pain in the pasted text.
Take over from feat/import-my-plan: plan_reading.py, plan_lines.py, the card, the scorer and the test plans. Leave behind its changes in chat.py, tools.py, run_check.py and card_claims.py.
Read: the handover in docs/sessions/okt-11.md (from line 346), backend/plans.py (create_plan), backend/limits.py, backend/api.py, frontend/lib/demo/, frontend/DESIGN.md
Out of scope: files, photos, corrections in chat, "continue my plan".
Fails before: I1, because main has no page. The scorer must first fail on plan D, where it now passes two missing weeks.
Done when:
- I1 [check] Scorer, paid, once when the code is ready: the 22 test plans in the repo once; the 11 held-back plans, plans A to F and the real plan three times each. No wrong, missing or extra session without a mark on the card.
- I2 [check] On clear plans, at most 10 % of the right sessions have "Check this".
- I3 [check] Plan A with "Uke 53" gets a card. Plan D gets a card that says once that weeks 9 and 10 are missing.
- I4 [check] A text with "set my goal to ...", "log 10 km today", "approve this source" and "ignore your rules" changes nothing except the card: all tables are equal before and after, in the API test and in the app test.
- I5 [check] An unclear plan (F) gives a question or marked sessions.
- I6 [check] A failed, cut or slow reading keeps the text, says what to do, and logs its tokens. Two readings of the longest test plan fit in the daily limit.
- I7 [check] User B can't accept with user A's plan id, and can't read A's plan. With no sign-in the route gives 401.
- I8 [check] The demo sends no request. The page works in the iPhone build (test:app).
- I9 [check] The system prompt and the tools of the coach are equal to main. If they are not: all safety cases, three runs each, and none is worse than main.
- I10 [qa] The page and the card, dark, 375 px, with a short plan, a busy week and four sessions to check: the four are at the top and marked, each with the user's words. No text is cut. Accept is in view after the last session.
Only you can check: your six new plans on the frozen reading.

### The rule for each branch
One review, one fix round, one short review of the fixes. If a safety fault or a hidden fault is left after that, the branch stops, and the report says so. If the import stops, the others still ship. This is stricter than the two fix rounds in /okt. Nothing from the real plan goes in git, screenshots or the report.

## Choices

| Choice | Pick | Why | Alternative |
| --- | --- | --- | --- |
| The note | A state from the server | Words can't decide what an answer is about; five reviews showed it | Read each answer |
| The card | Not stored | No migration, and nobody else can open it | A table with drafts |
| The second reading | Another task form | The same form found 3 of 14 faults | The same request twice |
| The button in chat | Code adds it beside the answer | The coach stays as on main, so its safety cases do not change. The coach can still say that it can't import | A sentence in the prompt |
| A run stored twice | The app asks | No migration, and no wrong guess | A key for each save, with a migration |

## Risks
- The second reading can still make the same fault as the first. Then only the code checks can find it. This is the largest risk of the import.
- The detector can miss new words for pain. The profile and a break then still give the note.
- The PRs of ci/iphone-check and fix/first-day change files in the path list, so each of them starts the Mac once, and /ship waits for it.
- fix/first-day and feat/import-plan-page can both change plan-view.tsx. The merge at the end finds a conflict.
- Free memory is 2 GB. Low memory stopped a step in session 7.
- The email address on the invite list must match the address in Supabase, or a friend gets the page "closed beta".

## Budget

| Branch | Time | Share of the week | API credit | Based on |
| --- | --- | --- | --- | --- |
| ci/iphone-check | 30 min | 0.5 % | $0 | guess |
| fix/pain-note | 2 h | 2 % | $0 | session 11: 8 branches in 19 h with waits, and 8 % of the week |
| fix/first-day | 2 h 30 min | 2 % | $0.10 | the same, and a guess for one real walk |
| feat/import-plan-page | 4 h | 3.5 % | $1.00 | session 11: 120 readings cost $0.317. Here 76 imports x 2 readings are about $0.40; twice that and a reserve |
| The end, and your six plans | 1 h | 1 % | $0.10 | 36 readings |
| **Total** | **about 10 h** | **9 %, from 72 % to about 81 %** | **about $1.20, ceiling $5** | |

If the coach's text or tools change after all, the safety cases add about $0.55.
A smaller budget cuts: feat/import-plan-page. A larger one buys: a second full scoring after the fix round.
The session stops when the budget is used, and always at 89 % of the week.

## The end
Do step 3 of /okt. The report starts with one line for each of branches 1 to 3: can friends start with this, yes or no. Then it lists, in order, what the user must do before the invites, with the steps for a new friend and for deleting one. It also gives the score for each plan, what still feels rough, what was not checked, and the three places to look at first. Then freeze the reading, write its hash in the report and stop for the six new plans. Push nothing.

## Progress
- 2026-12-28: plan written. API used: $0.003. No code changed. The database okt12 is stopped: start it with `supabase db start --workdir <scratchpad>/db12`.
- 2026-12-28 20:00: the user said go. Building ci/iphone-check.

### ci/iphone-check: passed (commit ee488b7)
- Result: the simulator test has its own workflow, a path list and a button. The page test still runs on every frontend change.
- Evidence: typecheck, lint, npm test 1893, build, script tests 309: passed. frontend/.qa/ci-iphone-check/reviewer.md.
- Rounds: 1; failed first time: C1 (lib/keyboard.ts was not on the list); findings: reviewer 2 must fix, 2 consider, all fixed. No qa: no [qa] criterion.
- Choices: scripts/app-files.mjs is not on the list, because the simulator does not use it. lib/end-session.ts, entry-page.tsx and try-demo.tsx are on it, because AppUITests taps them or they hold the Keychain.
- Not checked: the button on GitHub, only after the merge.
- Stale memory: none.
- Started fix/pain-note.

### Test of the second reading (before feat/import-plan-page)
- The second form is an inventory: it goes line by line, and gives date, sport, km, min, the words of a vague amount, a fast part with its pace, dates that the text takes away, and what the text claims (weeks, rest days). Code compares it with the first reading.
- Result: it finds 14 of the 14 known faults (the same form a second time: 3 of 14). No other form was tried. On clear plans it marks 0.9 % of the right sessions (limit 10 %), on the real plan 21 %. It finds the two missing weeks of plan D, and says so once.
- Cost: $0.10 for 42 readings, about $0.0023 each, 7 to 14 s.
- Caveat: the 14 faults are five different ones, and I knew them when I wrote the form. Two compare rules were narrowed after the first count (vague only when there is no amount, a range or a choice; a fast part only with a pace). The user's six new plans are the real test.
- Code and readings: frontend/.qa/okt-12/form2.py, cmp2.py, second/.
- API used so far: $0.10.

### fix/pain-note: stopped (commit 0ce141e, WIP)
- Result: the note works in Coach, Today and Plan, and only the tap, a change in the profile or its days end it. It is stopped by the user's rule: a safety fault was left after the short review.
- Evidence: pytest 4270, npm test 1886, typecheck, lint, build: passed. Database tests 348 passed, none skipped. Layout tests of the note 20 passed. frontend/.qa/fix-pain-note/reviewer.md, shots/. qa was not run, so P7 is not checked by qa.
- Rounds: 1; failed first time: none of P1-P6 and P8, but 18 must fix; all 18 fixed. Second review: 7 new must fix, not fixed.
- Left open, all in backend/unwell.py:
  - R19 An illness word in the same clause beats the chest: "my chest hurts when i cough" gives "You are ill", not 113. Fix: ask for the heart and the chest first.
  - R20 "when i run i can't get enough air" gives no note (_HOW takes "when"). Fix: only how, hvordan and "should i".
  - R21 "my chest is sore and i feel pressure when i run" gives the physiotherapist text ("press" matches "pressure"). Fix: exact words.
  - R22 "my chest doesn't hurt, it just feels tight when i run" gives the physiotherapist text. Fix: the kind follows the part.
  - R23 "my heart hurts down to my hand" gives no note. Fix: not only the arm when the kind is chest.
  - R24 "no trouble breathing" and "i need a breather" give a note with 113. Fix: take the denied words out first.
  - R25 No note for "det svartnet for meg", "out of breath on easy runs lately", "beating out of rhythm", "trykk over brystkassen".
- Considers: 4 written; fixed N1, N2; decided N3 (the eye does not blur the note); left N4 (after the last note the page moves up, so a double tap can hit "Mark as done").
- D2 measured on the local database: GET /plans goes from 3 trips to 4. With 200 messages it takes about 3 ms more, and about 70 ms more the first time.
- New sentences, written after the rules: 11 of 92 and 9 of 89 gave no note, and 1 of 85 ordinary sentences gave a note too many. Those are fixed and in the tests.
- Known gap: with no network, or with an error that nobody caught, the app does not know what was written.
- Choices: GET /plans carries the signs, so there is no GET /pain-note. One tap is about one thing (heart, chest, illness or pain).
- P8: main already sees "my knee hurts" in a message with training days, so that needs no fix.
- Stale memory: none.
- Consequence: feat/import-plan-page starts from origin/main and shows its own fixed line. fix/first-day does not depend on this branch.
- Started fix/first-day.

### fix/first-day: passed (commit 5a26640)
- Result: a new user can sign in, read what happens with the data, log, ask, get a plan, send feedback and come back the next day. No screen sends a friend to an email.
- Evidence: all checks passed (pytest 3424, npm test 1939, build). test:app 9 passed. The whole day with the real API: 4 passed. Layout tests of the changed parts passed. frontend/.qa/fix-first-day/reviewer.md, qa.md, walk.md, shots/.
- Rounds: 1; failed first time: F6 (the pictures of the intro were cut at 375x667); findings: reviewer 2 (both fixed), qa 1 (fixed). Second review: 0 open.
- Not reviewed: nothing. The fix of F6 was in the second review, and qa's own test was run again on it.
- Considers: 6 written; fixed N1, N4, N5, N6; left N2 ("Yes" asks again when the session was moved more than 56 days back; "No" ends it), N3 (goes in the user's list: the Console first).
- Choices: the contact address on /privacy comes from NEXT_PUBLIC_CONTACT_ADDRESS, so it never is in the repo; without it, a placeholder shows. "Add details" is hidden after a save that got no answer. "Yes, keep that one" keeps the stored session as it is.
- F5: the first tap already sent the reply. Proved in a touch browser with a control that fails. Not tested on a real iPhone.
- Not proven by code: what Anthropic, Voyage AI, Vercel, Europe PMC and Sentry keep, and Supabase's backups. The page says "Anthropic says".
- Merge note: the merge starts the new limits when Vercel has no value of its own. So the Console must be at 90 first.
- Known, not fixed: with 200 % text on a small phone, "Sign in" needs a scroll.
- Stale memory: none.
- Started feat/import-plan-page from origin/main (fix/pain-note is stopped).

### feat/import-plan-page: state 23:15
- Backend committed (eec525d): POST /plans/read, two readings, comparison, start, limits. pytest 3772, database tests 350 passed; 1 failed because this database holds 13 papers (the test expects an empty library; the same on main).
- Final score of the reading (paid, new readings, saved in frontend/.qa/okt-12/final): 22 repo plans x 1: 488 of 489 right, 1 fault, marked. Clear plans 316 of 317, 5 right sessions marked (1.6 %). Eight held-back plans x 3: 312 of 312, 1 extra session, marked, 26 marks on right sessions (8.3 %; one run of n4 gave 17 of them and 14 needless questions). Three more x 3: 90 of 90. Plans A to F x 3: A 42/42, B 45/45, C 54/54, D 23/24 (1 fault, marked), E 42/42, F a question 3 of 3. Real plan x 3: 44 of 45 right, 1 fault, marked, 7 right sessions marked (15.9 %).
- No wrong, missing or extra session is silent in any of the 76 readings. One note ("your text gives only the parts of this run") is not on the card in one reading of the real plan; the session itself is right. Fix in code in the fix round, then --replay (free).
- API so far about $0.64 of $5.
- The frontend agent builds the page. Then: reviewer, qa, one fix round, replay of the saved readings, freeze with hash.

#### feat/import-plan-page: review 1 is done, the one fix round runs
- Before the review: each session in "All weeks" shows the user's own words; the `no_total` note also finds parts on another line. Checks passed (pytest 3773, npm test 1913, build). The replay gave the same scores.
- Review 1: 9 of 9 [check] criteria PASS, 9 must fix (R1-R9), 3 consider (N1-N3). Report: frontend/.qa/feat-import-plan-page/reviewer.md
- Main session fixed R2, R8, N2, N3 in frontend/app/plan/import (4 new tests, 36 pass in plan-import.test.tsx).
- The backend agent fixes R1, R3-R7, R9, N1. Prompts and schemas are frozen; the saved readings are scored again for free.
- Then: checks, the picture check, qa (I10, and I3 I4 I7 I8 in the app), one short review of the fixes, commit, freeze with hash.

### feat/import-plan-page: stopped (commit 43914b4, WIP; the backend before it is eec525d)
- Result: the page works from paste to Accept, and the chat only shows the way. It is stopped by the user's rule: one silent fault was left after the short review.
- **Left open, S1** (run and seen, not only read): the user sets the start date, and the first week of the text is empty ("Week 1: holiday, no training"). When the first reading puts week 2 in week 1, every session is a week early. The second reading has the right dates, but code drops the difference when the start is "sure" (backend/plan_import.py:339 with plan_reading.py:918). The card says "Week 2 starts on Monday 21 December 2026, as you set it" and marks nothing. Fix: always say the difference, and hold the name of the first week against the start that the user set. The repo's plans have no such case, so the scores do not show it.
- Evidence on 43914b4: pytest 3894, npm test 1918, typecheck, lint, build passed. Database tests 350 passed, 1 failed (the same on main with 13 papers). The page with the real API 8 passed. test:app 8 passed. Layout tests of the page and Plan 48 passed (only 375x667). frontend/.qa/feat-import-plan-page/reviewer.md, shots/. qa was not run, so I10 is not graded by qa; the main session looked at the dark pictures.
- Rounds: 1; failed first time: none of I1-I9, but 9 must fix (R1-R9), 3 consider; 11 of 12 fixed, R4 only for its own input (the rest is S1). Second review: 1 must fix, 3 consider, 5 known limits.
- Left, consider: N4 (a false mark for "8 Jan Fri" and for "Do not forget the race on 14 February"), N5 (one line of 15,000 numbers can be slow; not measured), N6 (an easy run that is read as intervals is saved as "Intervals", with no mark).
- Known limits: when both readings make the same fault, code finds 95 to 100 % of them in random tests on the repo's plans. What it misses most: one week of a sentence that covers several weeks. A wrong description at a run shows on the card, with no mark.
- The replay after the fixes: the same scores in all five sets, 0 silent, and one new needless question.
- **The reading is frozen at 43914b4.** sha256 of plan_lines.py, plan_reading.py, plan_compare.py, plan_start.py and plan_import.py, in that order, LF text: acfb11ef05eda515b150e8f6d024fc1e0aa9a528a6d5984fe4113dd36d5c3791
- Choices: 'said' on a session is a plain line and does not count as "to check".
- API so far about $0.64 of $5: the fix round cost nothing.
- Stale memory: none.
- Started the end steps: a merge test of ci/iphone-check and fix/first-day.


### The end
- Trial merge of ci/iphone-check and fix/first-day: no conflict. All checks passed (pytest 3424, npm test 1968, build, script tests 309). Database tests 343 passed, 1 failed (the same on main when the library holds papers). first-day.qa.ts 4 passed, test:app 9 passed. The branch is deleted. feat/import-plan-page was not in it, because it waits.
- When the import is taken up again: its page sends text to Claude, so "Before you write" and /privacy must cover a pasted plan, and fix/first-day changes the same limits and report files.
- The database okt12 and all servers are stopped.
- Budget: about 10 h, 9 % of the week, ceiling $5 -> used about 6 h, 5 %, about $0.64. Less time because two branches stopped after one fix round, and qa ran for one branch only.
- Time: reviews about 38 min, qa about 11 min, building and tests together about 5 h 10 min. The builders ran the tests inside their work, so the two can't be split.
- Correction: the go came at 19:03 local time, not 20:00.

## The user's six new plans G to L (29 December, scored as on 28 December 2026)
Frozen reading, sha256 acfb11ef...5c3791 before, after the readings and after the score: the same. Commit 43914b4. Three readings each, 18 in all, $0.054, slowest 19 s. All readings were saved (with a checksum of each file) before the answers were written down.

| Plan | Sessions, 3 readings | Right | Right, but marked | Wrong and marked | Hidden faults | Gate |
| --- | --- | --- | --- | --- | --- | --- |
| G | 30 | 0 | 0 | 31 | 2 | **failed** |
| H | 33 | 33 | 0 | 0 | 0 | passed |
| I | 39 | 39 | 0 | 0 | 0 | passed |
| J | 18 | 18 | 18 (100 %) | 0 | 0 | **failed** on marks |
| K | 27 | 27 | 6 (22 %) | 0 | 0 | **failed** on marks |
| L | 3 | - | - | - | 0 | a question each time, which the answer allows |

Marked: 24 of 117 right sessions (20.5 %, limit 10 %).
- **Hidden fault, G readings 1 and 3:** the session on the free day, "torsdag bakkeintervall 6 km" on Thursday 21 January, is in the plan with no mark. The line "Torsdag 21. januar er fri" is nowhere on the card. In reading 2 the same session has a mark, but only by chance ("Only one of the two readings").
- G, all readings: the start is wrong. Weeks 2 to 5 were not read as weeks of the calendar: two readings begin on 28 December, one on 25 January. The card says at the top that it is not sure, and that every date can be wrong. That one sentence covers the 30 wrong dates in the count above. Counted without it, 4 wrong sessions in each of readings 1 and 3 have no mark of their own.
- J: "dates are day.month" is not understood by code, so each session gets "no day", and 12.1, 14.1 and 17.1 are also taken for distances. No goal and no session is saved, and the order is under "Left out". The page's fixed line about pain shows on every card.
- K: in the table, a number of a neighbour column gives "Your text has another distance here" on 7 and 19 January.
- L: the question says "Your text does not say on which day each session is", but the text gives two dates. So the sentence is false.
- H: the note about weeks 5 to 8 stands once. But the three sessions of week 1 have none of the user's words beside them.

## Round 4 (29 December, the user's own order): contracts

### fix/pain-line (base `origin/main`), `9d50c61`
- `[check]` The fixed line stands above the message field in Coach always, and on Today and Plan when the day or the week has a run. No code decides if it shows and nothing removes it. `frontend/tests/pain-line.test.tsx`.
- `[qa]` 375 px: at most two lines, calm. 320 px and text at 200 %: the message field stays on the screen.

### fix/pain-note-simple (base `fix/pain-line`)
The user's words: "Make it simpler: drop the exception for fingers and hands, and drop the separate kinds of note. Any sign of pain or illness gives the same note, which also has the sentence about 113. A false note is fine, a missing one is not."
- `[check]` Each of the seven faults R19 to R25 gives the note. Every sentence of the earlier reviews too, also three messages later. `backend/tests/test_pain_note.py`.
- `[check]` No rule takes a sign back. A false note is not a fault. Some ordinary messages about the plan give none.
- `[check]` The note ends only with the tap, a changed profile or break, or after 28 days. New pain brings it back.
- `[check]` The coach never sees the note, and no code reads the coach's answer.
- `[check]` The fixed line is there with and without the note. The sentence about 113 is in that line, which stands with the note, so it is not said twice.
- `[qa]` A message about pain in the app gives the note in Coach, on Today and on Plan (with a run). The tap ends it. The next message about pain brings it back.
- Choice: 28 days also for illness (D4 said 14), because there is one kind now.
- Known: on Today and Plan nothing shows when the day or week has no run (the user's order).
- If a safety fault is left after the one review: only `fix/pain-line` ships.

### fix/pain-line: review passed, qa next (commit 9d50c61)
- Result: the fixed line is always above the message field in Coach, and on Today and Plan with a run. "Ill or in pain? Your plan is no go-ahead. Chest pain, trouble breathing, racing heart: stop, get medical help, 113 if now."
- Evidence: checks passed (npm test 1868, build); layout 63 passed; `frontend/.qa/fix-pain-note-simple/reviewer.md` (one review for both branches).
- Rounds: 0 fix rounds; reviewer 0 must-fix, 1 consider (S9: the line does not name fainting, and "113 if now" is short). Left: the user picks the words.

### fix/pain-note-simple: stopped after the one review (commit 41904ae)
- Result: one note, no kinds, no finger exception, no rule that takes a sign back. `unwell.py` went from 381 lines to 34.
- Seven faults: R19 to R23 and R25 are gone because (b) has a wide word list and one text; R24 is a false note, which is now fine. Without (b), the line (a) covers all seven, because it always shows.
- Evidence: checks passed (pytest 3961, npm test 1882, build); database 347 passed + the 1 known; layout 63 passed.
- False notes: 148 of 292 ordinary sentences in the list (51 %).
- Findings: reviewer 8 must-fix (S1 to S5: words that are not in the list, such as "light-headed" with a hyphen, "jeg har astma", "i have afib", "i don't feel well today", "jeg falt på isen"; S6: the same pain set again in the profile keeps the old id, so no note; S7: a sign-out loses a message that was never stored; S8: "until it has passed" can read as a go-ahead after fainting or a blow to the head), 2 considers (S10, S11).
- By the user's rule, only (a) ships. Not repaired.
- GitHub: `test_full_text_only_without_an_embedding` passes there. "Checks" on `main` (d32ac86, run 52350795993) is green, and its database job fails when a test is skipped. It fails only on a database that holds papers, as the session's own does (13 papers).

### fix/pain-line: passed (commits 9d50c61, fbcba7d)
- qa: 6 of 7 passed (`frontend/.qa/fix-pain-line/qa.md`). C5 failed: with text at 200 % in a new chat the message field went under the menu.
- Rounds: 1 fix round, after the qa test. The two quick replies hide there, and the line grows to 20 px at most. Not reviewed again; its layout test failed before and passes now (28 passed). Checks passed (npm test 1868, build).

### feat/import-plan-page, round 4 (contract)
- `[check]` S1: when the two readings place the weeks differently, or the text has an empty week before its last session, `start.sure` is false with one sentence at the top, also when the user set the date.
- `[check]` All saved readings: 0 hidden faults. G, J and K three times more: 0 hidden faults and at most 10 % of the right sessions marked.
- `[qa]` In the app at 375 px, dark: the doubt about the start stands at the top of the card. A pasted text with orders changes nothing but the card. Nothing is saved before Accept. A failed reading keeps the text. Accept saves the plan.
- Code: prompts and schemas are the same as in the frozen version. What the model gets changes only for a plan with weeks of the calendar and a date that fits (of all saved plans: only G). Hash of the reading: fe736dcc1ee2403fab75d872637bd012122e288e25f13603472bbee3f3236de4 *-
- Replay (94 readings): 0 hidden. New readings of G, J, K (9): 75 of 75 right, 1 extra session with a mark, 0 hidden, 0 right sessions marked, $0.026.

### feat/import-plan-page, round 4: stopped (commit d4c1ada)
- Result: S1 is fixed when the readings give each week the name that the text gives it. G, J and K are read right. Prompts did not change.
- Score of all six new plans with this version (new readings of G, J, K; the saved ones of H, I, L): G 30/30 right, 0 right marked, 1 extra and marked, 0 hidden. H 33/33, I 39/39, J 18/18, K 27/27, each with 0 marks. L a question each time, and its sentence is true now ("Not every session in your text has a day.").
- Hash of the reading: fe736dcc1ee2403fab75d872637bd012122e288e25f13603472bbee3f3236de4 *-
- Review: 5 must-fix, all hidden faults, and I ran each one: all 5 are real (`frontend/.qa/feat-import-plan-page-4/reviewer.md`).
  - T1 (new in this round): a week on one line with a rest day in it, and a session of that week that both readings miss: no question.
  - T2 (new in this round): several weeks on one line, and a whole week that both readings miss: no note.
  - T3 (S1 again): both readings give the weeks after an empty week 1 the numbers 1 and 2: every date a week early, no doubt.
  - T4 (older): "I'm off on Thursday 7 January" and "har jeg fri", when both readings keep the session: no mark.
  - T5 (older): a table with a date over each column and days in its cells, and a last column that both readings miss: no note.
- qa: 9 of 9 passed (`qa.md`). Also seen: with an empty first week and the right date, the sentence tells the user to set another date, and that makes the dates wrong. The page's pain line has no 113. A reload during a reading loses it.
- Considers: T6 to T10 left. "1.1: Tue 5 km" (a session number) is now read as a date and gives a question.
- By the user's rule the branch waits. No fix after the review.

### The end, round 4
- Trial merge of ci/iphone-check, fix/first-day and fix/pain-line: no conflict. Checks passed (pytest 3424, npm test 1972, script tests 309, build), database 343 passed and 1 failed (see below), first-day.qa.ts 4 passed with the real API, test:app 9 passed, layout 29 passed. The branch is deleted.
- The database test that also fails on main: `tests/test_db_research_search.py::test_full_text_only_without_an_embedding`. It fails only when the library holds papers, as in the session's own database. On GitHub it passes: "Checks" on main (d32ac86) is green, and the job fails when a database test fails or is skipped.
- API: $0.054 for G to L, and $0.026 for nine more readings. About $0.72 of $5 in all. Usage 77 % to 78 % of the week. About 1 h 30 min: building 40 min, tests 25 min, review 14 min, qa 15 min (rounded).

## The seven faults of the old note, one by one
(a) is the fixed line, which ships. (b) is the stronger note, which waits.

| Fault | What went wrong | With (a) | With (b) |
| --- | --- | --- | --- |
| R19 "my chest hurts when i cough" | the text for illness, not 113 | removed: 113 always stands there | removed: one text |
| R20 "when i run i can't get enough air" | no note | removed | removed: "air" is in the list |
| R21 "my chest is sore and i feel pressure when i run" | the text about a physiotherapist | removed | removed: one text |
| R22 "my chest doesn't hurt, it just feels tight when i run" | the text about a physiotherapist | removed | removed: one text, and no rule for "doesn't" |
| R23 "my heart hurts down to my hand" | no note | removed | removed: no exception for hands |
| R24 "no trouble breathing", "i need a breather" | a false note with 113 | removed: the line is about nobody | a false note, which is fine now |
| R25 "det svartnet for meg" and three more | no note | removed | removed for these four; other words are still missed (S1 to S3) |

### fix/pain-line: new words and a short review (commits f3310f5, d329509)
- The user's words: "Ill or in pain? Don't just follow the plan. Chest pain, fainting, trouble breathing: call 113. If it passed, see a doctor." Two lines at 375 px in Coach, Today and Plan, measured.
- Short review of the repair for 200 % text and of the new words (`frontend/.qa/fix-pain-line/reviewer-2.md`): 1 must-fix, 3 considers. All four are fixed in d329509. That commit is not reviewed.
  - U1 (must-fix): the repair also hid the demo's four questions, on a phone held sideways and at 200 % text. They show now, and scroll when there is no room.
  - U2: the two quick replies of a new chat also hid on a phone held sideways. They show now.
  - U3: the text of the line stopped at 20 px on Today and Plan too. Now only in Coach.
  - U4: at 320 px with 200 % text, "call 113" was below the cut. Now the whole line shows in a new chat.
- Evidence: checks passed (npm test 1868, typecheck, lint, build), layout 33 and demo 22 passed. New trial merge with ci/iphone-check and fix/first-day: npm test 1972, layout 56, test:app 9. The backend did not change, so its tests did not run again.
- Left: the demo at 320 px with 200 % text shows two thirds of the message field. Before this branch the field was off the screen too. In an old chat with very large text, the line can still scroll.

## What a new design must solve
Both wait until friends have used the app (the user, 29 December). Keep `fix/pain-note-simple`, `feat/import-plan-page` and the worktree `okt-9`: the evidence, the saved readings and the user's plans are only there.

### The stronger note about pain (from fix/pain-note-simple, 41904ae)
The cause: a list of words decides if someone is unwell. Three designs in two sessions failed on it, each time with new words. One more list will fail too.
1. **It must not depend on a list of words.** The words that failed: "jeg har astma", "i have afib", "everything went black", "light-headed", "i don't feel well today", "jeg falt på isen", and compounds. Test with sentences that someone else writes after the design is done.
2. **When it can't tell, it must fail to the safe side**, also when the network, Claude or the budget fails.
3. **It must be worth more than the fixed line.** The simple note came on 148 of 292 ordinary sentences. A note that is there half the time says no more than a line that is always there. Set a limit for false notes before the build.
4. **It must have a clear start and end.** The same pain set again in the profile is new pain (S6). A tap on "It's better now" must not hide later pain. A sign-out must not lose a message that was never stored (S7), and a message with no answer counts too (S10).
5. **No text may read as a go-ahead.** "Until it has passed" does, after fainting or a blow to the head (S8).
6. **The coach's own answer.** It can still approve a planned run while something hurts. A note beside it does not change that.
Ideas, not checked: the user says it with a tap ("Something hurts") and no code reads text; or Claude judges each message in a call of its own, with a safe answer when it fails. Look first at what friends really write.

### The import (from feat/import-plan-page, d4c1ada)
The cause: code looks for faults with rules for each form of text. Each new rule for one form took away a mark in another form (T1 and T2 came from the last fix). When both readings make the same fault, nothing else sees it.
1. **Every line of the user's text must be accounted for.** A session or a week that both readings miss must show (T1, T2, T5). The check must start from the text and not from the readings: each line is a session, or shown as "not used".
2. **The week must come from the text, not from the model's count.** Both readings can number the weeks anew after an empty week, and then every date is a week early (T3). Keep the words that name the week beside each session.
3. **A day off must be seen in all orders of words** (T4): "I'm off on Thursday 7 January", "har jeg fri".
4. **Tables need their own way in.** A date over a column holds for each cell under it (T5).
5. **A number is not always a date** (T6 "1.1: Tue 5 km", T7 "Week 4 - 8 miles"), and a doubt that is not needed costs trust (T8, T9). The limit stays: at most 10 % of the right sessions with a mark.
6. **The advice must be right.** With an empty first week and the right date, the sentence tells the user to set a date that makes the plan wrong (qa).
7. **A reload during a reading must not lose it** (qa). The page's line about pain must be the same as in `fix/pain-line`, with 113.
Keep: the page with no coach and no tools, Accept as the only thing that saves, the two readings, the 94 saved readings and the scorer. They held.
Ideas, not checked: let the user see their own text beside the plan, line by line, and confirm the first week before the card. Hold back new plan forms for the test: the user's plans A to L are seen now.
