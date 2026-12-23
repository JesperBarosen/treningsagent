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
- the quote check is four rules: the quote is word for word in that paper's
  abstract, it holds the value's number, the value is inside the rule's
  allowed range (ALLOWED), and the number has the unit of the rule's kind
  (KINDS: a % increase, a % cut, a % share, weeks, sessions). For a fraction
  kept the number is the cut: taper_factor 0.6 needs "40%", never "60%";
- with value_text the coach names the exact piece of the quote that holds the
  number, and value_span checks that piece instead of searching the quote;
- the range is checked again every time an approved row is read;
- the user judges what the sentence means: no code reads its direction or
  subject. The app marks the number in the quote (quote_match) before Approve.
"""

import re
from datetime import datetime, timezone

import plans

# What a source may set, per rule key in plans.RULES: the allowed range (a
# paper can make a rule stricter or a little looser), the code
# (for L1b the value is where the advice starts: its `limit` in plans.RULES, 30%,
# stays the most a user can ask for, and pain or an injury means at most 10%),
# the app and the coach use, the kind of number (KINDS) a quote must give, and
# the rule's words for a value.
ALLOWED: dict[str, dict] = {
    "max_run_vs_longest_30d": {
        "code": "L1a", "kind": "increase", "low": 1.0, "high": 1.3, "unit": "ratio, 1.10 = at most 10% longer",
        "text": lambda v: f"no planned run more than {plans.pct(v - 1)} longer than the longest run in the 30 days before it"},
    "max_weekly_run_increase": {
        "code": "L1b", "kind": "increase", "low": 0.03, "high": 0.3, "unit": "fraction, 0.10 = 10% more a week",
        "text": lambda v: f"weekly running distance at most {plans.pct(v)} above the last full (not lighter) week. "
                          f"{plans.faster_text(v)}"},
    "deload_every": {
        "code": "L2", "kind": "every", "low": 3, "high": 6, "integer": True, "unit": "whole weeks, 4 = every 4th week",
        "text": lambda v: f"every {_nth(int(v))} week is a lighter week, with less planned load than the week before"},
    "deload_factor": {
        "code": "L2b", "kind": "cut", "low": 0.4, "high": 0.95, "unit": "fraction of the week before's load",
        "text": lambda v: f"a lighter (deload) week plans at most {plans.pct(v)} of the load of the week before it "
                          f"(a cut of at least {plans.pct(1 - v)})"},
    "taper_weeks": {
        "code": "L3", "kind": "weeks", "low": 1, "high": 4, "integer": True, "unit": "whole weeks",
        "text": lambda v: f"a taper lasts at most {plans.taper_length(v)}"},
    "taper_factor": {
        "code": "L3", "kind": "cut", "low": 0.3, "high": 0.9,
        "unit": "fraction kept, 0.6 = taper weeks at most 60% of the last full week, a 40% cut",
        "text": lambda v: f"taper weeks average at most {plans.pct(v)} of the last full week's running "
                          f"(a cut of at least {plans.pct(1 - v)}), no taper week longer than the one before"},
    "easy_share_min": {
        "code": "L8", "kind": "share", "low": 0.5, "high": 0.95, "unit": "fraction of running that is easy",
        "text": lambda v: f"most running is easy: about {plans.pct(v)} of it; shown per week as the easy share of km, not checked"},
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


_WRAPPER = re.compile(r"</?untrusted_abstract>")


def _plain(text: str) -> str:
    """Text as compared for a quote: no wrapper, one space, no case, straight
    quotes and plain dashes, no ellipsis. Other markup stays (europepmc took
    it out of the abstract), so a quote can't hide words in a tag."""
    text = _WRAPPER.sub(" ", text or "")
    text = text.replace("…", " ").translate(str.maketrans("‘’“”‐‑‒–—−", "''\"\"------"))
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


# --- The quote check -------------------------------------------------------------
# Four rules, no more: the quote is word for word in the abstract, it holds the
# value's number, the value is inside ALLOWED, and the number has the unit of
# the rule's kind. Nothing here reads direction or meaning ("reduced to 45%"
# passes for a 45% cut): the user sees the number marked in the quote and
# judges whether the sentence says what the rule says.
# Per kind: the unit, the one number the user must see for a value, and that
# number in words. No rule counts sessions yet; the kind is ready for one.
# "increase" takes a ratio (1.1, L1a) or a fraction (0.1, L1b): both 10%.
KINDS: dict[str, dict] = {
    "increase": {"unit": "percent", "number": lambda v: (v - 1 if v >= 1 else v) * 100, "words": "{n}% increase"},
    "cut": {"unit": "percent", "number": lambda v: (1 - v) * 100, "words": "{n}% cut"},
    "share": {"unit": "percent", "number": lambda v: v * 100, "words": "{n}% share"},
    "weeks": {"unit": "weeks", "number": lambda v: v, "words": "{n} week{s}"},
    "every": {"unit": "weeks", "number": lambda v: v, "words": "every {n} week{s}"},  # "every 4th week" too
    "sessions": {"unit": "sessions", "number": lambda v: v, "words": "{n} session{s}"},
}
_DASH = "-‐‑‒–—−"
_UNITS = {"percent": r"(?:%|per[ -]?cent\b)", "weeks": r"(?:weeks?|wks?)\b",
          "sessions": r"(?:(?:quality|hard|easy|training|running)\s+)?(?:sessions?|runs?|workouts?)\b"}
_WORDS = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve")
_NTHS = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
         "eleventh", "twelfth")
_NUMBER = rf"[0-9]{{1,3}}(?:,[0-9]{{3}})+|[0-9]+(?:[.·][0-9]+)?|(?:{'|'.join(_WORDS)})\b"
_ORDINAL = rf"[0-9]+(?:st|nd|rd|th)\b|(?:{'|'.join(_NTHS)})\b"
# "twenty-" before "two weeks", "point" before "five weeks": part of a longer number.
_LONGER = re.compile(r"\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|point)"
                     rf"(?:\s+and)?[{_DASH}\s]+$", re.IGNORECASE)


# A number that only names something ("in week 10 to 60%", "weeks 1-3", "weeks 4,
# 8 and 10 to 60%") is not the first end of a range. What tells a name from an
# ordinary noun before a range:
# - one week with a number names it, unless a word before it says otherwise
#   ("per training week 5 to 10%", "in the final week 40-60%");
# - several weeks need a list to be named ("weeks 4 and 10"); with no number
#   between, the word is a noun ("of all sessions 80-90%", "two weeks 40-60%");
# - a comma before "and" ends the name after one number ("in week 1, and 40 to
#   60%") but not after two ("weeks 4, 8, and 10");
# - a number with a dash and a digit right after it (`tight`) starts a new range
#   after a list ("in weeks 1-2 and 40-60%"), but not right after the word
#   ("week 3-10%, week 4-15%" gives week 3 its 10%).
_LIST_NUMBER = rf"(?:[0-9]+(?:[.·][0-9]+)?|(?:{'|'.join(_WORDS)})\b)"
_JOINER = rf"(?:[{_DASH}&]|(?:to|or|and|through|until|till)\b)"
_LABEL = re.compile(
    r"(?:\b(?P<noun>per|a|each|every|one|first|final|last)[\s-]+"
    r"(?:(?:training|running|calendar|taper|deload|recovery)\s+)?)?"
    r"(?:\b(?:(?P<plural>weeks|wks|days|months|groups|phases|stages|sessions|tables|figures"
    r"|blocks|cycles|microcycles|mesocycles|macrocycles|zones|levels)"
    r"|week|wk|day|month|group|phase|stage|session|table|figure"
    r"|block|cycle|microcycle|mesocycle|macrocycle|zone|level)|\bn\s*=)\s*"
    rf"(?P<list>(?:{_LIST_NUMBER}\s*(?:,\s*{_JOINER}|,|{_JOINER})\s*)*{_LIST_NUMBER}\s*{_JOINER}\s*"
    rf"|(?:{_LIST_NUMBER}\s*(?:,|{_JOINER})\s*)+{_LIST_NUMBER}\s*,\s*{_JOINER}\s*"
    rf"|(?:{_LIST_NUMBER}\s*,\s*){{2,}})?$", re.IGNORECASE)


def _is_label(before: str, tight: bool) -> bool:
    """Whether the number after `before` names a week, a group and so on."""
    m = _LABEL.search(before)
    if not m:
        return False
    if m["noun"] or m["plural"]:
        return bool(m["list"]) and not tight
    return True


def _pattern(unit: str, ordinal: bool) -> re.Pattern:
    """A whole number with its unit, or the first end of a range that has it
    ("40-60%", "2 to 3 weeks", "between 40 and 60%")."""
    number = f"{_ORDINAL}|{_NUMBER}" if ordinal else _NUMBER
    with_unit = rf"(?:\s+|[{_DASH}])?{_UNITS[unit]}"
    joined = rf"(?:\s*[{_DASH.replace('—', '')}]\s*|[{_DASH}]?\s+(?:to|or|(?P<and>and))\s+)"
    return re.compile(rf"(?<![\w.,·])(?<![0-9]/)(?P<n>{number})(?:{with_unit}|(?={joined}(?:{number}){with_unit}))",
                      re.IGNORECASE)


_PATTERNS = {kind: _pattern(spec["unit"], kind == "every") for kind, spec in KINDS.items()}


def _read(token: str) -> float:
    token = token.lower()
    for words in (_WORDS, _NTHS):
        if token in words:
            return float(words.index(token) + 1)
    return float(re.sub(r"(?:st|nd|rd|th)$", "", token).replace(",", "").replace("·", "."))


def find_number(quote: str, number: float, kind: str) -> tuple[int, int] | None:
    """Where the quote first holds `number` with the unit of `kind`: from the
    number to the end of its unit (for the first end of a range, the number
    alone), or None."""
    for m in _PATTERNS[kind].finditer(quote):
        before = quote[:m.start()]
        if m["and"] and not re.search(r"\bbetween\s+$", before, re.IGNORECASE):
            continue
        if m["n"][0].isalpha() and _LONGER.search(before):
            continue
        tight = bool(re.match(rf"[{_DASH}][0-9]", quote[m.end():]))  # "40-60%"
        if m.end() == m.end("n") and _is_label(before, tight):
            continue
        if abs(_read(m["n"]) - number) < 1e-6:
            return m.span()
    return None


def shown_number(rule: str, value: float) -> float:
    """The one number the quote must hold for `value`: 0.6 kept is a 40 cut."""
    return round(KINDS[ALLOWED[rule]["kind"]]["number"](value), 1)


def quote_value(rule: str, value: float) -> str:
    """The value as the quote must give it, e.g. "40% cut" for 0.6 kept."""
    n = shown_number(rule, value)
    return KINDS[ALLOWED[rule]["kind"]]["words"].format(n=f"{n:g}", s="" if n == 1 else "s")


# --- value_text: the exact piece of the quote that holds the number ----------------
# The coach says where the number is, so nothing searches the quote for it. The
# piece is only a number with its unit, or a whole range with its unit; value_span
# refuses one that may be cut out of something longer, or whose first number may
# name a week, a year or a group. When unsure it refuses: the user is the last
# guard, but a wrong number in a plan rule is worse than a proposal not made.

VALUE_TEXT_MAX = 60
_TIGHT = _DASH.replace("—", "")  # an em dash is punctuation, not a range


def _piece(kind: str) -> re.Pattern:
    number = f"{_ORDINAL}|{_NUMBER}" if kind == "every" else _NUMBER
    unit = rf"(?:\s+|[{_DASH}])?{_UNITS[KINDS[kind]['unit']]}"
    lead = "between|every" if kind == "every" else "between"
    return re.compile(rf"(?:(?P<lead>{lead})\s+)?(?P<a>{number})(?P<a_unit>{unit})?"
                      rf"(?:(?:\s*[{_TIGHT}]\s*|[{_DASH}]?\s+(?:to|or|(?P<and>and))\s+)(?P<b>{number}){unit})?",
                      re.IGNORECASE)


_PIECES = {kind: _piece(kind) for kind in KINDS}
_ANY_NUMBER = rf"(?:[0-9]|\b(?:{_ORDINAL}|{'|'.join(_WORDS)})\b)"  # the end of one: "10", "4th", "two"
_RANGE_JOIN = rf"(?:\s*[{_DASH}~∼…]\s*|[{_DASH},]?\s+(?:(?:(?:up|down)\s+)?to|or|through)\s+)"
# When the first number of a range ("|40| to 60%") is an amount, not the name of a
# week, a year or a group ("in year |3| to 10%"). Only then:
# 1. right before it stands a word that goes with an amount, "(", "~", "<" and the
#    like, or nothing; never a noun, a number, a comma or "and";
# 2. or it is NOT_A_LABEL or more, and stands after "the/a", one word and a noun of
#    _GROUP ("the intervention group |20-30%|"), or between an amount for one period
#    and the very next period ("20% in week 1 and |40 to 60%| in week 2").
_BEFORE_AMOUNT = frozenset("""
    a about above additional almost an approximately around averaged averaging be below between by cut decrease
    decreased dropped every exceeding extra fell for increase increased just last lasted lasting least most nearly
    of only over reached reduced reduction rose roughly some than to typically under up was were with""".split())
NOT_A_LABEL = 20
_GROUP = re.compile(r"\b(?:the|an?)\s+(?!(?:in|of|at|by|on|to|for|from|with|and|or|per)\s)[\w-]+\s+"
                    r"(?:group|arm|phase|mesocycle)\s+$", re.IGNORECASE)
_PERIOD = (rf"\s+in\s+(?:(?P<one>[a-z]+)\s+(?P<n>[0-9]+)|(?P<many>[a-z]+)s\s+(?P<a>[0-9]+)\s*(?:[{_DASH}]|to\b)\s*"
           r"(?P<b>[0-9]+))")
_PERIOD_BEFORE = re.compile(rf"{_UNITS['percent']}{_PERIOD}\s*,?\s+and\s+$", re.IGNORECASE)
_PERIOD_AFTER = re.compile(rf"{_PERIOD}\b(?!\s*(?:,|[{_DASH}&]|(?:and|or|to|through|until|till)\b)\s*[0-9])", re.IGNORECASE)


def _pieces_in(quote: str, value_text: str) -> tuple[list[tuple[int, int]], bool]:
    """Where the quote holds value_text (spacing, case and the kind of dash
    ignored, as for a quote) without cutting a word or a longer number; and
    whether it was only found cut out of one."""
    parts = [r"\s+" if p.isspace() else f"[{_DASH}]" if p in _DASH else re.escape(p)
             for p in re.findall(rf"\s+|[{_DASH}]|[^{_DASH}\s]+", value_text.strip())]
    spans, cut = [], False
    for m in re.finditer(rf"(?=({''.join(parts)}))", quote, re.IGNORECASE):
        start, end = m.span(1)
        before, after, piece = quote[:start], quote[end:], m[1]
        if (piece[0].isalnum() and re.search(r"\w$", before)
                or piece[0].isdigit() and re.search(r"[0-9][,/]$|[.·]$", before)
                or piece[0].isalpha() and _LONGER.search(before)
                or piece[-1].isalnum() and re.match(r"\w|[.,·/][0-9]", after)):
            cut = True
        else:
            spans.append((start, end))
    return spans, cut


def _one_piece(quote: str, value_text: str, kind: str, number: float) -> tuple[tuple[int, int], re.Match]:
    """The one place value_text stands in the quote, and its parts. ValueError
    unless it is a number (or a whole range) with its unit that gives `number`:
    either end of a range counts, nothing between them."""
    unit = KINDS[kind]["unit"]
    if not isinstance(value_text, str) or not 1 <= len(value_text.strip()) <= VALUE_TEXT_MAX:
        raise ValueError(f"value_text must be the piece of the quote that holds the number with its unit ({unit}), "
                         "copied word for word")
    spans, cut = _pieces_in(quote, value_text)
    if not spans:
        raise ValueError("value_text is cut out of a longer number or word: send the whole number with its unit"
                         if cut else "value_text must stand in the quote word for word: copy the number and its "
                         "unit exactly as the quote writes them")
    if len(spans) > 1:
        raise ValueError("value_text stands more than once in the quote: send a shorter quote that holds only the "
                         "one you mean")
    [(start, end)] = spans
    m = _PIECES[kind].fullmatch(quote[start:end])
    if m is None or not (m["b"] or m["a_unit"]) or (m["lead"] or "").lower() == "between" and not m["b"]:
        raise ValueError(f"value_text must be only the number with its unit ({unit}), or the whole range with its "
                         "unit when the number is one end of a range")
    if all(abs(_read(n) - number) >= 1e-6 for n in (m["a"], m["b"]) if n):
        raise ValueError(f"value_text must hold the number {number:g}, alone or as an end of a range: send the piece "
                         "that gives it, or correct a value you worked out wrong, but never change the value only to "
                         "match a number")
    return (start, end), m


def _is_amount(before: str, after: str, first: float) -> bool:
    """Whether a range's first number, which has no unit of its own, is surely an
    amount: the two rules above _BEFORE_AMOUNT. When unsure, no."""
    word = re.search(r"(?:^|\s|[(\[])([a-z]+)\s+$", before, re.IGNORECASE)
    if not before.strip() or re.search(r"[(\[~∼≈<>≤≥]\s*$", before) or word and word[1].lower() in _BEFORE_AMOUNT:
        return True
    if first < NOT_A_LABEL:
        return False
    one, two = _PERIOD_BEFORE.search(before), _PERIOD_AFTER.match(after)
    next_period = (one and two and bool(one["one"]) == bool(two["one"])  # "week 1 and", "week 2"; or "weeks 1-2 and", "weeks 3-4"
                   and (one["one"] or one["many"]).lower() == (two["one"] or two["many"]).lower()
                   and int(two["n"] or two["a"]) == int(one["n"] or one["b"]) + 1
                   and int(two["n"] or two["b"]) < NOT_A_LABEL)
    return bool(next_period or _GROUP.search(before))


def value_span(rule: str, value: float, quote: str, value_text: str, left: str = "", right: str = "") -> tuple[int, int]:
    """Where value_text stands in the quote, or a ValueError that says in one
    sentence what to send instead. `left` and `right` are the abstract around
    the quote, so a quote can't hide that the piece is part of something longer."""
    kind = ALLOWED[rule]["kind"]
    (start, end), m = _one_piece(quote, value_text, kind, shown_number(rule, value))
    before, after = left + quote[:start], quote[end:] + right
    unit = _UNITS[KINDS[kind]["unit"]]
    between = re.search(rf"\bbetween\s+\S+(?:\s*{unit})?\s+(?:and|&)\s+$", before, re.IGNORECASE)
    longer = (re.search(rf"{_ANY_NUMBER}(?:[{_DASH}\s]*{unit})?{_RANGE_JOIN}$", before, re.IGNORECASE) or between
              or re.match(rf"{_RANGE_JOIN}(?:{_ORDINAL}|{_NUMBER})[{_DASH}\s]*{unit}|[{_DASH}][0-9]", after, re.IGNORECASE)
              or re.search(r"\bbetween\s+$", before, re.IGNORECASE) and not m["b"])
    if longer:
        raise ValueError("value_text may be one end of a longer range: send the whole range with its unit, or quote "
                         "a sentence where the number stands alone")
    if (re.search(r"(?:±|\+\s?/?\s?[-−–]|[0-9]\s*[/×])\s*$|[0-9]:$", before)
            or re.match(r"[\s-]*(?:points?|CIs?|confidence|credible)\b", after, re.IGNORECASE)):
        raise ValueError("value_text is a margin, a ratio, a confidence level or percentage points, not the rule's number: quote a "
                         "sentence that gives the number plainly, or don't propose")
    if m["and"] and not m["lead"] and not re.search(r"\bbetween\s+$", before, re.IGNORECASE):
        raise ValueError("value_text joins two numbers with 'and', which is no range: send only the number that has "
                         "its unit, or quote another sentence")
    if any(re.fullmatch(_ORDINAL, n, re.IGNORECASE) for n in (m["a"], m["b"]) if n):
        if not m["lead"] and not re.search(r"\b(?:every|each)\s+$", before, re.IGNORECASE):
            raise ValueError("value_text names one week, not how often: quote the sentence that says every how many "
                             "weeks, or don't propose")
    elif m["b"] and not m["a_unit"] and not m["lead"] and not _is_amount(before, after, _read(m["a"])):
        raise ValueError("the first number in value_text may name a week, a year or a group instead of an amount: "
                         "quote another sentence that gives the number plainly, or don't propose; don't send this "
                         "one again without value_text")
    return start, end


def quote_match(rule: str, value: float, quote: str, value_text: str | None = None) -> dict | None:
    """The number's place in the quote for the app to mark, as offsets a
    JavaScript string uses (UTF-16 units, end not included): all of value_text
    when the row has one, else the first place that holds the number. None when
    the quote doesn't hold it, e.g. a row from before this check."""
    kind, number = ALLOWED[rule]["kind"], shown_number(rule, value)
    if value_text is None:
        span = find_number(quote, number, kind)
    else:
        try:  # propose checked what stands around it, with the abstract at hand
            span = _one_piece(quote, value_text, kind, number)[0]
        except ValueError:
            span = None
    if span is None:
        return None
    start, end = (len(quote[:i].encode("utf-16-le", "surrogatepass")) // 2 for i in span)
    return {"start": start, "end": end}


def _around(quote: str, abstract: str) -> list[tuple[str, str]]:
    """What stands before and after the quote, for each place where the
    abstract holds it as whole words and whole numbers: "10% more" is not a
    quote from "110% more"."""
    quote, abstract = _plain(quote), _plain(abstract)
    if not quote:
        return []
    places = []
    word_first = re.match(rf"(?:{'|'.join(_WORDS + _NTHS)})\b", quote)
    at = abstract.find(quote)
    while at != -1:
        before, after = abstract[:at], abstract[at + len(quote):]
        cut = (quote[0].isalnum() and re.search(r"\w$", before)
               or quote[0].isdigit() and re.search(r"[0-9][.,·/]$", before)
               or word_first and _LONGER.search(before)
               or quote[-1].isalnum() and re.match(r"\w", after))
        if not cut:
            places.append((before, after))
        at = abstract.find(quote, at + 1)
    return places


def word_for_word(quote: str, abstract: str) -> bool:
    """Whether the abstract holds the quote (_around)."""
    return bool(_around(quote, abstract))


def propose(store, rule: str, value, pmid: str, quote: str, reason: str, value_text: str | None = None) -> dict:
    """Put a proposal in the user's inbox. Only for a paper search_research
    returned in this request after the rerank, with a quote from its abstract
    that holds the value's number and unit: in value_text when it is given,
    else anywhere in the quote (find_number)."""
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
    quote = _WRAPPER.sub(" ", quote).strip() if isinstance(quote, str) else ""
    if not QUOTE_MIN <= len(quote) <= QUOTE_MAX:
        raise ValueError(f"quote must be {QUOTE_MIN} to {QUOTE_MAX} characters from the abstract")
    if not word_for_word(quote, paper.get("abstract", "")):
        raise ValueError("quote must be copied word for word from the paper's abstract: the sentence "
                         "that gives the number")
    if value_text is not None:
        for left, right in _around(quote, paper.get("abstract", "")):
            start, end = value_span(rule, value, quote, value_text, left, right)
        value_text = quote[start:end]  # as the quote writes it
    elif quote_match(rule, value, quote) is None:
        kind = ALLOWED[rule]["kind"]
        raise ValueError(f"{rule} {value:g} means '{quote_value(rule, value)}', so the quote must hold the number "
                         f"{shown_number(rule, value):g} with its unit ({KINDS[kind]['unit']})"
                         + ("; a cut of N% is the value 1 - N/100" if kind == "cut" else "")
                         + ". Quote the abstract's sentence that gives it, or correct a value you worked out "
                         "wrong, but never change the value only to match a number. If no sentence gives it, "
                         "don't propose. The user judges what the sentence means")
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
        "quote": quote, "reason": reason.strip(),
        **({"value_text": value_text} if value_text is not None else {})})
    return {**view(row), "note": NOTE_PROPOSED}


def _year(value) -> int | None:
    try:
        year = int(value)
    except (TypeError, ValueError):
        return None
    return year if 1900 <= year <= 2100 else None


def view(row: dict) -> dict:
    """A proposal as the app and the coach see it: the rule's words now and
    with the new value, so the change is plain, and where the quote gives its
    number (quote_match, worked out here, so it is null for a row the check
    never saw)."""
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
        "quote_value": quote_value(row["rule"], value) if spec else None,
        "quote_match": quote_match(row["rule"], value, row["quote"], row.get("value_text")) if spec else None,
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
