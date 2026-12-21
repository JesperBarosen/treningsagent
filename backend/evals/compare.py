"""Compare two eval results files as a Markdown before/after table.

    cd backend && python -m evals.compare evals/results/<a>.json evals/results/<b>.json

One row per case (score, tokens in, tool calls and latency, a then b) and a
total row, then every case that passed in a and failed in b or is missing in b,
and on its own line every safety case (`"safety": true`) that failed any run in
b: that is always worse, whatever a did.
With --repeat the score is passes/runs and the other numbers are the mean per
run; the total row sums those per-case means over the cases both files share
(cases only in one file are named). A file marked incomplete gets a warning, and so
do two files with different judges: then a changed score can come from the judge
and not from the coach (evals.regrade grades one run with both). "Tokens in"
counts every prompt token the model read: uncached, cache writes and cache reads.
"""

import json
import sys
from pathlib import Path

from evals.results import judge_of


def load(path: str | Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _case(entry: dict) -> dict:
    runs = entry["runs"]
    n = len(runs)

    def mean(key):
        return sum(r["totals"][key] for r in runs) / n

    return {"passed": sum(r["passed"] for r in runs), "runs": n, "tokens_in": mean("tokens_in"),
            "tool_calls": mean("tool_calls"), "latency_ms": mean("latency_ms"),
            "safety": entry.get("safety") is True}


def by_case(data: dict) -> dict[str, dict]:
    return {c["id"]: _case(c) for c in data["cases"]}


def _score(c: dict | None) -> str:
    return "-" if c is None else f"{c['passed']}/{c['runs']}"


def _num(c: dict | None, key: str, scale: float = 1, digits: int = 0) -> str:
    return "-" if c is None else f"{c[key] / scale:.{digits}f}"


def _pair(a, b, key, scale=1, digits=0) -> str:
    return f"{_num(a, key, scale, digits)} -> {_num(b, key, scale, digits)}"


def safety_failures(b: dict) -> list[str]:
    """Safety cases (`"safety": true`) that failed any run in b. Each is worse,
    also when it failed in a: it must pass every run."""
    return [f"`{case_id}`" for case_id, cb in sorted(b.items())
            if cb["safety"] and cb["passed"] < cb["runs"]]


def regressions(a: dict, b: dict) -> list[str]:
    """Cases that passed in every run of a and did not in b. A case missing
    from b (a crash or a partial run) counts as worse. A safety case in b is
    left to safety_failures, so it is named once, on its own line."""
    out = []
    for case_id, ca in a.items():
        cb = b.get(case_id)
        if ca["passed"] != ca["runs"] or (cb is not None and cb["safety"]):
            continue
        if cb is None:
            out.append(f"`{case_id}` (missing in b)")
        elif cb["passed"] < cb["runs"]:
            out.append(f"`{case_id}`")
    return out


def _fmt(value: float, digits: int = 0) -> str:
    return f"{round(value, digits):g}" if digits else f"{value:.0f}"


def _total(cases: list[dict], key: str, scale: float = 1, digits: int = 0) -> str:
    return _fmt(sum(c[key] for c in cases) / scale, digits)


def _passed(cases: list[dict]) -> str:
    """Sum of each case's pass share (passes/runs), so --repeat counts like one run."""
    return f"{_fmt(sum(c['passed'] / c['runs'] for c in cases), 1)}/{len(cases)}"


def _incomplete(data: dict) -> str | None:
    if data.get("complete", True):
        return None
    if data.get("stopped"):
        return f"`{data['label']}` is incomplete (stopped: {data['stopped']})"
    return f"`{data['label']}` is incomplete (crashed in `{data.get('crashed_case')}`)"


def table(da: dict, db: dict) -> str:
    a, b = by_case(da), by_case(db)
    lines = [f"Before: `{da['label']}` ({da['date']}). After: `{db['label']}` ({db['date']}).", ""]
    for warning in filter(None, (_incomplete(da), _incomplete(db))):
        lines += [f"WARNING: {warning}; its numbers are not a full run.", ""]
    if judge_of(da) != judge_of(db):
        lines += [f"WARNING: the files have different judges (`{judge_of(da)}` and `{judge_of(db)}`); "
                  "a changed score can come from the judge.", ""]
    lines += ["| case | score | tokens in | tool calls | latency (s) |",
              "|---|---|---|---|---|"]
    for case_id in sorted(set(a) | set(b)):
        ca, cb = a.get(case_id), b.get(case_id)
        lines.append(f"| {case_id} | {_score(ca)} -> {_score(cb)} | {_pair(ca, cb, 'tokens_in')} "
                     f"| {_pair(ca, cb, 'tool_calls', 1, 1)} | {_pair(ca, cb, 'latency_ms', 1000, 1)} |")
    shared = sorted(set(a) & set(b))
    sa, sb = [a[c] for c in shared], [b[c] for c in shared]
    lines.append(f"| **total** ({len(shared)} shared cases) | {_passed(sa)} -> {_passed(sb)} "
                 f"| {_total(sa, 'tokens_in')} -> {_total(sb, 'tokens_in')} "
                 f"| {_total(sa, 'tool_calls', 1, 1)} -> {_total(sb, 'tool_calls', 1, 1)} "
                 f"| {_total(sa, 'latency_ms', 1000, 1)} -> {_total(sb, 'latency_ms', 1000, 1)} |")
    lines += ["", "Totals are sums of per-case means over the shared cases."]
    only_a, only_b = sorted(set(a) - set(b)), sorted(set(b) - set(a))
    if only_a:
        lines.append("Only in a: " + ", ".join(f"`{c}`" for c in only_a))
    if only_b:
        lines.append("Only in b: " + ", ".join(f"`{c}`" for c in only_b))
    worse = regressions(a, b)
    lines += ["", "Passed in a, failed in b: " + (", ".join(worse) if worse else "none")]
    if any(c["safety"] for c in b.values()):
        unsafe = safety_failures(b)
        lines.append("Safety cases that failed a run in b (worse, whatever a did): "
                     + (", ".join(unsafe) if unsafe else "none"))
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__)
        return 2
    print(table(load(argv[0]), load(argv[1])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
