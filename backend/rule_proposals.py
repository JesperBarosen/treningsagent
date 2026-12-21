"""Rule proposals: a source and a number for a plan rule, found by the live
Europe PMC search (#173) and proposed by the coach, used only after the user
approves it.

The coach calls propose_rule_source with a paper search_research returned to
it in this turn, the number, and the abstract's own sentence that gives it.
Nothing changes then: the proposal waits in the user's inbox (You -> Plan
rules) and in the chat card. Approve makes it the rule's value for this
user's plans, in place of the default; Stop using it, or a later approval
for the same rule, takes it out again.

What keeps a bad number out of a plan:
- the paper must be one search_research returned to the coach in this
  request after the rerank and its threshold (research.remember; a paper
  left unranked because Voyage was missing, failed or out of time can't),
  graded "review" or "single trial" (never "weak");
- the quote must appear in that paper's abstract, word for word, and state
  the value plainly, in the rule's direction (quote_states_value: "cut by
  30%" is taper_factor 0.7, never 0.3; a range, "more than", "at least" or
  "up to" is refused, never guessed), and the quote must name the rule's
  subject in its own words (about_rule: "camps lasted 4 weeks" is no taper,
  "anaerobic" is not "aerobic"; a taper may be named by the title);
- the number must lie inside the rule's allowed range (ALLOWED), checked on
  proposal and again every time an approved row is read;
- the user reads the quote and the paper before tapping Approve.
"""

import re
from datetime import datetime, timezone

import plans

# What a source may set, per rule key in plans.RULES: the allowed range (a
# paper can make a rule stricter or a little looser, never unsafe), the code
# the app and the coach use, and the rule's words for a value.
ALLOWED: dict[str, dict] = {
    "max_run_vs_longest_30d": {
        "code": "L1a", "low": 1.0, "high": 1.3, "unit": "ratio, 1.10 = at most 10% longer",
        "text": lambda v: f"no planned run more than {v - 1:.0%} longer than the longest run in the 30 days before it"},
    "max_weekly_run_increase": {
        "code": "L1b", "low": 0.03, "high": 0.3, "unit": "fraction, 0.10 = 10% more a week",
        "text": lambda v: f"weekly running distance at most {v:.0%} above the last full (not lighter) week"},
    "deload_every": {
        "code": "L2", "low": 3, "high": 6, "integer": True, "unit": "whole weeks, 4 = every 4th week",
        "text": lambda v: f"every {_nth(int(v))} week is a lighter week, with less planned load than the week before"},
    "deload_factor": {
        "code": "L2b", "low": 0.4, "high": 0.95, "unit": "fraction of the week before's load",
        "text": lambda v: f"a lighter (deload) week plans at most {v:.0%} of the load of the week before it"},
    "taper_weeks": {
        "code": "L3", "low": 1, "high": 4, "integer": True, "unit": "whole weeks",
        "text": lambda v: f"a taper lasts at most {int(v)} weeks in a row"},
    "taper_factor": {
        "code": "L3", "low": 0.3, "high": 0.9,
        "unit": "fraction kept, 0.6 = taper weeks at most 60% of the last full week, a 40% cut",
        "text": lambda v: f"taper weeks average at most {v:.0%} of the last full week's running "
                          f"(a cut of at least {1 - v:.0%}), no taper week longer than the one before"},
    "easy_share_min": {
        "code": "L8", "low": 0.5, "high": 0.95, "unit": "fraction of running that is easy",
        "text": lambda v: f"most running is easy: about {v:.0%} of it; shown per week as the easy share of km, not checked"},
}
GRADES = ("review", "single trial")
PENDING_MAX = 10  # a user's inbox, so a chatty coach can't flood it
QUOTE_MIN, QUOTE_MAX = 20, 600
REASON_MAX = 400
NOTE_PROPOSED = ("Nothing changed yet: the proposal waits for the user, in this chat and under "
                 "You -> Plan rules. Say so, and never say the rule or their plans changed.")


def _nth(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def link(pmid: str) -> str:
    return f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"


def _plain(text: str) -> str:
    """Text as compared for a quote: no wrapper or markup, one space, no case,
    straight quotes and plain dashes, no ellipsis."""
    text = re.sub(r"</?untrusted_abstract>|<[^>]*>", " ", text or "")
    text = text.replace("…", " ").translate(str.maketrans("‘’“”–—−", "''\"\"---"))
    return re.sub(r"\s+", " ", text).strip().lower()


def in_range(rule: str, value) -> float:
    """The value as stored, or ValueError if a source may not set it."""
    spec = ALLOWED.get(rule)
    if spec is None:
        raise ValueError(f"unknown rule {rule!r}; a source can set: {sorted(ALLOWED)}")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("value must be a number")  # noqa: TRY004 -- a tool error for the coach
    value = float(value)
    if spec.get("integer") and value != int(value):
        raise ValueError(f"{rule} takes whole weeks")
    if not spec["low"] <= value <= spec["high"]:
        raise ValueError(f"{rule} must be from {spec['low']:g} to {spec['high']:g} ({spec['unit']}): "
                         "a source can't set it outside that range, so this number can't be proposed. "
                         "The rule stays as it is")
    return round(value, 3)


def returned_papers(store) -> dict[str, dict]:
    """The live papers search_research returned to the coach in this request,
    by PMID: after the rerank and its threshold, as research.remember kept
    them. A paper Europe PMC sent but the rerank dropped is not here."""
    seen = getattr(store, "research_returned", None) or {}
    return {k.removeprefix("pmid:"): p for k, p in seen.items()
            if isinstance(k, str) and k.startswith("pmid:") and isinstance(p, dict) and p.get("live")}


# --- The quote must state the value (quote_states_value) --------------------------
# Only a few plain patterns give a number a reading; anything else gives it
# none, and the proposal is refused with a hint the coach can act on. A false
# refusal costs one missed proposal; a false accept would show the user a
# wrong number next to a real quote.
#   cut ("down")    "reduced/cut ... by N%", "reduced N%", "an N% cut/reduction"
#   kept ("share")  "to N%", "N% of", "from 100% to N%"
#   rise ("up")     "increased/added ... by N%", "added N%", "N% more/longer/higher"
# Unclear (never read): a range ("60-70%", "60 to 70%"), a comparative ("more
# than", "at least", "up to", "above", ...), "from X% to Y%" unless X is 100,
# "by N% of", and a "to N%" after a verb of rising.
# Weeks rules take only "a N-week taper" / "a taper of N weeks" and
# "every N weeks" / "every Nth week".
UNCLEAR = "unclear"
_NUM = r"\d+(?:\.\d+)?"
_PCT_UNIT = r"\s*(?:%|percent\b|per cent\b)"
_PERCENT = re.compile(rf"({_NUM}){_PCT_UNIT}")
_CLAUSE = re.compile(r"[,;:()]|\.\s")
_CUT_VERBS = ("reduc", "cut", "decreas", "lower", "drop", "declin", "trimm", "taper")
_RISE_VERBS = ("increas", "rais", "add", "grow", "grew", "rose", "rise", "rising", "progress", "ramp",
               "extend", "lengthen")
_COMPARATIVE = re.compile(r"(?:\b(?:more|less|fewer|greater|higher|lower|larger|smaller)\s+than|\bat\s+(?:least|most)"
                          r"|\bup\s+to|\b(?:over|under|above|below|beyond|exceeding|nearly|almost)|[<>≤≥])\s*$")
_FROM_TO = re.compile(rf"\bfrom\s+({_NUM})(?:{_PCT_UNIT})?\s*to\s*$")
_RANGE_BEFORE = re.compile(rf"{_NUM}(?:{_PCT_UNIT})?\s*(?:-|to|and|or)\s*$")
_RANGE_AFTER = re.compile(rf"\s*(?:-|to|and|or)\s*{_NUM}")
_CUT_AFTER = re.compile(r"\s*(?:cut|cuts|reduction|reductions|decrease|drop|decline|less|lower|fewer|shorter|smaller)\b")
_RISE_AFTER = re.compile(r"\s*(?:more|longer|higher|greater|larger|increase|increases|rise|extra)\b")
_FACTORS = ("deload_factor", "taper_factor")  # a fraction kept: a cut of N% is 1 - N/100


def _verb(word: str) -> str | None:
    if word.startswith(_CUT_VERBS):
        return "down"
    if word.startswith(_RISE_VERBS):
        return "up"
    return None


def _reading(before: str, after: str) -> str | None:
    """How a percent reads, from its own clause: "down", "share", "up", None
    (a plain number with no direction word next to it) or UNCLEAR."""
    before = _CLAUSE.split(before)[-1]
    after = _CLAUSE.split(after)[0]
    if _COMPARATIVE.search(before):
        return UNCLEAR
    if m := _FROM_TO.search(before):
        return "share" if float(m.group(1)) == 100 else UNCLEAR
    if _RANGE_BEFORE.search(before) or _RANGE_AFTER.match(after):
        return UNCLEAR
    words = re.findall(r"[a-z]+", before)
    by = words[-1:] == ["by"]
    near = next((d for w in reversed(words[-9:-1] if by else words[-8:]) if (d := _verb(w))), None)
    if re.match(r"\s*of\b", after):
        return UNCLEAR if by else "share"
    if words[-1:] == ["to"]:
        return UNCLEAR if near == "up" else "share"
    noun = "down" if _CUT_AFTER.match(after) else "up" if _RISE_AFTER.match(after) else None
    if by:
        if near is None or (noun and noun != near):
            return UNCLEAR
        return near
    if noun:
        return noun
    if words and _verb(words[-1]):
        return _verb(words[-1])
    return None


def _percents(text: str) -> list[tuple[float, str | None]]:
    return [(float(m.group(1)), _reading(text[:m.start()], text[m.end():])) for m in _PERCENT.finditer(text)]


def _forms(rule: str, value: float) -> list[tuple[float, set]]:
    """The numbers (in percent) that state `value` for `rule`, each with the
    readings that count."""
    if rule == "max_run_vs_longest_30d":
        return [((value - 1) * 100, {"up"})]
    if rule == "max_weekly_run_increase":
        return [(value * 100, {"up"})]
    if rule == "easy_share_min":
        return [(value * 100, {"share"})]
    if rule in _FACTORS:
        either = {None} if abs(value - 0.5) < 1e-9 else set()  # "a 50% taper": kept or cut, the same
        return [(value * 100, {"share"} | either), ((1 - value) * 100, {"down"} | either)]
    return []


_CARDINAL = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6}
_ORDINAL = {"second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6}
_COUNT = r"(\d+|one|two|three|four|five|six)"
_WEEKS = {
    "taper_weeks": (rf"\b{_COUNT}[- ]weeks?(?:[- ]long)? (?:taper|tapers|tapering)\b",
                    rf"\b(?:taper|tapers|tapering)(?: period| phase)? (?:of|lasting|lasted|for|over) {_COUNT} weeks?\b",
                    rf"\b{_COUNT} weeks? of (?:taper|tapering)\b"),
    "deload_every": (r"\bevery (\d+)(?:st|nd|rd|th)?[- ]weeks?\b",
                     r"\bevery (second|third|fourth|fifth|sixth) weeks?\b"),
}
# A count right after these words is part of something else ("the first two
# weeks of the taper", "2-3 weeks", "up to 3 weeks").
_NOT_A_COUNT = re.compile(rf"(?:\b(?:first|last|final|initial|next|past|previous|those|these|over|than|least|most|to|or|and)"
                          rf"|-|{_NUM})\s*$")


def _weeks_stated(rule: str, n: int, text: str) -> bool:
    for pattern in _WEEKS[rule]:
        for m in re.finditer(pattern, text):
            word = m.group(1)
            count = int(word) if word.isdigit() else _CARDINAL.get(word) or _ORDINAL.get(word)
            if count == n and (rule == "deload_every" or not _NOT_A_COUNT.search(text[:m.start(1)])):
                return True
    return False


_NOT_COUNTED = ("Ranges ('60-70%'), comparatives ('more than', 'at least', 'up to') and 'from X% to Y%' "
                "(unless from 100%) don't count; if no sentence states it that plainly, don't propose")


def _hint(rule: str, value: float) -> str:
    if rule == "max_run_vs_longest_30d":
        n = f"{(value - 1) * 100:g}"
        return f"a rise of {n}%, as '{n}% longer' or 'increased by {n}%'. {_NOT_COUNTED}"
    if rule == "max_weekly_run_increase":
        n = f"{value * 100:g}"
        return f"a weekly rise of {n}%, as 'increased by {n}%', 'added {n}%' or '{n}% more'. {_NOT_COUNTED}"
    if rule == "easy_share_min":
        return f"the share as '{value * 100:g}% of' the running. {_NOT_COUNTED}"
    if rule in _FACTORS:
        kept, cut = f"{value * 100:g}", f"{(1 - value) * 100:g}"
        return (f"the share kept as 'to {kept}%' or '{kept}% of', or the cut as 'by {cut}%' or 'a {cut}% cut' "
                f"(a cut of N% is the value 1 - N/100). {_NOT_COUNTED}")
    if rule == "taper_weeks":
        return f"'a {int(value)}-week taper' or 'a taper of {int(value)} weeks'"
    return f"'every {int(value)} weeks' or 'every {_nth(int(value))} week'"


def quote_states_value(rule: str, value: float, quote: str) -> bool:
    """Whether the quote states `value` plainly, in one of the patterns above,
    and in the rule's direction. Unclear wording never counts."""
    text = _plain(quote)
    if rule in _WEEKS:
        return value == int(value) and _weeks_stated(rule, int(value), text)
    return any(abs(n - pct) < 0.051 and d in ways for pct, ways in _forms(rule, value) for n, d in _percents(text))


# What the number must be about. The quote itself must name the rule's
# subject in the rule's own words (whole words: "anaerobic" is not
# "aerobic", "weekly" alone is not weekly distance); only a taper may be named
# by the paper's title instead, as an abstract on tapering often doesn't
# repeat the word.
_DELOAD = (r"\bdeload\w*", r"\bunloading\b",
           r"\b(?:recovery|lighter|light|easy|easier|rest|step-back|reduced-load|reduced load) weeks?\b")
SUBJECT: dict[str, tuple[str, tuple[str, ...], bool]] = {
    "max_run_vs_longest_30d": ("long run / longest run / single run",
                               (r"\blong(?:est)? runs?\b", r"\blongest\b", r"\bsingle(?:[- ]session| run)s?\b",
                                r"\bper session\b", r"\b(?:session|run) distance\b"), False),
    "max_weekly_run_increase": ("weekly distance / per week / week to week",
                                (r"\bweekly (?:running |training )?(?:distance|volume|mileage|load|kilomet\w*|km)\b",
                                 r"\b(?:a|per|each|every) week\b", r"\bweek[- ]to[- ]week\b"), False),
    "deload_every": ("deload / recovery week / lighter week", _DELOAD, False),
    "deload_factor": ("deload / recovery week / lighter week", _DELOAD, False),
    "taper_weeks": ("taper", (r"\btaper\w*",), True),
    "taper_factor": ("taper", (r"\btaper\w*",), True),
    "easy_share_min": ("easy / low intensity / zone 1-2",
                       (r"\beasy\b", r"\blow[- ]intensity\b", r"\bzones? [12]\b", r"\bpolari[sz]\w*",
                        r"\baerobic\b", r"\bintensity distribution\b"), False),
}


def about_rule(rule: str, quote: str, title: str) -> bool:
    """Whether the quote (or, for a taper, the paper's title) names the rule's
    subject."""
    _, patterns, title_ok = SUBJECT[rule]
    text = _plain(quote) + (f" | {_plain(title)}" if title_ok else "")
    return any(re.search(p, text) for p in patterns)


def propose(store, rule: str, value, pmid: str, quote: str, reason: str) -> dict:
    """Put a proposal in the user's inbox. Only for a paper search_research
    returned in this request after the rerank, with a quote from its abstract
    that states the value."""
    value = in_range(rule, value)
    pmid = str(pmid or "").removeprefix("pmid:").strip()
    paper = returned_papers(store).get(pmid)
    if paper is None:
        raise ValueError("pmid must be a PubMed paper search_research returned in this turn; "
                         "search first, and only propose from what it returned")
    if not paper.get("ranked"):
        raise ValueError("this paper was not checked against the question (the ranking service was "
                         "unavailable), so it can't source a rule: don't propose it, and say why")
    if paper.get("grade") not in GRADES:
        raise ValueError("only a review or a single trial can source a rule; this paper is graded "
                         f"{paper.get('grade')!r}")
    if not isinstance(quote, str) or not QUOTE_MIN <= len(quote.strip()) <= QUOTE_MAX:
        raise ValueError(f"quote must be {QUOTE_MIN} to {QUOTE_MAX} characters from the abstract")
    if _plain(quote) not in _plain(paper.get("abstract", "")):
        raise ValueError("quote must be copied word for word from the paper's abstract: the sentence "
                         "that gives the number")
    if not quote_states_value(rule, value, quote):
        raise ValueError(f"the quote must state this value as {rule} counts it: quote a sentence that "
                         f"gives {_hint(rule, value)}. Propose only the value the quote itself gives")
    if not about_rule(rule, quote, paper.get("title") or ""):
        raise ValueError(f"the quote must be about the rule, in the rule's own words ({rule}: "
                         f"{SUBJECT[rule][0]}); a number about something else can't source it")
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= REASON_MAX:
        raise ValueError(f"reason must be 1 to {REASON_MAX} characters")
    rows = store.rule_proposals()
    if sum(r["status"] == "pending" for r in rows) >= PENDING_MAX:
        raise ValueError("the user already has many rule proposals waiting: ask them to look at "
                         "You -> Plan rules first")
    same = next((r for r in rows if r["status"] in ("pending", "approved") and r["rule"] == rule
                 and r["pmid"] == pmid and float(r["value"]) == value), None)
    if same:
        raise ValueError(f"this proposal is already {same['status']}")
    row = store.insert_rule_proposal({
        "rule": rule, "value": value, "pmid": pmid,
        "cite": str(paper.get("cite") or f"PMID {pmid}")[:80],
        "title": str(paper.get("title") or f"PMID {pmid}")[:400],
        "journal": (str(paper["journal"])[:200] if paper.get("journal") else None),
        "year": _year(paper.get("year")), "grade": paper["grade"],
        "quote": quote.strip(), "reason": reason.strip()})
    return {**view(row), "note": NOTE_PROPOSED}


def _year(value) -> int | None:
    try:
        year = int(value)
    except (TypeError, ValueError):
        return None
    return year if 1900 <= year <= 2100 else None


def view(row: dict) -> dict:
    """A proposal as the app and the coach see it: the rule's words now and
    with the new value, so the change is plain."""
    spec = ALLOWED.get(row["rule"])
    value = float(row["value"])
    current = plans.RULES.get(row["rule"], {}).get("value")
    return {
        "id": row["id"], "rule": row["rule"], "code": spec["code"] if spec else None,
        "value": value, "status": row["status"],
        "text": spec["text"](value) if spec else None,
        "default_value": current,
        "default_text": (plans.RULES[row["rule"]].get("text") if current is not None else None),
        "pmid": row["pmid"], "cite": row["cite"], "title": row["title"], "journal": row.get("journal"),
        "year": row.get("year"), "grade": row["grade"], "link": link(row["pmid"]),
        "quote": row["quote"], "reason": row["reason"],
        "created_at": _iso(row.get("created_at")), "decided_at": _iso(row.get("decided_at")),
    }


def _iso(value):
    return value.isoformat() if isinstance(value, datetime) else value


def _usable(row: dict) -> bool:
    """An approved row's value is inside ALLOWED (checked on every read: a
    row changed outside the app, or a range made narrower, is not used)."""
    try:
        in_range(row["rule"], float(row["value"]))
    except (ValueError, TypeError):
        return False
    return True


def list_for_user(store) -> dict:
    """The inbox (pending, newest first), the sources in use, and the last
    decisions. `in_use` is true only for an approved row that effective_rules
    uses; an approved row out of range is listed under `decided` (status
    still "approved", in_use false), as effective_rules skips it."""
    rows = [{**view(r), "in_use": r["status"] == "approved" and _usable(r)}
            for r in store.rule_proposals() if r["rule"] in ALLOWED]
    return {"pending": [r for r in rows if r["status"] == "pending"],
            "approved": [r for r in rows if r["in_use"]],
            "decided": [r for r in rows if r["status"] in ("rejected", "replaced")
                        or (r["status"] == "approved" and not r["in_use"])][:20]}


DECISIONS = {"approve": ("pending", "approved"), "reject": ("pending", "rejected"),
             "stop": ("approved", "rejected")}


def decide(store, proposal_id: int, decision: str) -> dict:
    """Approve or reject a pending proposal, or stop using an approved one.
    Approving replaces the rule's earlier approved source, if any. The store
    changes the row only if its status is still the one read here, and turns
    a second approved row for the rule (two approvals at the same moment)
    into a ValueError.
    LookupError for an unknown id; ValueError when the status doesn't allow it
    (or changed meanwhile)."""
    if decision not in DECISIONS:
        raise ValueError(f"decision must be one of {list(DECISIONS)}")
    rows = store.rule_proposals()
    row = next((r for r in rows if r["id"] == proposal_id), None)
    if row is None:
        raise LookupError("no such rule proposal")
    was, now = DECISIONS[decision]
    if row["status"] != was:
        raise ValueError(f"this proposal is {row['status']}, so it can't be {now} now")
    if decision == "approve":
        in_range(row["rule"], float(row["value"]))  # a row changed outside the app stops here
    replaced = [r["id"] for r in rows
                if decision == "approve" and r["status"] == "approved" and r["rule"] == row["rule"]]
    return view(store.decide_rule_proposal(proposal_id, now, datetime.now(timezone.utc), replaced, was))


def effective_rules(store) -> dict[str, dict]:
    """plans.RULES with the user's approved sources in place of the defaults.
    Each approved value is checked against ALLOWED again here; one that fails
    is skipped, and the default stays. Only a store without rule proposals
    (or a database without the table: db.rule_proposals returns []) gives the
    defaults; any other error fails the call, so a plan never silently drops
    a stricter rule the user approved."""
    rules = dict(plans.RULES)
    rows = store.rule_proposals() if hasattr(store, "rule_proposals") else []
    for r in rows:
        if r.get("status") != "approved" or r.get("rule") not in ALLOWED or not _usable(r):
            continue
        value = in_range(r["rule"], float(r["value"]))
        spec = ALLOWED[r["rule"]]
        if spec.get("integer"):
            value = int(value)
        live = {"id": f"pmid:{r['pmid']}", "cite": r["cite"], "title": r["title"], "journal": r.get("journal"),
                "year": r.get("year"), "grade": r["grade"], "publication_type": None,
                "link": link(r["pmid"]), "quote": r["quote"], "approved": True}
        base = rules[r["rule"]]
        rule = {**base, "value": value, "rule": spec["code"], "status": "sourced",
                "source": f"{r['cite']} (a source you approved)", "sources": [live["id"]],
                "text": spec["text"](value), "live": live, "default": base.get("value")}
        if r["rule"] == "taper_factor":
            rule["at_least"] = min(base.get("at_least", 0.4), value)
        rules[r["rule"]] = rule
    return rules
