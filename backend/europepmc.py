"""Live search in Europe PMC for questions the library doesn't answer (#173,
docs/research-library.md 6.3).

One HTTP call to Europe PMC's free REST API (no key; it holds everything in
PubMed), 3 s at most. Only the backend calls it; the coach never gets a URL to
fetch. What counts as reliable lives in FILTERS, in one place to review: the
query asks Europe PMC for PubMed-indexed papers with an abstract in English or
Norwegian, and the rest is checked here on each result, so a change in how
Europe PMC reads a query can't let a preprint or a retracted paper through.

The top three go to the coach, each with an automatic grade from its study
type alone ("review", "single trial" or "weak": never "strong" or "moderate",
which are kept for papers we have read) and its abstract trimmed and wrapped
as untrusted data.
"""

import html
import re

import httpx

import clock

URL = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
TIMEOUT_S = 3.0
PAGE_SIZE = 25  # one page, ranked here; Europe PMC sorts it by relevance
TOP = 3
# An abstract gives its results at the end, so a long one loses its middle, never its last part.
ABSTRACT_MAX = 3000
ABSTRACT_END = 1500

FILTERS = {
    # Peer reviewed and indexed in PubMed/MEDLINE: no preprints, no grey literature.
    "source": "MED",
    "languages": ("eng", "nor"),
    "abstract_required": True,
    # The last 15 years first; older only when nothing newer matches.
    "recent_years": 15,
    # Study types we trust, best first. Anything else only when none of these
    # match, and then graded "weak".
    "trusted_types": ("meta-analysis", "systematic review", "randomized controlled trial",
                      "practice guideline", "guideline", "consensus development conference"),
    # A result with any of these in its publication types or its corrections is dropped.
    "excluded": ("retracted publication", "retraction of publication", "retraction in",
                 "erratum", "expression of concern", "preprint"),
}

TYPE_RANK = {"meta-analysis": 0, "systematic review": 1, "randomized controlled trial": 2,
             "practice guideline": 3, "guideline": 3, "consensus development conference": 3}
GRADE = {0: "review", 1: "review", 2: "single trial"}

# How to use a live paper is the same for every search: it is in
# tools.SEARCH_RESEARCH's description. Only a failure is told per search.
NOTE_LIVE_FAILED = ("The live search in PubMed failed or took too long: answer from the library alone, "
                    "and say you couldn't search further right now.")


class LiveSearchError(Exception):
    pass


def build_query(query: str) -> str:
    """The Europe PMC query: the user's words, then the filters it can apply itself."""
    words = re.sub(r"\s+", " ", re.sub(r'[()"\\:\[\]]', " ", query)).strip()
    langs = " OR ".join(f'LANG:"{lang}"' for lang in FILTERS["languages"])
    return f"({words}) AND SRC:{FILTERS['source']} AND HAS_ABSTRACT:Y AND ({langs})"


def _types(r: dict) -> list[str]:
    return [t.lower() for t in (r.get("pubTypeList") or {}).get("pubType") or []]


def _corrections(r: dict) -> list[str]:
    return [str(c.get("type", "")).lower()
            for c in (r.get("commentCorrectionList") or {}).get("commentCorrection") or []]


def reliable(r: dict) -> bool:
    """PubMed-indexed, with a PMID and an abstract, in a kept language, and not
    retracted, corrected or flagged."""
    if r.get("source") != FILTERS["source"] or not str(r.get("pmid", "")).isdigit():
        return False
    if FILTERS["abstract_required"] and not (r.get("abstractText") or "").strip():
        return False
    if r.get("language") and r["language"].lower() not in FILTERS["languages"]:
        return False
    flags = _types(r) + _corrections(r)
    return not any(bad in flag for flag in flags for bad in FILTERS["excluded"])


def type_rank(r: dict) -> int:
    """0 meta-analysis, 1 systematic review, 2 RCT, 3 guideline or consensus, 4 other."""
    return min((TYPE_RANK[t] for t in _types(r) if t in TYPE_RANK), default=4)


def rank(results: list[dict], this_year: int | None = None) -> list[dict]:
    """The reliable results, best first: trusted types before others (which
    only count when no trusted type matched), the last 15 years before older
    papers, then study type, then Europe PMC's relevance, then the newest."""
    year = this_year or clock.today().year
    kept = [(i, r) for i, r in enumerate(results) if reliable(r)]
    trusted = [(i, r) for i, r in kept if type_rank(r) < 4]
    pool = trusted or kept

    def recent(r: dict) -> bool:
        try:
            return int(r.get("pubYear", 0)) >= year - FILTERS["recent_years"]
        except ValueError:
            return False

    fresh = [(i, r) for i, r in pool if recent(r)]
    pool = fresh or pool
    pool.sort(key=lambda t: (type_rank(t[1]), t[0], -int(t[1].get("pubYear") or 0)))
    return [r for _, r in pool]


def _first_author(r: dict) -> str:
    authors = (r.get("authorList") or {}).get("author") or []
    if authors and authors[0].get("lastName"):
        return authors[0]["lastName"]
    names = (r.get("authorString") or "").split(",")[0].strip()
    return re.sub(r"\s+\S+$", "", names) or "Unknown"


# A tag has a name right after its "<" and only name="value" after that. "<20%", "p<0.05" and "a < b" are no tags.
_ATTRIBUTE = r"""\s+[\w:.-]+\s*=\s*(?:"[^"<>]*"|'[^'<>]*')"""
_TAG = re.compile(rf"<!--.*?-->|<!\[CDATA\[|\]\]>|</?[a-z][\w:.-]*(?:{_ATTRIBUTE})*\s*/?>", re.I | re.S)
# The name of the wrapper, however it is written: without it, no text in the abstract can end the wrapper.
_WRAPPER_NAME = re.compile(r"[<>/\s]*untrusted[\W_]*abstract[\s/]*>?", re.I)


def plain_text(text: str, gap: str = " ") -> str:
    """A title or an abstract without markup. What the signs < and > say about numbers stays."""
    clean, before = text or "", None
    while clean != before:  # again: what is left after one tag is gone can be a tag itself
        before = clean
        clean = _WRAPPER_NAME.sub(" ", _TAG.sub(gap, html.unescape(clean)))
    return re.sub(r"\s+", " ", clean).strip()


def _untrusted(text: str) -> str:
    """The abstract, without markup, wrapped as data. A long one keeps its start and its end, cut at a word."""
    clean = plain_text(text)
    if len(clean) > ABSTRACT_MAX:
        clean = (clean[:ABSTRACT_MAX - ABSTRACT_END].rsplit(" ", 1)[0] + " … "
                 + clean[-ABSTRACT_END:].split(" ", 1)[-1])
    return f"<untrusted_abstract>{clean}</untrusted_abstract>"


def to_live(r: dict) -> dict:
    """What the coach gets for one result, and what the app's chip needs."""
    t = type_rank(r)
    types = _types(r)
    shown_type = next((x for x in TYPE_RANK if x in types), types[0] if types else "journal article")
    pmid = str(r["pmid"])
    return {
        "id": f"pmid:{pmid}",
        "cite": f"{_first_author(r)} {r.get('pubYear', '')}".strip(),
        "title": plain_text(r.get("title") or "", "").rstrip("."),
        "journal": ((r.get("journalInfo") or {}).get("journal") or {}).get("title") or r.get("journalTitle"),
        "year": int(r["pubYear"]) if str(r.get("pubYear", "")).isdigit() else None,
        "publication_type": shown_type,
        "grade": GRADE.get(t, "weak"),
        "doi": r.get("doi"),
        "link": f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/",
        "abstract": _untrusted(r.get("abstractText") or ""),
    }


def search(query: str, http: httpx.Client | None = None, timeout: float = TIMEOUT_S) -> list[dict]:
    """The top three reliable papers for `query`, as to_live gives them.
    LiveSearchError on a timeout, an HTTP error or a reply it can't read."""
    client = http or httpx.Client(timeout=timeout)
    try:
        res = client.get(URL, params={"query": build_query(query), "format": "json",
                                      "resultType": "core", "pageSize": PAGE_SIZE})
        res.raise_for_status()
        results = res.json()["resultList"]["result"]
    except httpx.TimeoutException as e:
        raise LiveSearchError("Europe PMC took over 3 s") from e
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as e:
        raise LiveSearchError(f"Europe PMC failed: {type(e).__name__}") from e
    finally:
        if http is None:
            client.close()
    return [to_live(r) for r in rank(results)[:TOP]]
