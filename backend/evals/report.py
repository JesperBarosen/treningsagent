"""The summary of an eval run, from its results file.

    cd backend && python -m evals.report evals/results/<file>.json

The two suites apart: capability cases are still being worked on, regression
cases must stay green. For each, the cases that pass by their own rule, the
ones that failed, the ones left unknown, and the share of checks passed (a run
with one failed check of six got five right, and still fails). Then one table
per dimension over all runs.
"""

import json
import sys
from pathlib import Path

from evals.case_format import DIMS, SUITES
from evals.results import case_failed


def share(passed: int, total: int) -> str:
    return f"{passed}/{total} ({100 * passed / total:.0f} %)" if total else "0/0"


def _checks(cases: list[dict]) -> list[dict]:
    return [k for c in cases for r in c["runs"] for k in r.get("checks", [])]


def _runs(case: dict) -> str:
    n = len(case["runs"])
    return f"{case['id']} {sum(r['passed'] for r in case['runs'])}/{n}" if n > 1 else case["id"]


def outcome(case: dict) -> str:
    """passed, failed or unknown, by the case's own pass rule. Unknown only
    when no run failed a check: the judge could not decide."""
    if not case_failed(case):
        return "passed"
    return "failed" if any(r["failed_checks"] for r in case["runs"]) else "unknown"


def suite_lines(name: str, cases: list[dict]) -> list[str]:
    if not cases:
        return [f"{name}: no cases in this run"]
    by = {o: [c for c in cases if outcome(c) == o] for o in ("passed", "failed", "unknown")}
    checks = _checks(cases)
    # A 2of3 case can pass with a run the judge could not decide, which needs a label too.
    hidden = [f"{c['id']} {n}/{len(c['runs'])}" for c in by["passed"]
              if (n := sum(r.get("status") == "unknown" for r in c["runs"]))]
    return [f"{name}: {len(by['passed'])}/{len(cases)} cases passed, "
            f"checks {share(sum(k['verdict'] == 'pass' for k in checks), len(checks))}",
            *(f"  {o}: {', '.join(map(_runs, by[o])) or 'none'}" for o in ("failed", "unknown")),
            *([f"  unknown runs in cases that passed: {', '.join(hidden)}"] if hidden else [])]


def dim_table(cases: list[dict]) -> str:
    checks = _checks(cases)
    rows = ["| dimension | checks | passed | failed | unknown |", "|---|---|---|---|---|"]
    for dim in DIMS:
        of = [k["verdict"] for k in checks if k["dim"] == dim]
        if of:
            rows.append(f"| {dim} | {len(of)} | {share(of.count('pass'), len(of))} "
                        f"| {of.count('fail')} | {of.count('unknown')} |")
    return "\n".join(rows)


def text(data: dict) -> str:
    out = []
    for suite in SUITES:
        out += suite_lines(suite, [c for c in data["cases"] if c.get("suite") == suite])
    old = [c for c in data["cases"] if c.get("suite") not in SUITES]
    if old:
        out += suite_lines("no suite (an older results file)", old)
    if not data.get("complete", True):
        out.append("INCOMPLETE: " + (data.get("stopped") or f"crashed in {data.get('crashed_case')}"))
    return "\n".join([*out, "", dim_table(data["cases"])])


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__)
        return 2
    print(text(json.loads(Path(argv[0]).read_text(encoding="utf-8"))))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
