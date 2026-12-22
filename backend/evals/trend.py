"""Is the eval work getting better? One line per session.

    cd backend && python -m evals.trend

Reads two files, and says so when one is not there yet:

- docs/sessions/branches.md: a Markdown table with one row per branch. The
  columns are found by their header, in any order, and others are ignored:
  `Session` (a number), `Branch`, `Eval-first` (yes or no), and how many
  failed runs got each triage label: `Agent`, `Case`, `Grader`, `Infra`. A
  count that no file gives is "not recorded".
- docs/evals/eval-guide.md: each lesson is a top-level "- " bullet that says
  where it comes from, "(session 3)". The size is the number of lessons.

A falling share of case and grader faults, while the guide grows, says that the
lessons work: failures are then more often about the coach.
"""

import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parents[2] / "docs"
BRANCHES = DOCS / "sessions" / "branches.md"
GUIDE = DOCS / "evals" / "eval-guide.md"
LABELS = ("agent", "case", "grader", "infra")


def cells(line: str) -> list[str]:
    return [c.strip().strip("`") for c in line.strip().strip("|").split("|")]


def rows(text: str) -> list[dict]:
    """The rows of every table that has a Session column, keyed by lower-case header."""
    out, header = [], None
    for line in text.splitlines():
        if not line.lstrip().startswith("|"):
            header = None
        elif header is None:
            header = [h.lower() for h in cells(line)]
        elif not re.fullmatch(r"[\s|:-]+", line) and "session" in header:
            out.append(dict(zip(header, cells(line))))
    return out


def number(value: str | None) -> int | None:
    return int(value) if value is not None and re.fullmatch(r"\d+", value) else None


def session_of(row: dict) -> int | None:
    found = re.match(r"\d+", row.get("session", ""))
    return int(found.group()) if found else None


def lessons(text: str) -> list[int | None]:
    """The session of each lesson (None when it names none)."""
    return [int(m.group(1)) if (m := re.search(r"\(session (\d+)", line)) else None
            for line in re.findall(r"^- (?:.+(?:\n  .+)*)", text, re.M)]


def table(branch_rows: list[dict], guide: list[int | None] | None) -> str:
    out = ["| session | branches | eval-first | failures labelled | case + grader | lessons in the guide |",
           "|---|---|---|---|---|---|"]
    for session in sorted({s for r in branch_rows if (s := session_of(r)) is not None}):
        of = [r for r in branch_rows if session_of(r) == session]
        counted = [r for r in of if all(number(r.get(k)) is not None for k in LABELS)]
        total = sum(number(r[k]) for r in counted for k in LABELS)
        ours = sum(number(r[k]) for r in counted for k in ("case", "grader"))
        share = f"{ours}/{total} ({100 * ours / total:.0f} %)" if total else "0/0" if counted else "not recorded"
        labelled = str(total) if counted else "not recorded"
        if counted and len(counted) < len(of):
            labelled += f" ({len(of) - len(counted)} branches not recorded)"
        size = "no guide" if guide is None else str(sum(s is not None and s <= session for s in guide))
        first = sum(r.get("eval-first", "").lower().startswith("yes") for r in of)
        out.append(f"| {session} | {len(of)} | {first}/{len(of)} | {labelled} | {share} | {size} |")
    return "\n".join(out)


def main(argv: list[str]) -> int:
    if argv:
        print(__doc__)
        return 2
    guide = lessons(GUIDE.read_text(encoding="utf-8")) if GUIDE.exists() else None
    if guide is None:
        print("docs/evals/eval-guide.md is not there yet")
    if not BRANCHES.exists():
        print("docs/sessions/branches.md is not there yet: nothing to show")
        return 0
    found = rows(BRANCHES.read_text(encoding="utf-8"))
    if not found:
        print("error: docs/sessions/branches.md has no table with a Session column")
        return 1
    print(table(found, guide))
    if guide:
        loose = guide.count(None)
        print(f"\nguide: {len(guide)} lessons" + (f", {loose} without a session" if loose else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
