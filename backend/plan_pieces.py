"""A pasted text as numbered pieces: a line, a cell of a table, or a clause. Every letter and digit is in exactly one piece, so what the reading
(plan_reading.py) does not name can be shown as not used."""

import re
from dataclasses import dataclass, replace


@dataclass(frozen=True)
class Piece:
    n: int              # from 1, in the order of the text
    line: int           # from 1
    start: int          # its place in the line
    end: int
    text: str
    row: int = 0        # in a table, the piece that heads its row
    col: int = 0        # and the one that heads its column


def _cuts(line: str, sep: str | None) -> list[tuple[int, int, str]]:
    """Where a line is cut: at the separator of its table, and between clauses that are not in brackets."""
    depth, at, out = 0, 0, []
    for i, c in enumerate(line):
        if c in "([":
            depth += 1
        elif c in ")]":
            depth = max(0, depth - 1)
        cut = c == sep
        if not cut and depth == 0:
            before, after = line[i - 1:i], line[i + 1:i + 2]
            cut = ((c in ",;|\t" and not (c == "," and before.isdigit() and after.isdigit())) or (c == "/" and before == after == " ")
                   or (c in ".!?" and after == " " and line[i + 2:i + 3].isupper() and not before.isdigit()))
        if cut:
            out.append((at, i, c))
            at = i + 1
    return [*out, (at, len(line), "")]


def _separator(line: str) -> str | None:
    return "|" if line.count("|") >= 2 else "\t" if "\t" in line else ";" if line.count(";") >= 2 else None


def split(text: str) -> list[Piece]:
    pieces: list[Piece] = []
    table, titles = None, {}            # the separator of the table we are in, and the titles of its columns
    for number, line in enumerate(text.split("\n"), 1):
        sep = _separator(line)
        if not re.search(r"\w", line):  # an empty line ends a table, and a rule such as |---|---| does not
            if not (sep and table == sep):
                table, titles = None, {}
            continue
        first = sep != table
        if first:
            table, titles = sep, {}
        column = row = 0
        for a, b, c in _cuts(line, sep):
            part = line[a:b]
            if re.search(r"\w", part):
                n, start, end = len(pieces) + 1, a + len(part) - len(part.lstrip()), a + len(part.rstrip())
                heads = {}
                if sep and first:
                    titles.setdefault(column, n)
                elif sep:
                    heads["col"] = titles.get(column, 0)
                    if column > (1 if line.lstrip().startswith("|") else 0):
                        heads["row"] = row
                pieces.append(Piece(n, number, start, end, line[start:end], **heads))
                row = row or n
            if c == sep:
                column += 1
    return pieces


_NOT_AN_AMOUNT = re.compile(
    r"\b(?:week|weeks|uke|uker|day|dag|session|økt|phase|fase|block|blokk|part|del)\s*\d+(?:\s*[-–]\s*\d+)?|\b(?:19|20)\d\d\b(?:-\d\d-\d\d)?|\b\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?\b"
    r"|(?:\b\d{1,2}(?:st|nd|rd|th|\.)?\s*[-–]\s*)?\b\d{1,2}(?:st|nd|rd|th|\.)?\s*(?:MONTH)|\b(?:MONTH)[a-z]*\.?\s*\d{1,2}\b(?:\s*[-–]\s*\d{1,2}\b)?"
    .replace("MONTH", "jan|feb|mar|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|des"), re.I)


def titled(pieces: list[Piece]) -> list[Piece]:
    """The pieces with only the titles that are labels: a day, a week, a date or a word. A cell with an amount can be a session of its own, as when a
    table was pasted without its first row. As a title it would stand beside other sessions, and nobody would see that it was lost."""
    label = {p.n: not re.search(r"\d", _NOT_AN_AMOUNT.sub("", p.text)) for p in pieces}
    return [replace(p, row=p.row if label.get(p.row) else 0, col=p.col if label.get(p.col) else 0) for p in pieces]


def marked(text: str, pieces: list[Piece]) -> str:
    """The text as the model gets it: <12> stands before piece 12."""
    on_line: dict[int, list[Piece]] = {}
    for p in pieces:
        on_line.setdefault(p.line, []).append(p)
    out: list[str] = []
    for number, line in enumerate(text.split("\n"), 1):
        if number not in on_line:
            if not line.strip() and out and out[-1]:
                out.append("")
            continue
        done, at = "", 0
        for p in on_line[number]:
            done += line[at:p.start] + f"<{p.n}>"
            at = p.start
        out.append((done + line[at:]).rstrip())
    return "\n".join(out)
