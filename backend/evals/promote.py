"""When is a capability case ready for the regression suite?

    cd backend && python -m evals.promote [--dry-run]

A case that passed every run in the last three complete full runs (the results
files) gets one promotion note in the backend agent's inbox. The dream then
sets `"suite": "regression"` in code (apply-dream.mjs); nothing here edits a
case. Partial and stopped runs do not count.

The note is written with
    node scripts/agent-team/inbox.mjs add --agent backend --type promotion
        --confidence high --evidence "<case file:1>, <results file:1> x3"
        --text "Promote eval case <id> to regression: ..."
"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from evals import results as results_file
from evals.run import CASES_DIR

ROOT = Path(__file__).resolve().parents[2]
IN_A_ROW = 3


def is_full(data: dict, case_ids: set[str]) -> bool:
    """A complete run of every case. Files from before session 5 have no
    `full` key: they count when they hold every case there is now."""
    if not data.get("cases") or "runs" not in data["cases"][0] or not data.get("complete", True):
        return False
    return data["full"] if "full" in data else {c["id"] for c in data["cases"]} >= case_ids


def full_runs(directory: Path, case_ids: set[str]) -> list[tuple[Path, dict]]:
    """The complete full runs, oldest first. Files without a finish time sort
    by date, then name."""
    files = [(p, json.loads(p.read_text(encoding="utf-8"))) for p in directory.glob("*.json")]
    return sorted(((p, d) for p, d in files if is_full(d, case_ids)),
                  key=lambda x: (x[1].get("finished_at") or x[1]["date"], x[0].name))


def ready(runs: list[tuple[Path, dict]], capability: set[str]) -> list[dict]:
    """[{"case", "files"}] for the capability cases that passed every run of
    the last three full runs. A file without a finish time has no known place
    in its day, so one from the day the window starts can lie in the window:
    the case must be green in it too (apply-dream.mjs has the same rule)."""
    last = runs[-IN_A_ROW:]
    if len(last) < IN_A_ROW:
        return []
    first_day = (last[0][1].get("finished_at") or last[0][1]["date"])[:10]
    unsure = [(p, d) for p, d in runs[:-IN_A_ROW] if "finished_at" not in d and d["date"] == first_day]

    def green(data, case_id):
        found = [c["runs"] for c in data["cases"] if c["id"] == case_id]
        return bool(found and found[0]) and all(r["passed"] for r in found[0])

    return [{"case": id, "files": [p.name for p, _ in last]} for id in sorted(capability)
            if all(green(d, id) for _, d in unsure + last)]


def inbox_dir() -> Path:
    """As in scripts/agent-team/lib.mjs."""
    return Path(os.environ.get("AGENT_INBOX_DIR") or Path.home() / ".claude" / "agent-inbox" / "treningsagent")


def note_text(proposal: dict) -> str:
    return (f"Promote eval case {proposal['case']} to regression: it passed every run in the last {IN_A_ROW} "
            f"complete full runs ({', '.join(f.removesuffix('.json') for f in proposal['files'])}).")


def already_noted(proposal: dict, inbox: Path) -> bool:
    """A note for the case waits in the inbox, or a dream already took one
    that rests on the same newest run (its files are in subfolders)."""
    start = f"Promote eval case {proposal['case']} to regression:"
    newest = proposal["files"][-1].removesuffix(".json")
    for path in inbox.rglob("*.md") if inbox.exists() else []:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.startswith(start) and (path.parent == inbox or newest in line):
                return True
    return False


def command(proposal: dict) -> list[str]:
    evidence = [f"backend/evals/cases/{proposal['case']}.json:1",
                *(f"backend/evals/results/{f}:1" for f in proposal["files"])]
    return ["node", str(ROOT / "scripts" / "agent-team" / "inbox.mjs"), "add", "--agent", "backend",
            "--type", "promotion", "--confidence", "high", "--evidence", ", ".join(evidence),
            "--text", note_text(proposal)]


def main(argv: list[str], run_command=subprocess.run) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.promote", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="print the notes and write nothing")
    args = parser.parse_args(argv)
    cases = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(CASES_DIR.glob("*.json"))]
    runs = full_runs(results_file.RESULTS_DIR, {c["id"] for c in cases})
    print("last full runs: " + (", ".join(p.name for p, _ in runs[-IN_A_ROW:]) or "none"))
    proposals = ready(runs, {c["id"] for c in cases if c["suite"] == "capability"})
    failed = False
    for p in proposals:
        if already_noted(p, inbox_dir()):
            print(f"already in the inbox: {p['case']}")
        elif args.dry_run:
            print(f"would note: {note_text(p)}")
        else:
            done = run_command(command(p), cwd=ROOT, capture_output=True, text=True, encoding="utf-8")
            failed |= done.returncode != 0
            print(f"noted: {p['case']}" if done.returncode == 0
                  else f"error: inbox.mjs refused the note for {p['case']}: {(done.stderr or done.stdout).strip()}")
    if not proposals:
        print("no capability case is ready")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
