"""Searching the research library for the coach (#170, docs/research-library.md 6.2, 7.1).

search() embeds the query with Voyage and asks the store for 30 candidates:
the database merges vector and full-text rankings (search_research_claims).
Voyage reranks them and only claims over the threshold are kept ("mode":
"rerank"). If the key is missing, or the rerank fails, it is the RRF order
filtered by good_match ("hybrid"); if the embedding is missing or takes over
2 s, full text only ("full_text"), so the coach still works.

to_content() turns a result into what the coach reads: search_result blocks
with citations on (the API's citations name the claim), or plain text when
nothing was found.

MemoryLibrary is the same search over papers in memory, for tests and evals:
the evals never load papers into a real database.
"""

import json
import logging
import math
import re
import time
from collections.abc import Callable
from datetime import datetime, timezone

import coach_notes
import europepmc
import limits
import research_embed
import research_intake
import research_library as rl

log = logging.getLogger(__name__)

K_DEFAULT = 5
K_MAX = 10
QUERY_MAX = 300
# About 2,500 tokens (section 7.1), at roughly 4 characters a token. Claims
# are dropped from the end, the weakest match first, until the result fits.
RESULT_MAX_CHARS = 10_000
RRF_K = 60  # reciprocal rank fusion constant, as in the SQL function
# A "good" library match (#173, docs/research-library.md 6.3): a claim that
# shares at least two of the question's distinctive words (not the GENERIC
# ones every training question has), or its only one. The search's RRF score only ranks, so it can't say whether anything
# matched well. With fewer than LIVE_BELOW good claims, Europe PMC is searched
# too; a paraphrase the words miss costs one extra live search, nothing more.
LIVE_BELOW = 2
GENERIC = ("training", "trained", "train", "running", "runner", "run", "performance", "race", "racing",
           "athletes", "athlete", "effect", "effects", "improve", "exercise", "sport", "help", "does",
           "should", "best", "good", "better", "week", "weeks", "plan")

# What the coach is told about one search (docs/research-library.md 7.1). How
# to use and cite claims is the same for every search, so it is in the tool's
# description (tools.SEARCH_RESEARCH); these are the facts that differ per
# search. The API's citations replace the [[id]] markers the coach used to
# write: the claims reach it as search_result blocks (to_content).
NOTE_EMPTY = ("The research library has nothing on this. Say so plainly; never name a study, "
              "author or number from memory.")
NOTE_FULL_TEXT = "Searched by keywords only (the embedding service was unavailable), so a paraphrase may be missed."
NOTE_LIVE_CAPPED = ("The daily limit for searching PubMed is used up: answer from the library alone, and say "
                    "you can search further tomorrow.")

NOTE_PRIVATE = ("not searched: the query repeats words from the user's own notes, which must not leave the app. Search for "
                "the topic in general words, with nothing about this user")

LiveSearch = Callable[[str], list[dict]]

# Rerank (docs/research-library.md 6.2): the database returns up to CANDIDATES
# claims in RRF order; Voyage scores each against the question; claims scoring
# at least RERANK_THRESHOLD are kept, best first, at most MAX_CLAIMS and at
# most PER_PAPER from one paper. The threshold was chosen on the retrieval
# eval's tune split (evals/retrieval/README.md).
CANDIDATES = 30
MAX_CLAIMS = 5
PER_PAPER = 2
RERANK_THRESHOLD = 0.5  # for rerank-3: scores of another model mean something else
# The best claim scores less than this: the library is only near the question, so Europe PMC is asked too.
# From the scores of 70 questions (24 December 2026): below it 2 of 13 had a claim that answers them fully, above it 50 of 57.
WEAK_MATCH = 0.65
NOTE_WEAK = "The library's claims are only near this question. Say what they do not answer before you use them."
# All Voyage calls of one search (the query embedding, the rerank, the rerank
# of live papers) share about this many seconds; when the first two have used
# most of it, live papers are not reranked.
VOYAGE_BUDGET_S = 6.0
NOTE_LIVE_NOT_RANKED = ("The PubMed papers are in Europe PMC's order and were not checked against the "
                        "question (the ranking service was slow): cite one only if it clearly answers it.")


def search(store, query: str, sport: str | None = None, categories: list[str] | None = None,
           k: int = K_DEFAULT, embedder: research_embed.Embedder | None = None,
           use_env: bool = True, live: LiveSearch | None = None,
           reranker: research_embed.Reranker | None = None, threshold: float | None = None) -> dict:
    """The library claims that answer `query`, filtered to `sport` (plus
    general) and `categories`. ValueError for bad input, so the coach can fix
    its call. `embedder` and `reranker` default to Voyage from VOYAGE_API_KEY.
    With a reranker, claims under the threshold are dropped, and when none is
    left, or the best is a weak match, Europe PMC is searched (`live`, #173). Without one (no key, a timeout
    or an error) it is today's RRF order filtered by good_match, and Europe
    PMC is searched with fewer than two good claims."""
    started = time.monotonic()
    asked_for = query
    query, sports, categories, k = _validate(query, sport, categories, k)
    if not hasattr(store, "search_research"):
        raise ValueError("the research library isn't available here; answer without citing research")
    if coach_notes.repeats_a_note(store, asked_for):  # before anything leaves for Voyage or Europe PMC
        raise ValueError(NOTE_PRIVATE)
    if embedder is None and use_env:
        embedder = research_embed.from_env()
    if reranker is None and use_env:
        reranker = research_embed.reranker_from_env()
    threshold = RERANK_THRESHOLD if threshold is None else threshold
    embedding, fallback = None, None
    if embedder is None:
        fallback = "no embedding key"
    else:
        try:
            [embedding] = embedder.embed([query], "query")
        except research_embed.EmbeddingError as e:
            fallback = str(e)
            log.warning("research search falls back to full text: %s", e)
    voyage_s = time.monotonic() - started  # the embedding's share of the Voyage budget
    rows = store.search_research(query, embedding, sports, categories, CANDIDATES if reranker else k)
    scores, asked = None, query
    if reranker:
        asked = rerank_query(query, _profile(store), sport)
        if rows:
            t0 = time.monotonic()
            scores = _rerank(reranker, asked, [claim_document(r) for r in rows])
            voyage_s += time.monotonic() - t0
        else:
            scores = []  # nothing to rank, but still the rerank path: live papers go through T
    if scores is not None:
        kept, left_out = select(rows, scores, threshold, cap=min(k, MAX_CLAIMS))
        claims = [_claim(r) for r in kept]
        mode = "rerank"
    else:
        # Filter first, then cap: good claims at RRF places 6-30 still count.
        kept = [r for r in rows if good_match(query, claim_document(r))][:min(k, MAX_CLAIMS)]
        claims = [_claim(r) for r in kept]
        mode = "full_text" if embedding is None else "hybrid"
    result = {"claims": claims, "mode": mode}
    if scores is not None:
        result["left_out"] = left_out
        result["cap"] = min(k, MAX_CLAIMS)  # what the over-cap note says
    if fallback:
        result["mode_note"] = NOTE_FULL_TEXT
    weak = bool(claims) and scores is not None and max(scores) < WEAK_MATCH
    if weak:
        result["weak"] = True
    if (weak or not claims) if scores is not None else (len(kept) < LIVE_BELOW):
        result.update(_live(store, query, live, use_env))
        if result.get("live") and scores is not None:
            if voyage_s > VOYAGE_BUDGET_S - research_embed.RERANK_TIMEOUT_S:
                # Voyage has used most of its time: keep the papers in Europe PMC's order.
                result["rerank_note"] = NOTE_LIVE_NOT_RANKED
            else:
                live_scores = _score_live(reranker, asked, result["live"])
                if live_scores is None:  # Voyage failed: the papers stay unchecked, as when skipped
                    result["rerank_note"] = NOTE_LIVE_NOT_RANKED
                else:
                    research_intake.queue(store, result["live"], live_scores, sport, categories)
                    result["live"] = _over_threshold(result["live"], live_scores, threshold)
    return _capped(result)


def select(rows: list[dict], scores: list[float], threshold: float, cap: int = MAX_CLAIMS,
           per_paper: int = PER_PAPER) -> tuple[list[dict], dict]:
    """Claims scoring at least `threshold`, best first, at most `cap`, and
    `per_paper` from one paper while another paper has a claim for the place;
    and how many were left out: `below_threshold` and `over_cap` (good enough, but past a cap)."""
    kept, below, more, count = [], 0, [], {}
    for i in sorted(range(len(rows)), key=lambda i: -scores[i]):
        paper = rows[i].get("paper_key") or rows[i]["id"].split(":")[0]
        if scores[i] < threshold:
            below += 1
        elif len(kept) >= cap or count.get(paper, 0) >= per_paper:
            more.append(i)
        else:
            kept.append(i)
            count[paper] = count.get(paper, 0) + 1
    # Places that no other paper needs go to the rest of the same papers: with two of a paper's three
    # claims, the coach has advised against the third.
    fill = more[:cap - len(kept)]
    return [rows[i] for i in kept + fill], {"below_threshold": below, "over_cap": len(more) - len(fill)}


def claim_document(row: dict) -> str:
    """What Voyage reads for a claim: its context, then its text (as embedded)."""
    return f"{row.get('context') or ''} {row['text']}".strip()


_GRADE_TOKEN = r"(?:v\d{1,2}[+-]?|[3-9][abc]\+?|white|yellow|green|blue|red|black|orange|purple|pink)"
_GRADE = re.compile(rf"(?:font\s*)?{_GRADE_TOKEN}(?:\s*(?:-|/|to)\s*{_GRADE_TOKEN})?")


def rerank_query(query: str, profile: dict | None, sport: str | None) -> str:
    """The question, plus one plain line about the asker when the profile has
    their level or weekly km. Never an injury or any other health detail: this
    text goes to Voyage."""
    profile = profile or {}
    km, level = profile.get("weekly_run_km"), (profile.get("climbing_level") or "").strip()
    if not _GRADE.fullmatch(level.lower()):
        level = ""  # free text ("V5 before my pulley injury"): only a bare grade goes to Voyage
    bits = []
    if km is not None and sport in (None, "general", "running"):
        bits.append(f"runs about {km:g} km a week")
    if level and sport in (None, "general", "climbing"):
        bits.append(f"climbs at level {level}")
    return f"{query}\nAsker: {', '.join(bits)}." if bits else query


def _profile(store) -> dict | None:
    """The user's profile, or None: reading it must never stop a search."""
    try:
        return store.get_profile() if hasattr(store, "get_profile") else None
    except Exception as e:  # a missing table or a closed connection; the class only, as elsewhere
        log.warning("research search could not read the profile: %s", type(e).__name__)
        return None


def _rerank(reranker, query: str, documents: list[str]) -> list[float] | None:
    """The scores, or None on any Voyage failure (the caller keeps the RRF order)."""
    try:
        scores = reranker.rerank(query, documents)
    except research_embed.RerankError as e:
        log.warning("research search falls back to the RRF order: %s", e)
        return None
    return scores if len(scores) == len(documents) else None


def _score_live(reranker, query: str, papers: list[dict]) -> list[float] | None:
    """The rerank score of each live paper (title + abstract); None when Voyage
    fails, so the caller keeps them all and says they are unranked."""
    docs = [re.sub(r"</?untrusted_abstract>", "", f"{p.get('title') or ''}. {p.get('abstract') or ''}")
            for p in papers]
    return _rerank(reranker, query, docs)


def _over_threshold(papers: list[dict], scores: list[float], threshold: float) -> list[dict]:
    """The papers scoring at least `threshold`, best first."""
    return [p for _, p in sorted(((s, p) for s, p in zip(scores, papers) if s >= threshold),
                                 key=lambda t: -t[0])]


def good_match(query: str, text: str) -> bool:
    """Whether a claim shares two of the question's distinctive words (or its only one)."""
    wanted = _terms(query) - _terms(" ".join(GENERIC))
    return bool(wanted) and len(wanted & _terms(text)) >= min(2, len(wanted))


def _live(store, query: str, live: LiveSearch | None, use_env: bool) -> dict:
    """Europe PMC for a question the library doesn't answer: at most once per
    message (the store lives for one request) and `limits.live_searches_per_day`
    per user. A failure or timeout leaves the library's answer alone."""
    searcher = live or getattr(store, "live_search", None) or (europepmc.search if use_env else None)
    if searcher is None or not hasattr(store, "claim_live_search") or getattr(store, "live_used", False):
        return {}
    store.live_used = True
    now = datetime.now(timezone.utc)
    if not store.claim_live_search(limits.live_searches_per_day(), limits.day_start(now)):
        return {"live": [], "live_note": NOTE_LIVE_CAPPED}
    try:
        found = searcher(query)
    except europepmc.LiveSearchError as e:
        log.warning("live research search failed: %s", e)
        return {"live": [], "live_note": europepmc.NOTE_LIVE_FAILED}
    return {"live": found}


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
            "study_type": row["study_type"], "population": row.get("population"),
            "context": row.get("context", ""), "text": row["text"], "limits": row.get("limits") or ""}


def _capped(result: dict) -> dict:
    """Under the size cap: live papers go first, then the weakest claims."""
    while result.get("live") and len(json.dumps(result)) > RESULT_MAX_CHARS:
        result["live"].pop()
    while result["claims"] and len(json.dumps(result)) > RESULT_MAX_CHARS:
        result["claims"].pop()
    return result


# --- What the coach gets: search_result blocks (docs/research-library.md 7.2) ------------

# The words for a study type in a search result's title.
STUDY_TYPE_WORDS = {"meta_analysis": "meta-analysis", "systematic_review": "systematic review",
                    "rct": "randomised trial", "controlled_trial": "controlled trial",
                    "prospective_cohort": "cohort study", "validation_study": "validation study",
                    "cross_sectional": "cross-sectional study", "case_series": "case series",
                    "consensus": "expert consensus", "narrative_review": "narrative review"}
NOT_REVIEWED = "not reviewed"
NOTE_ONLY_LIVE = ("The research library has nothing on this: every result is a paper found in PubMed "
                  "just now, not reviewed by us.")
# With each PubMed paper, also when library claims stand beside it (a weak match).
NOTE_LIVE_RULES = ("About the PubMed papers: only seven rules of the plans can get their number from a study: the "
                   "longest run against the last 30 days, the weekly increase in running, how often a lighter week "
                   "comes, how light it is, how long a taper lasts, how much it cuts, and the share of easy running. "
                   "When the user wants a study's number used for one of these, call propose_rule_source: it checks "
                   "the number, and the user decides. No other number can be proposed, so don't offer it. For anything "
                   "else, tell the user that you don't build a plan or set a number for them from papers that "
                   "are not reviewed, and give a study's number only as what that study did, never as a guide "
                   "for the user.")


def to_content(result: dict) -> str | list[dict]:
    """search()'s result as the coach gets it. With claims or live papers: one
    `search_result` block each, with citations on, so the API's citations name
    the claim (`source`) the coach used. A tool_result that holds a search
    result may hold nothing else, so the facts about this search (mode, what
    was left out, live search capped or failed) come last as one text block,
    which chat.run_turn_full moves after the tool results and numbers
    (notes_for). Nothing found: plain text, as the API wants for an empty
    search."""
    firsts: dict[str, str] = {}  # each paper's first claim here
    blocks = [claim_block(c, firsts.setdefault(c["id"].split(":")[0], c["id"])) for c in result["claims"]]
    blocks += [live_block(p) for p in result.get("live") or []]
    notes = search_notes(result)
    if not blocks:
        return " ".join([NOTE_EMPTY, *notes])
    if notes:
        blocks.append(notes_for(1, " ".join(notes)))
    return blocks


NOTES_HEAD = "[Notes from the app on the {} search_research result above: "


def notes_for(position: int, notes: str) -> dict:
    """The notes block for the search at this position among the step's
    search_research calls (1st, 2nd, ...). It names the search by its
    position, never by its query: the query comes from the user's words, and
    this text speaks for the app."""
    return {"type": "text", "text": NOTES_HEAD.format(_ordinal(position)) + notes + "]"}


def numbered(block: dict, position: int) -> dict:
    """A notes block from to_content (which numbers it 1st), for the search
    at this position."""
    head = NOTES_HEAD.format(_ordinal(1))
    text = block["text"]
    return notes_for(position, text[len(head):-1]) if text.startswith(head) else block


def _ordinal(n: int) -> str:
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def claim_block(claim: dict, first: str | None = None) -> dict:
    """A library claim: its title says who wrote it, the study type and how strong
    the evidence is; its content is the claim's context (who was studied, what,
    which sport), the claim, and what the paper leaves open, as blocks the coach
    can cite. `first` is the paper's first claim in this search: a later one says
    that it is the same study, so one study never looks like two."""
    kind = STUDY_TYPE_WORDS.get(claim.get("study_type"), (claim.get("study_type") or "").replace("_", " "))
    evidence = f"{claim['evidence']} evidence" if claim.get("evidence") else ""
    title = " · ".join(x for x in (claim["cite"], kind, evidence) if x)
    same = first is not None and first != claim["id"]
    limits = " ".join((claim.get("limits") or "").split())
    open_ = (f"The same study as {first}, not a second one." if same else f"What this study leaves open: {limits}" if limits else "")
    texts = [t for t in (claim.get("context"), claim["text"], open_) if t]
    return _search_result(claim["id"], title, texts)


def live_block(paper: dict) -> dict:
    """A paper found in PubMed just now: its title says it is not reviewed; its
    content says where it was found, then its abstract (wrapped as untrusted)."""
    title = " · ".join(x for x in (paper.get("cite"), paper.get("publication_type"), NOT_REVIEWED) if x)
    where = ", ".join(str(x) for x in (paper.get("journal"), paper.get("year")) if x)
    about = (f"Found in PubMed just now and not reviewed by us: \"{paper.get('title') or 'untitled'}\""
             + (f" ({where})" if where else "") + ".")
    return _search_result(paper["id"], title, [about, paper.get("abstract") or ""])


def _search_result(source: str, title: str, texts: list[str]) -> dict:
    return {"type": "search_result", "source": source, "title": title,
            "content": [{"type": "text", "text": t} for t in texts if t],
            "citations": {"enabled": True}}


def search_notes(result: dict) -> list[str]:
    """The facts about one search the coach should weigh, in plain words."""
    notes = []
    if result.get("live"):
        notes += [NOTE_LIVE_RULES] if result["claims"] else [NOTE_ONLY_LIVE, NOTE_LIVE_RULES]
    if result.get("weak"):
        notes.append(NOTE_WEAK)
    if result.get("mode_note"):
        notes.append(result["mode_note"])
    left = result.get("left_out") or {}
    if left.get("over_cap"):
        notes.append(f"Left out to keep this short (at most {result.get('cap', MAX_CLAIMS)}, and "
                     f"{PER_PAPER} per paper), though they fit the "
                     f"question: {_claims(left['over_cap'], 'more')}.")
    if left.get("below_threshold"):
        notes.append("Left out because they did not fit the question well enough (no evidence on it): "
                     f"{_claims(left['below_threshold'], 'other')}.")
    for key in ("live_note", "rerank_note"):
        if result.get(key):
            notes.append(result[key])
    return notes


def _claims(n: int, word: str) -> str:
    return f"{n} {word} claim{'' if n == 1 else 's'}"


def remember(store, result: dict) -> None:
    """Keep what this search returned on the store (one per request), so a
    citation's chip gets the claim's cite and evidence, or a live paper's
    title, journal and link, without asking again (citations.turn_claims).
    A live paper is marked `ranked` only when the rerank and its threshold
    chose it; without a reranker, or when Voyage failed or ran out of time,
    it is in Europe PMC's order and can't source a rule (rule_proposals)."""
    try:
        seen = store.__dict__.setdefault("research_returned", {})
    except AttributeError:  # a store without attributes: the chip is looked up instead
        return
    for c in result["claims"]:
        seen[c["id"]] = c
    ranked = result.get("mode") == "rerank" and not result.get("rerank_note")
    for p in result.get("live") or []:
        seen[p["id"]] = {**p, "live": True, "ranked": ranked}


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
                    "context": (c.get("context") or "").strip(), "limits": p.get("limits") or "",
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
        by_text = sorted(((len(q & _terms(c["context"] + " " + c["text"])), c["id"]) for c in pool),
                         key=lambda t: (-t[0], t[1]))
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
        return [{**by_id[cid], "score": ranks[cid]} for cid in best]

    def research_claims(self, ids: list[str]) -> list[dict]:
        wanted = set(ids)
        return [dict(c) for c in self.claims if c["id"] in wanted]
