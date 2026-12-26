"""Citations in the coach's answers (#170, docs/research-library.md 7.2).

search_research returns its claims (and live PubMed papers) as search_result
blocks with citations on, so the API marks which result each part of the
answer cites (`citations` on its text blocks, search_result_location). Only
sources a tool returned in this turn count: this turn's search results, and
the claims behind plan rules (`rule_sources` on plan proposals and changes),
which the API cannot cite but which are no citation error either. The
backend writes a [[claim id]] marker at the end of each cited sentence, so
the app's chips and the stored reply stay as before; a citation to any other
source is dropped and reported as a citation error.

The coach no longer writes markers itself. One it writes anyway (from habit,
or copied from an earlier turn) is removed, so every chip comes from an API
citation; one for an id no tool returned this turn is also reported as a
citation error. Plan cards get their rule chips from the proposal's
`rule_sources` in the app, not from the reply.
"""

import json
import logging
import re

log = logging.getLogger(__name__)

# [[bosquet-2007:c2]]; a space before a removed marker goes with it.
MARKER = re.compile(r"[ \t]?\[\[([^\[\]\s]{1,80})\]\]")


def turn_claims(turn: list[dict], returned: dict[str, dict] | None = None) -> dict[str, dict]:
    """Every source the tools returned in these messages, with what is known
    about it. `returned` is what this request's searches returned
    (research.remember): cite and evidence, or a live paper's details. A
    source it lacks is only an id until looked up (a live one keeps its
    title's cite and its PubMed link)."""
    returned = returned or {}
    known: dict[str, dict] = {}
    for message in turn:
        content = message.get("content")
        if message.get("role") != "user" or not isinstance(content, list):
            continue
        for block in content:
            if block.get("type") != "tool_result" or block.get("is_error"):
                continue
            inner = block.get("content")
            if isinstance(inner, list):
                for result in inner:
                    if result.get("type") == "search_result" and isinstance(result.get("source"), str):
                        known[result["source"]] = returned.get(result["source"]) or _from_block(result)
                continue
            try:
                result = json.loads(inner) if isinstance(inner, str) else None
            except ValueError:
                continue
            if not isinstance(result, dict):
                continue
            for ids in (result.get("rule_sources") or {}).values():
                for cid in ids:
                    known.setdefault(cid, {"id": cid})
    return known


def _from_block(result: dict) -> dict:
    """What a search_result block alone says about its source."""
    source = result["source"]
    if not source.startswith("pmid:"):
        return {"id": source}
    return {"id": source, "live": True, "cite": (result.get("title") or "").split(" · ")[0] or source,
            "link": f"https://pubmed.ncbi.nlm.nih.gov/{source.removeprefix('pmid:')}/"}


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


# Where a sentence ends: . ! or ? before a space or the end (so not the dot in
# "1.3%"), or a line break.
# Closers after the stop: quotes, brackets, Markdown emphasis (**, _) and curly quotes.
SENTENCE_END = re.compile(r"[.!?](?=[\"')\]*_\u201d\u2019]*(?:\s|$))|\n")
# A full stop after these is not a sentence end ("e.g. intervals", "Smith et al. found").
ABBREVIATIONS = {"e.g", "i.e", "al", "vs", "approx", "ca", "cf", "fig"}  # not "km" or "etc": they often end a sentence


def _sentence_end(text: str, start: int) -> int | None:
    """Where the sentence that `start` is in ends, skipping abbreviations."""
    for m in SENTENCE_END.finditer(text, start):
        if m.group() == ".":
            word = re.search(r"[\w.]*$", text[:m.start()]).group().lower()
            if word in ABBREVIATIONS or len(word) == 1:
                continue
        return m.start()
    return None


# A sentence that ends in one of these is not complete, so what comes next is part of it ("found that VO2max fell").
_GOES_ON = re.compile(r"(?:\b(?:that|at|and|og|but|men|with|med|of|av|in|i|on|på|to|til|for|from|fra|by|than|enn|is|are|was|were|er|var|"
                      r"found|finds?|fant|finner|sa[iy]d?|says|sier|sa|show(?:s|ed|n)?|vis(?:er|te)|suggest(?:s|ed)?|tyder|report(?:s|ed)?|"
                      r"conclude[sd]?|konkluder(?:er|te)|states?|stated|notes?|noted|adds?|added|wrote|writes|skriver|skrev|saw|sees?|så|"
                      r"indicate[sd]?|demonstrate[sd]?|observe[sd]?|reveal(?:s|ed)?|confirm(?:s|ed)?|antyd(?:er|et)|indiker(?:er|te)|viste seg|"
                      r"mener|melder|meldte|means?|because|fordi|if|hvis|when|når|while|mens|so|the|a|an|en|et|ei|their|its|som|which|or|eller|as|sagt)|[,;:(–—-])\s*$", re.I)


# "In a study of male runners ..." with no comma yet: only who it is about. ("I" alone is the coach in English.)
_ABOUT_WHO = re.compile(r"\W*(?:in|among|for|with|after|blant|hos|med|etter|i (?:en|ei|et|den|det|denne|dette|de|disse|studie\w*))\b[^,]*$", re.I)


def _letters(text: str) -> str:
    return re.sub(r"[\W_]+", " ", text.lower()).strip()


def _is_whole(before: str) -> bool:
    """Whether the coach's sentence at the end of `before` is complete but has no
    full stop yet. Six words or more, because "In male runners" is only the start of one."""
    sentence = re.split(r"[.!?:]\s|\n", before)[-1]
    return (len(sentence.split()) >= 6 and bool(re.search(r"[\w%)\]][ \t]*$", before))
            and not _GOES_ON.search(before) and not _ABOUT_WHO.match(sentence))


def without_pastes(blocks: list[dict]) -> list[dict]:
    """The text blocks without a source's own sentence pasted after the coach's
    sentence about the same thing, often in English in a Norwegian answer. The
    block stays, empty, so its source still gets its marker. A paste is a cited
    block that copies its source and stands in brackets of its own, or is a
    whole sentence right after a complete one with no full stop between. A copy
    that is part of the coach's sentence stays."""
    out = [dict(b) for b in blocks if b.get("type") == "text"]
    for i, block in enumerate(out):
        text = block["text"].strip()
        sources = [_letters(c.get("cited_text") or "") for c in block.get("citations") or [] if isinstance(c, dict)]
        if not i or len(text.split()) < 5 or not any(_letters(text) in s for s in sources):
            continue
        before, after = out[i - 1]["text"], out[i + 1]["text"] if i + 1 < len(out) else ""
        if before.rstrip().endswith("(") and after.lstrip().startswith(")"):
            out[i - 1]["text"] = before.rstrip()[:-1].rstrip()
            out[i + 1]["text"] = after = after.lstrip()[1:]
        elif (text[0].isupper() or re.search(r"[.!?] [A-Z]", text)) and _is_whole(before):
            out[i - 1]["text"] = before.rstrip()
        else:
            continue
        # The paste brought the full stop: keep it when the text goes on without one.
        ended = "".join(b["text"] for b in out[:i]).rstrip().endswith((".", "!", "?")) or re.match(r"\s*[.!?,;:]", after)
        block["text"] = "." if text[-1] in ".!?" and not ended else ""
    return out


def reply_text(blocks: list[dict], known: dict[str, dict]) -> tuple[str, list[str], list[str]]:
    """The final message's text blocks as the reply. Every marker the coach
    wrote itself is removed (chips come only from the API's citations): one
    for an id no tool returned this turn is also a citation error. Then each
    block the API says cites a known source gets a [[source]] marker at the
    end of the sentence the block ends in (before its . ! ? or line break),
    each source once per sentence. Returns the text, the cited ids in the
    order they appear, and the unknown ids (each once)."""
    errors: list[str] = []
    joined, ends = "", []  # ends: (where a cited block ends in `joined`, its sources)
    for block in without_pastes(blocks):
        if re.search(r"[.!?]$", joined) and block["text"][:1].isupper():
            joined += " "  # a cited block can end a sentence without the space after it
        joined += block["text"]
        sources: list[str] = []
        for cit in block.get("citations") or []:
            source = cit.get("source") if isinstance(cit, dict) else None
            if not source:
                continue
            if source not in known:
                if source not in errors:
                    errors.append(source)
            elif source not in sources:
                sources.append(source)
        if sources:
            ends.append((len(joined), sources))
    # The coach's own markers go, also one split across two blocks (the
    # blocks are joined first). A cited block's end inside a removed marker
    # moves to where the marker was.
    text, removed, at = "", [], 0
    for m in MARKER.finditer(joined):
        if m.group(1) not in known and m.group(1) not in errors:
            errors.append(m.group(1))
        text += joined[at:m.start()]
        removed.append((m.start(), m.end(), len(text)))
        at = m.end()
    text += joined[at:]

    def moved(pos: int) -> int:
        shift = 0
        for start, end, new in removed:
            if pos <= start:
                break
            if pos < end:
                return new
            shift += end - start
        return pos - shift

    inserts: dict[int, list[str]] = {}
    for end, sources in ends:
        pos = moved(end)
        while pos > 0 and text[pos - 1].isspace():  # from the block's last character
            pos -= 1
        found = _sentence_end(text, max(pos - 1, 0))
        where = found if found is not None else len(text.rstrip())
        while where > 0 and text[where - 1] in " \t":
            where -= 1
        ids = inserts.setdefault(where, [])
        ids += [s for s in sources if s not in ids]
    reply, at = "", 0
    for where in sorted(inserts):
        reply += text[at:where] + "".join(f" [[{s}]]" for s in inserts[where])
        at = where
    reply += text[at:]
    cited: list[str] = []
    for where in sorted(inserts):
        cited += [s for s in inserts[where] if s not in cited]
    return reply, cited, errors


def resolve(store, known: dict[str, dict], cited: list[str]) -> list[dict]:
    """The citations list, looking up claims no search described (rule sources,
    or a search whose details were not kept). If the lookup fails, the chip
    still gets a cite from the key."""
    missing = [cid for cid in cited if "cite" not in known[cid]]
    if missing and hasattr(store, "research_claims"):
        try:
            for row in store.research_claims(missing):
                known[row["id"]] = {**known[row["id"]], **row}
        except Exception as e:  # a chip without an evidence grade beats a failed answer
            log.warning("citation lookup failed: %s", type(e).__name__)
    return [citation(known[cid]) for cid in cited]
