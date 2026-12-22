"""Labels for the eval runs that did not pass: who was at fault?

    cd backend && python -m evals.triage list [--label <run label>]
    cd backend && python -m evals.triage import <file>
    cd backend && python -m evals.triage --check [--label <run label>]

Every failed or unknown run has a transcript (evals/transcripts/, transcripts.py).
Read it, then label it with one line that says why:

    agent    the coach did wrong
    case     the case asks for the wrong thing, or its seed or fixture is off
    grader   the judge read the answer or the check wrong
    infra    network, database or a full budget

`import` reads a JSON list [{"id": "<transcript id>", "label": "...", "why": "..."}]
and writes the label into each transcript. One bad entry refuses the whole file.
`--check` exits 1 while a run that did not pass has no label. It starts from the
results files, not from the transcripts, so it is also red for a label that no
results file has, and for a failed or unknown run whose transcript is missing.
Without --label it checks every results file from the time of transcripts (session
5 on). Transcripts stay on the PC that ran the evals, so elsewhere use --label. A
passed run
(saved with --save-all) needs none, but can have one: a wrong pass is a grader
fault too.
"""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

from evals import results, transcripts

LABELS = ("agent", "case", "grader", "infra")


def needs_label(t: dict) -> bool:
    return t["status"] != "passed" and not t.get("triage")


def line(t: dict) -> str:
    label = f"{t['triage']['label']}: {t['triage']['why']}" if t.get("triage") else "no label"
    missed = ", ".join(f"{c['id']} {c.get('verdict', 'fail')}" for c in t["checks"]
                       if c.get("verdict", "pass" if c.get("passed", True) else "fail") != "pass")
    return f"{t['status']:<8}{t['id']}  [{missed}]  {label}"


def summary(items: list[dict]) -> str:
    n = Counter(t["triage"]["label"] for t in items if t.get("triage"))
    return ", ".join(f"{k} {n[k]}" for k in LABELS)


def _has_transcripts(data: dict) -> bool:
    """Files from sessions 1 to 4 have neither key: no transcript was written."""
    return "finished_at" in data or any(r.get("transcript_id") for c in data["cases"] for r in c["runs"])


def unproven(label: str | None, known: set[str]) -> list[str]:
    """What the transcripts alone cannot show: a label without a results file,
    a named run that stopped early (its missing cases may fail too), and each run that did not pass and has no transcript."""
    files = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(results.RESULTS_DIR.glob("*.json"))]
    files = [d for d in files if d.get("cases") and "runs" in d["cases"][0]]  # not the retrieval and size files
    files = [d for d in files if (_has_transcripts(d) if label is None else d.get("label") == label)]
    if label is not None and not files:
        return [f"no results file for label {label!r}"]
    stopped = [f"{d['label']} is incomplete (stopped in {d.get('crashed_case')}): the cases after it were not run"
               for d in files if label is not None and not d.get("complete", True)]
    return stopped + [f"{d['label']}, {c['id']}, run {i}: did not pass and its transcript is missing"
            for d in files for c in d["cases"] for i, r in enumerate(c["runs"], 1)
            if not r["passed"] and r.get("transcript_id") not in known]


def problems(entries, known: dict[str, dict]) -> list[str]:
    if not isinstance(entries, list):
        return ["the file must hold a JSON list"]
    out, seen = [], set()
    for i, e in enumerate(entries, 1):
        if not isinstance(e, dict):
            out.append(f"entry {i}: not an object")
            continue
        id = e.get("id")
        if id not in known:
            out.append(f"entry {i}: no transcript {id!r}")
        elif id in seen:
            out.append(f"entry {i}: {id} is there twice")
        seen.add(id)
        if e.get("label") not in LABELS:
            out.append(f"entry {i}: label must be one of {LABELS}, got {e.get('label')!r}")
        why = e.get("why")
        if not isinstance(why, str) or not why.strip() or "\n" in why.strip():
            out.append(f"entry {i}: why must be one line")
    return out


def import_labels(path: Path) -> list[str]:
    """Writes the labels, or returns what is wrong and writes nothing."""
    entries = json.loads(path.read_text(encoding="utf-8"))
    known = {t["id"]: t for t in transcripts.load_all()}
    found = problems(entries, known)
    if not found:
        for e in entries:
            transcripts.write({**known[e["id"]], "triage": {"label": e["label"], "why": e["why"].strip()}})
    return found


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.triage", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", nargs="?", choices=("list", "import"))
    parser.add_argument("file", nargs="?", type=Path)
    parser.add_argument("--check", action="store_true", help="exit 1 while a run that did not pass has no label or no transcript")
    parser.add_argument("--label", help="only the transcripts of this run")
    args = parser.parse_args(argv)
    if bool(args.command) == args.check or (args.command == "import") != bool(args.file):
        parser.error("use one of: list, import <file>, --check")
    if args.command == "import":
        found = import_labels(args.file)
        for f in found:
            print(f"error: {f}")
        if found:
            return 2
        print(f"labels imported from {args.file.name}")
        return 0
    items = transcripts.load_all(label=args.label)
    open_ = [t for t in items if needs_label(t)]
    if args.check:
        missing = unproven(args.label, {t["id"] for t in items})
        for text in [*map(line, open_), *missing]:
            print(text)
        print(f"{len(open_)} without a label, {len(missing)} not checked; labels: {summary(items)}")
        return 1 if open_ or missing else 0
    for t in items:
        if t["status"] != "passed" or t.get("triage"):
            print(line(t))
    print(f"{len(items)} transcripts, {len(open_)} without a label; labels: {summary(items)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
