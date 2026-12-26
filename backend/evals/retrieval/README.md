# Retrieval eval for `research.search`

No LLM. It sends 37 queries (English and Norwegian) through `research.search`
against the database library, with a throwaway user as the identity RLS sees,
and scores what comes back against graded gold labels.

    cd backend && python -m evals.retrieval [label] [--allow-partial] [--drafts <batch>]

  With a `VOYAGE_API_KEY` set, a query that still falls back to full text after
  the retries stops the run with exit 1 and writes no file (no mixed baseline).
  A results file is never overwritten: pick another label.

- Needs `DATABASE_URL`, and refuses one that is not on this machine unless
  `--allow-remote` is given. With `VOYAGE_API_KEY` the search is hybrid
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

## Rerank and the threshold

With `VOYAGE_API_KEY`, `research.search` reranks 30 RRF candidates with Voyage and
keeps claims at or over `research.RERANK_THRESHOLD`, at most 5, at most 2 per paper while another paper has a claim for the place.
The eval runs that path (a throwaway user has no profile, so no profile line) and
writes the mode `rerank`. Each row records `candidates` (every candidate with its
`rerank` score), `rerank_scores` for the returned claims, `left_out` and `rerank_ms`.

    python -m evals.retrieval --sweep 0.4,0.5,0.6 --split tune [--model rerank-3-lite]

`--sweep` asks Voyage once per query and prints the metrics for each T from those
scores (no file written); `--threshold T` runs the normal eval with another T.

**Chosen: rerank-3, T = 0.5** (picked on the tune split, 25 queries, then run once
on check). Tune split, per T (rerank-3; "bait" = distractor queries with a bait claim
in the top 5):

| T | precision@5 | recall@5 | empty: nothing | bait in top 5 | claims returned |
|---|---|---|---|---|---|
| no threshold (best 5 by rerank) | 0.42 | 0.93 | 0.00 | 0.83 | 5.0 |
| 0.40 | 0.58 | 0.93 | 0.60 | 0.83 | 3.4 |
| 0.44 | 0.63 | 0.90 | 0.60 | 0.67 | 2.9 |
| 0.46 | 0.70 | 0.88 | 0.80 | 0.67 | 2.5 |
| 0.48 | 0.75 | 0.86 | 1.00 | 0.67 | 2.3 |
| **0.50** | **0.76** | **0.79** | **1.00** | **0.50** | 2.1 |
| 0.52 | 0.70 | 0.69 | 1.00 | 0.33 | 1.8 |
| 0.56 | 0.60 | 0.55 | 1.00 | 0.33 | 1.5 |
| 0.60 | 0.68 | 0.55 | 1.00 | 0.33 | 1.3 |
| 0.70 | 0.58 | 0.37 | 1.00 | 0.00 | 0.7 |

Why 0.5: it is the highest T that keeps recall@5 over 0.75 (0.52 and up lose recall
fast, and precision falls with it) and it already returns nothing for every
empty query on tune. Models compared on tune at their best T that keeps recall
over 0.75: `rerank-3-lite` T 0.50: precision 0.64, empty 0.60, bait 1.00;
`rerank-2.5-lite` T 0.50: 0.61, 0.80, 1.00; `rerank-2.5` T 0.50: 0.61, 0.80, 1.00;
`rerank-3` T 0.50: 0.76, 1.00, 0.50. `rerank-3` was better on precision, empty and bait; its recall is in the same range. Both
`rerank-3` and `rerank-3-lite` have 200 million free tokens; `rerank-2.5` and
`rerank-2.5-lite` have none. The 0.5 only means something for `rerank-3`: scores
of another model are on another scale, so a model change means a new sweep.

**Result** (`evals/results/2026-12-20-retrieval-rerank-rerank-threshold.json`),
before is the claim-context hybrid run:

| split | | precision@5 | recall@5 | empty: nothing | bait in top 5 |
|---|---|---|---|---|---|
| all 37 | before | 0.41 | 0.88 | 0.00 | 0.67 |
| all 37 | after | 0.77 | 0.79 | 0.88 | 0.44 |
| check 12 | before | 0.47 | 0.83 | 0.00 | 0.67 |
| check 12 | after | 0.80 | 0.81 | 0.67 | 0.33 |

Targets (bait <= 0.25, empty >= 0.6, precision >= 0.6, recall >= 0.75): met on
precision, recall and empty; **missed on bait** (0.44 on all 37, 0.33 on check).
Why: a bait claim is a near-identical claim from a paper on another population or
variable, and the reranker scores it like the right one (`d-longest-run-marathon-en`:
right claim 0.61, bait 0.50; `d-cut-volume-return-en`: bait claims 0.67 and 0.66 where
the only gold claim is not found at all). A threshold cannot separate scores that
close: bait <= 0.25 needs T about 0.7, where recall falls to 0.37. What is left is
the contexts' job (they name the population, and the coach says who was studied)
and the citation branch. One empty query still returns claims
(`d-polarized-climbers-no`: Muñoz 2014 on recreational runners scores 0.6 for a
question on climbers).

**Latency.** One rerank call per search takes about 0.3 s (37 queries: median 283 ms,
p90 335 ms, max 454 ms); the timeout is 3 s, then the RRF order is used.

## With the drafts of research batch 3 (December 2026)

`--drafts batch-3` adds 26 unreviewed papers (55 claims) and 33 questions, and
relabels 14 old questions whose best claims change (`relabel.json`). Rerank mode,
threshold 0.5:

| library | questions | precision@5 | recall@5 | nDCG@5 | empty: nothing | bait in top 5 |
|---|---|---|---|---|---|---|
| 13 papers | old (37) | 0.77 | 0.79 | 0.85 | 0.88 | 0.44 |
| 13 + 26 | old (37) | 0.76 | 0.79 | 0.83 | 0.67 | 0.50 |
| 13 + 26 | new (33) | 0.57 | 0.83 | 0.89 | 0.00 (one question) | 0.27 |
| 13 + 26 | all (70) | 0.67 | 0.81 | 0.86 | 0.57 | 0.33 |

Precision on the new questions is lower because many papers now cover one
subject (four on hangboards, five on strength with running), and the labels count
only claims that help with the exact question. The labels were written before the
run. After it only one thing changed: a claim lost its sentence on the 10% rule,
so it left the labels of the two questions about that rule.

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
