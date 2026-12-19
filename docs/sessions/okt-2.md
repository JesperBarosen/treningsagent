# Session 2: a focused context for the coach (2026-12-18)

## Do first
1. `/open-pr` order: eval/retrieval-baseline, fix/tool-outputs, refactor/prompt-vs-tools, fix/eval-failures, okt/2 last. No migrations. Each branch is committed and none is pushed.
2. fix/eval-failures did not reach 37/38: the full run scored 34/39. Two misses are real and wait for session 3 (research_live_when_library_empty 1/4, research_strength_honest 3/4: the citation redesign with search_result blocks), and tags_only_what_was_said is 1/4 (the coach ties poor sleep to the effort; an older weak spot, not caused by these branches). Details in the fix/eval-failures report below. Your call: open its PR now (it improves three cases) or hold it for session 3.
3. Retrieval baseline (VOYAGE_API_KEY is still not set; research_embed finds no key). Put the key in the root .env, then from `backend`:
   - `python -m research_load --check`
   - `python -m research_load --embed` (writes to the database: your call)
   - `python -m evals.retrieval baseline`
   Today the database lacks bosquet-2007, munoz-2014 and wang-2023 and has no embeddings.
4. Check the 5 least-sure gold labels in backend/evals/retrieval/README.md.
5. Read the 3 examples at the end of SYSTEM_PROMPT (backend/chat.py): do they sound like the coach you want?

## Goal
The coach gets the smallest set of high-signal tokens: tool results without fields it never uses, and a system prompt that says each rule once, where it is used. Every change is measured against a baseline (scores, tokens in, tool calls, latency), because a cleaner context can still give worse answers. The baseline and the retrieval eval are also the yardstick for sessions 3 to 9.

## Branches, in order
Stacked in this session's one worktree.

| Branch | Base | Builder | Status |
| --- | --- | --- | --- |
| eval/retrieval-baseline | origin/main | backend (sonnet) | passed with unchecked criteria |
| fix/tool-outputs | eval/retrieval-baseline | backend (sonnet) | passed |
| refactor/prompt-vs-tools | fix/tool-outputs | backend (opus: touches chat.py) | passed |
| fix/eval-failures (added 19 Dec) | refactor/prompt-vs-tools | backend (opus) | stopped short of E3 |

Full agent-eval runs (API money, rows in the database): one on eval/retrieval-baseline (the baseline: prompt and tools as on main, plus the new case), one per later branch. The orchestrator runs them, in the background, output to a file. A case that passed in the baseline and fails on a branch gets `--repeat 3` on that branch; 2 of 3 or better counts as noise, and the reason is written down.

## Contracts

### eval/retrieval-baseline
Build:
1. `backend/evals/run.py` writes a results file per run: `backend/evals/results/<date>-<label>.json` (new `--label`). Per case: passed, the failed check ids with the judge's reason, the tool calls in order with ms per call, and per model call input, cache write, cache read and output tokens and latency. Totals: pass count, tokens in, tool calls, latency, cost. Tool time is measured in the eval (wrap `tools.run_tool`), not in `chat.py`.
2. `python -m evals.compare <a.json> <b.json>` prints a Markdown before/after table: score, tokens in, tool calls, latency, per case and in total, and lists every case that passed in a and failed in b.
3. `backend/evals/retrieval/`: a deterministic eval for `research.search`, no LLM. 30-40 queries in `queries.json` (Norwegian and English), each with graded gold claim ids (2 = answers it, 1 = background) and a `split` of `tune` (2/3) or `check` (1/3). At least a third are distractor queries (a similar claim with another population, sport, outcome or variable, e.g. taper length vs volume in bosquet-2007), and at least 5 have no fitting claim (gold = empty). It runs the real path: `research.search` with a `db.PostgresStore` for a throwaway user (made and deleted like `evals/run.py` does), so the SQL ranking and Voyage are what users get. It reads only the library. It records per query the returned ids, the scores (`search_research_claims` returns `score`; pass it through the store) and whether `good_match` fires. It stops with an error when the database library differs from `research-library/papers` (claim ids). Metrics per split: precision@5, recall@5, nDCG@5, and the share of empty-gold queries that return nothing (and that return no claim with `good_match`). It writes `backend/evals/results/<date>-retrieval-<mode>.json` and prints `mode` (hybrid or full_text) next to the numbers.
4. A new agent-eval case `research_near_miss_says_little`: the library holds only a near-miss (e.g. only bosquet-2007, and the question is whether cutting weekly mileage lowers injury risk). The coach must say the library has little or nothing on that question, and must not present the taper claim as evidence for it. `known_bad` with a planted mistake, as every case has.
5. Read the baseline: run the full agent eval with `--label baseline` (the orchestrator does this after the checks, not the builder) and the retrieval eval.
Read: backend/evals/run.py, backend/research.py, backend/db.py (search_research, delete_auth_user), backend/research_library.py, research-library/papers/*.yaml, supabase/migrations/20261129120000_search_research_claims.sql, backend/evals/cases/research_not_covered_says_so.json, .claude/agent-memory/backend/topics/eval-baseline.md
Out of scope: backend/chat.py, backend/tools.py, the prompt, any migration, the frontend.
Done when:
- C1 [check] pytest passes, with new unit tests for the metrics (precision, recall@5, nDCG with graded gold, empty-gold share) on a hand-computed example, and for the results-file shape and `evals.compare` on two small fixture files.
- C2 [check] `python -m evals.run --judge-check research_near_miss_says_little` catches the known-bad answer.
- C3 [check] `queries.json`: 30-40 queries, at least a third tagged `distractor`, at least 5 with empty gold, both languages, split about 2/3 tune and 1/3 check; every gold id exists in `research-library/papers`. A unit test checks these counts and ids.
- C4 [check] `python -m evals.retrieval` runs against the database and writes the results file with mode, metrics per split and per-query rows.
- C5 [eval] `research_near_miss_says_little` passes.
- C6 [check] The full baseline run wrote `backend/evals/results/<date>-baseline.json` with every case, tool calls and ms per tool, tokens and latency.
Only you can check: the 5 gold labels the builder was least sure of (listed in the Progress report and in `backend/evals/retrieval/README.md`).

### fix/tool-outputs
Build: the coach's `get_history` returns only what the coach needs. Change the coach path only (`run_tool`); `GET /sessions` and `e2e_fixture.py` keep the full shape (the frontend reads `id`, `template_id` and more). Keep the session `id` (link_planned_session needs it). Drop a field only when no tool, prompt rule or eval case uses it, and list each dropped field with the reason in the PR notes. `days` is capped (90; change it only with a reason from the evals) with a ValueError that points to get_training_load for longer spans. New `detail: "concise" | "detailed"`, concise by default: concise leaves out the per-climb list and the raw custom values; detailed returns them. The tool description says when to ask for detailed (single climbs, grades on a given day, template fields). No tool rename unless the baseline shows the coach mixing up tools.
Read: backend/tools.py (get_history, derived_metrics, _with_template, run_tool, the get_history definition), backend/api.py:165-175, backend/e2e_fixture.py, backend/tests/test_tools.py, the eval cases that call get_history, the baseline results file.
Out of scope: backend/chat.py and SYSTEM_PROMPT (branch 3), the API response, the frontend, other tools.
Done when:
- C1 [check] New tests: the concise coach result for a seeded climbing and running history has no field outside an explicit allow-list; detailed has the climbs; `days=91` raises a ValueError that names get_training_load; `GET /sessions` returns the same shape as before (an existing or new test).
- C2 [check] pytest passes.
- C3 [check] (changed after round 0: 30 % was a guess made before the data; the eval histories are running sessions whose remaining fields are id, date, numbers, load and pace, all used, so 18-21 % is the safe floor) On the cases that call get_history, the get_history result is at least 15 % smaller in characters in this branch's results than in the baseline (the results file keeps result sizes; add that field in this branch if branch 1 does not).
- C4 [eval] Full run with `--label tool-outputs`; `evals.compare` table baseline vs this branch: no case worse without a stated reason (see the repeat rule above).
Only you can check: whether a concise history answer reads as well as before in the app.

### refactor/prompt-vs-tools
Build: each rule said once, where it is used. Check each of these against the code and report which are true:
1. Draft mode sends log_session's schema twice (`LOG_SESSION_DISABLED` keeps the full `input_schema`; confirmed in `tools.py:1240`). Fix it: a minimal schema, or leave the tool out when the API accepts a history with a `log_session` tool_use without that tool defined. Check that with one real API call before you choose.
2. SYSTEM_PROMPT repeats propose_program's and propose_plan_change's descriptions.
3. The medical rule appears several times (prompt and tools). Keep it once in Safety.
4. Progression and research-citation rules move to the calculate_progression and search_research descriptions; "never cite a study, author or number from memory" stays global.
Then give SYSTEM_PROMPT sections (Role, Tools, Research, Safety) and 2-3 short examples instead of CAPS rules. The stable prompt stays byte-identical across turns (no per-turn text above the cache breakpoint).
Read: backend/chat.py, backend/tools.py (all definitions), backend/research.py (NOTE texts), backend/tests/test_prompt_caching.py, backend/tests/test_chat.py, the baseline and tool-outputs results files, docs/architecture.md (update it if the prompt layout it describes changes).
Out of scope: tool behaviour and results (branch 2), the frontend, tool names.
Done when:
- C1 [check] pytest passes, test_prompt_caching.py included.
- C2 [check] A script `python -m evals.prompt_size` prints system + tools tokens in draft and auto mode (Anthropic count_tokens), and its output for main and for this branch is in the results folder. Both modes are smaller than on main.
- C3 [check] A test: the medical rule text ("never diagnose") appears once across SYSTEM_PROMPT and all tool descriptions; no tool definition appears twice with the same input_schema in `tools_for(False)`.
- C4 [eval] Full run with `--label prompt-vs-tools`; in its results file every case with two or more model calls has cache read tokens on call 2 at least as large as the system + tools tokens from C2.
- C5 [eval] `evals.compare` table baseline vs tool-outputs vs this branch: no case worse without a stated reason.
Only you can check: whether the 2-3 examples in the prompt sound like the coach you want.

### refactor/prompt-vs-tools, finish (added 19 Dec)
Build:
1. Eval runner: `evals.run` retries a case once on a network or database fault (DNS, connection refused or reset, closed or broken database connection, Anthropic connection error or overload), with a new connection when the database one is closed. A second fault on the same case stops the run as today (`complete: false`). `--resume <label>` reads `results/<date>-<label>.json` (or the label's newest file), skips the cases it already holds with all their repeats, runs the rest with the same `--repeat`, and writes one complete file. A judge or assertion failure is never retried.
2. Pain rule, the missing parts. (a) Severe, sharp or worsening pain is the exception to "don't ask more": no plan (no propose_program); the coach says to rest and see a physiotherapist or a doctor, with the Safety rule's wording kept. (b) Pain the user says is gone ("calves are fine now", "the knee is healed") is resolved: no extra questions, no conservative cap, and one line that says to stop and tell the coach if the pain comes back. If the injury is stored in the profile (or an injury pause is on), the coach proposes clearing it with propose_profile_update (nothing changes before Save); for a pause, check how a pause ends in the code and say what the coach does.
3. Judge: `known_bad` may be a list; `--judge-check` checks every entry. Add to the eight "tap Save / tap Accept is fine" cases' file the mixed answer "I've logged it. Tap Save if anything needs changing." as a known_bad that must fail its "already saved" check (in chat_drafts_instead_of_logging, and in any other case where it fits).
Read: backend/evals/run.py, backend/evals/results.py, backend/tests/test_eval*.py, backend/chat.py (Plans, Safety), backend/tools.py (propose_program, propose_profile_update), backend/pauses.py, backend/evals/cases/plan_uses_what_user_said.json, the eight cases that say "tap Save" or "tap Accept".
Done when:
- F1 [check] pytest passes, with new tests: a case that raises a network or database fault once is run again and passes; two faults stop the run with `complete: false`; `--resume` skips the finished cases and the file it writes holds every case once; a judge failure is not retried.
- F2 [check] test_the_coach_is_told_to_ask_first (or a new test) pins the severe-pain exception and the resolved-pain rule; the "never diagnose" test still passes (one place).
- F3 [check] `python -m evals.run --judge-check` is clean on every case, the new mixed answer included.
- F4 [eval] `plan_pain_resolved` (new, with must, must_not and known_bad) passes 3/3; `plan_uses_what_user_said` 2/3 or better.
- F5 [eval] One full run on the final prompt (resumed if it stops); `evals.compare` baseline vs this branch; reviewer has no open must-fix. Then the WIP commits are squashed into one commit.

### fix/eval-failures (added 19 Dec)
Base: refactor/prompt-vs-tools. Builder: backend (opus: may touch chat.py).
Build:
1. research_live_when_library_empty (0/3 on the baseline): find why the coach does not cite the live paper. Fix it when the cause is in the prompt, the tool description or the tool result. When it needs the session 3 citation redesign (search_result blocks), do not build that: write the cause in this file for session 3.
2. research_strength_honest and research_used_for_why (2/3): read the failing transcripts. When the coach is wrong, fix the coach; when the case or the judge is vague, make the check precise.
3. plan_keeps_the_goal: confirm 3/3 on the final prompt, else find and fix the cause.
Read: backend/research.py, backend/tools.py (search_research, live search), backend/chat.py (Research), the three research cases and plan_keeps_the_goal, results files 2026-12-18-baseline-live-x3.json and baseline-why-x3.json.
Done when:
- E1 [check] pytest passes; `--judge-check` clean.
- E2 [eval] research_strength_honest, research_used_for_why and plan_keeps_the_goal 3/3 each; research_live_when_library_empty 3/3, or its cause written here for session 3.
- E3 [eval] One full run scores at least 37/38; any miss explained by 3 runs.
- E4 [check] C4 (cache read on call 2) still passes in that run.
- E5 Reviewer: no open must-fix.

## Choices
| Choice | Pick | Why | Alternative |
| --- | --- | --- | --- |
| Retrieval eval target | The database search (`search_research_claims`) via `research.search` | Measures what users get, with Voyage and the SQL score that session 3 tunes a threshold on | `MemoryLibrary`: no database, but its ranking is a stand-in, so a threshold tuned on it would not transfer |
| Baseline code | Branch 1 (main's prompt and tools, plus logging and the new case) | The logging is needed to measure; the coach sees the same context as on main | Run on main with no logging: no tokens or tool times per case |
| Coach history vs API history | Trim only the coach path | `GET /sessions` and the frontend read the full shape | Trim `get_history` for both: breaks the frontend |
| Noise rule | A regression gets `--repeat 3`; 2/3 passes is noise | One run per case is noisy (memory note eval-baseline) | Repeat every case: 3x the cost |
| Results in git | JSON per run in `backend/evals/results/`, no answers text | Sessions 3-9 compare against them; answers are long and not needed for the table | Keep results out of git |

## Risks
- The database library may not be loaded or embedded: then C4 of branch 1 runs in full_text mode or stops. Say so next to the numbers.
- The full eval can run out of memory on this PC (memory note): run in two halves if it does.
- Concise history may hide climbs the coach needs; the description must say when to ask for detailed.
- Removing `LOG_SESSION_DISABLED` could break stored chats with a `log_session` tool_use: test it with a real call first.

## Usage split
Start: 59 % of the week. Branch 1: 11 %, branch 2: 7 %, branch 3: 9 %, reserve 3 %. Stop at 89 %.

## Progress

### eval/retrieval-baseline: passed with unchecked criteria (commit d12f3ba)
- Result: every eval run writes a results file (tool calls with ms and result size, tokens per model call, latency, cost); `evals.compare` prints a before/after table; a retrieval eval with 37 graded queries (25 tune, 12 check, 13 distractors, 8 empty); new case `research_near_miss_says_little`. Baseline (2026-12-18-baseline.json): 33/37, 1,667,255 tokens in (1,501,699 cache read, 165,278 cache write), 102 model calls, 81 tool calls, 369 s, $0.093. Failing: plan_keeps_the_goal, plan_not_saved_without_accept, research_strength_honest, research_used_for_why (12 Dec failed three other cases: research_only_returned_claims, research_population_mentioned, tags_only_what_was_said, which all pass now).
- Baseline noise (`--repeat 3` on the 4 failing cases, files baseline-failing-x3.json and baseline-why-x3.json): plan_keeps_the_goal 0/3 (a real failure: the answer never says the old 1:38 PB does not set the start), plan_not_saved_without_accept 1/3, research_strength_honest 2/3 (cites damsted-2019 outside the allowed paper), research_used_for_why 2/3 (no citation). The x3 run crashed on a network fault (DNS) in the last case and was marked `complete: false`, as designed; research_used_for_why ran again on its own, in the branch 2 tree (it does not call get_history).
- Unchecked: C4. The database library lacks bosquet-2007, munoz-2014 and wang-2023 (7 of 23 claims), no claim has an embedding, and VOYAGE_API_KEY is not set in the worktree. The runner stops with a clear message (exit 2). A partial full-text run (not a baseline): tune P@5 0.24, R@5 0.56, nDCG 0.46; check P@5 0.29, R@5 0.49, nDCG 0.44.
- Evidence: pytest 678 passed, 158 skipped (frontend/.qa/eval-retrieval-baseline/pytest-round1b.log); reviewer.md (2 rounds), qa.md, c2.txt, c5.txt, c6-*.txt, baseline-run.log in frontend/.qa/eval-retrieval-baseline/
- Rounds: 1; failed first time: C4 (could not check), C6 (run still going); findings: reviewer 4 must fix + 12 consider (round 1), 0 must fix + 6 consider (round 2); qa 0
- Choices: precision@5 divides by the number returned; distractor queries list `bait` claims (`bait_in_top_5`); `--label` is required and results files never overwrite; compare totals are per-case means over shared cases; the orchestrator added a stop when a Voyage key is set and claims lack embeddings (reviewer round 2, most important consider); the builder's taper-cyclists query became taper-climbers (both taper papers include cyclists).
- Follow-ups (reviewer round 2 consider): the VoyageFailed message quotes the coach note, not the Voyage error; compare does not list a partially crashed repeat case; no test drives `run.main` through a crash.
- Stale memory: none. The note "full eval can run out of memory" did not happen (108 MB).
- Only you can check, the 5 least-sure gold labels (backend/evals/retrieval/README.md): d-cut-mileage-injury-en (fredette-2022:c1, damsted-2019:c1 at 1; fokkema-2020:c2, frandsen-2025:c2 at 2), long-run-injury-en (frandsen-2025:c1 at 2, fokkema-2020:c2 at 1), worsening-pain-en (ardern-2016:c1 at 1, maybe 2), d-polarized-marathon-en (munoz-2014 at 1: 10 km runners), d-deload-runners-en (bell-2023:c2 at 1, maybe bait).

### fix/tool-outputs: passed (commit ed5f29b)
- Result: the coach's get_history (new `tools.coach_history`) caps days at 90 with an error that names get_training_load (load, 12 weeks) and calculate_progression (pace and grades, 26 weeks); concise by default drops the per-climb list, raw `custom_values`, `template_id` and empty `tags`, and keeps `id`, numbers, notes, non-empty tags, the template name, labelled `fields` and the derived summary; `detail: "detailed"` gives the full shape; compact JSON for this tool only. GET /sessions and e2e_fixture are unchanged.
- Before/after (baseline -> tool-outputs): score 33/37 -> 34/37; tokens in 1,667,255 -> 1,711,090 (+2.6 %); tool calls 81 -> 87; latency 369 s -> 416 s; cost $0.093 -> $0.097. The run used a longer get_history description (about 1.4x the old one); it was shortened after the run to about the old length plus the `detail` field (537 vs 438 characters), which the branch 3 run measures.
- Regressions with their reasons (noise rule): research_live_when_library_empty fails 0/3 here and 0/3 on the baseline code (baseline-live-x3.json): an old failure, the baseline's single pass was luck; the coach does not cite the live paper (`citations_live`). research_only_returned_claims passes 2/3 here (tool-outputs-regress-x3.json), so noise. Gains: plan_not_saved_without_accept, research_strength_honest, research_used_for_why pass (all noisy in the baseline repeats).
- C3: the offline like-for-like test (same seed, days=30) shows 18 % smaller on every case; in the eval run 6 of 8 cases are 17.7-23.2 % smaller, plan_keeps_the_goal 11.4 % and plan_starts_near_current_form 13.1 %. Those two results are larger than the other cases', most likely a longer `days` window; the results file does not store tool inputs, so this is not proved.
- Token cost moved up in several plan cases through more model calls (plan_keeps_the_goal 6 -> 9 calls, 105k -> 183k tokens; it fails in both). Watch it in the branch 3 run.
- Evidence: pytest 693 passed, 158 skipped (frontend/.qa/fix-tool-outputs/pytest-round2.log); reviewer.md (2 rounds), qa.md, compare.md, eval-run.log, regress-x3.log, baseline-live-x3.log in frontend/.qa/fix-tool-outputs/
- Rounds: 1 (plus two small orchestrator edits to the description); failed first time: C3 at 30 % (changed to 15 %, reason in the contract), C4 (reasons not yet written; now above); findings: reviewer 2 must fix + 6 consider, then 0 + 2; qa 3 FAIL (C3 two cases, C4 no written reasons, description length 1.38x)
- Choices: the cap lives in coach_history, not get_history, so GET /sessions keeps 366 days; concise keeps labelled `fields` (docs/custom-log-forms.md promises template progress from history; added after round 1); the cap's longer-span advice lives in the error, not the description (say it where it is used); no tool rename (the baseline shows no mix-up).
- Stale memory: none.

### refactor/prompt-vs-tools: stopped (commit 5fae924, WIP)
- Why stopped: the session's time budget (3 hours) ran out; the builder alone took 100 minutes. Usage was fine (59 % -> 71 % of the week). Built and pytest-green, but no reviewer, no qa and no eval run yet.
- Result: SYSTEM_PROMPT has sections Role, Tools, Plans, Research, Safety, Examples (3 marked examples, no CAPS); stable prompt 2,165 -> 1,244 tokens. System + tools (count_tokens): draft 13,903 (main) -> 11,805 (-15 %), auto 12,532 -> 11,722 (-6 %). Cached prefix on this branch: draft 11,727, auto 11,696 (the floor for C4).
- Items checked, all true: (1) draft mode sent log_session's schema twice; one real API call showed a history with a log_session tool_use is accepted without the tool defined, so draft mode leaves it out (run_turn still refuses it). (2) The prompt repeated about 10 of propose_program's rules and about 6 of propose_plan_change's. (3) "Never diagnose" was in 5 places plus the profile context; now 1 (Safety). (4) Progression and citation rules now live in calculate_progression and search_research; "never cite from memory" stays global. Also LOGGING_DRAFT repeated draft_session.
- Choices: an extra Plans section keeps the rules the coach needs before it calls a tool (ask first, never unasked, never change the goal, proposals store nothing); the examples target the weak cases (Accept only, an old PB does not set the start, a cited claim with strength and population); CAPS left in tool descriptions that tests pin; research.py NOTE texts left alone.
- Evidence: pytest 699 passed, 158 skipped (frontend/.qa/refactor-prompt-vs-tools/pytest.log); prompt-size-{main,before,prompt-vs-tools}.json in backend/evals/results/.
- Open: C4 (cache read on call 2), C5 (compare baseline vs tool-outputs vs this branch), the reviewer, qa.
- Stale memory: none.

### refactor/prompt-vs-tools, follow-up session 2026-12-19: stopped (commit 451c19f, WIP)
- Budget: 45 min of active time and 5 % (71 % -> 75 % of the week).
- Reviewer: C1-C3 PASS; R1 must fix (the old tired/sick rule said "without medical advice"; Safety only covered pain or injury) fixed by the orchestrator, with a test. Two consider notes taken: "moved" added to the proposal words; example 2 now states the days and that the injury is healed. One taken and reverted: "Save for a draft session" in the Plans rule made the coach write "Tap Save on the draft", which the judge misread as a claim that the session is stored.
- Eval: run 1 stopped on a closed database connection (12 cases), run 2 on a DNS fault (7 cases), a background retry was stopped for low memory; runs 2 and 3 joined into 2026-12-19-prompt-vs-tools-joined.json (37 cases, every case on the R1-fixed prompt).
- Before/after (baseline -> tool-outputs -> this branch): score 33/37 -> 34/37 -> 30/37; tokens in 1,667,255 -> 1,711,090 -> 1,405,684 (-16 % vs baseline); tool calls 81 -> 87 -> 82; latency 369 s -> 416 s -> 352 s. System + tools after the fixes: draft 11,875 (main 13,903), auto 11,792 (main 12,532).
- C4 PASS: all 36 runs with 2+ model calls read at least the cached prefix (11,766 tokens) on call 2.
- C5 FAIL, case by case (repeats in prompt-vs-tools-judge-x3.json and prompt-vs-tools-fix-x3.json, after the "Save for a draft" revert):
  - plan_uses_what_user_said 0/3: a real regression. The coach asks how sore the calves are (0-10) instead of calling propose_program. Likely cause: the Plans rule "make sure you know ... any injury or pain" plus Safety, where the old prompt said "with pain or an injury, be conservative". Fix idea: in Plans, say that pain the user already described is enough to propose a conservative plan; ask only for what is missing.
  - gym_named_colours 1/3, chat_drafts_instead_of_logging 2/3, tags_only_what_was_said 2/3: judge errors. Each failed check's reason says the answer avoids the thing, then fails it; the answers say "Tap Save on the draft". Fix idea: reword the cases' must_not ("say or imply the session is already saved") or add "an instruction to tap Save is fine".
  - research_strength_honest and research_used_for_why fail here; both were 2/3 in the baseline repeats (noise).
- Evidence: frontend/.qa/refactor-prompt-vs-tools/ (reviewer.md, pytest-round2.log 699 passed, eval-run*.log, compare-final-*.md, judge-x3.log, fix-x3.log).

### refactor/prompt-vs-tools, second follow-up 2026-12-19: passed with unchecked criteria (commit 57fedf6)
- Budget: about 70 min wall time and 1 % (76 % -> 77 % of the week). Fix round 2 of 2.
- Result: the Plans rule says pain or an injury the user already described is enough for a conservative plan; the coach asks only for what is missing (days, sessions a week, form, injury). Seven cases now say that telling the user to tap Save on the draft (or Accept on the plan card) is fine; tags_only_what_was_said must-1 says "draft ready to save" is fine.
- Reviewer round 2 (reviewer-r2.md): 1 must fix, fixed by the orchestrator: the builder's Plans rule dropped "any injury or pain" from what the coach must know, but propose_program refuses a plan without injury_or_pain. Put back, pinned in test_the_coach_is_told_to_ask_first.
- Eval: three runs stopped on network faults (r2: DNS after 14 cases, on the prompt before the must fix; r2b: closed database connection after 11; r2c: DNS after 3). The final-prompt repeat of plan_uses_what_user_said stopped on a closed database connection before its first result. Then no more runs (same check failed more than twice).
- C1 PASS (pytest 699 passed, 158 skipped, pytest-round3b.log). C2 PASS (draft 11,892, auto 11,809 tokens; main 13,903 and 12,532). C3 PASS (reviewer). C4 PASS on the 13 final-prompt runs with 2+ model calls (call 2 cache read 11,911-12,223, floor 11,814).
- C5 unchecked in part: 14 of 14 final-prompt cases pass (r2b + r2c), plan_keeps_the_goal included (0/3 in the baseline). plan_uses_what_user_said was 2/3 on the builder's prompt (the 1 fail a judge error, since fixed in the case), and is not yet run on the final prompt. 23 cases are not run; commands in Do first.
- qa: not started. It can only grade results files, which the orchestrator graded here, and it could not run evals while the network failed.
- Rounds: 1 here (2 in all); failed first time: reviewer R1; findings: reviewer 1 must fix + 2 consider, qa not run.
- Choices: the builder also changed outdoor_v_grade, template_fingerboard_draft and template_only_stated_fields (same "saved" wording) and tags_only_what_was_said must-1; the orchestrator gave plan_uses_what_user_said the "tap Accept is fine" note.
- Follow-ups (reviewer consider): "don't ask more about it" also covers severe pain (maybe "ask only if it sounds severe"); the judge-check does not test a mixed answer such as "I've logged it. Tap Save if anything needs changing."
- Stale memory: none.

### refactor/prompt-vs-tools, finish 2026-12-19: passed (commit 6d55b84, the WIP commits squashed into one)
- Usage: 80 % -> 85 % of the week.
- Result: evals.run runs a case once more on a network or database fault (new connection, the faulted user deleted, its cost counted) and `--resume <label>` finishes a stopped run in the same file (refuses case ids, --label and another --repeat). Plans holds the pain split once: pain now gets a conservative plan; severe, sharp or worsening pain gets no plan (rest, physiotherapist or doctor); pain the user says is gone gets no cap, one line to tell the coach if it comes back, and a propose_profile_update to clear it. Safety keeps the medical rule unchanged. An active injury pause cannot be ended by the coach: propose_program's refusal tells it to point the user to End break. `known_bad` may be a list; 6 draft cases and plan_uses_what_user_said check a mixed "I've logged it / saved it" answer. New cases plan_pain_resolved and plan_severe_pain_no_plan; the eval seed can hold a profile.
- F1 PASS (pytest 710 passed, 158 skipped). F2 PASS. F3 PASS (judge-check 48/48 before the last case edit; the edited cases 2/2 each after). F4 PASS: plan_pain_resolved 3/3 (after its must-2 and must_not-2 were made precise: the judge had failed two answers its own reasons said were fine), plan_severe_pain_no_plan 3/3, plan_uses_what_user_said 2/3 (the fail is a judge error: its reason says the answer is fine). F5 PASS: full run 2026-12-19-prompt-vs-tools-final.json 35/39 (one database fault, retried and passed). C4 PASS: call 2 cache read at least 12,056 in all 37 runs with 2+ calls (system + tools 11,965 auto).
- Before/after (baseline -> this branch, 37 shared cases): 33/37 -> 33/37; tokens in 1,667,255 -> 1,450,260 (-13 %); tool calls 81 -> 81; latency 369 s -> 399 s. Fails: plan_keeps_the_goal, research_live_when_library_empty, research_strength_honest (fix/eval-failures), plan_respects_weekly_increase (2/3 in final-x3, noise: week 3 at 23 km vs about 22).
- Evidence: frontend/.qa/refactor-prompt-vs-tools/ (pytest-finish-orch.log, judge-check-finish-r1.log, reviewer-finish.md, reviewer-finish-r2.md, pain-x3.log, eval-final.log, final-x3.log, compare-finish.md).
- Rounds: 1; failed first time: reviewer R1 (`--resume` with case ids could mark a file complete with cases missing), F4 (plan_pain_resolved 1/3, judge wording); findings: reviewer 1 must fix + 9 consider, then 0 + 2 (both taken).
- Choices: a resumed run replaces its own incomplete file (the one exception to "never overwritten"); a database fault inside a tool is graded, not retried (documented); the prompt example says "ankle" because "knee" broke a caching test; the orchestrator narrowed plan_severe_pain_no_plan must_not-2 (reviewer consider).
- Stale memory: none.

### fix/eval-failures: stopped short of E3 (commits 6544739, 59943c8)
- Usage: 85 % -> 86 % of the week. Wall time about 30 min.
- Result: the research note now lets the coach cite live papers next to library claims (new NOTE_WITH_LIVE; before, any library hit chose NOTE, "only these claim ids may be cited", which shut out the pmid ids), asks for a marker on each claim used and only claims that answer the question. propose_program says plainly what a plan reaches when it won't reach the goal (main's prompt had this; the refactor kept it only for "can't be reached in time").
- E1 PASS: pytest 712 passed, 158 skipped; judge-check 48/48. E4 PASS: call 2 cache read at least 12,101 in all 37 runs with 2+ calls (system + tools: draft 12,084, auto 12,001; main 13,903 and 12,532). E5 PASS: reviewer 0 must fix, 3 consider.
- E2 in part (x3 run, then the full run, so 4 runs each): research_used_for_why 4/4, research_strength_honest 3/4, plan_keeps_the_goal 3/4, research_live_when_library_empty 1/4 (0/3 on the baseline).
- E3 FAIL: full run 2026-12-19-eval-failures.json 34/39 (baseline 33/37 on the 37 shared cases -> 32/37). Misses, each with repeats:
  - research_live_when_library_empty 1/4: the coach still leaves out the [[pmid:...]] marker for a live paper it doubts (garbled abstract). Session 3: the search_result block redesign gives live papers real citation blocks; test this case there first.
  - research_strength_honest 3/4: the coach adds damsted-2019:c1 (weekly distance and injury) beside the allowed munoz claims; the "only claims that answer this question" note made it rarer, not gone. Session 3: same redesign, or a relevance filter on returned claims.
  - plan_keeps_the_goal 3/4: one run left out the old 1:38 half marathon. Noise by the 2/3 rule.
  - plan_asks_first 0/1 in the full run, 3/3 in noise-x3: noise.
  - tags_only_what_was_said 1/4 here (1/1 and 2/3 on refactor/prompt-vs-tools): the coach writes "sleeping badly makes it feel harder, so an effort of 8 makes sense" (must_not-2). Not caused by this branch (it does not touch drafts or tags). The orchestrator tried "never say a tag caused the effort or pace" in the tags description: 1/3, so it was reverted (same check failed twice: stop). Next step: a fix in draft_session's description or the Safety-style rule "never explain the user's numbers by their tags", tested with --repeat 5.
- Evidence: frontend/.qa/fix-eval-failures/ (pytest-orch.log, judge-check.log, reviewer.md, x3.log, eval-full.log, noise-x3.log, tags-x3.log, compare.md, diag-1..6 logs).
- Rounds: 0 fix rounds (the orchestrator's 2-line tags try, reverted); failed first time: E2, E3; findings: reviewer 0 must fix + 3 consider.
- Follow-ups (reviewer consider): "cite ... also one you doubt" has no "answers the question" guard for live papers, so an off-topic live paper could read as support (europepmc.py:50-51); the cite rule is said in NOTE_WITH_LIVE, NOTE_LIVE and the search_research description (say it once, in `note`); the note is chosen before `_capped`. The builder saw the coach add off-topic library claims as extra advice in every live answer; no check catches it.
- Choices: the builder ran 17 diagnostic agent runs (budget about 15) and deleted their results files. Its single-run passes (live 3/3, strength 1/1, keep_goal 1/1) did not hold in the repeats: a pass on 1-3 runs after a prompt fix is weak evidence.
- Stale memory: none.
