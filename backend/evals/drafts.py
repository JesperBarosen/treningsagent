"""Research papers that nobody has reviewed yet, for the evals only.

    cd backend && python -m evals.drafts load batch-3      # the library and the drafts, into the local database
    cd backend && python -m evals.drafts unload            # the reviewed library only, again
    cd backend && python -m evals.drafts check batch-3 --papers <folder>   # find each number in the paper's own text

A batch is a folder in backend/research_drafts/ with one YAML file per paper
(<key>.yaml), the retrieval questions that go with it (<key>.queries.json), and
relabel.json: gold labels of old questions that change when the batch is in.

Three things keep a draft out of production. The app and research_load.py read
only research-library/papers. This module has no --prod and no --allow-remote.
And a draft says `recommended: false`, which the search skips; only the copy in
memory here, and the rows in a local database, say true.
"""

import argparse
import json
import re
import sys
from pathlib import Path

import db
import env
import research
import research_embed
import research_library as rl
import research_load
from evals import local_db

DRAFTS_DIR = Path(__file__).resolve().parent.parent / "research_drafts"


def folder(batch: str) -> Path:
    path = DRAFTS_DIR / batch
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", batch) or not path.is_dir():
        raise SystemExit(f"error: no batch {batch!r} in {DRAFTS_DIR}")
    return path


def refuse_remote(parser: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    """--drafts never goes with --allow-remote: drafts stay on this machine."""
    if args.drafts and args.allow_remote:
        parser.error("--drafts runs only against a database on this machine, so leave out --allow-remote")


def problems(batch: str) -> list[str]:
    """What is wrong with the batch: an invalid file, or a paper that claims a review."""
    out = []
    for path in sorted(folder(batch).glob("*.yaml")):
        paper = rl.read_paper(path)
        out += [f"{path.name}: {e}" for e in rl.validate_paper(paper, path.name)]
        if paper.get("reviewed_by") or paper.get("reviewed_on") or paper.get("recommended"):
            out.append(f"{path.name}: a draft has no reviewer and is not recommended; "
                       "a reviewed paper belongs in research-library/papers")
        if (rl.PAPERS_DIR / path.name).exists():
            out.append(f"{path.name}: also in research-library/papers")
    return out


def papers(batch: str) -> list[dict]:
    """The batch's papers as the search would see them after a review."""
    wrong = problems(batch)
    if wrong:
        raise SystemExit("error: " + "\n  ".join(wrong))
    return [{**rl.read_paper(p), "recommended": True} for p in sorted(folder(batch).glob("*.yaml"))]


def queries(batch: str) -> tuple[list[dict], dict[str, dict]]:
    """The batch's own retrieval questions, and {old question id: its new gold and bait}."""
    where = folder(batch)
    new = [q for p in sorted(where.glob("*.queries.json"))
           for q in json.loads(p.read_text(encoding="utf-8"))["queries"]]
    changed = where / "relabel.json"
    return new, json.loads(changed.read_text(encoding="utf-8"))["queries"] if changed.exists() else {}


def library(keys: list[str], extra: list[dict] | None = None) -> research.MemoryLibrary:
    """A library in memory: each key from research-library/papers, or from a
    batch when the paper is still a draft (so a case works before and after the
    review), and the `extra` papers."""
    found = []
    for key in keys:
        path = rl.PAPERS_DIR / f"{key}.yaml"
        if path.exists():
            found.append(rl.read_paper(path))
        else:
            [draft] = sorted(DRAFTS_DIR.glob(f"*/{key}.yaml")) or [path]  # the path: a clear error for an unknown key
            found.append({**rl.read_paper(draft), "recommended": True})
    return research.MemoryLibrary(found + [p for p in extra or [] if p["key"] not in keys])


WORDS = {w: n for n, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve".split())}
NUMBER = re.compile(r"\d+(?:[.,·]\d+)?")


def numbers_in(text: str) -> set[float]:
    """Every number in a text, also "1,904" and "seven". No signs: a paper may
    write a gain as a negative effect size, which a script can't judge."""
    found = {float(re.sub("[,·]", ".", m)) for m in NUMBER.findall(text)}
    found |= {float(m.replace(",", "")) for m in re.findall(r"\d{1,3}(?:,\d{3})+", text)}
    return found | {float(WORDS[w]) for w in re.findall(r"[a-z]+", text.lower()) if w in WORDS}


def missing_numbers(claim: dict, paper_text: str) -> list[str]:
    """The numbers of a claim (text, context, numbers) that the paper does not
    have, also not when one of its numbers is rounded. A person looks at each:
    a sum or a conversion is fine when the review table says so. Number words
    count too, except "one", which is mostly not a count."""
    there = numbers_in(paper_text)
    said = f"{claim['text']} {claim['context']}"
    own = NUMBER.findall(said) + [str(WORDS[w]) for w in re.findall(r"[a-z]+", said.lower()) if WORDS.get(w, 1) != 1] + [str(abs(v)) for v in (claim.get("numbers") or {}).values()]

    def known(n: str) -> bool:
        n = n.replace(",", ".")
        digits = len(n.partition(".")[2])
        return any(round(p, digits) == float(n) for p in there)
    return sorted({n for n in own if not known(n)}, key=float)


def check(batch: str, folder_of_texts: Path) -> int:
    count = 0
    for paper in papers(batch):
        path = folder_of_texts / f"{paper['key']}.txt"
        if not path.exists():
            print(f"{paper['key']}: no {path.name}")
            count += 1
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for claim in paper["claims"]:
            if missing := missing_numbers(claim, text):
                print(f"{paper['key']}:{claim['id']}: not in the paper: {', '.join(missing)}")
                count += 1
    print(f"{count} to look at")
    return 1 if count else 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.drafts", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("load", help="load the library and one batch into the local database").add_argument("batch")
    sub.add_parser("unload", help="make the local database match research-library/papers again")
    c = sub.add_parser("check", help="list the numbers in the claims that the paper's text does not have")
    c.add_argument("batch")
    c.add_argument("--papers", type=Path, required=True, help="a folder with <key>.txt for each paper (never in the repo)")
    args = parser.parse_args(argv)
    if args.command == "check":
        return check(args.batch, args.papers)
    env.load()
    try:
        local_db.require_local()
    except local_db.NotLocal as e:
        print(f"error: {e}")
        return 2
    reviewed, errors = research_load.read_all()
    if errors:
        print("Not loaded; fix these first:", *errors, sep="\n  ")
        return 1
    chosen = reviewed + (papers(args.batch) if args.command == "load" else [])
    conn = db.connect()
    try:
        counts = research_load.load(conn, chosen)
        print(f"{len(chosen)} papers. Written {counts['written']}, unchanged {counts['unchanged']}, "
              f"deleted {counts['deleted']}.")
        embedder = research_embed.from_env()
        print(f"Embedded {research_load.embed_missing(conn, embedder)} claims." if embedder
              else "VOYAGE_API_KEY is not set: no embeddings.")
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
