"""Citation markers in the coach's answers (#170, docs/research-library.md 7.2).

The coach writes [[paper-key:claim-id]] after a sentence that research
supports. Only claims a tool returned in this turn may be cited: search
results (search_research's `claims`) and the sources behind plan rules
(`rule_sources` on plan proposals and changes). Markers for any other id are
removed from the answer and reported as citation errors; the valid ones stay
in the text (the app shows them as chips) and come back as a `citations`
list, one per claim, in the order they first appear.
"""

import json
import logging
import re

log = logging.getLogger(__name__)

# [[bosquet-2007:c2]]; a space before a removed marker goes with it.
MARKER = re.compile(r"[ \t]?\[\[([^\[\]\s]{1,80})\]\]")


def turn_claims(turn: list[dict]) -> dict[str, dict]:
    """Every claim id the tools returned in these messages, with what is
    known about it: search results carry cite and evidence; rule sources are
    only ids until looked up."""
    known: dict[str, dict] = {}
    for message in turn:
        content = message.get("content")
        if message.get("role") != "user" or not isinstance(content, list):
            continue
        for block in content:
            if block.get("type") != "tool_result" or block.get("is_error"):
                continue
            try:
                result = json.loads(block["content"]) if isinstance(block.get("content"), str) else None
            except ValueError:
                continue
            if not isinstance(result, dict):
                continue
            for c in result.get("claims") or []:
                if isinstance(c, dict) and isinstance(c.get("id"), str):
                    known[c["id"]] = c
            # Live Europe PMC papers (#173): citable as [[pmid:...]], marked not reviewed.
            for c in result.get("live") or []:
                if isinstance(c, dict) and isinstance(c.get("id"), str) and c["id"].startswith("pmid:"):
                    known[c["id"]] = {**c, "live": True}
            for ids in (result.get("rule_sources") or {}).values():
                for cid in ids:
                    known.setdefault(cid, {"id": cid})
    return known


LIVE_FIELDS = ("title", "journal", "year", "publication_type", "grade", "link")


def citation(claim: dict) -> dict:
    """What the app needs for a chip: claim id, short cite, paper key, evidence.
    A live paper has no evidence grade of ours; it carries what its sheet shows
    instead (title, journal, year, study type, automatic grade, link)."""
    if claim.get("live"):
        return {"claim_id": claim["id"], "cite": claim.get("cite") or claim["id"], "paper_key": claim["id"],
                "evidence": None, "live": True, **{k: claim.get(k) for k in LIVE_FIELDS}}
    paper_key = claim.get("paper_key") or claim["id"].split(":", 1)[0]
    return {"claim_id": claim["id"], "cite": claim.get("cite") or _cite_from_key(paper_key),
            "paper_key": paper_key, "evidence": claim.get("evidence")}


def _cite_from_key(paper_key: str) -> str:
    """'damsted-2019' -> 'Damsted 2019', when the database can't be asked."""
    parts = paper_key.split("-")
    year = next((p for p in parts if p.isdigit() and len(p) == 4), "")
    name = " ".join(p.capitalize() for p in parts[:parts.index(year)] if p) if year else paper_key
    return f"{name} {year}".strip()


def clean(text: str, known: dict[str, dict]) -> tuple[str, list[str], list[str]]:
    """The text with unknown markers removed, the cited ids that are valid
    (each once, in order) and the unknown ids (each once)."""
    cited: list[str] = []
    errors: list[str] = []

    def keep_or_drop(m: re.Match) -> str:
        cid = m.group(1)
        if cid in known:
            if cid not in cited:
                cited.append(cid)
            return m.group(0)
        if cid not in errors:
            errors.append(cid)
        return ""

    return MARKER.sub(keep_or_drop, text), cited, errors


def resolve(store, known: dict[str, dict], cited: list[str]) -> list[dict]:
    """The citations list, looking up rule-source claims the search didn't
    describe. If the lookup fails, the chip still gets a cite from the key."""
    missing = [cid for cid in cited if "cite" not in known[cid]]
    if missing and hasattr(store, "research_claims"):
        try:
            for row in store.research_claims(missing):
                known[row["id"]] = {**known[row["id"]], **row}
        except Exception as e:  # a chip without an evidence grade beats a failed answer
            log.warning("citation lookup failed: %s", type(e).__name__)
    return [citation(known[cid]) for cid in cited]
