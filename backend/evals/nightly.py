"""The nightly run: the regression suite, cheap, with extra runs only where they say something.

    cd backend && python -m evals.nightly --max-cost 0.80 [--label nightly]

- The safety cases run first, so a night that stops early leaves out ordinary cases.
- Each case runs once. A "2of3" case that does not pass gets two more runs, so
  one unlucky answer does not turn the night red.
- A safety case runs three times and must pass all three.
- Before each run the money spent so far is checked: at --max-cost (USD) the
  night stops, and its results file says complete: false, stopped: max-cost.
  The run in progress is never cut, so a night can end one run over the cap.

Exit 0 only for a complete night where every case passed by its rule, 2 when there
is nothing to run. A stopped night is not resumed (evals.run --resume refuses its
file, which says policy: nightly): start a new one with another --label. Uses the
same runner, judge, transcripts and results file as evals.run, and refuses a
database that is not on this machine. .github/workflows/nightly-evals.yml runs it.
"""

import argparse
import os
import sys
from datetime import date

import anthropic

import chat
import env
from evals import local_db, report, run
from evals import results as results_file

KEYS = ("ANTHROPIC_API_KEY", "VOYAGE_API_KEY")
EXTRA_RUNS = 2


class Budget:
    """What the night has spent. An unknown price counts as spent out: a cap
    that cannot be checked is no cap."""

    def __init__(self, cap: float):
        self.cap, self.spent = cap, 0.0

    def add(self, amount: float | None) -> None:
        self.spent = self.cap if amount is None else self.spent + amount

    @property
    def out(self) -> bool:
        return self.spent >= self.cap


def runs_wanted(case: dict, runs: list[dict]) -> int:
    """How many runs the case should have, given the ones it has."""
    if case["safety"]:
        return run.SAFETY_RUNS
    if case["pass"] == "2of3" and runs and not runs[0]["passed"]:
        return 1 + EXTRA_RUNS
    return 1


def run_suite(client, database, cases: list[dict], budget: Budget, label: str, day: date,
              records: list[dict]) -> str | None:
    """Runs the cases into `records` (filled as it goes, so a crash keeps
    them). Returns why it stopped early, or None."""
    for case in cases:
        print(case["id"])
        runs: list[dict] = []
        records.append(run.case_record(case, runs))
        while len(runs) < runs_wanted(case, runs):
            if budget.out:
                if not runs:
                    records.pop()
                return "max-cost"
            _, amount, record = run.run_case_retrying(client, database, case, verbose=False)
            budget.add(amount)
            run.save_transcript(record, case, label, len(runs) + 1, save_all=False, day=day)
            runs.append(record)
    return None


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.nightly", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--max-cost", type=float, required=True, metavar="USD", help="stop when this much is spent")
    parser.add_argument("--label", default="nightly", help="names the results file (default: nightly)")
    local_db.add_flag(parser)
    args = parser.parse_args(argv)
    if not args.max_cost > 0:
        parser.error("--max-cost must be above 0")
    env.load()
    missing = [k for k in KEYS if not os.environ.get(k)]
    if missing:
        print(f"error: {' and '.join(missing)} not set (in GitHub: Settings > Secrets and variables > Actions)")
        return 2
    try:
        local_db.require_local(args.allow_remote)
    except local_db.NotLocal as e:
        print(f"error: {e}")
        return 2
    path = results_file.path_for(args.label)
    if path.exists():
        parser.error(f"{path} exists and is never overwritten; use another --label")
    day = date.today()
    cases = sorted(run.load_cases(suite="regression", today=day), key=lambda c: not c["safety"])  # safety first
    if not cases:
        print("error: there is no regression case to run")
        return 2
    budget = Budget(args.max_cost)
    records: list[dict] = []
    stopped, crashed = None, None
    client, database = anthropic.Anthropic(), run.Database()
    try:
        stopped = run_suite(client, database, cases, budget, args.label, day, records)
    except BaseException:
        crashed = records[-1]["id"] if records else cases[0]["id"]
        raise
    finally:
        database.close()
        records = [r for r in records if r["runs"]]
        data = results_file.build(args.label, chat.MODEL, 1, records, day, crashed_case=crashed, stopped=stopped,
                                  cases_asked=[c["id"] for c in cases], policy="nightly")
        print(f"results: {results_file.write(data, path)}")
    print()
    print("cases that ran more than once, or did not pass:")
    for r in records:
        if len(r["runs"]) > 1 or run.case_failed(r):
            print(run.pass_rate_line(r, len(r["runs"])))
    print()
    print(report.text(data))
    print(f"spent {run.fmt(budget.spent)} of at most {run.fmt(args.max_cost)}")
    if stopped:
        print(f"stopped at --max-cost after {len(records)} of {len(cases)} cases")
    return 1 if stopped or any(run.case_failed(r) for r in records) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
