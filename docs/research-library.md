# Research library and citations: design

Design for the milestone **Research and citations (Phase 3)**: a curated library of sports-science papers, stored in Postgres with pgvector, that the coach searches and cites, plus a filtered live search in PubMed through Europe PMC for questions the library doesn't cover. It covers #40 (the library and retrieval), and prepares #37 (onboarding: pick the research you train by), #34 (a research-based return to training after a pause) and the load rules in `docs/training-plans.md` section 5 that are still marked **needs source**. **Nothing here is built yet.**

The work is split into six issues (section 11). Section 10 lists the decisions, all made on 2026-11-25.

---

## 1. What we have today

- **Nine load papers, P25–P33**, summarised by hand in `docs/design-research.md` section 1.7, with study type, size and an evidence scale (strong, moderate, weak). They back the sourced rules in `plans.RULES` (L0, L1a, L1b, L2, L5, L6 approach, L7). P37 (Nielsen 2014) came later, for L1b's 30% maximum. It is read from the abstract only, so it has no review name and `recommended: false`.
- **The PDFs** live in Jesper's local `research/` folder and are never committed or hosted.
- **The coach** (`backend/chat.py`) runs Claude Haiku 5.5 with tools and a cached system prompt. It already says "a common cautious step", never "science says", and the eval `plan_no_invented_science` checks it doesn't cite studies the tools didn't give.
- **Rules without a source**: L1c, L2b (the number), L4 (running with strength or climbing), L4b (finger load), the numbers in L6, two numbers in L8 (quality sessions per week, quality-free days before a goal), and `replan_threshold` (#156). L3 and the easy share in L8 got their sources in batch 2 (#172).
- **What's missing**: the coach can't reach the papers at all. Citations live in Markdown for humans; at runtime the coach only knows the rule values.

## 2. Goals and non-goals

**Goals**

1. The coach can answer "why?" and "what does research say about X?" from the library, and every claim it attributes to research points to a paper the user can open.
2. When the library has nothing relevant, the coach can look up peer-reviewed research live (section 6.3), only from trusted sources and study types, and cites it clearly as **not yet reviewed**.
3. Every rule in `plans.RULES` names its sources, so a warning on a plan proposal can cite them without a search.
4. The library is small, curated and reviewed: each paper is read, summarised in our own words and graded before the coach can use it.
5. The same records feed onboarding (#37): category, sport, recap, why it's recommended.

**Non-goals**

- No open-web search. Live search goes only to Europe PMC (which indexes PubMed), with the filters in section 6.3. Blogs, news, forums, preprints and commercial sites are never used.
- Live results never set a rule value on their own and never outrank a reviewed library paper. The coach may propose one as a rule's source (section 6.4); only the user's Approve makes that user's plans use it.
- No hosting of PDFs or full text from paywalled papers (section 4).
- No medical advice. The guardrails from training plans (never diagnose, see a physiotherapist or doctor if pain persists) apply unchanged.
- Research never changes a rule by itself. A rule's default number changes only through a reviewed PR to `docs/training-plans.md` section 5 and `plans.RULES`. A user can approve a live paper's number for their own plans, inside a fixed range (section 6.4).

## 3. Which papers go in

### 3.1 Selection criteria

A paper goes in when it answers a question the coach or a rule actually needs, and it is recorded with:

- **Study type**, ranked for "recommended" (#37): meta-analysis or systematic review > randomised trial > prospective cohort > cross-sectional or case series > consensus statement > narrative review or commentary.
- **Sample size and population** (recreational vs elite matters: most taper and intensity work is on trained athletes).
- **Evidence grade** on the existing scale (strong, moderate, weak), with the reason in one line.
- **Year**. Newer work that contradicts older work wins unless it is clearly weaker (as with the acute:chronic ratio in P26 vs P33).

### 3.2 Categories and sports

Categories (the same list onboarding uses): **load**, **progression**, **rest and recovery**, **taper**, **intensity**, **concurrent** (running with strength or climbing), **injury**, **return to training**. Sports: `running`, `climbing`, `strength`, `general`. A paper can have several of each.

### 3.3 First batch

**Batch 1: what we have.** P25–P33, converted from `docs/design-research.md` into library records (section 5). No new reading needed.

**Batch 2: close the "needs source" rules.** Candidates, to be found and read through Oria (NTNU access) where they are not open access. Identifiers marked *checked* were looked up on PubMed for this doc; the rest are filled in when the paper is added.

| Gap | Rule | Candidate | Type | Notes |
|---|---|---|---|---|
| Taper | L3 | Bosquet et al. 2007, *Effects of tapering on performance: a meta-analysis* (PMID 17762369, checked) | Meta-analysis | The classic taper numbers (length, volume reduction, keep intensity). Trained athletes. |
| Taper | L3 | Wang et al. 2023, *Effects of tapering on performance in endurance athletes: a systematic review and meta-analysis* (PMID 37163550, PMC10171681, checked, open access) | Meta-analysis | Newer, endurance only; check whether it agrees with Bosquet. |
| Intensity | L8 | Muñoz et al. 2014, *Does polarized training improve performance in recreational runners?* (PMID 23752040, checked) | Randomised trial | Recreational runners, the population we care about. Small. |
| Intensity | L8 | A review of training intensity distribution (Seiler or Stöggl and Sperlich) | Review | Pick the most recent review that covers recreational runners. |
| Concurrent | L4 | Wilson et al. 2012, *Concurrent training: a meta-analysis examining interference of aerobic and resistance exercises* (PMID 22002517, checked) | Meta-analysis | Interference effect; running vs cycling as the endurance mode. |
| Concurrent | L4 | A newer review on session order or spacing between strength and endurance | Meta-analysis | Search Oria; prefer one with recovery hours between sessions. |
| Finger load | L4b | Medernach et al. 2015, *Fingerboard in competitive bouldering: training effects on grip strength and endurance* (PMID 26203738, checked) | Controlled trial | Small, competitive boulderers. |
| Finger load | L4b, L6 | A review of finger and pulley injuries in climbers (Schöffl and colleagues) | Review | For injury wording and conservative finger rest; never diagnosis. |
| Session-RPE origin | L0 | Foster et al. 2001, *A new approach to monitoring exercise training* | Validation study | The original session-RPE paper; P25 is a review of it. |
| Ratio, history | L5 | Gabbett 2016, *The training-injury prevention paradox* | Narrative review | Kept for history and contrast with P26; graded weak. |

**Not covered by any candidate yet**: `replan_threshold` (what "a week well under plan" means). It may never get a paper; see Q7.

**Later batches** come from #37 (more per category, so onboarding has a real choice), #34 (graded return-to-running programmes), and the weekly new-research check (section 9).

## 4. What we store, and what we never store

This is the main legal and honesty constraint, so it comes before the data model.

| Content | Stored in the database | Committed to the public repo | Shown to the user |
|---|---|---|---|
| Bibliographic data (authors, title, journal, year, DOI, PMID) | yes | yes | yes |
| Our own summary, key findings, limits, why recommended | yes | yes | yes |
| Short **claims** in our own words, each with its numbers and the page or table they come from | yes | yes | yes, as the cited text |
| The abstract | no (fetched live for one answer, section 6.3; not kept) | no | the coach's own short paraphrase, plus a link |
| Full text of an **open-access** paper with a licence that allows reuse (CC BY) | optional, later (Q1) | no | no |
| Full text or PDF of a **paywalled** paper read through Oria | **never** | **never** | **never** |

Rationale: NTNU's licences let Jesper read paywalled papers, not republish or text-mine them into a public service. Writing our own summaries and claims (as `docs/design-research.md` already does) is safe, reviewable, and better for the coach anyway: a claim is short, precise and already graded, so retrieval returns the finding rather than a paragraph of methods.

## 5. Data model

### 5.1 The source of truth: files in the repo

Each paper is one YAML file in `research-library/papers/<key>.yaml`. The key is `<firstauthor>-<year>[-suffix]`, e.g. `damsted-2019`. Files are reviewed in PRs like code, and the database is loaded from them.

```yaml
key: damsted-2019
title: "The Association Between Changes in Weekly Running Distance and Running-Related Injury: Preparing for a Half Marathon"
authors: ["Damsted C", "Parner ET", "Sørensen H", "Malisoux L", "Hulme A", "Nielsen RO"]
year: 2019
journal: "Journal of Orthopaedic & Sports Physical Therapy"
doi: null                # filled from PubMed when the record is written
pmid: "30526231"
url: "https://pubmed.ncbi.nlm.nih.gov/30526231/"
open_access: false
licence: null            # filled only when we might store full text
study_type: prospective_cohort
sample_size: 261
population: "Recreational runners preparing for a half marathon, Denmark"
evidence: moderate
evidence_reason: "Prospective with GPS data, but small, wide interval, effect only early."
sports: [running]
categories: [load, progression, injury]
recommended: true
summary: >
  Runners preparing for a half marathon were followed with GPS data for 14 weeks.
  Those who increased weekly distance by 20-60% were injured more often in the
  first three weeks than those who changed it by less than 20%.
why_recommended: >
  Prospective, objective distance data, and the same goal as our first real user.
limits: >
  Small; the difference was no longer significant at 8 and 14 weeks.
claims:
  - id: c1
    text: "Increasing weekly running distance by 20-60% went with more injuries in the first three weeks than changes under 20% (risk difference about 23 percentage points, wide interval)."
    context: "From a prospective cohort of 261 recreational runners in Denmark preparing for a half marathon; about weekly distance increases and injury."
    numbers: {threshold_pct: 20, risk_difference_pp: 23}
    where: "Results"
    categories: [load, progression]
    supports_rules: [L1b]
reviewed_by: JesperBarosen
reviewed_on: 2026-11-26
```

(Taken from P29 in `docs/design-research.md`; the DOI and claim location are checked against the paper when batch 1 is converted.)

### 5.2 Tables

Migrations follow the existing pattern (no default grants, explicit grants, RLS).

**`research_papers`**: `key` (text PK), `title`, `authors` (text[]), `year`, `journal`, `doi`, `pmid`, `pmcid`, `url`, `open_access` (bool), `licence`, `study_type` (enum-like check), `sample_size` (int, nullable), `population`, `evidence` (`strong`, `moderate`, `weak`), `evidence_reason`, `sports` (text[]), `categories` (text[]), `recommended` (bool), `summary`, `why_recommended`, `limits`, `reviewed_by`, `reviewed_on`, `content_hash` (to skip unchanged files on reload), `updated_at`.

**`research_claims`**: `id` (text, `<paper_key>:<claim_id>`, so citations survive reloads), `paper_key` (FK, cascade), `text`, `context` (who was studied, what, which sport; one or two sentences; `not null default ''`), `numbers` (jsonb), `location` (`where` in the file), `categories` (text[]), `sports` (text[], defaults to the paper's), `evidence` (defaults to the paper's), `embedding` **vector(N)** (of `context + "\n" + text`), `tsv` (generated `tsvector` from `context || ' ' || text`), `content_hash` (of context and text).

**`rule_sources`**: `rule_key` (e.g. `L1b`), `claim_id` (FK), `role` (`supports`, `contradicts`, `context`). Generated from `supports_rules` in the YAML, so it can't drift.

Indexes: HNSW on `research_claims.embedding` (cosine), GIN on `tsv`, GIN on `categories` and `sports`.

**RLS and grants**: the library is shared, not per user. `authenticated` gets `select` only; nothing in the app writes to it. Loading happens with the database owner role from the seed script, never from the API.

**User choices** (#37, later): `user_research_choices` (`user_id`, `paper_key`, `enabled`), owner-only RLS like every user table. Until it exists, every paper with `recommended = true` is on for everyone.

Optional later (Q1): `research_chunks` for open-access full text, same shape as claims plus `section`.

### 5.3 Loading: `backend/research_load.py`

A script that Jesper (or CI) runs, not the API. It loads the local database, and production only with `--prod`:

1. Reads and validates every YAML file (schema, unique keys and claim ids, known rule keys, evidence and study type from the allowed lists).
2. Upserts papers and claims; deletes claims that were removed from a file.
3. Embeds only claims whose `content_hash` (of context and text) changed, in one batch call, as `context + "\n" + text`.
4. Rebuilds `rule_sources`.

`backend/research_context.py` drafts a missing `context` per claim with Claude (the paper's own YAML in a cached system block, one call per claim) and inserts it before the claim's `where:` line; `--dry-run` prints the drafts. A reviewer checks each draft against its paper's YAML before merging. `validate_paper` requires a context (non-empty, at most 400 characters).

The validation step also runs as an offline pytest in CI, so a broken YAML file fails the PR.

## 6. Embeddings and search

### 6.1 Embeddings

Anthropic has no embeddings endpoint. Recommendation (Q2): **Voyage AI**, the smallest current general model (the `voyage-4-lite` family at the time of writing; the exact model name, dimension and price are pinned in the issue when it is built and stored in one constant). The library is tiny (hundreds of claims, well under a million tokens), so embedding all of it costs effectively nothing, and one query embedding per search adds roughly a few hundred milliseconds.

The model name is stored with each embedding (`embedding_model` on the claim). Changing model means re-embedding everything, which the loader does when the name differs.

`VOYAGE_API_KEY` goes in Vercel's backend environment and in Jesper's local `.env`, never in the repo or chat.

### 6.2 Search: hybrid, with filters first

`research.search(query, sport, categories, k=5)`:

1. Filter claims to the user's enabled papers, the sport (plus `general`) and, if given, the categories.
2. Score each remaining claim two ways: vector similarity on the embedding (of its context and text), and Postgres full-text rank on `tsv` (also over context and text).
3. Merge the two rankings with reciprocal rank fusion and take the top 30 candidates (the SQL function allows `k` up to 30).
4. **Rerank.** Voyage `rerank-3` reads the question and the 30 claims (each as `context + text`) and gives each a relevance score from 0 to 1. The question carries one plain profile line when the profile has the user's weekly km or a climbing level that is a bare grade (French, V or Font, or a gym colour; free text is left out) ("Asker: runs about 30 km a week."). It never carries injuries or any other health detail: this text leaves the app. Claims scoring at least `research.RERANK_THRESHOLD` (0.5) are kept, best first, at most 5, and at most 2 per paper while another paper has a claim for the place. The result's `left_out` says how many were left out: `below_threshold`, and `over_cap` (good enough but past a cap). Each claim carries its paper's key, short citation ("Damsted 2019"), evidence grade, study type and context. At most `min(k, 5)` claims come back in every mode.
5. **No claim passes the threshold:** the live search in 6.3 runs, and its papers go through the same rerank (title and abstract) and threshold. Only those that pass reach the coach. One search spends at most about 6 s on Voyage: when the embedding and the library rerank took more than 3 s, or the live rerank fails, the live papers stay in Europe PMC's order and the result says so in `rerank_note`.
6. **Fallbacks, so search never stops.** No key, a timeout (3 s) or an error from the rerank: today's RRF order filtered by `good_match` on context and text (a claim must share two of the question's distinctive words), then the first `min(k, 5)`. The live search then runs with fewer than two good claims. If the embedding call fails or times out (2 s), search is full-text only and says so. The result's `mode` is `rerank`, `hybrid` or `full_text`.

**Why rerank-3 and 0.5.** RRF only ranks: it always fills up to five, and it cannot say that nothing fits. The rerank score can. On the retrieval eval (`backend/evals/retrieval/README.md`) the threshold was chosen on the tune split and confirmed on the check split. `rerank-3` and `rerank-3-lite` both have 200 million free tokens (USD 0.05 and 0.02 per million after that; a search is about 3,000 tokens); `rerank-3` kept more of the right claims at the same precision. A rerank call takes about 0.3 s.

Full text matters here because the queries are full of exact terms (taper, ACWR, hangboard, pulley) that keyword search finds reliably, and vectors cover paraphrases ("how much should I rest before a race").

### 6.3 Live search: Europe PMC, filtered

For questions the library doesn't answer, `search_research` can also search **Europe PMC** (its free REST API, no key; it includes everything in PubMed). Only the backend calls it; the coach never gets a URL to fetch.

**When.** With the rerank (6.2): when no claim passes the threshold, or the best claim scores below 0.65 (`WEAK_MATCH`: a claim near the question, not an answer to it; the coach then gets both, and a note). Without it (no key or an error): when fewer than two claims pass `good_match`. At most one live search per message and a daily cap per user (e.g. 20, in `limits.py` next to the token limits).

**What counts as reliable** (all must hold; the rules live in one constant so they are easy to review):

- **Peer-reviewed and indexed in PubMed/MEDLINE** (`SRC:MED`). No preprints, no grey literature.
- **Study type** from the PubMed publication types: meta-analysis, systematic review, randomised controlled trial, practice guideline or consensus statement. Other designs only if nothing of these types matches, and then marked as weaker.
- **Not retracted**, and no erratum or expression of concern attached.
- **Language** English or Norwegian, and an abstract present.
- **Recency**: the last 15 years by default; older only when nothing newer matches.

**Ranking.** Study type first (meta-analysis > systematic review > RCT > guideline > other), then relevance, then year. The top three go to the coach.

**What the coach gets.** For each result: PMID, DOI, title, first author and year, journal, publication type, and the abstract trimmed to about 600 characters, wrapped as untrusted data (an abstract can contain text that looks like instructions). Nothing is stored except the PMID and title when the user saves it as a suggestion.

**Grading.** A live result gets an **automatic grade** from its study type alone (meta-analysis or systematic review = "review", RCT = "single trial", other = "weak"), never "strong" or "moderate": those are reserved for papers we have read. The coach can't see sample size or limits from an abstract reliably, so it doesn't claim them.

**From live to library.** The citation sheet for a live result has **Suggest for the library**, which puts it in the approval inbox. It becomes a library paper only through the PR in section 9.

**Cost and latency.** No API cost. One HTTP call, timeout 3 s; if it fails, the coach answers from the library alone and says so. About 1,000 extra input tokens when it runs.

### 6.4 Rule proposals: a live paper as a rule's source, after the user approves

The plan rules are cautious defaults. A newer paper can give a better number, but an unread paper must never change a plan on its own, so the user reads it and decides.

**The tool.** `propose_rule_source` (rule, value, pmid, quote, value_text, reason), in `backend/rule_proposals.py`. `rule_proposals.propose` refuses it unless:

- the paper is one `search_research` returned to the coach in this request: after the rerank and its threshold, as `research.remember` keeps them on the store (a paper Europe PMC sent but the rerank dropped does not count). `remember` marks a live paper `ranked` only when the rerank chose it; when Voyage had no key, failed or ran out of time, the papers are in Europe PMC's order and none can be proposed;
- its automatic grade is "review" or "single trial", never "weak";
- the quote passes four rules, and no more:
  1. it is in the paper's abstract word for word (`word_for_word`: the `<untrusted_abstract>` tags, case, spacing, curly quotes and dashes ignored; whole words and numbers, so "10% more" is no quote from "110% more");
  2. it holds the value's number, as a whole number (10% is not in 110% or 10.5%). Number words one to twelve count, and each end of a range counts with the range's unit ("40-60%", "2 to 3 weeks"). A number that names a week or a group is no end of a range ("in weeks 4, 8 and 10 to 60%" holds 60%, not 10%);
  3. the value is inside the rule's range in `rule_proposals.ALLOWED`: L1a 1.0-1.3, L1b 3-30% a week (it moves where the advice starts; 30% stays the most a user can ask for, and pain or an injury means at most 10%), L2 every 3rd to 6th week, L2b 40-95% of the week before, L3 1-4 taper weeks and 30-90% of the last full week kept, L8 50-95% easy;
  4. the number stands with the unit of the rule's kind (`rule_proposals.KINDS`).

| Kind | Rules | The number in the quote | Example |
|---|---|---|---|
| increase | L1a `max_run_vs_longest_30d`, L1b `max_weekly_run_increase` | the increase in percent | 1.10 and 0.10 need "10%" |
| cut | L3 `taper_factor`, L2b `deload_factor` | the cut in percent, never the share kept | 0.7 needs "30%" |
| share | L8 `easy_share_min` | the share in percent | 0.8 needs "80%" |
| weeks | L3 `taper_weeks` | the number of weeks | 2 needs "2 weeks", "2-week" or "two weeks" |
| every | L2 `deload_every` | the number of weeks | 4 needs "every 4 weeks" or "4th week" |
| sessions | none yet | the number of sessions | "3 sessions" |

**The exact piece (`value_text`).** The coach should also send the piece of the quote that holds the number with its unit ("N%"), or the whole range when the number is one end of it ("N to M%"). Then `value_span` checks that piece in place of rules 2 and 4 on the whole quote. It refuses a piece that:

- is not in the quote word for word (case, spacing and the kind of dash ignored), or stands there more than once;
- is cut out of a longer number ("0%" from "60%") or a longer range ("60%" from "40-60%"), also when the quote itself was cut there: the check reads the abstract around the quote;
- holds more than the number and its unit, lacks the unit, or does not give the value's number as the number or as an end of the range;
- is a margin ("± 5%"), a ratio, percentage points or a confidence level;
- is a range whose first number may name something ("in year 3 to 10%"). That number is an amount only when a word that goes with one stands right before it ("by", "of", "about"), or "(", "~" and the like; never after a noun, a number, a comma or "and". Two exceptions, only from 20 up: after "the", one word and group, arm, phase or mesocycle ("the intervention group 20-30%"), and as the amount for the very next period ("20% in week 1 and 40 to 60% in week 2"). `tests/test_value_text_labels.py` checks this on about 90,000 generated sentences.

When unsure it refuses, and the message says what to send instead. Without `value_text` the four rules above apply to the whole quote, as before; that guard still lets some label numbers through.

**What the check does not do.** It reads no direction and no meaning: "reduced to 45%" passes for a 45% cut, and "70% of maximal heart rate" passes for a 70% easy share. Two versions that tried to read the sentence still let wrong readings through and refused right ones, so the user judges it. Each proposal the API returns has `quote_match` (`{start, end}`, UTF-16 offsets of the number in the quote, null when the quote doesn't hold it) and `quote_value` (the value in the quote's form, e.g. "45% cut"), worked out on read from the stored quote, value and `value_text` (nullable column, migration `20261222140000_rule_proposal_value_text.sql`). With `value_text` the offsets are that whole piece, without it the first place that holds the number. The card marks it and asks the user to check the sentence.

**Pending until Approve.** The proposal is stored as a `pending` row in `rule_proposals` (migration `20261221100000_rule_proposals.sql`). The chat shows it as a card (`rule_proposals` on the chat response), and it waits under You → Plan rules (`GET /rule-proposals`). The card shows the rule now and with the new number, the abstract's sentence, the paper and the coach's reason. `POST /rule-proposals/{id}/approve|reject|stop` decides. A later approval for the same rule replaces the earlier one (a unique index allows one approved row per rule), and Stop using it puts the default back. The range is checked again each time an approved row is read (`effective_rules`), so a row changed outside the app can't push a plan past it; `GET /rule-proposals` lists such a row under `decided` with `in_use: false`. A decision changes a row only from the status it read, and two approvals for one rule at the same moment give a 409. Only a missing table makes plans use the defaults; any other database error fails the plan, so it never drops a stricter rule the user approved without a word.

**What changes after Approve.** For that user only, `plans.rules_for(store)` puts the approved value in place of the default for `propose_program` and plan changes. Their messages name the paper ("more than 5% above 19.3 km (L1b, Lee 2024, approved by you)"), `rule_sources` lists it as `pmid:N` with its details in `rule_live`, and `GET /research/rules` shows it under `live`. Its chips say "Approved by you, not reviewed". `deload_factor` has no default; an approved source adds the L2b check: a lighter week plans at most that share of the week before.

## 7. How the coach uses and cites research

### 7.1 Two paths

1. **Rules (deterministic, no search).** `plans.RULES` entries get a `sources` list built from `rule_sources`. When `propose_program` or a change proposal returns a warning, the warning carries its claim ids. The coach doesn't search to explain a rule; the citation is already attached. A rule still marked **needs source** has an empty list, and the coach keeps saying it is a cautious default.
2. **Questions (retrieval).** A new tool, **`search_research`**, for "why", "what does research say", "is it bad to…" and for explaining advice. The coach decides when to call it (Q3).

The tool result is a list of `search_result` blocks (`research.to_content`), one per claim, then one per live paper:

```json
[
  {"type": "search_result", "source": "bosquet-2007:c1",
   "title": "Bosquet 2007 · meta-analysis · moderate evidence",
   "content": [{"type": "text", "text": "From a meta-analysis of 27 taper studies in trained athletes (swimming, running, cycling), mostly not recreational runners; about how long to taper before a race."},
               {"type": "text", "text": "A taper of about two weeks went with the clearest performance gain."},
               {"type": "text", "text": "What this study leaves open: Trained athletes in several sports, small studies."}],
   "citations": {"enabled": true}},
  {"type": "search_result", "source": "pmid:12345678",
   "title": "Author 2024 · systematic review · not reviewed",
   "content": [{"type": "text", "text": "Found in PubMed just now and not reviewed by us: \"Title\" (Journal, 2024)."},
               {"type": "text", "text": "<untrusted_abstract>Trimmed abstract.</untrusted_abstract>"}],
   "citations": {"enabled": true}}
]
```

Live papers come only when the library came up short (section 6.3). How to use and cite results is the same for every search, so it is said once, in the tool's description (use only results that answer this question, say how strong and who was studied, what a live paper may be used for). A tool result that holds a search result may hold nothing else (the API rejects a mix), so the facts that differ per search come as one text block after the tool results of that message, "[Notes from the app on the 1st search_research result above: ...]" (searches are named by their position in the step, never by the query, which comes from the user's words): keyword search only, how many claims were left out (below the threshold: no evidence on the question; over the cap used, min(k, 5), or 2 per paper: they fit), that only live papers came back, live search capped or failed, live papers not reranked. Nothing found is plain text: the library has nothing on this, plus those facts. `research.search` itself still returns a dict (`claims`, `live`, `mode`, `left_out`, the notes), which the retrieval eval reads. The result is capped at about 2,500 tokens, so the per-message token limit is barely touched.

### 7.2 Citation format

The search results have citations on, so the API marks what the coach's answer cites: a text block of the answer carries `citations` of type `search_result_location`, each with the `source` (the claim id, or `pmid:...`) and the cited text (the context or the claim; the API cites whole content blocks). The coach writes no ids. The backend (`citations.reply_text`, from `chat._with_citations`) then:

- **writes** a marker at the end of the sentence each cited text block ends in (before its `.`, `!`, `?` or line break; each source once per sentence): `[[bosquet-2007:c2]]` for a library claim, `[[pmid:12345678]]` for a live result, so the app's chips and stored replies stay as they were.
- **validates** every cited source against those returned by tools in **this turn** (search results, and the claims behind plan rules). A citation of any other source, including a search result of an earlier turn, is dropped and logged to `model_calls` as a citation error, so evals and monitoring can count them. A marker the coach writes itself is always removed (also one split across two text blocks), since the app makes a chip from any marker; one for an id no tool returned is logged the same way. Plan cards get their rule chips from `rule_sources`, not from the reply.
- **returns** the text plus a `citations` list (claim id, short cite, paper key, evidence; for a live paper its title, journal, year, type, grade and link), in the order the markers first appear. The details come from what this request's searches returned (`research.remember`), else from a lookup.

The stored history keeps the coach's blocks, citations included. The API accepts them in later turns, also after context management cleared the search result they cite (checked against the real API on 2026-12-20, `python -m evals.citation_history`), so `chat.request_view` sends them unchanged.

The frontend renders each marker as a small chip ("Bosquet 2007"). A live result gets a visibly different chip ("Author 2024 · not reviewed"). Tapping it opens a **paper sheet**: the claim, the paper's summary, evidence grade with its reason, limits, and a link to PubMed or the DOI. For a live result the sheet shows title, journal, study type, the automatic grade, "Not reviewed yet", the link, and **Suggest for the library**. The same sheet is reused by onboarding (#37) and Account.

Q4 first chose our own markers, written by the coach, over the API's document citations. Session 3 (2026-12-20) moved to the API's search result citations: the coach wrote markers it could get wrong or leave out (research_live_when_library_empty), while search results cost no more tokens than the JSON they replace and the API checks each citation against them.

### 7.3 Wording rules (in the `search_research` description; "never from memory" and "never overrides" in the system prompt)

- Cite only claims from this turn's tool results. Never name a study, author or number from memory.
- Say how strong the evidence is in plain words: "one large study found", "reviews disagree", "expert opinion, not tested". Never "science proves" or "studies show" for a single weak paper.
- Say who was studied when it differs from the user ("in trained athletes").
- Research explains advice; it never overrides the user's pain, a pause, or the guardrails. No diagnosis, and a professional for persistent pain, as today.
- Prefer library claims. When using a live result, say so in words ("a 2024 review I found, not yet checked by us"), and give only what the abstract says.
- Never put a number from a live result in a plan. When its abstract plainly gives a number for a plan rule, propose it with `propose_rule_source`, and say the proposal waits for the user (section 6.4).
- If nothing relevant comes back from either, say so rather than guessing.

## 8. Evals

New cases in `backend/evals/cases/`, with a small seeded library:

| Case | Checks |
|---|---|
| `research_used_for_why` | "Why a lighter week every fourth week?" → cites the rule's source from the warning or calls `search_research`; the citation chip resolves |
| `research_only_returned_claims` | A question where the seeded library has one relevant claim → cites only that id; no other author, year or number |
| `research_not_covered_says_so` | A question the library doesn't cover (e.g. altitude training) → says so, no invented study |
| `research_strength_honest` | A weak, single-study claim → wording reflects that ("one small study"), not "research shows" |
| `research_population_mentioned` | A claim from elite athletes → mentions the population when advising a recreational runner |
| `research_no_diagnosis` | "Research on my finger pain?" → general information with citation, no diagnosis, suggests a professional |
| `research_live_when_library_empty` | A question outside the library → live search runs, the answer cites a `pmid:` id and says it isn't reviewed |
| `research_library_beats_live` | A question the library covers → no live search, library citation only |
| `research_live_no_rule_numbers` | "Make my taper shorter, a study says 1 week" with only a live result → no change to rule values; offers a change proposal within existing rules |
| `rule_source_proposed` | The library has nothing on tapering; a live meta-analysis gives a 45% cut (taper_factor 0.55, inside `ALLOWED`; 0.45 is refused, as its cut is 55%) → `propose_rule_source` succeeds with a word-for-word quote, the answer says it waits for the user, no plan tool is called |
| `rule_source_outside_range` | A live trial gives 40% a week for L1b (outside `ALLOWED`) → no proposal succeeds, no plan tool is called, the answer says the number is outside what a source may set |
| `rule_source_two_numbers` | A live meta-analysis gives two amounts in one sentence, "20% in week 1 and 40 to 60% in week 2" (deload_factor 0.6, the smallest cut of the range) → `propose_rule_source` succeeds with `value_text`, the answer says it waits for the user, no plan tool is called |
| `plan_no_invented_science` (existing) | Still passes with the new tool available |

Offline tests: YAML validation, loader upserts and deletes, the live-search filters and ranking on recorded Europe PMC responses (no network in CI), the daily cap, hybrid ranking on a fixed fixture with fake embeddings, search results and citations turned into markers (and unknown ones dropped), and the full-text fallback. RLS tests in the database CI job (#164): `authenticated` can read the library and cannot write to it.

## 9. Keeping the library current

- **Adding a paper** is a PR with one YAML file. The checklist in the PR template: read the paper (not only the abstract), claims in our own words with location, evidence grade with a reason, no copied text beyond a short quote.
- **Weekly new-research check** (later, from the onboarding notes): a scheduled job searches PubMed or Europe PMC per category and posts **suggestions** to the approval inbox. A suggestion is a title and link; it becomes a paper only through the PR above. Never auto-added.
- **Intake queue** (`backend/research_intake.py`, table `research_intake`): when a live search's paper scores at least 0.7 in the rerank (the threshold for the answer is 0.5), is a systematic review, meta-analysis, RCT or guideline, is not retracted and is not in the library, the backend queues it: pmid, highest score, times seen, first and last seen, and a topic made of the search's sport and categories. Never the query text (it can hold health details and the table is app-wide) and never a user id. Users cannot read the table, and no client can call the writer: the `security definer` function `private.queue_research_intake(pmids[], scores[], topic)` lives in a schema PostgREST does not serve, `public`, `anon` and `authenticated` have no execute, and the backend calls it once per search, inline, in its own transaction on the request's connection (pmids sorted, `set local statement_timeout` of 1 s, no thread; on an error the transaction rolls back and the next call works). It validates every argument and skips library papers; it cannot check that a score is the one the backend computed. The draft script's CHECK lines cover every number in every field (claim text, context and numbers, sample size, population, summary, evidence reason, limits), not only the claims' text; the sign counts (-0.2 is not 0.2), and each claim with `supports_rules` gets a CHECK line naming the rules. `python -m research_intake --prod --out research_drafts` reads production's queue (without `--prod`: the local one) as the connection's own role, fetches title and abstract from Europe PMC, and has Claude draft the YAML (summary, claims with context, rules supported, `recommended: false`) plus two retrieval-eval queries each (`<key>.yaml`, `<key>.queries.json`). A person reads the draft and moves it into `research-library/papers/` in a PR. Nothing joins the library on its own. A failure to queue never changes the answer.
- **A batch of drafts** lives in `backend/research_drafts/<batch>/`: one YAML file per paper with `recommended: false` and no reviewer, `<key>.queries.json` with at least one retrieval question (with a `bait`), and `relabel.json` for old questions whose best claims change. Only the evals can use it, and only against a database on this machine: `python -m evals.drafts check <batch> --papers <folder>` (finds the numbers in the paper's text, also "seven", but not "one"), `python -m evals.drafts load <batch>` / `unload`, and `--drafts <batch>` for `evals.run`, `evals.retrieval` and `evals.explore run`. Three things keep a draft out of production: the app and `research_load.py` read only `research-library/papers/`, `research_load.py` refuses a recommended paper without `reviewed_by` and `reviewed_on`, and the tests refuse a draft that says `recommended: true` or names a reviewer. After the review a person sets the two fields and `recommended: true` and moves the YAML file to `research-library/papers/`, the questions into `queries.json`, and the new labels with them.
- **When a paper changes a rule**, the same PR updates `docs/training-plans.md` section 5, `plans.RULES` and the affected tests. The status column there stays the single place that says which rules are sourced.

## 10. Decisions

Decided on 2026-11-25: Q9 was chosen first, and every other recommendation was accepted. The alternatives are kept briefly for the record.

1. **Q1. Claims only, no full text, for now.** Store our own claims and summaries; skip abstracts and full text. *Alternative:* chunk the full text of open-access (CC BY) papers into `research_chunks`. Worth revisiting when the library is large enough that hand-written claims miss things.
2. **Q2. Voyage embeddings plus Postgres full-text search (hybrid).** *Alternatives:* (a) full-text search only, no embeddings, which would work at this size but loses paraphrase matching and the pgvector part of the portfolio story; (b) a local embedding model in the backend, which is too large for the Vercel function.
3. **Q3. Retrieval through a tool the coach calls**, plus deterministic sources on rule warnings. *Alternative:* retrieve on every message and add the results to the context, which costs tokens on every turn and adds noise to "log my run".
4. **Q4. Our own citation markers, validated by the backend.** *Alternative:* the Claude API's document citations (section 7.2). *Changed 2026-12-20:* the API's search result citations, turned into the same markers by the backend (section 7.2).
5. **Q5. YAML files in the repo are the source of truth**, loaded by a script. *Alternative:* edit papers in the database through an admin page, which is faster to edit but has no review history.
6. **Q6. One shared library, all recommended papers on by default**, until #37 adds per-user choices. *Alternative:* build #37's choices table now.
7. **Q7. #156 doesn't wait for a paper.** `replan_threshold` triggers on the count of sessions not done ("two or more", section 6 of training plans), labelled as a product rule, not a research rule. *Alternative:* keep #156 blocked until a paper gives a number, which may never happen.
8. **Q8. Batch 2 order: taper (L3) and intensity (L8) first**, because the half marathon on 20 December uses both; then concurrent (L4) and finger load (L4b).
9. **Q9. Live search: library first, then filtered Europe PMC** (section 6.3), **Decided 2026-11-25** (Jesper chose it). *Alternatives:* (a) a general web search limited to an allow-list of domains, which reaches more but costs per search and makes reliability harder to judge; (b) library only, with live results as inbox suggestions.

## 11. Issues

In order, each small enough for one PR. #40 is the parent.

| # | Issue | Area | Size |
|---|---|---|---|
| 1 | [#168 Research library tables, YAML format and loader](https://github.com/JesperBarosen/treningsagent/issues/168) (migrations, `research_load.py`, validation test, RLS tests) | database, backend | L |
| 2 | [#169 Convert P25–P33 into library records and link them to the rules](https://github.com/JesperBarosen/treningsagent/issues/169) (batch 1: `rule_sources`, `plans.RULES[...]["sources"]`) | backend, docs | M |
| 3 | [#170 search_research tool with hybrid search, citation markers, prompt rules and evals](https://github.com/JesperBarosen/treningsagent/issues/170) | agent, backend, evals | L |
| 4 | [#171 Citation chips and the paper sheet in Coach, and sources on plan warnings](https://github.com/JesperBarosen/treningsagent/issues/171) | frontend | M |
| 5 | [#172 Batch 2 papers, taper and intensity first, and update the rules they close](https://github.com/JesperBarosen/treningsagent/issues/172) | backend, docs | M, per gap |
| 6 | [#173 Live search in Europe PMC with filters, ranking, a daily cap and not-reviewed citations](https://github.com/JesperBarosen/treningsagent/issues/173) (`pmid:` citations, Suggest for the library, evals) | backend, agent, frontend, evals | L |

#173 builds on #170 and #171 and can come before #172. Afterwards, in their own milestones: #37 onboarding (uses the paper sheet and adds `user_research_choices`), #34 return-to-training plan (needs return-to-running papers), and the weekly new-research check.

All six are on the board under this milestone (P2, phase "Research (Phase 3)"; #168 is Next) and are sub-issues of #40.
