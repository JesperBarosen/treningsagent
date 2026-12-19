"""Retrieval metrics on graded gold, and the summary per split.

A query has `gold`, {claim id: grade} with grade 2 (answers it) or 1
(background). A claim is relevant when it has any grade. Queries with an empty
gold have no right answer; they count only in the empty-query numbers.
"""

import math

K = 5


def precision_at_k(returned: list[str], gold: dict[str, int], k: int = K) -> float:
    """Relevant claims among the first k, divided by how many came back (up to k).
    Divided by how many came back, so a short list is not penalised (one correct
    claim alone scores 1.0); returning nothing scores 0."""
    top = returned[:k]
    return sum(c in gold for c in top) / len(top) if top else 0.0


def recall_at_k(returned: list[str], gold: dict[str, int], k: int = K, min_grade: int = 1) -> float:
    """The share of gold claims with at least `min_grade` found in the first k."""
    wanted = {c for c, g in gold.items() if g >= min_grade}
    return len(wanted & set(returned[:k])) / len(wanted) if wanted else 0.0


def ndcg_at_k(returned: list[str], gold: dict[str, int], k: int = K) -> float:
    """DCG of the first k with the grade as gain, over the best possible order
    of the gold claims: gain / log2(rank + 1)."""
    dcg = sum(gold.get(c, 0) / math.log2(i + 2) for i, c in enumerate(returned[:k]))
    ideal = sorted(gold.values(), reverse=True)[:k]
    best = sum(g / math.log2(i + 2) for i, g in enumerate(ideal))
    return dcg / best if best else 0.0


def mean(values: list[float]) -> float | None:
    return sum(values) / len(values) if values else None


def summarize(rows: list[dict]) -> dict:
    """Metrics for one split. A row has gold, returned (claim ids), good_match
    (the ids among them that research.good_match accepts) and bait (claims that
    must not rank). Queries with a gold feed precision, recall and nDCG; queries
    without feed the empty shares: no claim returned at all, and no claim that
    passes good_match."""
    answerable = [r for r in rows if r["gold"]]
    empty = [r for r in rows if not r["gold"]]
    distractors = [r for r in rows if r.get("bait")]
    return {
        "queries": len(rows),
        "answerable": len(answerable),
        "empty": len(empty),
        "precision_at_5": mean([precision_at_k(r["returned"], r["gold"]) for r in answerable]),
        "recall_at_5": mean([recall_at_k(r["returned"], r["gold"]) for r in answerable]),
        "recall_grade2_at_5": mean([recall_at_k(r["returned"], r["gold"], min_grade=2)
                                    for r in answerable if 2 in r["gold"].values()]),
        "ndcg_at_5": mean([ndcg_at_k(r["returned"], r["gold"]) for r in answerable]),
        "empty_returns_nothing": mean([not r["returned"] for r in empty]),
        "empty_no_good_match": mean([not r["good_match"] for r in empty]),
        "bait_in_top_5": mean([any(b in r["returned"][:K] for b in r["bait"]) for r in distractors]),
    }
