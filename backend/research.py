"""Searching the research library for the coach (#170, docs/research-library.md 6.2, 7.1).

search() embeds the query with Voyage and asks the store for the best claims:
the database merges vector and full-text rankings (search_research_claims).
If the key is missing, or Voyage fails or takes over 2 s, it searches full
text only and says so ("mode": "full_text"), so the coach still works.

MemoryLibrary is the same search over papers in memory, for tests and evals:
the evals never load papers into a real database.
"""

import json
import logging
import math
import re

import research_embed
import research_library as rl

log = logging.getLogger(__name__)

K_DEFAULT = 5
K_MAX = 10
QUERY_MAX = 300
# About 2,500 tokens (section 7.1), at roughly 4 characters a token. Claims
# are dropped from the end, the weakest match first, until the result fits.
RESULT_MAX_CHARS = 10_000
RRF_K = 60  # reciprocal rank fusion constant, as in the SQL function

NOTE = ("Only these claim ids may be cited in this answer, as [[claim id]] after the sentence "
        "they support. Say how strong the evidence is and who was studied.")
NOTE_EMPTY = ("The research library has nothing on this. Say so plainly; never name a study, "
              "author or number from memory.")
NOTE_FULL_TEXT = "Searched by keywords only (the embedding service was unavailable), so a paraphrase may be missed."


def search(store, query: str, sport: str | None = None, categories: list[str] | None = None,
           k: int = K_DEFAULT, embedder: research_embed.Embedder | None = None,
           use_env: bool = True) -> dict:
    """The best `k` library claims for `query`, filtered to `sport` (plus
    general) and `categories`. ValueError for bad input, so the coach can fix
    its call. `embedder` defaults to Voyage from VOYAGE_API_KEY."""
    query, sports, categories, k = _validate(query, sport, categories, k)
    if not hasattr(store, "search_research"):
        raise ValueError("the research library isn't available here; answer without citing research")
    if embedder is None and use_env:
        embedder = research_embed.from_env()
    embedding, fallback = None, None
    if embedder is None:
        fallback = "no embedding key"
    else:
        try:
            [embedding] = embedder.embed([query], "query")
        except research_embed.EmbeddingError as e:
            fallback = str(e)
            log.warning("research search falls back to full text: %s", e)
    rows = store.search_research(query, embedding, sports, categories, k)
    claims = [_claim(r) for r in rows]
    result = {"claims": claims, "mode": "full_text" if embedding is None else "hybrid",
              "note": NOTE if claims else NOTE_EMPTY}
    if fallback:
        result["mode_note"] = NOTE_FULL_TEXT
    return _capped(result)


def _validate(query, sport, categories, k):
    if not isinstance(query, str) or not query.strip():
        raise ValueError("query is required: the question in a few words")
    query = query.strip()[:QUERY_MAX]
    if sport is not None and sport not in rl.SPORTS:
        raise ValueError(f"unknown sport {sport!r}; allowed: {list(rl.SPORTS)}")
    if categories is not None:
        if not isinstance(categories, list) or not all(isinstance(c, str) for c in categories):
            raise ValueError("categories must be a list of strings")
        unknown = sorted(set(categories) - set(rl.CATEGORIES))
        if unknown:
            raise ValueError(f"unknown categories {unknown}; allowed: {list(rl.CATEGORIES)}")
        categories = categories or None
    if isinstance(k, bool) or not isinstance(k, int) or not 1 <= k <= K_MAX:
        raise ValueError(f"k must be a whole number from 1 to {K_MAX}")
    sports = None if sport in (None, "general") else [sport]
    return query, sports, categories, k


def _claim(row: dict) -> dict:
    return {"id": row["id"], "cite": row["cite"], "evidence": row["evidence"],
            "study_type": row["study_type"], "population": row.get("population"), "text": row["text"]}


def _capped(result: dict) -> dict:
    while result["claims"] and len(json.dumps(result)) > RESULT_MAX_CHARS:
        result["claims"].pop()
    return result


def short_cite(authors: list[str], year: int) -> str:
    """'Damsted C', 2019 -> 'Damsted 2019' (the initials go), as in the SQL."""
    return f"{re.sub(r'\s+\S+$', '', authors[0])} {year}"


# --- In memory, for tests and evals ------------------------------------------

_STOP = {"a", "an", "and", "are", "as", "at", "be", "before", "by", "can", "do", "does", "for",
         "from", "how", "i", "in", "is", "it", "my", "of", "on", "or", "should", "than", "that",
         "the", "to", "was", "what", "when", "with", "about", "much", "long", "after", "say",
         "says", "research", "study", "studies"}


def _stem(word: str) -> str:
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > 4 and word.endswith(suffix):
            word = word[:-len(suffix)]
            break
    return word[:5]


def _terms(text: str) -> set[str]:
    """Lower-case words without stop words, roughly stemmed: a stand-in for
    Postgres's English stemming ("tapering", "taper" and "tapers" all match)."""
    return {_stem(w) for w in re.findall(r"[a-zøæå0-9]+", text.lower()) if w not in _STOP and len(w) > 1}


def _cosine_distance(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return 1.0 - dot / (na * nb) if na and nb else 1.0


class MemoryLibrary:
    """The library in memory: papers in the YAML format, optional fake
    embeddings by claim id. search_research filters and ranks like
    search_research_claims (any query word may match; RRF with k = 60)."""

    def __init__(self, papers: list[dict], embeddings: dict[str, list[float]] | None = None):
        self.claims: list[dict] = []
        for p in papers:
            if not p.get("recommended", True):
                continue
            for c in p["claims"]:
                self.claims.append({
                    "id": f"{p['key']}:{c['id']}", "paper_key": p["key"],
                    "cite": short_cite(p["authors"], p["year"]),
                    "evidence": c.get("evidence") or p["evidence"], "study_type": p["study_type"],
                    "population": p.get("population"), "text": c["text"].strip(),
                    "sports": c.get("sports") or p["sports"],
                    "categories": c.get("categories") or p["categories"],
                })
        self.embeddings = embeddings or {}
        self.searches: list[dict] = []

    @classmethod
    def from_keys(cls, keys: list[str], embeddings: dict[str, list[float]] | None = None) -> "MemoryLibrary":
        """The repo's own papers with these keys."""
        return cls([rl.read_paper(rl.PAPERS_DIR / f"{k}.yaml") for k in keys], embeddings)

    def search_research(self, query, embedding, sports, categories, k) -> list[dict]:
        self.searches.append({"query": query, "embedding": embedding is not None,
                              "sports": sports, "categories": categories, "k": k})
        pool = [c for c in self.claims
                if (sports is None or set(c["sports"]) & {*sports, "general"})
                and (not categories or set(c["categories"]) & set(categories))]
        q = _terms(query)
        by_text = sorted(((len(q & _terms(c["text"])), c["id"]) for c in pool), key=lambda t: (-t[0], t[1]))
        ranks: dict[str, float] = {}
        for rank, (hits, cid) in enumerate([t for t in by_text if t[0] > 0], 1):
            ranks[cid] = ranks.get(cid, 0) + 1 / (RRF_K + rank)
        if embedding is not None:
            embedded = [c for c in pool if c["id"] in self.embeddings]
            by_vec = sorted(embedded, key=lambda c: (_cosine_distance(self.embeddings[c["id"]], embedding), c["id"]))
            for rank, c in enumerate(by_vec, 1):
                ranks[c["id"]] = ranks.get(c["id"], 0) + 1 / (RRF_K + rank)
        best = sorted(ranks, key=lambda cid: (-ranks[cid], cid))[:k]
        by_id = {c["id"]: c for c in pool}
        return [dict(by_id[cid]) for cid in best]

    def research_claims(self, ids: list[str]) -> list[dict]:
        wanted = set(ids)
        return [dict(c) for c in self.claims if c["id"] in wanted]
