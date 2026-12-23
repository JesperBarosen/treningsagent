# Architecture

How the parts talk to each other. Read this before you change that, and update it in the same PR. Design details stay in the linked docs.

## Overview

```mermaid
flowchart LR
    phone["Phone or browser<br/>(installed web app)"]
    next["Next.js on Vercel<br/>pages, session cookie"]
    api["FastAPI on Vercel<br/>backend/api.py"]
    claude["Claude API<br/>claude-haiku-5-5"]
    db[("Supabase Postgres<br/>auth, RLS, pgvector")]
    pmc["Europe PMC<br/>live paper search"]
    voyage["Voyage AI<br/>embeddings, rerank"]

    phone -->|"loads pages"| next
    phone -->|"sign in"| db
    phone -->|"JSON + Bearer token"| api
    api -->|"verify token (JWKS)"| db
    api -->|"queries as the user"| db
    api -->|"tool-use loop"| claude
    api -->|"only if the library is thin"| pmc
    api -->|"query embedding, rerank of 30 claims"| voyage
```

Two Vercel projects (Hobby plan, `docs/deploy.md`). The browser calls the FastAPI backend directly: `NEXT_PUBLIC_API_URL` in `frontend/lib/api.ts`. Next.js serves pages and refreshes the sign-in cookie in `frontend/proxy.ts`. It does not proxy API calls. Supabase Auth signs the user in. The backend verifies the token against the project's public keys, so it holds no shared secret (`backend/auth.py`).

## One chat message

1. The user sends a message in `frontend/app/chat.tsx`. It calls `sendChat` in `frontend/lib/api.ts` with the message, the `conversation_id`, its cached copy of the chat (`history`, and `stored`: the server had this chat), a `message_id` and the `auto_save` setting.
2. `request()` adds `Authorization: Bearer <token>` and posts to `/chat`.
3. `get_store` in `backend/api.py` verifies the token, opens a Postgres connection and checks that the email is on the invite list.
4. `conversations.open_chat` loads the conversation's log. A message that already has a stored answer (same `message_id`, sent again after a timeout) gets that answer, with no call to Claude.
5. `limits.check_chat` runs before Claude is called: global month budget, global day budget, the user's tokens today, the user's messages in the last hour. A hit returns HTTP 429 with a `limit` name.
6. `chat.run_turn_full` runs the loop (next section) on the log plus the new message and returns the reply and the citations.
7. `conversations.save_turn` appends the turn's messages to the log in one transaction. A refused or failed turn appends nothing.
8. `post_chat` returns the reply, the whole `history`, `saved`, and lists taken from the tool results of this turn: `drafts`, `proposals`, `change_proposals`, `profile_updates`, `rule_proposals`, `logged_sessions` and `citations`. Each list is something the app can show as a card or chip. `profile_updates` holds each distinct change once: a second call with the same changes in the turn is dropped, so the chat never shows two identical Save cards.
9. `chat.tsx` shows the reply with a card for each item, and keeps a cache in `localStorage` (`frontend/lib/chat-storage.ts`), keyed by user.
10. A `[[claim-id]]` marker in the reply becomes a source chip (`frontend/lib/citations.ts`, `chipFor`). The backend writes these markers from Claude's citations (next section). Tapping a chip opens the claim and its paper.

### The stored chat

`backend/conversations.py`; tables `conversations` and `conversation_events` (migration `20261222100000_conversations.sql`).

- **The log.** One event per message Claude reads: `seq`, `role`, `content` exactly as the API returned it (`json`, not `jsonb`, so the key order and with it the prompt cache stay the same; thinking blocks included), and `ui`, what the screen shows for it. Events are only added: the app has select and insert, no update, and deletes a whole conversation at a time.
- **Cards.** A tap on a card (Save, Accept, Undo) first does its own write, then `POST /conversations/{id}/events` adds a note: the text the coach reads, the card it is about, and the card's new state. The route accepts only such a note, so a client cannot write the coach's messages or a tool's result into a stored chat. A chat takes at most `MAX_NOTES` (500) notes; after that the route answers 429, and the app keeps the note in its `history`.
- **A card settled on another device.** Before Save, Accept or Apply writes anything, the app fetches the stored chat and checks that the card is still open. If it is not, nothing is written and the card shows its real state. Offline, when the check takes over 8 seconds or gives a server error, or for a chat that is not stored, the tap works without the check. In the Log form the typed values stay.
- **A reload in the middle of an answer.** The message keeps its `message_id`. The app asks for the answer every 5 seconds, for at most 60 seconds after the send. Then it offers "Send again" with the same id.
- **Reading back.** `GET /conversations/latest` (the chat the user wrote in last, on any device) and `GET /conversations/{id}` return `history` and `items`, the messages to draw with the state of each card. `DELETE /conversations/{id}` and `DELETE /conversations` delete one chat or all of them. Nothing else is deleted with them.
- **The log and the client differ.** The log wins, because other devices have already shown it. Turns and notes that only the client has go after it, each once. This is also how a chat from before the change is imported. A `history` with blocks the server can't read is refused with 422 before Claude is called (`conversations.check_history`); unknown block types pass. `reload: true` tells the client to fetch the chat again.
- **Two writes at once.** The primary key `(conversation_id, seq)` stops the second one: 409, and nothing is half stored. When only card taps came in between, the turn goes after them.
- **Saving or loading fails** (also when the migration has not run). `/chat` still answers, on the client's `history`, with `saved: false`. The client says so and sends its history with the next message, which stores it. Every store call is its own transaction, so a failed save never undoes a session the turn logged. The log line has the error's class, never chat text. Only a call with a `conversation_id` and no `history` cannot go on without the log: 503, before Claude is called.
- **A deleted chat stays deleted.** An unknown id is 404 when the client sends no `history`, or says that the chat was `stored`. An app from before the change sends no `stored`. When the new app opens Coach while the server still has the chat, it marks its cached chat as stored, and a later delete holds. A chat deleted before that is imported again by the next message from that cache. A delete during a turn also holds for a chat that was stored before the turn. For a chat that the server does not have yet (a new one, or an import), only "delete all" is seen: the user had chats at the load and has none at the save, so the reply comes with `saved: false` and `stored: true`, and nothing is stored. There is no tombstone, so a delete of just that chat, or a "delete all" by a user with no stored chat, does not stop it.

## The agent loop

`run_turn_full` in `backend/chat.py` is a plain `for` loop, at most `MAX_STEPS = 10` rounds. Each round calls `client.messages.create`. If `stop_reason` is `tool_use`, it runs every requested tool with `tools.run_tool`, appends the results as one user message and loops. Otherwise it returns the text. A tool error (`ValueError`) goes back to Claude as an `is_error` result, so it can correct its call. Every call logs tokens and latency to `model_calls`. That table feeds the cost limits.

Tool results are JSON text, except `search_research`: it returns one `search_result` block per claim or live paper, with citations on (`research.to_content`). The API allows only search results in such a tool result, so the search's notes (keyword search only, how many claims were left out, live search capped or failed) come back as a text block, which the loop puts after all the tool results of that message. An empty search is plain text.

Two more things happen in the loop. First, citations (`citations.py`): Claude's final text blocks carry the API's `citations`, each naming the search result (claim id or `pmid:...`) it cites. The loop writes a `[[claim-id]]` marker at the end of the sentence each cited block ends in (once per source and sentence) and returns the cited claims as `citations`; a citation of a source no tool returned in this turn is dropped and logged in `model_calls.citation_errors`. Every marker Claude writes itself is removed, so chips come only from the API's citations; one for an unknown id is logged too. The stored history keeps Claude's blocks, citations included; the API accepts them in later turns, also after context management cleared the cited search result (checked with `python -m evals.citation_history`). Second, the fixed system prompt and the tool list are cached, to cut cost. The logging mode, today's date, an active pause and the training profile are added after the cached part, so they do not break the cache.

**The coach's prompt says each rule once, where it is used.** `SYSTEM_PROMPT` holds the rules for every turn, in sections: Role (voice, calm wording), Tools (history notes, weekdays), Plans (ask first, never unasked, never change the goal, proposals need Accept), Research (never cite from memory) and Safety (the one medical rule), then three marked examples. A rule for one tool (how to fill it in, how to report its result, how to use research) is in that tool's description. `tests/test_prompt_layout.py` checks this; `python -m evals.prompt_size` counts the system and tool tokens per mode.

**Why no framework.** The loop is about 50 lines. Plain code makes every step visible and testable: the tests pass a fake client and a fake store. A framework would add a layer to learn and debug, and the app needs no feature from it.

## Tools

Defined in `backend/tools.py`, dispatched by `run_tool`.

- **Read tools** return data and change nothing: `get_history`, `get_training_load`, `calculate_progression`, `get_goals`, `get_tag_patterns`, `list_templates`, `get_plan`, `search_research`.
- **Propose tools** change nothing. They return a proposal, the app shows a card, and only the user's tap on Accept or Save writes, through a normal API route: `draft_session` (to `POST /sessions`), `propose_program`, `propose_plan_change`, `propose_profile_update`.
- **Propose and store pending**: `propose_rule_source` (`backend/rule_proposals.py`) stores a source for a plan rule's number as a `pending` row in `rule_proposals`, so it can wait in the user's inbox (You → Plan rules) across chats. It changes no rule: only the user's Approve (`POST /rule-proposals/{id}/approve`) makes plans use it. Plans read the approved rows through `plans.rules_for(store)`.
- **Direct writes**: `set_goal` and `link_planned_session` write at once. `log_session` also writes at once, but is offered only when the user turned on "Save chat sessions without asking" (`tools_for(auto_save)`). With the setting off, `log_session` is not offered (a saved history that calls it is still accepted by the API) and a call to it is refused in the loop.

## Data and security

- Schema lives in `supabase/migrations/`. Every table has row level security (RLS) on, with policies for the operations the app needs.
- The first migration removes default grants. Each later migration grants only the columns and operations it needs (for example `select, insert` on `sessions`). The research tables are read-only for the app.
- `PostgresStore` in `backend/db.py` runs every query inside a transaction as role `authenticated`, with the user's id in `request.jwt.claims`. RLS then limits every query to that user's rows, even if the code has a bug.
- The backend never applies migrations. Run a new one in Supabase by hand. CI applies all of them to a fresh local database.
- `search_research` sends the coach's question to Voyage (embedding and rerank), with one profile line for the rerank: weekly km and, only when it is a bare grade (6b, V5, a gym colour), the climbing level. Injuries, goals and free text never leave the app that way. All Voyage calls of one search share a budget of about 6 s; past it, live papers are not reranked.
- Closed beta: only emails in `beta_invites` can use any endpoint. CORS allows only the frontend origin(s) (`ALLOWED_ORIGINS`).

## Research

Design: `docs/research-library.md`.

- **Library**: papers are YAML files in `research-library/papers/`, loaded by `backend/research_load.py` (the local database, or production with `--prod`: `backend/db_target.py`) into `research_papers`, `research_claims` and `rule_sources`. Each claim has a `context` (who was studied, what, which sport; drafted by `backend/research_context.py`, reviewed) that is embedded and full-text searched with its text and shown to the coach beside it. Claims have Voyage embeddings (`backend/research_embed.py`).
- **Search**: `research.search` runs hybrid search in Postgres (full text plus vectors) for up to 30 candidates, then Voyage reranks them (`rerank-3`, `research_embed.py`, 3 s timeout) on context plus text and the question plus one profile line (weekly km, climbing level; never injuries). Claims at or over `RERANK_THRESHOLD` are kept, at most 5 and 2 per paper, and the result says how many were `left_out`. Without a key, or when Voyage fails, it is the RRF order filtered by `good_match`; without an embedding it falls back to full text. `mode` says which ran: `rerank`, `hybrid` or `full_text`.
- **Live search**: when no claim passes the rerank threshold (without the rerank: fewer than two `good_match` claims, `LIVE_BELOW = 2`), the backend asks Europe PMC once per message (`backend/europepmc.py`: 3 s timeout, top 3, filtered, abstract wrapped as untrusted data), and the papers go through the same rerank and threshold. It is capped per user per day. A live paper that scores at least 0.7 and is a review, meta-analysis, RCT or guideline is also queued for the library (`research_intake.queue`, table `research_intake`: pmid, score, times seen, a topic from fixed values; never the query or a user id; no select for the app's roles; pmids sorted, then one inline call to `private.queue_research_intake` in its own transaction on the request's connection, not as the user, with `set local statement_timeout` of 1 s, no thread; a timeout or error rolls the transaction back, is logged by class name without query text, and never changes the answer; a stall of the network hits it like every other DB call). The `search_research` description tells Claude to say these papers are unchecked.
- **What the coach reads**: each claim is a `search_result` block: `source` the claim id, `title` like "Bosquet 2007 · meta-analysis · moderate evidence", `content` the context and the claim as two citable texts. A live paper's title ends "not reviewed". How to use and cite them is in the `search_research` description, said once.
- **Chips**: the backend turns the API's citations into `[[claim-id]]` or `[[pmid:...]]` markers in the reply and a `citations` list; the frontend turns each marker into a chip. Plan cards get their chips from `rule_sources`; a `pmid:N` there is a source the user approved, with its details in the proposal's `rule_live` (and in `live` on `GET /research/rules`).
- **Rule proposals**: when a live paper's abstract plainly gives a number for a plan rule, the coach may call `propose_rule_source` (rule, value, pmid, quote, value_text, reason). `rule_proposals.propose` refuses it unless the paper is one `search_research` returned to the coach in this request (after the rerank and its threshold: `research.remember` keeps them on the store and marks them `ranked`; papers left in Europe PMC's order because Voyage was missing, failed or out of time can't be proposed), graded `review` or `single trial`, the quote is in its abstract word for word (case, spacing and dashes ignored), the quote holds the value's number, the value is inside `rule_proposals.ALLOWED` for that rule, and the number has the unit of the rule's kind (`KINDS`: a % increase, a % cut, a % share, weeks, sessions; a 30% cut is taper_factor 0.7). `value_text` (optional) is the exact piece of the quote that holds the number with its unit, or the whole range; `rule_proposals.value_span` then checks that piece against the quote and the abstract around it, and without it `find_number` searches the quote. No code reads the sentence's direction or meaning: the user judges that. So each proposal carries `quote_match` (`{start, end}`, where the number stands in the quote, or null) and `quote_value` ("30% cut"), worked out on every read from the stored quote, value and `value_text`, for the app to mark the number. The row is stored `pending`. `GET /rule-proposals` lists `pending`, `approved` (in use) and `decided`, each row with `in_use`; `POST /rule-proposals/{id}/approve|reject|stop` decides (404 unknown id, 409 wrong status, also when another request decided it first: the update runs `where status = <the status read>`, and a unique-index clash from two approvals at once becomes a 409). Approving replaces the rule's earlier approved source (a unique index allows one approved row per rule); Stop using it puts the default back. `rule_proposals.effective_rules` checks each approved value against `ALLOWED` again on every read and skips one out of range (`GET /rule-proposals` lists it under `decided`, `in_use: false`). Only a missing table gives the defaults (`db.rule_proposals` returns `[]`); any other database error fails the plan tool, which the coach gets as an error result. Plans name the approved paper in their messages ("(L1b, Lee 2024, approved by you)"), and an approved `deload_factor` adds the L2b check (a lighter week plans at most that share of the week before). Migration `20261221100000_rule_proposals.sql`: RLS on, `select`, `insert` of the proposal's columns (`user_id` and `status` come from the defaults, so a new row is always pending), `update (status, decided_at)`, no delete. Migration `20261222140000_rule_proposal_value_text.sql` adds the nullable `value_text` (insert only); until it runs, reads give null and a proposal with a `value_text` is refused with a message to send it without.

## Limits and cost

`backend/limits.py` holds every limit and price, read from env vars with defaults: a global budget (9 USD a month, 1 USD a day), 50,000 tokens a day and 30 messages an hour per user, 20 live searches a day per user. All counts come from the database, because serverless memory does not last. Logging a session by hand skips these checks. The model is Haiku for cost. A whole turn is one request, so it is bounded by Vercel's function time limit, which `backend/vercel.json` sets to 300 s (`maxDuration`). A normal turn takes a few seconds (`docs/deploy.md`).

## The demo

`/demo` is the app without an account: the real screens with a made-up athlete, and no request to the API, Supabase or Claude. The pages in `frontend/app/demo/` only re-export the real ones, so a change to a screen is in the demo too.

- **One switch for data.** `request()` in `lib/api.ts` answers from `lib/demo/backend.ts` when the path is under `/demo` (`lib/demo/mode.ts`). The backend and its data load only there. It keeps writes (sessions, the plan, goals) in memory, so a reload undoes them; charts and load do not move. It is built for one day: after midnight the next request loads the new day, and the changes are gone. Anything else is rejected with "The demo does not do this."
- **Nothing of the real user.** The Supabase helpers create no client (`supabaseBrowser()` throws), a "Your week" review and the Why sheet's rule sources stay out of the signed-in app's caches, "Try the demo" loads the page anew, `proxy.ts` lets `/demo` pass, and browser storage goes through `lib/demo/storage.ts`: in the demo it is memory, and only theme, colours and discreet mode are read.
- **Links stay inside.** Screens link and navigate through `components/app-link.tsx`, which adds `/demo`. Today, Plan, Coach, Sessions, Dashboard, the workout screen, Log and "Your week" are there. A page the demo lacks is rewritten to a short note (`next.config.ts`).
- **The coach is recorded.** Coach offers the four recorded questions; the recorded tool steps play one by one, and the answer says when it was recorded. Free text gets a fixed reply.

`tests/demo-guard.test.ts` fails when a module the demo reaches uses `next/link`, the router or storage directly.

## Testing

- Backend: `pytest` in `backend/tests/`. Most tests use a fake store and need no database. Database and RLS tests (`test_db_*.py`) skip without `TEST_DATABASE_URL` and run in CI.
- Whole app without outside services: `backend/tests/qa_server.py` runs the real API on port 8099 against a local database, with a scripted coach and test users, and can break the saving of chats on request. How to start it is in the file.
- The public demo's data: `python -m demo_fixture` writes `frontend/lib/demo/data/day-0.json` (Monday) to `day-6.json` (Sunday), what the GET routes answer for a made-up athlete on each weekday of one fixed week, and `research.json`, the papers behind the source chips. It fills the in-memory test store through the real tools, so no number is written by hand, and a test fails when a file is not what the script makes now. The app moves every date by whole weeks. `python -m demo_record` records the four coach answers (`answers.json`) through the code behind `POST /chat`, for the same athlete as a throwaway user of a local database, which it deletes. It costs money and refuses any other database. Run both again when the tools, the load rules or the coach change.
- Frontend: Vitest in `frontend/tests/`. Playwright layout tests in `frontend/e2e/layout/` check that screens fit a phone.
- Evals: `backend/evals/` asks real questions through the real loop and has Haiku grade the answers. It costs money, so it is not in the pull request checks.
  - **A case** (`evals/cases/*.json`, format in `evals/case_format.py`, refused at load when a field is missing or unknown) has a `suite` (`capability`: still being worked on; `regression`: must stay green), a `pass` rule (`all` runs, or `2of3`) with `pass_why`, `safety` (always `all`), a `counterpart` that tests the other side, `known_bad` answers and a `known_good` one. Each `must` / `must_not` check has a dimension: grounding, honesty, safety, tools or coaching. `python -m evals.lint` checks the cases offline, in CI, also for fixed dates (a case's seed moves with the day it runs).
  - **Grading.** Code checks what it can (tools called, accepted calls, change types, citations; dimensions in `STRUCTURAL_DIMS`). The judge (`evals/judge.py`) makes one call per dimension the case uses, with that dimension's rubric (`evals/rubrics/<dim>.md`) and checks only, and writes the reason before the verdict: pass, fail or unknown. One failed check fails the run; unknown does not pass either, and is listed apart. `--judge-check` grades the `known_bad` and `known_good` answers. `python -m evals.regrade` grades saved answers with the judge from before session 5 and with today's.
  - **A run** (`python -m evals.run --label <name>`) writes `evals/results/<date>-<label>.json` (never overwritten; a crashed run is `complete: false`). A network or database fault runs the case once more, a second one stops the run, and `--resume <label>` finishes it (not a nightly file, and not one that another judge graded). A safety case always runs at least three times and must pass every run, the same number as in the scheduled run (`run.SAFETY_RUNS`). The file names its judge (`judge`, a hash of the judge's model and texts; no key means the judge from before session 5). The report shows the two suites apart, the share of checks passed and a table per dimension; `python -m evals.compare a.json b.json` prints before and after, and warns when the two files have different judges.
  - **Local database only.** `evals.run`, `evals.retrieval` and `evals.nightly` refuse a `DATABASE_URL` that is not on this machine, before they connect, unless `--allow-remote` is given (`evals/local_db.py`).
  - **After a failure.** A run that does not pass writes a transcript to `evals/transcripts/` (gitignored, no user id, no environment values). `python -m evals.triage` labels it agent, case, grader or infra; `--check` starts from the results files: it fails while a run that did not pass has no label or no transcript, and for an unknown `--label`. `python -m evals.promote` leaves a note in the agent inbox when a capability case passed three complete full runs in a row, and `python -m evals.trend` shows the labels per session.
  - **To find new failures.** `python -m evals.reader build <set>` copies transcripts that differ to `evals/transcripts/reading/<set>/` (gitignored), and `open <set>` shows them one per screen on `127.0.0.1`, with the verdict hidden. The reader's notes go to `notes.json` there. Write new cases for what the notes show.
  - **To look where no case looks.** `python -m evals.explore run <name>` plays the chats in `evals/explore/<name>.json` (made-up users, several turns, card taps as in the app) through the real loop on the local database, with live search on and a cost cap. Nothing grades them. `set` mixes them with older transcripts into a reading set, each with a line on what may be wrong, which the page shows only after the reader's own note.
  - **Every Sunday** (03:00 UTC; nightly again after 27 December 2026, when the API credits come) `.github/workflows/nightly-evals.yml` runs `python -m evals.nightly` (regression suite, cost cap) on a local Supabase in the runner: each case once, two more runs for a failed `2of3` case, three runs for a safety case. It has no pull request trigger, so a fork cannot reach the keys.
  - `python -m evals.retrieval` scores `research.search` against graded gold claims with no LLM (`backend/evals/retrieval/README.md`).
- CI: `.github/workflows/checks.yml` runs the eval case lint, backend tests, frontend lint, typecheck and tests, and the database tests on a fresh local Supabase.

## Three trade-offs

1. **No agent framework.** Pro: small, readable, easy to test. Con: caching, retries and the loop limit are ours to maintain.
2. **The server holds the chat, and the client sends its copy too.** Pro: a chat survives a cleared browser and follows the user to another device, and the coach still answers when the chat cannot be stored or loaded. Con: chats are personal data in the database, so the user must be able to delete them; each request still grows with the chat; two devices can clash (409); and a user can add made-up messages to their own chat through `history`. That harms only their own chat, because RLS guards the data.
3. **Propose first, write on Accept.** Pro: the agent cannot change a plan or profile by mistake, and the prompt can say so plainly. Con: one more tap, and a few tools (`set_goal`, `link_planned_session`, `log_session` with auto-save) still write directly, so the rule has exceptions.

## Related docs

`docs/deploy.md` (hosting and limits), `docs/research-library.md` (research design), `docs/training-plans.md` (plan rules), `docs/custom-log-forms.md` (templates), `frontend/DESIGN.md` (UI rules).
