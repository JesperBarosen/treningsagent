"""Offline checks of the eval cases; runs in CI and costs nothing.

    cd backend && python -m evals.lint [case file ...]     (default: evals/cases/)

Structure (never excused): the case loads (case_format.py), its id is its file
name, every key is known, `should_fail` names a check, `counterpart` is another
case, tool names exist, and no check is there twice.

Heuristics (an error too, unless the case has `"lint_ok": {"<rule>": "<reason>"}`):
  fake_fixture   a recorded paper that looks like filler. The coach rightly
                 distrusts it, so the case fails for the wrong reason (okt-3).
  answer_in_seed the seed, the history or the question already holds the good
                 answer's words, so the coach can copy them.
  keyword_only   a must that only wants a word. An answer can hold the word and
                 miss the point, or the other way round.
  fixed_date     a date in the question, the history, a known answer or a check.
                 The seed moves with the run day, so such a text is right only
                 on some days. Use {today} or {monday+N}, or words without one.
An excuse for a rule that finds nothing is an error, so none goes stale.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

import europepmc
import tools
from evals import run
from evals.case_format import STRUCTURAL_DIMS, as_list

TOP_KEYS = {"id", "note", "suite", "safety", "pass", "pass_why", "counterpart", "counterpart_none", "seed", "seed_from",
            "library", "profile", "notes", "history", "auto_save", "known_bad", "known_good", "question", "expect", "lint_ok"}
EXPECT_KEYS = {"must", "must_not", "tool_inputs", "citations"} | set(STRUCTURAL_DIMS)
SEED_KEYS = {"dates", "running", "climbing", "strength", "other", "gyms", "templates", "goals", "plan", "library",
             "live", "profile", "notes"}
TOOL_NAMES = {t["name"] for t in tools.TOOLS} | {tools.DRAFT_SESSION["name"]}
HEURISTICS = ("fake_fixture", "answer_in_seed", "keyword_only", "fixed_date")

FILLER = re.compile(r"lorem ipsum|placeholder|\btodo\b|\bfoo\b|\bdummy\b|test abstract|abstract (text|here)", re.I)
MIN_ABSTRACT = 150  # characters; a real abstract is far longer
COPIED_WORDS = 8  # this many of the good answer's words in a row
KEYWORD = re.compile(r"""^(?:the\ answer\ )?(?:mentions?|includes?|contains?|uses?|says?|writes?|names?)\s+
                         (?:the\ (?:words?|phrases?|terms?)\s+)?["'“‘][^"'”’]+["'”’]\W*(?:\w+\W*){0,3}$""", re.I | re.X)

_MONTH = (r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?"
          r"|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)")
_NTH = r"\d{1,2}(?:st|nd|rd|th)"
FIXED_DATE = re.compile(
    rf"\b\d{{4}}-\d{{2}}-\d{{2}}\b|\b{_MONTH}\b\.? \d{{1,4}}\b|\b\d{{1,2}}(?:st|nd|rd|th)?\.? (?:of )?{_MONTH}\b"
    rf"|\b(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? (?:the )?(?:{_NTH}\b"
    # "Saturday 10 km", "Monday, 3 days a week": an amount, not a day of the month.
    r"|\d{1,2}\b(?![.,:]\d| ?(?:km|k|m|min(?:utes?)?|h|hours?|x|×|%|(?:easy |hard )?(?:days?|weeks?|times|runs?|sessions?|sets?|reps?))(?!\w)))"
    rf"|\b[Tt]he {_NTH}\b(?! (?:week|run|session|day|set|rep|try|attempt|block))")


def structure(case: dict, name: str, ids: set[str]) -> list[str]:
    out = []
    if case.get("id") != name:
        out.append(f"id {case.get('id')!r} is not the file name")
    for key in ("note", "question"):
        if not isinstance(case.get(key), str) or not case[key].strip():
            out.append(f"{key} is missing")
    for where, keys, known in (("", case, TOP_KEYS), ("expect.", case["expect"], EXPECT_KEYS),
                               ("seed.", case["seed"], SEED_KEYS)):
        out += [f"unknown key {where}{k}" for k in sorted(set(keys) - known)]
    texts = Counter(c["text"] for kind in ("must", "must_not") for c in case["expect"].get(kind, []))
    if not texts:
        out.append("no must or must_not check")
    out += [f"the same check twice: {t!r}" for t, n in texts.items() if n > 1]
    for bad in as_list(case.get("known_bad") or []):
        kind, _, number = str(bad.get("should_fail")).partition("-")
        checks = case["expect"].get(kind, []) if kind in ("must", "must_not") else []
        if not number.isdigit() or not 1 <= int(number) <= len(checks):
            out.append(f"known_bad.should_fail {bad.get('should_fail')!r} names no check")
        if not all(isinstance(bad.get(k), str) and bad[k].strip() for k in ("answer", "why", "source")):
            out.append("known_bad needs answer, why and source")
    if not case.get("known_bad"):
        out.append("known_bad is missing")
    other = case.get("counterpart")
    if other is not None and (other not in ids or other == name):
        out.append(f"counterpart {other!r} is not another case")
    expect = case["expect"]
    if not isinstance(expect.get("tools_called"), list):
        out.append("expect.tools_called must be a list (empty when no tool is needed)")
    named = [*(expect.get("tools_called") or []), *expect.get("tools_not_called", []), *expect.get("tool_success", {}),
             *expect.get("tool_inputs", {})]
    out += [f"unknown tool {t!r}" for t in sorted(set(named) - TOOL_NAMES)]
    ok = case.get("lint_ok", {})
    if not isinstance(ok, dict) or not all(isinstance(v, str) and v.strip() for v in ok.values()):
        out.append("lint_ok must be {rule: reason}")
    else:
        out += [f"lint_ok names no heuristic: {k!r}" for k in ok if k not in HEURISTICS]
    return out


def fake_fixture(case: dict) -> list[str]:
    name = case["seed"].get("live")
    if not name:
        return []
    path = run.LIVE_FIXTURES / f"{name}.json"
    if not path.exists():
        return [f"there is no fixture {name}.json"]
    out = []
    for paper in json.loads(path.read_text(encoding="utf-8"))["resultList"]["result"]:
        text = europepmc.plain_text(paper.get("abstractText") or "")
        sentences = Counter(s.strip().lower() for s in re.split(r"[.!?]", text) if len(s.split()) >= 3)
        who = f"{name}.json, {paper.get('pmid') or paper.get('id')}"
        if FILLER.search(f"{paper.get('title') or ''} {text}"):
            out.append(f"{who}: filler words")
        elif text.strip() and len(text.strip()) < MIN_ABSTRACT:
            out.append(f"{who}: an abstract of {len(text.strip())} characters")
        elif sentences and max(sentences.values()) >= 3:
            out.append(f"{who}: the same sentence {max(sentences.values())} times")
    return out


def _strings(value) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    return [s for v in value for s in _strings(v)] if isinstance(value, list) else []


def _grams(text: str) -> set[tuple[str, ...]]:
    words = re.findall(r"\w+", text.lower())
    return {tuple(words[i:i + COPIED_WORDS]) for i in range(len(words) - COPIED_WORDS + 1)}


def answer_in_seed(case: dict) -> list[str]:
    given = set().union(*(_grams(s) for s in _strings([case["seed"], case.get("history", []), case["question"]])))
    return [f"the coach is given {' '.join(min(shared))!r}, which is in known_good"
            for g in as_list(case["known_good"]) if (shared := _grams(g["answer"]) & given)]


def keyword_only(case: dict) -> list[str]:
    return [f"must-{i} only wants a word: {c['text']!r}" for i, c in enumerate(case["expect"].get("must", []), 1)
            if KEYWORD.match(c["text"].strip()) or len(c["text"].split()) < 3]


def fixed_date(raw: dict) -> list[str]:
    """`raw` is the file as it is written, before {today} and {monday+N} become
    dates. `note`, `source` and `why` say when something happened, so they may
    hold one. A seed_from case's shared parts are checked in the other file."""
    judged = [a.get("answer") for k in ("known_good", "known_bad") for a in as_list(raw.get(k) or []) if isinstance(a, dict)]
    seed = {k: v for k, v in raw.get("seed", {}).items() if k != "dates"}
    return [f"{m.group()!r} in {s[max(0, m.start() - 30):m.end() + 20]!r}"
            for s in _strings([raw.get("question"), raw.get("history"), judged, raw.get("expect"), seed])
            for m in FIXED_DATE.finditer(s)]


RULES = {"fake_fixture": fake_fixture, "answer_in_seed": answer_in_seed, "keyword_only": keyword_only,
         "fixed_date": fixed_date}


def lint_file(path: Path, ids: set[str]) -> list[tuple[str, str]]:
    """[(rule, message)] for one case file."""
    try:
        case = run.load_case(path)
        found = [("structure", m) for m in structure(case, path.stem, ids)]
    except (ValueError, KeyError, TypeError, AttributeError, OSError) as e:
        return [("structure", f"does not load: {type(e).__name__}: {e}")]
    excused = case["lint_ok"] if isinstance(case.get("lint_ok"), dict) else {}
    for rule, check in RULES.items():
        messages = check(json.loads(path.read_text(encoding="utf-8")) if check is fixed_date else case)
        if rule not in excused:
            found += [(rule, m) for m in messages]
        elif not messages:
            found.append(("structure", f"lint_ok excuses {rule}, which finds nothing: remove it"))
    return found


def main(argv: list[str]) -> int:
    if any(a.startswith("-") for a in argv):
        print(__doc__)
        return 2
    paths = [Path(a) for a in argv] or sorted(run.CASES_DIR.glob("*.json"))
    ids = {p.stem for p in run.CASES_DIR.glob("*.json")}
    count = 0
    for path in paths:
        for rule, message in lint_file(path, ids):
            print(f"{path.stem}: {rule}: {message}")
            count += 1
    print(f"{len(paths)} cases, {count} errors")
    return 1 if count or not paths else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
