# Retrieval eval for `research.search`

No LLM. It sends 37 queries (English and Norwegian) through `research.search`
against the database library, with a throwaway user as the identity RLS sees,
and scores what comes back against graded gold labels.

    cd backend && python -m evals.retrieval [label] [--allow-partial]

  With a `VOYAGE_API_KEY` set, a query that still falls back to full text after
  the retries stops the run with exit 1 and writes no file (no mixed baseline).
  A results file is never overwritten: pick another label.

- Needs `DATABASE_URL` (root `.env`). With `VOYAGE_API_KEY` the search is hybrid
  (vectors plus full text), as for users; without it, or when Voyage fails, it is
  full text only. The mode is printed and written to the results file
  (`evals/results/<date>-retrieval-<mode>.json`). Full text only cannot match
  Norwegian queries or paraphrases, so compare numbers only within one mode.
- Reads only the library. It stops with an error when the database's claim ids
  differ from `research-library/papers` (run `research_load`); `--allow-partial`
  runs anyway and marks the file `matches_papers: false` (not a baseline).
- `queries.json`: `gold` is {claim id: 2 (answers it) or 1 (background)}; an empty
  gold means the library has nothing fitting. `tags`: `distractor` (a similar claim
  with another population, sport or variable exists; `bait` lists it) and `empty`.
  `split`: `tune` (25) to choose settings on, `check` (12) to confirm on.
- Metrics per split. precision@5: relevant claims among those returned (up to 5).
  recall@5: gold claims found of all gold claims; `recall_grade2_at_5` counts only
  grade 2. nDCG@5: grade as gain. Empty-gold queries are scored apart: the share
  that return no claim at all, and the share with no claim that passes
  `research.good_match`. `bait_in_top_5`: the share of distractor queries with a
  bait claim in the first five.
- Each row also holds the returned ids, their `score` (the search's RRF score,
  which the coach never sees) and the ids that pass `good_match`.

## Gold labels the builder was least sure of

1. `d-cut-mileage-injury-en`: `fokkema-2020:c2` and `frandsen-2025:c2` as 2 (null
   results: volume and change in distance are not associated with injury), while
   `fredette-2022:c1` and `damsted-2019:c1` stay 1 (inconsistent associations). Does
   a null result "answer" a question about lowering risk?
2. `long-run-injury-en`: `frandsen-2025:c1` as 2 and `fokkema-2020:c2` as 1. The
   second is a null result on the longest run and injuries; is it background or noise?
3. `worsening-pain-en`: `ardern-2016:c2` as 2, `ardern-2016:c1` as 1. Colloquial
   query; c1 (graded return) may deserve 2.
4. `d-polarized-marathon-en`: `munoz-2014` as 1. It studied 10 km recreational
   runners, so whether it counts as background for marathoners is a judgement.
5. `d-deload-runners-en`: `bell-2023:c2` as 1. The deload rhythm comes from strength
   coaches, so it may be a bait claim and not background for runners.
