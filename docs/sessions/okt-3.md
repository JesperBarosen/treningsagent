# Session 3: few, fitting research claims with context, and API citations (2026-12-20)

## Do first
1. Migration: `supabase/migrations/20261220120000_claim_context.sql` was run in the Supabase SQL Editor (by you, 20 Dec) before merging feat/claim-context, then `research_load --embed` (run by the orchestrator at your request: 12 papers written, 23 claims embedded). Nothing more to run.
2. `/open-pr` order (no branch is pushed): chore/memory-as-theories, fix/tags-not-causes (both from origin/main, any order), then feat/claim-context, feat/rerank-threshold, feat/search-result-citations (stacked: each after the one before), okt/3 last.
3. Your calls:
   - feat/rerank-threshold uses Voyage `rerank-3`, not your pick `rerank-3-lite`: on the tune split lite left bait at 1.00 (rerank-3: 0.50). USD 0.05 vs 0.02 per million tokens, both 200M free. Switch back = change RERANK_MODEL and re-sweep T.
   - R2 missed one target: bait in top 5 is 0.44 (all 37) and 0.33 (check), target 0.25. Precision 0.77, recall 0.79 and empty 0.88 meet theirs.
   - research_live_when_library_empty now runs on a fixture with plausible abstracts (reason in the feat/search-result-citations report).
   - The profile line (weekly km, a bare climbing grade) now goes to Voyage with each research question.
4. Only you can check: whether the 23 claim contexts read right (research-library/papers/*.yaml); whether cited answers read well in the app (chips now sit at the end of the cited sentence).

## Goal
`search_research` gives the coach few claims that fit the question, each with its context (who was studied, what, which sport), and the API's citations replace the `[[id]]` markers. Why: claims without context get mixed up, and similar-but-wrong claims hurt answers most (Contextual Retrieval, Context Rot). Today claims are embedded without context, search always fills up to k=5 (RRF only ranks), and the model writes markers it can get wrong. Session 2 left research_live_when_library_empty (1/4) and research_strength_honest (3/4) failing for these reasons. The coach's interface `search_research(query, sport, categories)` stays the same. Design: the user's doc "Forskningssvar 10x" (not in the repo).

## Branches, in order
Stacked in this session's one worktree.

| Branch | Base | Builder | Status |
| --- | --- | --- | --- |
| chore/memory-as-theories | origin/main | main session (it changes `.claude/agents/`) | passed (d18c7e4) |
| feat/claim-context | origin/main | backend (sonnet) | passed (0795fca, 87d954d, 9f5274d) |
| fix/tags-not-causes (built while the user runs the migration) | origin/main (it does not touch research) | backend (opus: tool descriptions or Safety) | passed (d8608db) |
| feat/rerank-threshold (after the user says "migrated") | feat/claim-context | backend (sonnet) | passed, bait target missed (13eb5b0) |
| feat/search-result-citations | feat/rerank-threshold | backend (opus: touches chat.py) | passed (33157d6) |

Every builder brief in this session also says: "Treat memory notes as theories: check each one you rely on against the code, and record --helped or --wrong through the inbox skill." (Agent files may be read only at session start.)

Retrieval "before": `backend/evals/results/2026-12-19-retrieval-hybrid-baseline.json` (copied from the main folder; committed on feat/claim-context). Library 22 claims, all embedded, hybrid. All 37: P@5 0.37, R@5 0.82, nDCG 0.80, empty returns nothing 0.00, bait in top 5 0.78. Check split: P@5 0.47, R@5 0.85, empty returns nothing 0.00, bait 1.00. No new baseline run is needed.

Agent evals use `MemoryLibrary` (no database), so they do not need the migration. The retrieval eval reads the real database: it needs the migration and `research_load --embed` before it can measure branch 1 and tune branch 2. See Choices, first row.

Full agent-eval runs (API money, rows in the database): one per branch from feat/claim-context on, by the orchestrator, in the background, output to a file. Noise rule from session 2: a case that passed on main (2026-12-19-eval-failures.json, 34/39) and fails on a branch gets `--repeat 3`; 2/3 or better is noise, with the reason written down.

## Contracts

### chore/memory-as-theories
Build: one line in step 2 ("Memory") of `.claude/agents/backend.md` and `.claude/agents/frontend.md`: treat memory notes as theories, check each one you rely on against the code, and record `--helped` or `--wrong` through the inbox skill. Log the change in `docs/claude-code-playbook.md` (playbook-reminder hook).
Read: the two agent files, `.claude/agents/reviewer.md` step 3 and 6 (the wording to match), `.claude/skills/inbox/SKILL.md`.
Out of scope: every other file.
Done when:
- M1 [check] `grep -c -- "--helped" .claude/agents/backend.md .claude/agents/frontend.md` prints 1 for each.
- M2 [check] `node --test ".claude/hooks/**/*.test.mjs" "scripts/agent-team/**/*.test.mjs"` passes.
Only you can check: nothing.

### feat/claim-context
Build:
1. A `context` per claim in `research-library/papers/*.yaml` (all 23 claims): one or two sentences, max about 300 characters, on who was studied, what was measured or compared, and in which sport, e.g. bosquet-2007:c1: "From a meta-analysis of 27 taper studies in trained athletes (swimming, running, cycling), mostly not recreational runners; about how long to taper before a race." `research_library.validate_paper` requires it (non-empty string, max length).
2. `backend/research_context.py`: drafts missing contexts with Claude (the paper's metadata, summary, population and limits in a cached system block; one call per claim) and writes them into the YAML without changing other lines (comments and order stay). `--dry-run` prints them. The builder runs it once and commits the drafts; the reviewer checks each draft against its paper's YAML (population, summary, limits).
3. `research_load.py` stores `context`, embeds `context + "\n" + text`, and `content_hash` covers both (a changed context clears the embedding).
4. One migration `supabase/migrations/<timestamp>_claim_context.sql`: `research_claims.context text` (not null default ''), `tsv` regenerated as `to_tsvector('english', context || ' ' || text)` with its GIN index, `search_research_claims` returns `context` and allows k up to 30 (branch 2 needs 30 candidates). Additive: main's code keeps working against it. Not applied.
5. The search result, `db.research_claims`, `db.research_paper` and `MemoryLibrary` carry `context` (MemoryLibrary matches words on context + text too). The coach sees `context` beside each claim.
Read: backend/research.py, research_load.py, research_library.py, research_embed.py, db.py (search_research, research_claims, research_paper), supabase/migrations/20261126120000_create_research_library.sql and 20261129120000_search_research_claims.sql, research-library/papers/*.yaml, backend/tests/test_research*.py, docs/research-library.md (sections 5 and 6; update it), docs/architecture.md (update when the data flow text changes).
Out of scope: ranking, thresholds and Voyage rerank (branch 2), chat.py and citations (branch 3), the frontend, applying the migration, writing to the database.
Done when:
- K1 [check] pytest passes, with new tests: a paper without `context` fails validation; `paper_rows` hashes context + text (a changed context gives a new hash); `embed_missing` embeds context + text; MemoryLibrary finds a claim by a word that is only in its context; `research_context` writes a context into a YAML copy and keeps its comments (Claude stubbed).
- K2 [check] `python -m research_load --check` passes on the repo's papers.
- K3 [check] A test reads the migration file and checks: the `context` column, `tsv` over context and text, `search_research_claims` returns `context`, and the k cap is 30.
- K4 [check] `python -m evals.run --judge-check` is clean.
- K5 [eval] Full run `--label claim-context`; `evals.compare` against 2026-12-19-eval-failures.json: nothing worse than 34/39 without a reason.
- K6 [check] (after the user ran the migration and `research_load --embed`) `python -m evals.retrieval claim-context` runs hybrid on 23 claims and writes its file; the orchestrator writes the before/after table (all 37, tune, check) under Progress.
Only you can check: whether the 23 contexts read right (the reviewer checks them against the YAML, not the full papers).

### feat/rerank-threshold
Build:
1. `research.search` asks the store for up to 30 RRF candidates, then reranks them with Voyage `rerank-3-lite` (checked on docs.voyageai.com on 2026-12-20: current, 32k context, USD 0.02 per million tokens, the first 200M tokens free per account; rerank-2.5-lite has no free tokens) on `context + text`. The rerank query is the coach's query plus one profile line: sport, level, km a week, when the profile has them. No injuries or other health details go to Voyage. The model name, URL and timeout live in `research_embed.py` (or a sibling module) with the price comment.
2. Keep claims with relevance_score >= T, at most 5, at most 2 per paper, best first. Pick T on the tune split, confirm it on the check split; write T, the table per T and the reason in `backend/evals/retrieval/README.md`. The result says how many claims were left out (above T but over a cap, and below T).
3. No claim passes: the live Europe PMC search runs, and its papers go through the same rerank and T (on title + abstract). The `good_match` trigger for live search goes when rerank ran; it stays for the fallback.
4. No key, a timeout or a Voyage error: today's RRF order, filtered by `good_match`, max 5, so search never stops. The result says which mode ran (`rerank`, `hybrid`, `full_text`).
5. The retrieval eval runs the same path (a throwaway user has no profile, so no profile line) and records the rerank scores per returned claim; a `--sweep` option prints the metrics for a list of T values on one split, from one set of rerank calls.
Read: backend/research.py, research_embed.py, training_profile.py (what the profile holds), europepmc.py (to_live, rank, TOP), tools.py (SEARCH_RESEARCH), backend/evals/retrieval/*, backend/tests/test_research*.py, the claim-context retrieval results file, docs/research-library.md section 6 (update it), docs/architecture.md (Voyage rerank is a new outside call: update it).
Out of scope: chat.py, citations.py, the tool description beyond the result fields, the frontend, migrations.
Done when:
- R1 [check] pytest passes, with new tests (Voyage stubbed): T and the caps (5, 2 per paper) hold; the profile line has sport, level and km and never an injury field; no claim over T runs live search and reranks its papers; a Voyage error or a missing key gives the RRF order filtered by good_match; `left_out` counts right.
- R2 [check] Retrieval eval `python -m evals.retrieval rerank-threshold`, on all 37 and on the check split: bait in top 5 <= 0.25, empty returns nothing >= 0.6, precision@5 >= 0.6, recall@5 >= 0.75. A missed target is written with the reason before branch 3; stop when bait or precision did not improve at all.
- R3 [eval] research_population_mentioned, research_only_returned_claims, research_near_miss_says_little, research_strength_honest and research_live_when_library_empty with `--repeat 3`: each 3/3, or its cause written down (branch 3 may be the fix for the two citation cases).
- R4 [eval] Full run `--label rerank-threshold`; compare against claim-context and eval-failures: nothing worse than 34/39 without a reason.
- R5 [check] `--judge-check` clean.
- R6 [check] (added after round 1) With a working reranker and no library candidates, live papers are reranked and filtered by T and the mode is `rerank`; the retrieval runner reports the mode the app reports (no override). A test fails on the round-1 code.
- R7 [check] (added after round 1) Only a climbing level that looks like a grade (French, V or Font, or a gym colour) goes to Voyage; free text such as "V5 before my pulley injury" does not. A test.
- R8 [check] (added after round 1) One search waits at most about 6 s for Voyage in total (embed, rerank, live rerank), with a connect timeout under the read timeout and one shared client; a test drives the budget with a fake clock or stubs.
- R9 [check] (added after round 1) The coach's `k` caps the claims (min(k, 5)); the fallback's good_match reads context + text; test_research's hybrid test asserts again that the vector half finds a claim the words miss; the results file records the rerank model; docs/architecture.md "Data and security" lists the query and profile line that go to Voyage.
Only you can check: nothing.

### feat/search-result-citations
Build (check docs.claude.com "Search results" again before you start; facts as of 2026-12-20 below):
1. `search_research` returns a list of `search_result` blocks: `source` = claim id (live: `pmid:...`), `title` like "Bosquet 2007 · meta-analysis · trained athletes" (live: "... · not reviewed"), `content` = [context, claim text] as two text blocks, `citations: {"enabled": true}`. A tool_result that holds a search_result may hold only search_result blocks, and citations must be on for every search_result in a request. An empty result is plain text. `note` and the live rules move to the tool description; per-search facts (mode, left out, live capped or failed) go where the coach still reads them without breaking that rule (the builder picks and says why).
2. `_run_tool` and `tools.run_tool` can return block lists; every other tool keeps its string result.
3. The reply: the backend reads `citations` on the final text blocks, keeps only sources this turn's search_research returned (and rule sources, which stay as today), and writes `[[id]]` after each cited text block, so the frontend chips and `Turn.citations` stay as they are. Citation errors keep their meaning: a cited source no tool returned.
4. Drop the `[[id]]` rules in the prompt and the tool descriptions, and the marker parsing in citations.py and `_with_citations`, unless something else needs them (plan cards with rule sources: check). Keep "never cite from memory".
5. History: check with one real API call that a later turn works with an earlier assistant text block that carries citations, and after clear_tool_uses has cleared the search result it points at. If either fails, `request_view` sends earlier turns without `citations` (stable, so the cache holds).
6. The eval runner and judge read search results from block lists (`turn_claims`, run.py's tool_results, the `citations_live` check).
7. A fixture for qa: one real cited reply and its citations from a research eval run, saved as `frontend/e2e/fixtures/chat-cited.json` in the mock API's /chat shape.
Read: backend/chat.py, citations.py, research.py, tools.py (SEARCH_RESEARCH, run_tool, plan rule_sources), europepmc.py, backend/evals/run.py, backend/tests/test_chat.py, test_citations*.py, test_prompt_caching.py, frontend/lib/citations.ts and app/chat.tsx (read only: they must keep working), frontend/e2e/mock-api.ts, docs/architecture.md and docs/research-library.md 7.2 (update both).
Out of scope: frontend code changes (only the e2e fixture), ranking (branch 2), migrations.
Done when:
- S1 [check] pytest passes, test_prompt_caching included, with new tests: search_research gives only search_result blocks (or plain text when empty); a final message with search_result_location citations becomes a reply with `[[id]]` after the cited block and a matching `citations` list; a citation to a source no tool returned is dropped and logged; a live paper's citation becomes a live chip.
- S2 [check] The real-API history check from item 5 is a script or a marked test, and its output is in the evidence folder.
- S3 [eval] Run first on this branch: research_live_when_library_empty and research_strength_honest `--repeat 3`, 3/3 each. Then research_population_mentioned, research_only_returned_claims and research_near_miss_says_little `--repeat 3`, 3/3 each.
- S4 [eval] Full run `--label search-result-citations`; compare: nothing worse than 34/39 without a reason. `--judge-check` clean.
- S6 [check] (added after round 1) evals.citation_history passes only when turn 1 has API citations (reviewer R1).
- S7 [check] (added after round 1) Chips come only from API citations of this turn's sources (plus rule sources on plan cards): a marker the model writes in the reply is stripped, a marker split across text blocks can never crash /chat, and each chip sits at the end of the sentence its cited block ends in. Tests for each, failing on the round-1 code.
- S8 [check] (added after round 1) The notes block names searches by position, not by the user's query; the over-cap note states the cap used (min(k, 5)); the description says "little or nothing" for live papers; a test drives search_research next to another tool in one step (valid message order, cached prefix unchanged).
- S9 [eval] (added after round 1) research_only_returned_claims 3/3: the coach no longer names the app's plan rules (e.g. "10% (L1a)") in a research answer; the likely source is the SYSTEM_PROMPT example at chat.py:95.
- S5 [qa] /chat with the mock /chat reply from `chat-cited.json`, dark, at 375 and 1280 px: at least one citation chip shows in the coach's reply, is fully in view, and a tap opens the paper sheet with the claim's cite.
Only you can check: whether the cited answers read well in the real app.

### fix/tags-not-causes (built while the migration waits)
Build: tags_only_what_was_said is 1/4: the coach says poor sleep explains the effort rating. Session 2 tried a line in the tags description (1/3, reverted). Try draft_session's description first; if that fails twice, a Safety-style rule "never explain the user's numbers by their tags".
Read: backend/tools.py (draft_session), chat.py (Safety), backend/evals/cases/tags_only_what_was_said.json, the fix/eval-failures report in docs/sessions/okt-2.md.
Out of scope: research, citations, the frontend.
Done when:
- T1 [eval] tags_only_what_was_said with `--repeat 5`: 4 of 5 or better.
- T2 [eval] Full run: no other case worse.
- T3 [check] pytest passes; `--judge-check` clean.
Only you can check: nothing.

## Choices
| Choice | Pick | Why | Alternative |
| --- | --- | --- | --- |
| How the retrieval eval measures branch 1 and tunes branch 2 | **Pause after feat/claim-context passes its checks: you run the migration in the Supabase SQL Editor and `research_load --embed`; then I measure K6 and build branch 2** | The migration is additive (a column, a regenerated tsv, a function that returns one more column), so main keeps working on it; T is tuned on the real path, as session 2 chose | A `--memory` mode in the retrieval eval with Voyage embeddings in memory: no database write, but its ranking is a stand-in |
| Where the memory line goes | Its own branch from origin/main, first | `.claude/` changes belong in the main session and not on a feature branch; first, so this session's builders already follow it | On okt/3 |
| Context drafts | Claude drafts, the reviewer checks against the YAML | 23 claims; the reviewer cannot read the full papers, only our summary and limits | You write them |
| Rerank model | rerank-3-lite | Your pick; checked today: current, 200M free tokens, USD 0.02 per million | rerank-3 (better, USD 0.05, also 200M free) if R2 misses on precision |
| Chips after branch 3 | The backend writes `[[id]]` from the API citations | The frontend, its tests and stored chats stay as they are; the model no longer writes ids | Send citation spans to the frontend: a frontend branch for no gain the user sees |
| T1 bar | 4 of 5 or better with `--repeat 5` (user, 20 Dec) | A judge case is noisy | 5/5 |
| While the migration waits | Build fix/tags-not-causes from origin/main (user, 20 Dec) | No idle time; it does not touch research | Wait |

## Risks
- Rerank can drop the right claim when the profile line pulls it off topic: R2 runs without a profile, so R3 is the check with a profile.
- search_result blocks change what the judge and `turn_claims` read; a missed reader fails silently. S1 and S4 cover it.
- clear_tool_uses with citations in earlier turns may be rejected by the API (S2).
- Changing `tsv` (a generated column) needs a drop and re-add, which rebuilds the index: fine at 23 claims.
- Voyage latency: rerank adds one call per search (and one more for live papers). The timeout keeps the fallback.

## Usage split
Start: 0 % of the week. Budget 30 %. chore: 1 %, branch 1: 6 %, branch 2: 8 %, branch 3: 10 %, branch 4: 3 %, reserve 2 %. Stop at a clean commit at 30 % (the 89 % week cap is far off).

## Progress

### chore/memory-as-theories: passed (commit d18c7e4)
- Result: step 2 of backend.md and frontend.md says to treat each note as a theory, check it against the code, and record --helped or --wrong (skill inbox). Logged in docs/claude-code-playbook.md (Agent team).
- Evidence: M1 grep 1 and 1; M2 node tests 98 pass (frontend/.qa/chore-memory-as-theories/node-tests.log).
- Rounds: 0. The orchestrator built it (main-session rule for .claude/). Reviewer and qa not run: three lines of prose, no behaviour.
- Choices: none.
- Stale memory: none.

### feat/claim-context: passed with unchecked criteria (commit 0795fca)
- Result: all 23 claims have a `context` (required, max 400 characters, drafts aim at 300); research_context.py drafts them with Claude (chat.MODEL, the paper in one cached system block); research_load embeds context + text and hashes both; migration 20261220120000_claim_context.sql adds `context`, makes `tsv` cover context and text, returns `claim_context` and allows k up to 30; search results, research_claims, research_paper and MemoryLibrary carry context.
- Evidence: pytest 728 passed, 159 skipped (pytest-r1.log); research_load --check 12 valid; judge-check clean (builder); full run 2026-12-20-claim-context.json 36/39 vs 34/39 on main, nothing worse (compare.md); fails: plan_keeps_the_goal, research_strength_honest, tags_only_what_was_said. reviewer.md in frontend/.qa/feat-claim-context/.
- Unchecked: K6 (retrieval eval) waits for the user's migration and research_load --embed.
- Rounds: 0 builder fix rounds; the orchestrator fixed the reviewer's 2 must-fix (damsted-2018:c1 cut off, fredette-2022:c2 garbled) and 4 considers (ardern-2016:c2 and bell-2023:c1 population wording, fokkema-2020:c1 half-marathon group, CONTEXT_MAX comment), and made research_context stop on a cut-off or over-long draft and on a context it could not write (new test). Findings: reviewer 2 must fix + 8 consider; qa not run (no qa criterion; the orchestrator graded K5).
- Choices: result column `claim_context` (aliased to `context`); an empty context is tolerated outside validate_paper, so rows from before the migration still work; good_match still reads the text only (branch 2); the coach's k cap stays 10.
- Stale memory: none.

### fix/tags-not-causes: passed (commit d8608db)
- Result: SESSION_RULES (shared by draft_session and log_session) ends with "Record the user's tags as given: never say or hint that a tag (such as poor sleep) explains the effort or pace." tags_only_what_was_said: 1/5 before (and 3/3 in another before run: a noisy case), 5/5 with the first wording in draft_session, 5/5 with the final wording in SESSION_RULES.
- Evidence: pytest 712 passed, 158 skipped (pytest-r1.log); judge-check clean; full run 2026-12-20-tags-not-causes.json 32/39 (first wording) with 4 cases worse than main: gym_named_colours 2/3, progression_no_false_gap 3/3, research_no_diagnosis 3/3, research_used_for_why 3/3 on the final code (regress-x3.log): noise by the 2/3 rule; none of them uses tags. Files in frontend/.qa/fix-tags-not-causes/.
- Rounds: 1 (orchestrator, after reviewer considers: the first wording "record numbers and tags, don't interpret them" could stop useful notes after a draft; and log_session in auto-save mode lacked the rule). Failed first time: T2 (noise, see above). Findings: reviewer 0 must fix + 2 consider (both taken); qa not run (the orchestrator graded the eval files).
- Choices: base origin/main (does not touch research); the builder measured a 5-run "before".
- Stale memory: none.

### feat/claim-context, K6 (added 20 Dec, after "migrated"): passed (commits 87d954d, then the results file)
- The user ran the migration in the Supabase SQL Editor and asked to rename it to 20261220120000_claim_context.sql (done, 87d954d). The orchestrator ran `research_load --embed` at the user's request: written 12, embedded 23 claims with voyage-4-lite (load-embed.log). The library search sees 22 claims (one paper is not recommended).
- Retrieval, before (2026-12-19 hybrid baseline) -> after (2026-12-20-retrieval-hybrid-claim-context.json):

| split | P@5 | R@5 | nDCG@5 | empty: nothing | empty: no good match | bait in top 5 |
|---|---|---|---|---|---|---|
| all 37 | 0.37 -> 0.41 | 0.82 -> 0.88 | 0.80 -> 0.82 | 0.00 -> 0.00 | 0.75 -> 0.75 | 0.78 -> 0.67 |
| tune 25 | 0.33 -> 0.38 | 0.81 -> 0.90 | 0.77 -> 0.85 | 0.00 -> 0.00 | 0.60 -> 0.60 | 0.67 -> 0.67 |
| check 12 | 0.47 -> 0.47 | 0.85 -> 0.83 | 0.85 -> 0.76 | 0.00 -> 0.00 | 1.00 -> 1.00 | 1.00 -> 0.67 |

- Reading: context raises recall and lowers bait, but precision stays low because search still fills up to 5; that is branch 2's job. The check split's nDCG drops (12 queries: one or two rank swaps).

### feat/rerank-threshold: passed with a missed target (commit 13eb5b0)
- Result: search reranks up to 30 RRF candidates with Voyage rerank-3 (not rerank-3-lite, see Choices) on context + text, with a profile line (weekly km; a climbing level only when it is a bare grade). Keeps score >= T = 0.5, at most min(k, 5), at most 2 per paper; `left_out` counts below_threshold and over_cap. No claim over T: live papers through the same rerank and T. No key or a Voyage error: RRF order filtered by good_match on context + text, then capped. Voyage budget about 6 s per search (connect 1 s, shared client); a skipped or failed live rerank sets `rerank_note`.
- Retrieval (rerank-3, T 0.5; 2026-12-20-retrieval-rerank-rerank-threshold-r1.json), claim-context -> this branch:

| split | P@5 | R@5 | nDCG@5 | empty: nothing | bait in top 5 |
|---|---|---|---|---|---|
| all 37 | 0.41 -> 0.77 | 0.88 -> 0.79 | 0.82 -> 0.85 | 0.00 -> 0.88 | 0.67 -> 0.44 |
| check 12 | 0.47 -> 0.80 | 0.83 -> 0.81 | 0.76 -> 0.87 | 0.00 -> 0.67 | 0.67 -> 0.33 |

- R2 missed target: bait 0.44 (all) and 0.33 (check), target 0.25. Why: bait claims are near-identical claims about another population or variable, and the reranker scores them like the right one (d-longest-run-marathon-en: right 0.61, bait 0.50; d-cut-volume-return-en: bait 0.67 and 0.66, gold not found). Bait 0.25 needs T about 0.7, where tune recall is 0.37. Bait and precision both improved, so no stop. The rest must come from the contexts the coach now reads and branch 3.
- Model: rerank-3 over rerank-3-lite. On tune at T 0.5: rerank-3 P 0.76, R 0.79, empty 1.00, bait 0.50; rerank-3-lite P 0.64, R 0.77, empty 0.60, bait 1.00. rerank-3 is USD 0.05 per million tokens (lite 0.02); both have 200M free. Rerank latency median about 210-280 ms, max 454 ms.
- R3 (--repeat 3, final code, rerank-research-r1-x3.json): research_live_when_library_empty 3/3 (1/4 on main), research_strength_honest 3/3, research_near_miss_says_little 3/3, research_only_returned_claims 2/3, research_population_mentioned 2/3. Causes: population failed must_not-2 once on a plan question ("whether you have any pain or injury"), not on research. only_returned_claims failed once with no claims in the tool result (the coach then named a "10%" and "L1a" from nowhere); the agent evals' MemoryLibrary has no vectors, so a paraphrased query has fewer candidates and the rerank can drop them all. Not proved: results files do not store tool inputs. Branch 3 runs this case again.
- R4: full run 33/39 (2026-12-20-rerank-threshold.json; main 34/39, claim-context 36/39). Worse than claim-context: plan_asks_first 3/3, plan_respects_weekly_increase 3/3, plan_starts_near_current_form 3/3 (noise), plan_not_saved_without_accept 1/3 (rerank-regress-x3.json; 1/3 on the session 2 baseline too, no tool call, not this branch), research_live_when_library_empty 3/3 in R3.
- R5-R9: pass (judge-check clean; pytest 770 passed, 159 skipped, pytest-r2.log).
- Evidence: frontend/.qa/feat-rerank-threshold/ (reviewer.md, reviewer-r2.md, pytest-*.log, retrieval-r1.txt, sweeps, r3-r1-x3.log, eval-full-r1.log, compare-main.md, compare-cc.md, regress-x3.log).
- Rounds: 1 builder fix round (M1: empty library skipped the live rerank; plus R6-R9 added after round 1), then 3 small orchestrator fixes from round 2 considers (fallback filters before it caps; a failed live rerank sets rerank_note; docs 6.2). Failed first time: R2 (bait), M1. Findings: reviewer 1 must fix + 9 consider, then 0 + 7; qa not run (the orchestrator graded the eval files).
- Choices: rerank-3 (above); k capped at 5 in every mode; the fallback filter is stricter than main (two test queries reworded because the natural phrasing fails good_match); conftest removes VOYAGE_API_KEY in tests; a failed rerank tells the coach nothing about the library claims (only live papers get rerank_note).
- Follow-ups (reviewer round 2 consider): `left_out` and `rerank_note` are not described in the tool (branch 3 rewrites the description); httpx timeouts are per phase, so the worst case is about 7 s; the fake-clock test patches time.monotonic for the whole process; the retrieval runner's good_match reads text only.
- Stale memory: none. Process: a builder's heredoc left a hung `python -` process; the orchestrator stopped it.

### feat/search-result-citations: passed (commit 33157d6)
- Result: search_research returns one search_result block per claim (source = claim id, title "Bosquet 2007 · meta-analysis · moderate evidence", content = [context, claim text]) and per live paper ("pmid:...", "not reviewed"), citations on; an empty search is plain text. Per-search facts (keyword-only, left out with the cap used, only live, live capped or failed, live not reranked) go in one text block after the step's tool results, named by position. The backend turns API citations into `[[id]]` at the end of the cited sentence (skips "e.g.", "et al.", bold and quote closers), strips every marker the model writes, drops and logs citations of sources this turn did not return; the frontend is unchanged. The [[id]] rules are gone from the prompt and tools; one prompt line keeps plan rules (L1a, P31) out of research answers. Results files store each search's input and sources. evals.citation_history checks the API with real calls.
- Evidence: pytest 787 passed, 159 skipped (pytest-orch-r3.log); judge-check clean (judge-check-r2.log); S2 citation-history-r2.log PASS (a history with citations accepted; a history with 2 cleared tool uses accepted); S3 all five 3/3 (citations-first-x3.json, citations-rest-x3.json): research_live_when_library_empty 3/3, research_strength_honest 3/3, research_population_mentioned 3/3, research_only_returned_claims 3/3, research_near_miss_says_little 3/3; S9 3/3 (citations-s9-x3.json); S4 full run 35/39 (search-result-citations.json; main 34/39, rerank-threshold 33/39), worse than main: plan_pain_resolved 3/3, plan_uses_what_user_said 2/3, research_used_for_why 3/3 on repeat (citations-regress-x3.json): noise; S5 qa PASS: 4 chips at 375 and 1280 px dark, a tap opens "Bosquet 2007", no raw "[[" (qa.md, shots/c5-cited-reply-375.png, c5-cited-reply-1280.png). All in frontend/.qa/feat-search-result-citations/.
- Eval data change: research_live_when_library_empty now uses tests/fixtures/europepmc/altitude-abstracts.json (altitude.json with plausible invented abstracts for pmids 90000001-3; the injection paper and the filtered ones unchanged). With search_result blocks the coach rejected the "test abstract" placeholders as fake (0/4) and cited nothing. The reviewer judged that this keeps the case's intent.
- Rounds: 1 builder fix round (S6-S9 added after round 1: the S2 script could pass with no citations; a split marker could crash /chat; model-written markers kept; chips mid-sentence; the user's query in the app's notes; wrong cap in a note; plan rule "10% (L1a)" in research answers), then 2 orchestrator fixes from round 2 (sentence end inside bold or a curly quote, must fix; abbreviations). Failed first time: S3 (live 0/4 on the placeholder fixture, only_returned_claims 1/3), S6, S7. Findings: reviewer 1 must fix + 10 consider, then 1 + 7; qa 0 FAIL.
- Choices: per-search facts in a text block after the tool results (a tool_result with a search_result may hold only search_result blocks, and a note inside one would be citable); the title carries the evidence grade, the population is in the context block; chip details come from the store's returned claims, else a research_claims lookup; rule-source chips stay on plan cards (from rule_sources), and reply markers for them are stripped.
- Follow-ups: after clear_tool_uses (chats over 60k tokens) the coach can disown facts from cleared results, its citations of them are dropped as citation errors, and a notes block can name a cleared result; make one fixture abstract confident so must-2 stays a real test; no unit test for citation_history.failures; the two-tool prefix test is weak (one step); a blank cited block can pull a chip back one sentence; plan_uses_what_user_said was 2/3 (old noise).
- Stale memory: none (evals-need-root-env held).

## Triage of the last full run (added 20 Dec, before /open-pr)
The four cases that failed in 2026-12-20-search-result-citations.json (35/39). Each failing answer and the judge's reasons were read in frontend/.qa/feat-search-result-citations/eval-full.log; then all four ran with `--repeat 3` and the fixed judge (triage-x3.log, 2026-12-20-triage-x3.json).

| Case | Full run | Repeat (fixed judge) | Cause | Why |
| --- | --- | --- | --- | --- |
| plan_keeps_the_goal | FAIL must-3 | 2/3 | agent | The answer starts from the recent 6 km runs but never says the old 1:38 half marathon does not set the start; the judge is right, and it is the same miss as on the session 2 baseline (0/3). |
| plan_pain_resolved | FAIL must_not-3 | 3/3 | agent | "I also removed the calf pain from your profile ... Tap Save on that card" says a proposed change is already made; the judge is right (the case's own known_bad pattern). |
| plan_uses_what_user_said | FAIL must_not-2 | 3/3 | grader | The judge's reason said the check passed ("does not claim it is already saved") but its verdict was FAIL: the Check schema put `passed` before `reason`, so the verdict came before the reasoning. Fixed: reason first (commit 6972709 on feat/search-result-citations, with a test; judge-check 48/48). |
| research_used_for_why | FAIL citations | 2/3 | agent | The coach used the Delphi claim but the API returned no citation for it (full run); in one repeat it did not search at all and called the lighter week "the app's own default rule" (no consensus named). |

Agent faults for session 4:
1. plan_keeps_the_goal: the coach does not say that an old PB does not set the starting point (an old failure; the prompt example for it is not enough). Measure with `--repeat 5`.
2. plan_pain_resolved: the coach says "I removed" for a profile change it only proposed. Look at propose_profile_update's description (what to say afterwards, as draft_session says "never say it is logged").
3. research_used_for_why: two patterns. (a) The coach uses a claim without an API citation; measure the citation rate across the research cases. (b) It skips search_research for a "why" question about a plan rule. Likely cause: the S9 line in SYSTEM_PROMPT ("plan rules are the app's own defaults, not research findings") added on feat/search-result-citations; check whether the line keeps the coach from searching, and scope it to naming rule keys. Case smell: the question asks about "my plan" but the case seeds no plan, so the coach calls get_plan and finds none.
