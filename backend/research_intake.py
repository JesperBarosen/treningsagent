"""Library intake: queue good live papers, then draft them for review (docs/research-library.md 9).

Two halves.

1. `queue()` runs inside `research.search` after the live papers are reranked.
   A paper scoring at least INTAKE_THRESHOLD, that is a review, meta-analysis,
   RCT or guideline, goes into the app-wide `research_intake` table through
   the `queue_research_intake` function (migration 20261221120000). Europe PMC
   has already dropped retracted papers (`europepmc.reliable`), and a paper
   already in the library is skipped. What is stored: pmid, the highest score,
   times seen, first and last seen, and a topic made only of fixed values (the
   search's sport and categories). Never the query text, which can hold health
   details, and never a user id. A failure here is logged and never changes
   the answer.

2. The script drafts YAML for the queued papers, like the library's own:

       cd backend && python -m research_intake --out ../backend/research_drafts [--limit 5]
       cd backend && python -m research_intake --pmid 12345678 --out research_drafts

   It reads the queue as the connection's own role (DATABASE_URL), or takes
   --pmid for one paper. For each paper it fetches the title and abstract from
   Europe PMC and has Claude draft the summary, claims with context and the
   rules they support, from that abstract alone, plus one retrieval-eval query
   that should find the paper and one where it is the wrong answer. Files go
   to a folder for a PR (`<key>.yaml`, `<key>.queries.json`), never into
   research-library/papers: a person reads every line first.
"""

import json
import logging
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path

import httpx
import yaml

import europepmc
import research_library as rl

log = logging.getLogger(__name__)

INTAKE_THRESHOLD = 0.7  # higher than research.RERANK_THRESHOLD (0.5): the library should grow slowly
TOPIC_MAX = 80
# Europe PMC publication types that qualify (shown_type in europepmc.to_live).
INTAKE_TYPES = ("meta-analysis", "systematic review", "randomized controlled trial",
                "practice guideline", "guideline")
STUDY_TYPE = {"meta-analysis": "meta_analysis", "systematic review": "systematic_review",
              "randomized controlled trial": "rct", "practice guideline": "consensus",
              "guideline": "consensus"}
DRAFTS_DIR = Path(__file__).resolve().parent / "research_drafts"


# --- Queueing ----------------------------------------------------------------

def topic_for(sport: str | None, categories: list[str] | None) -> str:
    """"running: load, injury": the search's own enumerated values, at most 80
    characters (categories are dropped from the end first). Nothing from the
    user's words."""
    head = sport if sport in rl.SPORTS else "general"
    cats = [c for c in (categories or []) if c in rl.CATEGORIES]
    while cats and len(f"{head}: {', '.join(cats)}") > TOPIC_MAX:
        cats.pop()
    return f"{head}: {', '.join(cats)}" if cats else head


def eligible(paper: dict, score: float) -> bool:
    return score >= INTAKE_THRESHOLD and paper.get("publication_type") in INTAKE_TYPES


def queue(store, papers: list[dict], scores: list[float], sport: str | None,
          categories: list[str] | None) -> None:
    """Queue the live `papers` (with their rerank `scores`) that qualify.
    Never raises: the search's answer must not depend on the queue."""
    try:
        write = getattr(store, "queue_research_intake", None)
        if write is None:
            return
        found = [(str(p["id"]).removeprefix("pmid:"), s) for p, s in zip(papers, scores)
                 if eligible(p, s) and str(p.get("id", "")).startswith("pmid:")]
        if not found:
            return
        topic = topic_for(sport, categories)
        found.sort()  # a fixed order, so two searches cannot lock rows in opposite orders
        pmids, kept = [p for p, _ in found], [s for _, s in found]
    except Exception:
        log.warning("research intake: could not queue a live paper", exc_info=True)
        return

    # One inline call in its own transaction on the request's connection; the
    # library check happens in the function. The store's `set local
    # statement_timeout` ends a slow or locked write and the transaction rolls
    # back, so the next store call works. A stall of the network itself hits
    # this call like every other DB call. Only the error's class is logged: its
    # text could hold query parameters.
    try:
        write(pmids, kept, topic)
    except Exception as e:  # a missing function, a timeout, a closed connection, anything
        log.warning("research intake: could not queue a live paper (%s)", type(e).__name__)


# --- Drafting ----------------------------------------------------------------

EFETCH_PARAMS = {"format": "json", "resultType": "core", "pageSize": 1}


def _year(record: dict, pmid: str) -> int:
    try:
        return int(record["pubYear"])
    except (KeyError, TypeError, ValueError):
        raise LookupError(f"Europe PMC has no publication year for pmid {pmid}") from None


def fetch_paper(pmid: str, http: httpx.Client | None = None) -> dict:
    """The title, abstract and metadata of one PubMed paper from Europe PMC."""
    if not pmid.isdigit():
        raise ValueError(f"not a pmid: {pmid!r}")
    client = http or httpx.Client(timeout=10.0)
    try:
        res = client.get(europepmc.URL, params={"query": f"EXT_ID:{pmid} AND SRC:MED", **EFETCH_PARAMS})
        res.raise_for_status()
        results = res.json()["resultList"]["result"]
    finally:
        if http is None:
            client.close()
    if not results:
        raise LookupError(f"Europe PMC has no paper with pmid {pmid}")
    r = results[0]
    authors = [a.get("lastName", "") + (f" {a['initials']}" if a.get("initials") else "")
               for a in (r.get("authorList") or {}).get("author") or [] if a.get("lastName")]
    types = europepmc._types(r)
    return {
        "pmid": pmid, "doi": r.get("doi"), "year": _year(r, pmid),
        "title": re.sub(r"<[^>]*>", "", r.get("title") or "").strip().rstrip("."),
        "authors": authors or [europepmc._first_author(r)],
        "journal": ((r.get("journalInfo") or {}).get("journal") or {}).get("title") or r.get("journalTitle") or "",
        "abstract": re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", r.get("abstractText") or "")).strip(),
        "type": next((t for t in INTAKE_TYPES if t in types), types[0] if types else "journal article"),
    }


def paper_key(meta: dict) -> str:
    """"damsted-2019": the first author's last name, ASCII and lower case, and the year."""
    last = re.sub(r"\s+\S+$", "", meta["authors"][0])
    last = last.translate(str.maketrans({"ø": "o", "Ø": "O", "æ": "ae", "Æ": "AE", "å": "a", "Å": "A", "ß": "ss"}))
    ascii_ = unicodedata.normalize("NFKD", last).encode("ascii", "ignore").decode()
    return f"{re.sub(r'[^a-z]+', '-', ascii_.lower()).strip('-') or 'unknown'}-{meta['year']}"


INSTRUCTIONS = f"""You draft one entry for a training app's research library from a paper's title and abstract. A person reviews every line before it joins the library.

Answer with one JSON object and nothing else, with these fields:
- "sample_size": a whole number the abstract states (studies for a review, people for a trial), or null.
- "population": who was studied, in one line.
- "evidence": one of {list(rl.EVIDENCE)}. Be cautious: "moderate" at most for one trial or a review of small studies; "strong" only for a large consistent meta-analysis.
- "evidence_reason": one sentence on why that grade.
- "sports": a list from {list(rl.SPORTS)}.
- "categories": a list from {list(rl.CATEGORIES)}.
- "summary": two or three sentences in your own words (never copy the abstract's sentences).
- "why_recommended": one sentence on why a runner or climber's coach should know this paper.
- "limits": one or two sentences on what limits it (sample, population, design), only from what the abstract says.
- "claims": 1 to 3 objects, each with "id" ("c1", "c2", ...), "text" (one finding in your own words), "numbers" (an object of the numbers the claim names, or {{}}), "context" (who was studied, what was compared, in which sport; start with "From", at most 300 characters), "where" ("Abstract"), "categories" (from the list above) and "supports_rules" (a list from {list(rl.RULE_KEYS)}, or [] when no rule fits).
- "queries": an object with "finds" (a question a runner or climber might ask that claim c1 answers; plain, no health details) and "wrong" (a question that sounds similar but where this paper is the wrong answer: another population, sport or variable).

Rules: use only what the abstract says; add no number, finding or detail that is not there. Write in plain English."""


def draft(client, meta: dict, model: str | None = None) -> dict:
    """One paper's draft: the YAML dict and the eval queries. ValueError when the
    reply is not a valid library paper."""
    if model is None:
        import chat
        model = chat.MODEL
    note = {k: meta[k] for k in ("title", "year", "journal", "type", "abstract")}
    response = client.messages.create(
        model=model, max_tokens=2500,
        system=[{"type": "text", "text": INSTRUCTIONS}],
        messages=[{"role": "user", "content": json.dumps(note, ensure_ascii=False)}])
    if getattr(response, "stop_reason", "end_turn") != "end_turn":
        raise ValueError(f"pmid {meta['pmid']}: the draft stopped early ({response.stop_reason})")
    text = "".join(b.text for b in response.content if b.type == "text").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        raw = json.loads(text)
    except ValueError as e:
        raise ValueError(f"pmid {meta['pmid']}: the draft is not JSON") from e
    return build(meta, raw)


def build(meta: dict, raw: dict) -> dict:
    """The library paper (in the format of research-library/papers) and the eval
    queries from Europe PMC's metadata and the model's fields."""
    key = paper_key(meta)
    claims = []
    for c in raw.get("claims") or []:
        claim = {"id": c.get("id"), "text": " ".join(str(c.get("text", "")).split()),
                 "numbers": c.get("numbers") or {}, "context": " ".join(str(c.get("context", "")).split()),
                 "where": c.get("where") or "Abstract", "categories": c.get("categories") or raw.get("categories"),
                 "supports_rules": c.get("supports_rules") or []}
        claims.append(claim)
    paper = {
        "key": key, "title": meta["title"], "authors": meta["authors"], "year": meta["year"],
        "journal": meta["journal"], "doi": meta["doi"], "pmid": meta["pmid"],
        "url": f"https://pubmed.ncbi.nlm.nih.gov/{meta['pmid']}/",
        "open_access": False, "licence": None,
        "study_type": STUDY_TYPE.get(meta["type"], "narrative_review"),
        "sample_size": raw.get("sample_size"), "population": raw.get("population"),
        "evidence": raw.get("evidence"), "evidence_reason": raw.get("evidence_reason"),
        "sports": raw.get("sports"), "categories": raw.get("categories"),
        "recommended": False,  # a person sets true after reading it
        "summary": raw.get("summary"), "why_recommended": raw.get("why_recommended"),
        "limits": raw.get("limits"), "claims": claims,
    }
    errors = rl.validate_paper(paper, filename=f"{key}.yaml")
    if errors:
        raise ValueError(f"{key}: " + "; ".join(errors))
    q = raw.get("queries") or {}
    if not isinstance(q.get("finds"), str) or not q["finds"].strip() or not isinstance(q.get("wrong"), str) \
            or not q["wrong"].strip():
        raise ValueError(f"{key}: the draft has no retrieval queries")
    sport = next((s for s in paper["sports"] if s in ("running", "climbing", "strength")), None)
    queries = [
        {"id": f"{key}-finds", "lang": "en", "split": "check", "sport": sport, "tags": [],
         "query": q["finds"].strip(), "gold": {f"{key}:{claims[0]['id']}": 2}},
        {"id": f"d-{key}-wrong", "lang": "en", "split": "check", "sport": sport,
         "tags": ["distractor", "empty"], "query": q["wrong"].strip(),
         "bait": [f"{key}:{c['id']}" for c in claims], "gold": {}},
    ]
    return {"paper": paper, "queries": queries, "notes": number_notes(paper, meta["abstract"])}


# A leading minus is part of the number (-0.2 is not 0.2) unless it follows a
# digit or letter: "12-16" and "0.12-1.66" are ranges, not negatives.
NUMBER = re.compile(r"(?<![\w.])-?\d+(?:\.\d+)?|\d+(?:\.\d+)?")
MINUSES = str.maketrans({"\u2212": "-", "\u2013": "-", "\u2014": "-", "\u2012": "-"})
NAMES_WITH_DIGITS = re.compile(r"\bVO2(?:max|peak)?\b|\bI2\b|\bI²|\bH2O\b|\bCO2\b", re.IGNORECASE)
# The paper's own fields that can hold a number (not the key, title, authors, year, doi, pmid, url).
NUMBER_FIELDS = ("sample_size", "population", "evidence_reason", "summary", "why_recommended", "limits")


def numbers_in(value) -> set[str]:
    """Every number in a string, a number, or a dict's keys and values."""
    if isinstance(value, dict):
        return set().union(*(numbers_in(k) | numbers_in(v) for k, v in value.items())) if value else set()
    if isinstance(value, (list, tuple)):
        return set().union(*(numbers_in(v) for v in value)) if value else set()
    if value is None or isinstance(value, bool):
        return set()
    return set(NUMBER.findall(NAMES_WITH_DIGITS.sub(" ", str(value)).translate(MINUSES)))


def number_notes(paper: dict, abstract: str) -> list[str]:
    """A reviewer's warning for each place with a number the abstract does not hold:
    every claim (text, context, numbers) and each of the paper's own fields. No
    warning means every number there was found in the abstract."""
    known = numbers_in(abstract)
    notes = []
    for c in paper["claims"]:
        extra = sorted(numbers_in([c["text"], c["context"], c["numbers"]]) - known, key=float)
        if extra:
            notes.append(f"claim {c['id']} has numbers not in the abstract: {', '.join(extra)}")
        if c["supports_rules"]:
            notes.append(f"claim {c['id']} says it supports the plan rule(s) {', '.join(map(str, c['supports_rules']))}:"
                         " check that the abstract backs each rule")
    for field in NUMBER_FIELDS:
        extra = sorted(numbers_in(paper.get(field)) - known, key=float)
        if extra:
            notes.append(f"{field} has numbers not in the abstract: {', '.join(extra)}")
    return notes


def write_draft(result: dict, out_dir: Path) -> Path:
    """<key>.yaml and <key>.queries.json in `out_dir` (never the library folder)."""
    paper = result["paper"]
    out_dir.mkdir(parents=True, exist_ok=True)
    header = ["# DRAFT from research_intake (" + date.today().isoformat() + "): written by Claude from the abstract only.",
              "# Read every line against the paper, then set recommended: true and add reviewed_by and",
              "# reviewed_on before moving it to research-library/papers."]
    header += [f"# CHECK: {n}" for n in result["notes"]]
    body = yaml.safe_dump(paper, sort_keys=False, allow_unicode=True, width=100)
    path = out_dir / f"{paper['key']}.yaml"
    path.write_text("\n".join(header) + "\n" + body, encoding="utf-8")
    (out_dir / f"{paper['key']}.queries.json").write_text(
        json.dumps({"queries": result["queries"]}, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def read_queue(conn, limit: int | None = None) -> list[dict]:
    """The queued papers not in the library, best first. Needs the connection's
    own role: the table has no select grant for the app's roles."""
    return conn.execute(
        "select i.pmid, i.score, i.times_seen, i.topic from public.research_intake i"
        " where not exists (select 1 from public.research_papers p where p.pmid = i.pmid)"
        " order by i.score desc, i.times_seen desc, i.pmid limit %s", (limit or 1000,)).fetchall()


def main(argv: list[str]) -> int:
    import argparse
    import db_target
    parser = argparse.ArgumentParser(description="Draft library YAML for queued live papers.")
    db_target.add_flag(parser)
    parser.add_argument("--out", type=Path, default=DRAFTS_DIR)
    parser.add_argument("--pmid", action="append", help="draft this paper instead of reading the queue")
    parser.add_argument("--limit", type=int, default=5)
    args = parser.parse_args(argv)
    import anthropic

    import env
    env.load()
    if args.pmid:
        pmids = args.pmid
    else:
        with db_target.connect(args.prod) as conn:
            pmids = [r["pmid"] for r in read_queue(conn, args.limit)]
    client = anthropic.Anthropic()
    failed = 0
    for pmid in pmids:
        try:
            result = draft(client, fetch_paper(pmid))
        except (ValueError, LookupError, httpx.HTTPError) as e:
            print(f"{pmid}: skipped: {e}")
            failed += 1
            continue
        print(f"{pmid}: wrote {write_draft(result, args.out)}")
    print(f"{len(pmids) - failed} draft(s) in {args.out}; nothing was added to the library.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
