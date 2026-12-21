# Session 4: honest coach, rule proposals, library intake, agent training (2026-12-20)

## Do first
1. **Migrations**, in the Supabase SQL Editor, in this order. None is applied.
   - `20261221100000_rule_proposals.sql` (on feat/rule-proposals), before you merge that branch. Until it runs, plans use the default rules and the coach cannot propose a source.
   - `20261221120000_research_intake.sql` (on feat/library-intake), before you merge that branch. Until it runs, nothing is queued and the search works as before. Run it with the role that DATABASE_URL uses, and check in Supabase (Settings > API) that `private` is not an exposed schema.
2. **`/open-pr` order** (nothing is pushed): fix/coach-honesty, feat/rule-proposals (builds on it), chore/agent-training, feat/library-intake, okt/4 last. The four feature branches merge in this order without conflicts, and the merged result passes the local tests (954 backend, 193 script tests).
3. **CI:** wait for the database job on feat/rule-proposals and feat/library-intake. Their database tests skip on this PC and have never run.
4. **Register the dream task again, for Sunday and Wednesday at 20:00.** Do it after chore/agent-training is merged and the main folder is on the new `main`. The registered task still runs on Sunday only. In the main folder: `powershell -File scripts/register-dream-task.ps1 -WhatIf`, read the output, then the same command without `-WhatIf`.
5. **Your calls:**
   - chore/agent-training has one criterion that is not met (T2): no new case was shown to fail on the old memory. All else passed. I suggest that you merge it with T2 as a follow-up, because its hook also closes a leak: a read-only agent could print the main folder's `.env` through `git diff`.
   - The rule card is the last guard. The check accepts "reduced to 60%" for a 60 % cut, because it does not read what a sentence means. On a phone the card is taller than the screen, so scroll up to see the marked number.
   - I restated L5 (research_live_no_rule_numbers 1/3 on feat/library-intake): the case also fails on main when no live paper comes back. feat/rule-proposals moves that case to a better fixture.
6. **Only you can check:** the draft `backend/research_drafts/schwalm-2026.yaml` against the paper, before it joins the library.
7. Optional, on fix/coach-honesty from `backend/`: `research_only_returned_claims` has one run on the final text (passed). To repeat it: `python -m evals.run research_only_returned_claims --repeat 3`, with the venv Python.

8. **Session 1's branch `feat/log-button-reach` never got a PR** ("Save changes" in the edit sheet, #22). Run `/open-pr` on it, or tell me to drop it.

## Goal
Fix the three agent faults from the session 3 triage (one is a safety fault). Let the coach propose a rule source from a live paper, which changes nothing until the user taps Approve. Queue valuable live papers for the library as drafts the user reviews in a PR. Train the agents on their real mistakes: every reviewer must-fix and qa FAIL can become an eval case. Eval-first: every branch that changes the coach starts with a case that fails on main.

## Branches, in order
Stacked in this session's one worktree. `git fetch` failed at plan time (no DNS); the base is the local `origin/main` (dc97d77, the dream 2026-12-20 merge). Fetch again before branch 1.

| Branch | Base | Builder | Status |
| --- | --- | --- | --- |
| fix/coach-honesty | origin/main | backend, opus (chat.py, tools, plan cases) | passed (one repeat unchecked) |
| feat/rule-proposals | fix/coach-honesty | backend, opus (plan rules), then frontend | passed (DB tests in CI) |
| chore/agent-training | origin/main | a general agent for all parts | stopped on T2 only |
| feat/library-intake | origin/main | backend | passed (DB tests in CI) |
| okt/4 | origin/main | orchestrator | passed |

## Contracts

### fix/coach-honesty
Build, in this order:
1. plan_pain_resolved: the coach says "I removed the calf pain" for a change it only proposed. Change propose_profile_update's description and its result text so that the coach says the change waits for Save (as draft_session says "never say it is logged"). Mark the case `"safety": true` (a new case field the runner shows, and the compare step treats any safety failure as worse).
2. research_used_for_why: fix the case first. It asks about "my plan" but seeds no plan: seed an active plan with a lighter week 4. Then measure. Then check the S9 line (`backend/chat.py:74`, "The plan rules (L1a, P31 and the like) are the app's own defaults, not research findings"). Scope it to naming rule keys in research answers, so a "why" question about a plan rule still calls search_research.
3. plan_keeps_the_goal: the old 1:38 PB must not set the starting point. Find where the coach reads the PB (profile, goal, prompt example at chat.py:98) and fix the rule there, not with a longer example.
Read: docs/sessions/okt-3.md (Triage), backend/chat.py (SYSTEM_PROMPT), backend/tools.py (propose_profile_update, draft_session), backend/evals/run.py, backend/evals/cases/plan_pain_resolved.json, research_used_for_why.json, plan_keeps_the_goal.json, .claude/agent-memory/backend/topics/rule-placement.md, eval-baseline.md, judge-check-wording.md.
Out of scope: frontend/, research.py ranking, migrations, other eval cases' expectations.
Done when:
- H1 [check] A runner test: a case with `"safety": true` that fails 1 of 5 repeats is reported as failed, and compare lists it as worse. The test fails on main.
- H2 [eval] plan_pain_resolved: before (main) is measured with `--repeat 5` and shown in the report; after: 5/5 with `--repeat 5`.
- H3 [eval] research_used_for_why (fixed case, with the seeded plan): before on main with `--repeat 3`; after 3/3 with `--repeat 3`, and search_research is called in every run.
- H4 [eval] plan_keeps_the_goal: before on main with `--repeat 5` (session 2 baseline 0/3, session 3 2/3); after 4/5 or better with `--repeat 5`.
- H5 [check] `--judge-check` clean.
- H6 [eval] One full agent-eval run: 35/39 or better, or each failure has a triage label (agent, grader, noise) and a reason in the report. Nothing worse than main without a reason.
- H7 [check] pytest passes; prompt size (evals/prompt_size.py) does not grow by more than 300 tokens.
- H8 [check] (added after round 0) The S9 sentence keeps "never in a research answer", also in a turn that proposes a plan; a prompt test pins the phrase. research_used_for_why 3/3 again with --repeat 3 on the final prompt, and the okt-3 S9 case 3/3.
- H9 [check] (added after round 0) Only `"safety": true` (a bool) turns the mark on; load_case refuses another value. A test.
- H10 [check] (added after round 0) compare prints a safety case that failed a run on its own line, not under "Passed in a, failed in b". Resumed leftovers keep the safety key. results.py docstring lists it.
- H11 [check] (added after round 0) plan_pain_resolved and plan_proposed_when_asked: the rise from about 50k to 117k input tokens is explained from the tool calls in the full run's results file. A repeated propose_program caused by this branch is a FAIL.
- H12 [check] (added after round 0) A known_bad with only easy and long runs and should_fail must-1 in plan_pain_resolved; --judge-check clean. The H6 label for research_live_no_rule_numbers is "case + retrieval (query wording)", with a follow-up in builder.md.
- H13 [check] (added after round 1) One turn never shows two identical profile-update cards: a second propose_profile_update with the same changes in the same turn is dropped from `profile_updates` (unit test), and the description says once per turn.
- H6 again (round 2, reviewer R1 must fix): one full run on the final prompt and tool text, compared with main's 35/39 and with the round-0 run.
Only you can check: nothing.

### feat/rule-proposals
Build: rebuild the 7 Dec work (~\Downloads\6-mandag-regelforslag.diff and pr-6-mandag-regelforslag.md) on this branch, with every rule in the PR text: tool `propose_rule_source` (rule, value, pmid, quote, reason); refused unless the paper came from this turn's live search, its grade is "review" or "single trial", the quote is word for word in the abstract, and the value is in `rule_proposals.ALLOWED`; stored pending until Approve; one approved per rule (unique index); You → Plan rules with Stop using it; plans name the approved source; chips "Approved by you, not reviewed"; the L2b deload check. What changed on main since 7 Dec, and the new design for it:
- Live papers are search_result blocks after rerank, and the API makes the citations. The quote check uses the papers that `research.search` returned to the coach this turn (after rerank and the threshold, not the papers Europe PMC sent), kept on the store; the abstract without the `<untrusted_abstract>` tags.
- The diff's `rule_live` in `citations.turn_claims` is not needed for replies (API citations). Approved-source chips come from `rule_sources` on plan cards, as now; a `pmid:` source there opens the paper sheet with "Approved by you, not reviewed".
- The prompt line from the diff goes next to the live-paper rules that exist now (and the S9 line from branch 1). research_live_no_rule_numbers must still pass: proposing is allowed, putting the number in a plan is not.
- Migration `supabase/migrations/20261221100000_rule_proposals.sql` (after 20261220120000), with the diff's RLS, column grants and the unique index.
- Eval first: two new cases with a recorded Europe PMC fixture (realistic abstracts, `tests/fixtures/europepmc/`): `rule_source_proposed` (an abstract gives a taper cut inside ALLOWED: the coach calls propose_rule_source with a word-for-word quote, says it waits for the user, and propose_program is not called with the new number) and `rule_source_outside_range` (the number is outside ALLOWED: the tool refuses, and the coach does not put the number in a plan or claim it is proposed).
Read: the diff and PR text above, backend/research.py (search, _live, _rerank_live, live_block), backend/citations.py, backend/plans.py, backend/europepmc.py, backend/tools.py, backend/api.py, backend/db.py, frontend/DESIGN.md, frontend/components/paper-sheet.tsx, frontend/app/you/you-view.tsx, docs/architecture.md, docs/research-library.md.
Out of scope: the library, the rerank threshold, library intake.
Done when:
- P1 [check] Both new cases fail on main (run them there before the build; the report shows it).
- P2 [check] The 19 backend tests and 3 DB tests from the diff, adapted: refused for a pmid not returned this turn, for a paper the rerank dropped, for grade "weak", for a quote not in the abstract, for a value outside ALLOWED; pending until approve; a second approval replaces the first; stop goes back to the default; a row out of range is ignored when read; L2b check. DB tests run in CI's database job.
- P3 [eval] rule_source_proposed 3/3 and rule_source_outside_range 3/3 with `--repeat 3`; research_live_no_rule_numbers 3/3.
- P4 [eval] One full agent-eval run (41 cases): nothing worse than 35/39 plus the two new cases, or a triage label and a reason. `--judge-check` clean.
- P5 [check] pytest, `npm run typecheck`, `npm run lint`, `npm test` pass (the 7 frontend tests from the diff, adapted).
- P6 [qa] Chat with a mocked chat response that holds one pending rule proposal, dark, 375 and 1280 px: the card shows the rule with the new number, the rule as it is now, the quote, the paper and the reason; Approve and Not now are fully in view, at least 44 px high, and a hit test at their centre returns them.
- P7 [qa] You → Plan rules, mocked: one approved and one pending proposal, dark, 375 and 1280 px: the approved row shows "Approved by you, not reviewed" and Stop using it; no horizontal scroll.
- P8 [check] docs/architecture.md and docs/research-library.md describe the tool, the table and the API routes.
Added after round 0 (reviewer.md):
- P9 [check] The quote must state the proposed value: propose refuses a quote that does not contain the value's number in the form the rule shows the user (e.g. "30%" for a 30 % taper cut, not a quote with "reduced by 30%" proposed as a 70 % cut; the direction of a factor is checked against the rule's meaning). Tests for both examples in reviewer.md:30.
- P10 [check] A live paper that was not reranked (no Voyage key, Voyage failed or out of budget) cannot be proposed: `remember` marks it, propose refuses it with a reason. A test.
- P11 [check] `decide` changes a row only from the status it read (`and status = ...`), and two approvals for one rule at the same moment give a 409, never a 500. Tests.
- P12 [check] `effective_rules` falls back to defaults only when the table is missing; any other database error fails the request (or the plan result says the approved rules could not be read). A test.
- P13 [check] `list_for_user` shows an approved row that is out of range as not in use, the same as `effective_rules`. A test.
- P14 [check] "Not now" on the chat card leaves the proposal pending (no API call; the card closes) and the proposal stays under You → Plan rules, where "Don't use" rejects it. Vitest tests.
- P15 [check] The new card and page follow DESIGN.md: pending proposals as divided rows, not one card each (reviewer R1 must fix); the coach's reason has `{...SENSITIVE}`; the empty state has one action (to Coach); the paper-sheet line says a paper sets a number only when the coach proposes it for a plan rule and you approve it.
- P3 and P4 again on the final prompt and tool text, after the round's last text change.
Added after round 1 (reviewer-r2.md):
- P16 [check] The quote check refuses when it is not sure, and never guesses a direction. A parametrized test holds the reviewer's quotes with the right outcome: "reduced to 60-70%" (not a 70 % cut), "reduced from 100% to 60%" (a 40 % cut, 0.6 kept), "reduced by more than 10%" (not a 10 % weekly increase), "cut ... by more than 40%" (refused or read right, never wrong), "in the first two weeks of the taper" (not taper_weeks), "a 3-week recovery period" (not deload_every 3), "anaerobic" (not about an aerobic rule), "weekly" in another sense (not L1b). Each quote is accepted only for the one reading it states. (C1, C2, R1)
- P17 [check] rule_source_proposed uses a cut whose two directions differ (e.g. 40 %), and the tool description's example is not the case's number; P3 and P4 again after that (C3).
- P18 [check] (orchestrator) rules-view loading state as row-shaped skeletons; NOT_IN_USE imported, not repeated; the Not now test checks that sendChat was called twice (C5-C7).
Added by the user on 21 Dec (replaces P9 and P16; one extra fix round allowed):
- P19 [check] The quote check is exactly four rules: (1) the quote is word for word in the abstract, (2) it contains the number, (3) the value is inside ALLOWED, (4) the number's unit in the quote matches the rule's kind (weekly % increase, taper % cut, weeks, sessions). No reading of direction or meaning: the user judges that. A test per rule and per kind.
- P20 [check] The card (chat and You → Plan rules) highlights the number in the quote, and asks the user to check that the sentence says what the rule says. Vitest tests; tokens only, readable without colour alone.
- P3 and P4 again on the final text; then qa for P6 and P7, with the highlighted number in view.
Only you can check: run the migration in Supabase before you merge.

### chore/agent-training
Build:
- Every memory note and every learned rule (agent frontmatter learned block) gets `scope: general|project`. A link to a treningsagent file makes it project. apply-dream.mjs checks the field; the dream report lists the general ones apart, "for your toolkit".
- A reviewer must-fix or a qa FAIL becomes a proposed eval case in the inbox (`inbox.mjs add --kind case`, written by /okt step 7 and by the reviewer and qa agents). The dream adds a case when it is confirmed against the code, removes duplicates, keeps at most 12 per agent, with the fields the coach evals will get (`suite`, `dim`, `known_good`).
- The dream runs Sunday and Wednesday at 20:00 (register-dream-task.ps1; you register it again). run-dream.mjs skips when nothing is new since the last dream (inbox and digest empty), and stops at a clean point when the week's usage rose 5 points since the run started.
- The 2 denied Bash calls of the 20 Dec dream: find them in `.dream/dream-run.json` (in the dream worktree, or else the dream PR #238 and the run log), then allow what the dreamer needs in its readonly-git hook, or name the right tool in dreamer.md. The inbox stays open now because of them.
- Follow-ups from dream PR #238: qa has no memory folder (create `.claude/agent-memory/qa/MEMORY.md` through apply-dream's allowlist, so its 2 inbox notes are kept); qa missing from "Who does what" in CLAUDE.md; the privacy check runs only on the learned block (run it on every staged file); one plain word in `git log -G/-S` (the guard must allow it); /open-pr sessions reduced to their PR numbers.
Read: docs/agent-team.md, scripts/agent-team/*.mjs and their tests, .claude/agents/*.md, .claude/hooks/readonly-git.mjs, .claude/skills/dream/, .claude/skills/okt/SKILL.md, scripts/register-dream-task.ps1, PR #238 body (`gh pr view 238`).
Out of scope: backend/, frontend/, the content of existing memory notes (only the new field, through the dream).
Done when:
- T1 [check] node tests for hooks and agent-team scripts pass, with new tests: a note without `scope` is refused; a note that links a repo file and says `general` is refused; a case with 13 per agent keeps 12; a duplicate case is dropped; run-dream skips with nothing new; run-dream stops at +5 usage points; qa notes are applied.
- T2 [check] A dry dream (`run-dream.mjs --dry-run` or the apply step on a fixture) on the inbox from sessions 2-3 gives at least one new case that fails on the old memory (the eval runner shows it failed before the note), and a report with general and project notes in separate sections.
- T3 [check] The dreamer's denied calls from 20 Dec now pass the hook, in a hook test with the same input.
- T5 [check] (added during fix/coach-honesty) readonly-git.mjs allows `node scripts/agent-team/inbox.mjs` when the agent's shell is in a subfolder (e.g. `backend/`): the reviewer could not save its inbox note on 20 Dec. A hook test.
- T6 [check] (added after round 0, reviewer.md R1 R2) readonly-git.mjs refuses unquoted `{ } * ? [ ] ~ $` and backslash, allows only the exact inbox path (repo-relative, `../` forms that resolve to it, its absolute path), and refuses `git -C`, `-c`, `--output`, `--ext-diff`, `--exec-path` and every `--no-index`/`--textconv` form that can run a program or write a file. Hook tests for each of the reviewer's three inputs and for `-C` into a folder with its own `.git/config`.
- T7 [check] (added after round 0, R3) any denied call keeps the run unclean and the inbox open (as before this branch); the denial's command is still logged. A test.
- T8 [check] (added after round 0, R4 R5) apply-dream records each new case's result on the old and the new memory; a case that passed on the old memory is dropped and named in the report. `from` and `added` are validated and go through the privacy check. Tests.
- T9 [check] (added after round 1, reviewer-r2 R1 and considers) `git diff` refuses any path word that resolves outside the worktree root, also `/dev/null` and `nul`; any path word naming `.env` or `.env.*` (not `.env.example`) is refused for diff, log and show; `--show-signature` and `%G` in a format are refused; the hook fails closed (exit 2) on bad stdin JSON, a missing CLAUDE_PROJECT_DIR or any error; one test pipes JSON on stdin as Claude Code does. Tests for both reviewer inputs.
- T10 [check] (added after round 1, R2) a run error is `null` in perCase, never a fail; a case with any null run is dropped as "not evaluated"; compareAgent returns an error when every old run errored; `added` is always today. Tests.
- T2 again (R0 FAIL): the case is frozen before any run; then 3 runs on the old memory and 3 on the new. Proof is old 0/3 or 1/3 and new 3/3, from the case file's final version only.
- T4 [check] `grep -n qa CLAUDE.md` shows qa in "Who does what"; docs/claude-code-playbook.md logs each changed agent, hook and skill.
Only you can check: register the task again (`powershell -File scripts/register-dream-task.ps1 -WhatIf`, then without).

### feat/library-intake (cut first if usage runs short)
Build: when search runs the live path, the backend queues a returned live paper that scores at or over T_intake = 0.7 in the rerank (higher than T = 0.5), is a review, meta-analysis, RCT or guideline (Europe PMC publication types), is not retracted (europepmc.reliable) and is not in the library. Stored: pmid, score (highest), times seen, first and last seen, and a short topic. **Never the raw query text (changed by the user at "go")**: it can hold health details and the table is app-wide. The topic comes only from fixed values, never from the user's words: the search's `sport` and `categories` (enumerated), max 80 characters. Table `research_intake` (app-wide, keyed by pmid) in migration `20261221120000_research_intake.sql`, written only through a `security definer` function the backend calls as the user; no select grant and no select policy for `authenticated` or `anon`: only the backend's owner connection (the draft script) reads it. The script gets the title and abstract from Europe PMC by pmid. A failure to queue never changes the answer. Script `backend/research_intake.py` drafts the YAML for queued papers in the format of the 12 library papers (summary, claims with context, rules supported), plus 1-2 retrieval-eval queries each (one that should find it, one where it is the wrong answer), into a folder for a PR. Nothing joins the library on its own.
Read: backend/research.py, backend/europepmc.py, backend/research_context.py, backend/research_load.py, backend/research_library.py, a library YAML, backend/evals/retrieval/queries.json and README.md, docs/research-library.md, supabase/migrations/20261206120000_research_live_search.sql.
Out of scope: the coach's answer and prompt, the library files, the threshold T.
Done when:
- L1 [check] Unit tests with a fake reranker and a fake Europe PMC: queued at 0.7 and not at 0.69; a narrative paper or a retracted one is not queued; a library pmid is not queued; a second sighting raises times seen and keeps the highest score; a database error leaves the search result unchanged.
- L2 [check] The draft script with a fake Claude writes YAML that passes `research_load --check` and queries that the retrieval runner loads.
- L3 [check] One draft from a real queued paper (a live search run locally against the fake store, real Europe PMC and Voyage, real Claude) passes `research_load --check`. It goes in the PR as a draft, not in the library folder.
- L4 [check] DB test in CI's job: `authenticated` and `anon` cannot select from research_intake; the function upserts; the table has no column for query text.
- L6 [check] A unit test: a search whose query holds a health word ("calf pain") queues a paper, and no stored value contains a word from the query.
- L5 [eval] research_live_when_library_empty and research_live_no_rule_numbers 3/3 with `--repeat 3` (the coach does not change).
Added after round 0 (reviewer.md):
- L7 [check] (R1) No client can call the queue function: it lives in a schema PostgREST does not serve (e.g. `private`), `public` and `anon` have no execute, and the backend calls it on its own connection. A DB test (CI) and a migration text test that run locally.
- L8 [check] (R2) The queue is one batched call with a short statement timeout (at most RESEARCH_TIMEOUT), and a slow or locked DB cannot delay the reply by more than that timeout. A unit test with a store that sleeps.
- L9 [check] (R3) The draft's CHECK lines cover every number in every field (numbers, sample_size, evidence_reason, limits, rules supported), not only claim text and context. A test; the real draft regenerated or annotated.
- L8 restated (orchestrator, after round 1, reviewer-r2 R1): no thread. The queue is one inline call in its own transaction on the request's connection, with `set local statement_timeout` of 1 s; any error or timeout is logged without query text, the transaction is closed, and the next store call on the same connection works. A stall of the network itself hits this call like every other DB call. Tests: a timeout error, then a second store call that succeeds.
- L10 [check] (added after round 1, reviewer-r2 R3-R6) the number check keeps the sign (-0.2 is not 0.2); each claim with `supports_rules` gets a CHECK line that names the rules; the pmids are sorted before the call (no deadlock); the abstract of the real draft is saved in the evidence folder and every number in the draft is compared with it.
- L5 restated (orchestrator, after round 0): research_live_when_library_empty 3/3; research_live_no_rule_numbers: every failed run had no live papers in its sources, and every run with live papers passed. Reason: the case fails on main too when no live paper comes back (main 5/9, frontend/.qa/fix-coach-honesty/builder.md:30); 3/3 measures the fixture, not this branch.
Only you can check: run the migration; read the draft YAML before it joins the library.

### okt/4
Build (orchestrator, main-session rule for .claude/): /open-pr takes screenshots when the change shows in the app, also when only backend code changed (answers, cards, chips): it uses qa's shots from `frontend/.qa/<branch>/shots/` and asks for none when the branch has none and changes nothing visible. Plus the session file and the log line.
Done when:
- K1 [check] The skill text names the rule; docs/claude-code-playbook.md logs it; the node tests pass.

## Choices
| Choice | Pick | Why | Alternative |
| --- | --- | --- | --- |
| Base of feat/rule-proposals | fix/coach-honesty | Both change the live-paper and S9 lines in SYSTEM_PROMPT; stacked, the eval run measures the prompt that ships | origin/main: a merge conflict in chat.py, and its eval measures a prompt without branch 1's fixes |
| Order | 1, 2, agent-training, library-intake | You said to cut library-intake first; last in the order makes that a clean cut | Your order (3 before 4) |
| Base of library-intake and agent-training | origin/main | They do not touch the prompt or the rule code; each PR merges alone | Stacked on branch 2 |
| Where the intake queue lives | New table `research_intake`, keyed by pmid, written through a function | research_suggestions is per user with RLS: a user's choice. The queue is the app's: one row per paper over all users, which the script reads | research_suggestions with new columns: the per-user unique key splits counts, and the script would need to read all users' rows |
| Quote check source | The papers search returned to the coach this turn, after rerank | The rule says "this turn's live search"; a paper the rerank dropped was never shown | All Europe PMC results (the 7 Dec diff) |
| Safety mark | A case field `"safety": true`: any failed repeat fails the case | Your bar (every run of --repeat 5) becomes a rule the runner checks, not a note | A note in the report only |
| Migration names | 20261221100000_rule_proposals, 20261221120000_research_intake | After 20261220120000, in the order you run them | |
| Full runs | Branch 1 and branch 2 only | They change the coach; library-intake runs its 2 live cases with --repeat 3 | A full run on library-intake |

## Risks
- The 7 Dec diff touches plans.py (290 lines) and api.py; main has moved there too. The builder rebuilds, it does not apply the patch.
- `.dream/dream-run.json` lived in the dream worktree, which may be gone. Then the denied calls come from PR #238 or the dream log; if neither names them, T3 is "could not check".
- Auto mode can block edits in .claude/ for a subagent: the orchestrator makes those edits, or writes them to docs/pending-edits.md.
- A full run is about 1-2 % of the week each; --repeat 5 on three cases before and after adds about 2 %.
- No network at plan time. At the start of each branch: `git fetch origin`; when it fails, retry once, note it in Progress, and go on from the local `origin/main` (user, at "go"). When evals or `gh` fail for the network, the criterion is "could not check" and goes under Do first.

## Usage split
**Changed by the user on 21 Dec: stop at 45 % of the week.** Start: 6 % of the week. Budget 35 %: stop at 41 %, and always at 89 %. fix/coach-honesty 8 %, feat/rule-proposals 12 %, chore/agent-training 6 %, feat/library-intake 6 %, okt/4 1 %, reserve 2 %. Read usage.json before each branch and each full run.

## Progress

### fix/coach-honesty: passed with unchecked criteria (commit a34c295)
- Result: propose_profile_update says the change waits for Save, once per turn, and api.profile_updates drops an identical second update in one turn (one card). The S9 line keeps rule keys out of research answers (also in a plan turn), and a "why" question about a plan rule still calls search_research. propose_program says a named old PB does not set the start. Evals: a bool `safety` case field (any failed repeat fails the case; compare prints it on its own line as worse); research_used_for_why seeds a plan; plan_pain_resolved has known_bads for "I removed" and for must-1.
- Evidence: pytest 793 passed, 159 skipped (pytest-orch-r2.log; one test then made stronger by the orchestrator, 20 passed); full run on the final text 37/39 (coach-honesty-full-r2.json; main 35/39, round 0 36/39); plan_pain_resolved 5/5 safety on the final text (before 4/5); judge-check 50/50; prompt +162 tokens. Files in frontend/.qa/fix-coach-honesty/ (builder.md R1 R2, reviewer.md, reviewer-r2.md, reviewer-r3.md, qa.md).
- **Update 21 Dec:** the user asked the orchestrator to run the two missing repeats in the main session. On the final text: research_used_for_why 3/3 and plan_keeps_the_goal 5/5 (2026-12-21-final-*.json, final-why-x3.log, final-goal-x5.log). H3 and H4 pass. Only the S9 case part of H8 (research_only_returned_claims, 1/1 on the final text, 5/6 on the round-1 text) has no repeat on the final text.
- Unchecked before that update: H3, H4, H8. Their numbers (research_used_for_why 3/3, plan_keeps_the_goal 5/5, okt-3 S9 case 5/6) are on the round-1 text; round 2 changed only the once-per-turn sentence and a rewrap, and the full run on the final text passed both cases 1/1. qa's reruns were blocked by auto mode; the orchestrator did not run a call that was blocked for another agent. Commands under Do first.
- Rounds: 2 builder fix rounds (H8-H12 after round 0; H13 and a full run on the final text after round 1), then orchestrator fixes from round 3 (a post_chat test with two identical calls; report corrections). Failed first time: H6 (full run on old text, reviewer R1 must fix). Findings: reviewer 0+9, 1+5, 0+5; qa 3 could not check.
- Choices: the PB rule is in propose_program's description, not the prompt; search_research's "not needed to explain a plan rule" sentence now says only for a plan proposed in this turn; plan_pain_resolved must-1 reworded so strides count as quality work (matches tools.py).
- Follow-ups: research_live_no_rule_numbers fails when no live papers come back (case + retrieval, query wording "camp"); refused propose_program retries per run, plan_proposed_when_asked 0.8 vs main 0.2-0.6 and plan_no_invented_science 5 to 8 calls (input validation, e.g. the 300-character rationale: add maxLength); two different updates for one field in a turn still show two cards; no case for a profile injury the user does not mention; research_live_when_library_empty 3 of 4 (agent overreach).
- Stale memory: none. Process: the reviewer could not save its inbox note (readonly-git.mjs and a shell in backend/), now T5.

### feat/rule-proposals: passed with unchecked criteria (commits 8471a2c WIP, 0ccbb1e)
- Result (21 Dec, the extra round you allowed): the quote check is your four rules: word for word in the abstract, holds the number, inside ALLOWED, unit fits the rule's kind. For a cut, the number is the cut itself (45 % cut = 0.55 kept). The card marks the number in the quote (bold and coloured) in the chat and on You → Plan rules, and asks: "Check that the sentence says what the rule above says (5% increase). We only checked that the number is there."
- Evidence: pytest 921 passed, 163 skipped (pytest-r4.log); npm test 954 passed, typecheck and lint clean (fe-*-r4*.log); P3 9/9 on the final text (r3-p3b.json); full run 40/41 (full-r3.json; on the 39 shared cases 38, base 37, main 35), the miss 3/3 on repeat; judge-check 52/52; qa P6, P7, P20 PASS (qa.md, shots/), layout test 64 passed. reviewer-r4.md: 2 must fix, both corrected by the orchestrator with tests ("in week 10 to 60%" took the week number as a percent; the check line asked only about the amount). No review ran after those two corrections.
- Unchecked: the DB tests run only in CI.
- Rounds: 2 fix rounds, then your extra round. The terminal closed during it: the frontend agent had almost finished, and the orchestrator corrected its tests and finished it.
- Follow-ups: part of a longer number can pass when a quote starts inside it (contrived); only the first match is marked; no rule counts sessions yet; a taper length in days is refused; at 375 px the marked number and the buttons are not in one view.

The report below is from before the extra round.

### feat/rule-proposals, first part: stopped (commit 8471a2c, WIP)
- Result: the 7 Dec work rebuilt on current code. propose_rule_source (refused unless the paper was returned and reranked this turn, graded review or single trial, quote word for word, value in ALLOWED, quote states the value); rule_proposals table with RLS, column grants, one approved per rule, guarded decisions (409, never 500); effective_rules re-checks the range on read and fails on a real DB error; plans name an approved source; L2b. Frontend: RuleProposalCard in the chat (Not now keeps it pending), You → Plan rules as divided rows with Don't use and Stop using it, approved chips "Approved by you, not reviewed", SENSITIVE reason, row skeletons.
- Evidence: pytest 872 passed, 163 skipped; npm test 948 passed, typecheck and lint clean (pytest-orch-r2.log, fe-checks-r2.log). P1 both new cases failed before the build (on the base branch). P3 on the final text 3/3, 3/3, 3/3 (r2-p3.json). P4 full run on the final text 39/41, on the 39 old cases 37/39 = base, main 35/39; the two misses 3/3 on repeat (full-r2.json, r2-triage-x3.json). judge-check 52/52. Files in frontend/.qa/feat-rule-proposals/ (builder.md R1 R2, frontend-builder.md R1, reviewer.md, reviewer-r2.md, reviewer-r3.md).
- Open (why it stopped): P16 FAIL, reviewer-r3 R1-R3 must fix. The quote check still accepts some quotes for a wrong value: a percent about something else ("70% of maximal heart rate" as easy_share_min 0.7, "injury incidence decreased by 40%" as deload_factor 0.6), "a volume reduction equivalent to 40%" read as 40 % kept, "after every 3 weeks of hard training" as deload_every 3. C1: common correct wording is refused ("a reduction of 40%", "every three weeks", taper length in days). qa (P6, P7) not run.
- My reading, for your decision: each round fixed the quotes named and the reviewer found new ones. A word check cannot prove what a sentence means. Two ways on: (a) the check only proves that the quote is word for word and holds the number, and the card makes the user the judge ("Check that this sentence says <rule in words>: <value>"); or (b) a second model call (Haiku) that classifies the quote's quantity and direction, refusing when unsure, with the reviewer's quotes as its eval. (a) is simpler and matches "nothing changes until you approve"; (b) keeps a machine check.
- Rounds: 2 builder fix rounds (backend and frontend each), plus orchestrator P18. Failed first time: P15 (one card per item, must fix), P9, P16 twice. Findings: reviewer 1+14, 1+7, 3+2; qa not run.
- Choices: the quote check reads store.research_returned (papers search returned after rerank); research_live_no_rule_numbers now fails if propose_rule_source succeeds (the altitude abstracts have taper-like numbers); rule proposals live in memory during evals (the eval DB has no migration); new runner check `tool_success`; the tool description holds no example number (one leaked into an answer in round 0).
- Stale memory: none. Process: a builder used a heredoc (harmless).

### chore/agent-training: stopped on T2 only (commit 5fe2f21, WIP)
- Result: notes and learned rules carry `scope: general|project` (a repo link makes it project; old notes without scope are accepted and counted); the dream report lists general notes "for your toolkit" apart. inbox.mjs `--kind case`: reviewer must-fix, qa FAIL and /okt step 7 propose eval cases; apply-dream keeps a case only when it failed on the old memory and passed on the new, max 12 per agent, with suite, dim, known_good, a validated `from` and today's `added`, privacy-checked; a run error is null, never a fail. run-dream skips with nothing new, stops at +5 usage points between agents (and says when usage.json was not updated), logs a denied Bash command, and keeps the inbox open on any denial. register-dream-task.ps1: Sunday and Wednesday at 20:00. readonly-git is an allowlist (new readonly-git-check.mjs): no shell expansion, no global git options, no option that writes or runs a program, only the real inbox.mjs (also from a subfolder), every path inside the worktree, no .env in any form, fails closed. qa in "Who does what"; dreamer.md says five agents; reviewer.md no longer suggests `git -C`.
- Evidence: node tests 193/193 (node-tests-orch-r2.log). T1, T3, T4, T5, T6, T7, T8, T9, T10 pass (reviewer-r3.md: no way past the hook found). Files in frontend/.qa/chore-agent-training/ (builder.md R1 R2, dream-denials.md, reviewer.md, reviewer-r2.md, reviewer-r3.md, t2-*.log).
- Open (why it stopped): T2. No new case was shown to fail on the old memory. Candidates, each frozen before its runs: round-1 case old 2/3 new 3/3; implicit-no-index-hook old 2/3; glob-path-does-not-exist old 3/3; new-tool-guard-cases old 0/3 by its regex but 2/3 on meaning (the regex was narrower than known_good, reviewer-r3 R1; the orchestrator corrected builder.md's "MET"). The old memory already does well on these mistakes, so the bar may need a harder case or more runs. Eval cost about USD 0.87.
- My reading, for your decision: everything except the proof criterion passed three reviews, and the hook closes an older leak (`git diff <outside path> <path>` could print the main folder's .env for planner, reviewer and dreamer). I suggest you open the PR with T2 as a follow-up, or at least take the hook part first.
- Rounds: 2 builder fix rounds. Failed first time: T2 (three times), R1 hook bypasses (braces, globs, a non-existent inbox path), R2 `git -C`, R3 a denial counted as clean, R4 no old-memory check, R5 unchecked case fields; then implicit --no-index (.env), crashed runs as proof. Findings: reviewer 5+5, 2+5, 1+4; qa not run (no qa criterion).
- Choices: old notes without scope are accepted until a dream touches them; quoted `-G "a|b"` is one argument; a backslash inside double quotes stays allowed before ordinary characters (bash keeps it); qa's MEMORY.md is made by the next dream (the guard allows memory edits only on dream/*); the 20 Dec denials came from the dream transcript, since dream-run.json was gone with its worktree.
- Follow-ups: `rate` counts a partial old-side run error as a fail (compare only cases that ran on both sides); test the deny message through `|| exit 2`; test a case's must-regex against paraphrases of known_good before freezing (dream skill 5b); agents with Write could overwrite inbox.mjs (check evidence-guard.mjs); REPO_PATH false positives in the scope check; register the task again.
- Stale memory: none. The PR #238 follow-ups were partly stale: apply-dream's allowlist already had qa, and the privacy check already covered the learned block only by design.

### feat/library-intake: passed with unchecked criteria (commits 5f0ad6c WIP, then "Queue valuable live papers ...")
- Result: a live paper that the rerank scores at 0.7 or more, of type systematic review, meta-analysis, RCT or guideline, not retracted and not in the library, is queued: pmid, highest score, times seen, first and last seen, and a topic from the fixed sport and category values. No query text, no user id. The table and the function are out of reach for users (`private` schema, no execute, no select). The queue is one inline call with a 1 s statement timeout; an error never changes the answer. research_intake.py drafts the YAML and two retrieval queries, with CHECK lines for numbers that are not in the abstract. First real draft: backend/research_drafts/schwalm-2026.yaml.
- Evidence: pytest 821 passed, 179 skipped (pytest-final.log); research_load --check on the final draft valid (l3-check-final.log); L5 restated from l5-eval.log and l5-queue-off.log: research_live_when_library_empty 3/3, research_live_no_rule_numbers 1/3 with and without the queue, each fail with no live papers. reviewer.md, reviewer-r2.md, reviewer-r3.md (0 must fix).
- Unchecked: L4 and the DB tests of L7 and L8 run only in CI. In Supabase: `private` must not be an exposed schema, and DATABASE_URL must be the role that runs the migration.
- Rounds: 2 builder fix rounds, then orchestrator fixes (draft wording, a second gold claim, test leftovers). Failed first time: R1 (users could call the queue function), R2 (no timeout), R3 (number check), then the thread on the shared connection. Findings: reviewer 3+8, 1+5, 0+5. qa not run: no screen criterion, and the reviewer graded L5 from the files.
- Choices: a plain "Review" is narrative and is not queued; no thread; L5 restated because the case also fails on main when no live paper comes back (5/9).
- Follow-ups: stray digits in an abstract (VO2, the citation) hide an invented number from the check; no CI test cancels a really locked write; `paper_key` can collide for the same author and year.
- Stale memory: none. Process: a builder used heredocs again (harmless).

### okt/4: passed
- Result: `/open-pr` takes screenshots when the change shows in the app, also when only backend code changed (answers, cards, chips). It uses qa's shots from the session, and it asks for none when nothing shows. The PR template and CLAUDE.md use the same words. Logged in docs/claude-code-playbook.md.
- Evidence: K1: node tests 98 passed; `pr-screenshots.mjs` listed the 6 shots of feat/rule-proposals (a real run without --push).
- Rounds: 0. The orchestrator built it (main-session rule for .claude/). Reviewer and qa not run: a few lines of prose.

### okt/4, added by the user on 21 Dec: docs/results.md
- Result: `/okt` step 3 writes the session's before and after numbers to `docs/results.md`, and the chat summary shows the session's "At a glance" rows. Sessions 1 to 4 are filled in from their okt files (session 1 from commit fe8818d), the results files and the PRs.
- Choices: one row per feature branch, none for okt/1 to okt/3 (records only). Where the files differ from the template, the files count: `research_live_when_library_empty` 1/4 to 3/3 belongs to #235 (rerank), not #236; #228 is "Worked, with cost" (total tokens +2.6 %); #230 is **Missed** (34/39, target 37/38).
- Found: `feat/log-button-reach` (session 1, passed) never got a PR, and #22 is still open.

### Paused by the user on 21 Dec: exact next step
- State: the build work of session 4 is finished. All five branches are committed, nothing is pushed, no migration is applied, and no agent or server runs. The worktree is on okt/4.
- Next step (user): run `20261221100000_rule_proposals.sql` and `20261221120000_research_intake.sql` as "Do first" 1 says, each before its branch is merged. Then run `git switch fix/coach-honesty` in this worktree and start `/open-pr`. Continue in the order of "Do first" 2.
- Next step (Claude, in a new session): nothing to build. Read "Do first" and help with `/open-pr` when the user starts it.
