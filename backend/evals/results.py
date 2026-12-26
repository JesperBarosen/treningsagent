"""The results file of an eval run: `evals/results/<date>-<label>.json`.

Branches 2 and 3 of the context work are measured against these files
(`python -m evals.compare a.json b.json`). A file holds numbers and check
verdicts only: answer text only where a judge reason quotes it, no user ids,
and no tool inputs except search_research's (its query and the sources it
returned, to trace a miss). A file is never overwritten.

    {"date", "label", "model", "judge", "repeat", "policy"?, "complete",
     "crashed_case", "cases_asked", "full", "finished_at", "stopped"?,
     "cases": [{"id", "suite", "pass", "safety"?, "runs": [run, ...]}],
     "totals": {...}}

`judge` is the version of the judge that graded the runs (judge.version()). A
file without the key is from before session 5: OLD_JUDGE, one call for the whole
checklist. evals.compare warns when two files have different judges, and
--resume refuses to put two judges in one file.

`policy` is "nightly" when evals.nightly decided how many runs each case gets.
`repeat` does not say that, so --resume refuses such a file. `repeat` is what the
run was asked for: a safety case has at least run.SAFETY_RUNS runs also when it is 1.

`full` is true when the run asked every case in evals/cases/ (evals.promote
counts only complete, full runs, in the order of `finished_at`). `stopped` says
why a run ended early without a crash ("max-cost", evals.nightly); such a file
is not complete.

`safety` is there, and true, only for a case marked `"safety": true`: it must
pass every run, and evals.compare lists any failed run of it as worse.

`complete` is false when a case crashed (`crashed_case` is its id); a file
without the key counts as complete. `cases_asked` lists the case ids the run
was asked for (null: all), so `evals.run --resume` runs the same set. A case file
from outside evals/cases/ is there by file name only: the repo is public, and a
path can name a person. --resume does not find it and stops. A resumed run is the one time a file is replaced, by one that holds every run
the old file held.

A run: passed, status (passed, failed, or unknown: no check failed but the judge
could not decide one), checks [{id, dim, verdict}], failed_checks and
unknown_checks [{id, dim, reason}], transcript_id when one was written, tool_calls in order
[{name, ms, result_chars, error}, plus input and sources for search_research], model_calls [{input_tokens, cache_write,
cache_read, output_tokens, latency_ms}], and its own totals.
"""

import json
import re
from datetime import date, datetime
from pathlib import Path

from evals import judge

RESULTS_DIR = Path(__file__).parent / "results"
OLD_JUDGE = "one-call"


def judge_of(data: dict) -> str:
    return data.get("judge") or OLD_JUDGE


def case_failed(record: dict) -> bool:
    """Whether the case misses its own pass rule: "all" (every safety case)
    needs every run, "2of3" at least two thirds of them."""
    passes, runs = sum(run["passed"] for run in record["runs"]), len(record["runs"])
    if record.get("safety") is True or record.get("pass") == "all":
        return passes < runs
    return passes * 3 < runs * 2


def model_call_record(call: dict) -> dict:
    """One model call's usage as stored in the file (the conversation id stays out)."""
    return {
        "input_tokens": call["input_tokens"],
        "cache_write": call.get("cache_creation_input_tokens") or 0,
        "cache_read": call.get("cache_read_input_tokens") or 0,
        "output_tokens": call["output_tokens"],
        "latency_ms": call["latency_ms"],
    }


def tool_call_records(blocks: list[dict], timings: list[dict], refused: set[str]) -> list[dict]:
    """The turn's tool calls in order. Time comes from `timings` (what the eval
    measured around tools.run_tool, in call order); a call the loop refused
    never reached run_tool and counts 0 ms. A timing is taken only when its
    name matches the block; otherwise ms is null (never a shifted number).
    Size and error come from the result."""
    results = {b["tool_use_id"]: b for b in blocks if b["type"] == "tool_result"}
    queue = list(timings)
    out = []
    for block in (b for b in blocks if b["type"] == "tool_use"):
        result = results.get(block["id"], {})
        content = result.get("content") or ""
        if block["name"] in refused:
            ms = 0
        elif queue and queue[0].get("name") == block["name"]:
            ms = queue.pop(0)["ms"]
        else:
            ms = None
        record = {"name": block["name"], "ms": ms,
                  "result_chars": len(content) if isinstance(content, str) else len(json.dumps(content)),
                  "error": bool(result.get("is_error"))}
        if block["name"] == "search_research":
            # The query and what came back, so a miss can be traced (the input
            # is the coach's own words about an eval question, never user data).
            record["input"] = block.get("input")
            record["sources"] = ([b.get("source") for b in content if b.get("type") == "search_result"]
                                 if isinstance(content, list) else [])
        out.append(record)
    return out


def run_status(checks: list) -> str:
    """One failed check fails the run; without one, an unknown check leaves it
    unknown, which does not pass either."""
    verdicts = {c.verdict for c in checks}
    return "failed" if "fail" in verdicts else "unknown" if "unknown" in verdicts else "passed"


def run_record(checks: list, tool_calls: list[dict], model_calls: list[dict],
               wall_ms: int, cost: float | None) -> dict:
    """One run of a case. `checks` are judge.Check objects (id, dim, reason, verdict)."""
    def reasons(verdict):
        return [{"id": c.id, "dim": c.dim, "reason": c.reason} for c in checks if c.verdict == verdict]

    status = run_status(checks)
    calls = [model_call_record(c) for c in model_calls]
    return {
        "passed": status == "passed",
        "status": status,
        "checks": [{"id": c.id, "dim": c.dim, "verdict": c.verdict} for c in checks],
        "failed_checks": reasons("fail"),
        "unknown_checks": reasons("unknown"),
        "tool_calls": tool_calls,
        "model_calls": calls,
        "totals": {
            "tokens_in": sum(c["input_tokens"] + c["cache_write"] + c["cache_read"] for c in calls),
            "input_tokens": sum(c["input_tokens"] for c in calls),
            "cache_write": sum(c["cache_write"] for c in calls),
            "cache_read": sum(c["cache_read"] for c in calls),
            "output_tokens": sum(c["output_tokens"] for c in calls),
            "model_calls": len(calls),
            "tool_calls": len(tool_calls),
            "model_ms": sum(c["latency_ms"] for c in calls),
            "tool_ms": sum(t["ms"] or 0 for t in tool_calls),
            "latency_ms": wall_ms,
            "cost": cost,
        },
    }


def build(label: str, model: str, repeat: int, cases: list[dict], today: date | None = None,
          crashed_case: str | None = None, cases_asked: list[str] | None = None,
          full: bool = False, stopped: str | None = None, policy: str | None = None,
          drafts: str | None = None) -> dict:
    """The whole file. `cases` is [{"id", "runs": [run_record, ...]}]. With
    `crashed_case` or `stopped` the file is marked incomplete. `drafts` names the
    batch of unreviewed papers in the library; such a run is never a full run,
    because promotion rests on what users get."""
    runs = [r for c in cases for r in c["runs"]]
    costs = [r["totals"]["cost"] for r in runs]
    totals = {"cases": len(cases), "runs": len(runs), "passed": sum(r["passed"] for r in runs),
              "cost": None if None in costs else sum(costs)}
    for key in ("tokens_in", "input_tokens", "cache_write", "cache_read", "output_tokens",
                "model_calls", "tool_calls", "model_ms", "tool_ms", "latency_ms"):
        totals[key] = sum(r["totals"][key] for r in runs)
    return {"date": (today or date.today()).isoformat(), "label": label, "model": model,
            "judge": judge.version(), "repeat": repeat, **({"policy": policy} if policy else {}),
            **({"drafts": drafts} if drafts else {}), "complete": crashed_case is None and stopped is None, "crashed_case": crashed_case,
            **({"stopped": stopped} if stopped else {}), "cases_asked": cases_asked, "full": full and not drafts,
            "finished_at": datetime.now().isoformat(timespec="seconds"), "cases": cases, "totals": totals}


def _clean(label: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", label).strip("-") or "run"


def path_for(label: str, today: date | None = None, directory: Path | None = None) -> Path:
    """`<dir>/<date>-<label>.json`, the label cleaned to letters, digits, dot, dash and underscore."""
    return (directory or RESULTS_DIR) / f"{(today or date.today()).isoformat()}-{_clean(label)}.json"


def find(label: str, today: date | None = None, directory: Path | None = None) -> Path | None:
    """The label's file from today, else its newest file, else None."""
    path = path_for(label, today, directory)
    if path.exists():
        return path
    found = sorted((directory or RESULTS_DIR).glob(f"????-??-??-{_clean(label)}.json"))
    return found[-1] if found else None


def write(data: dict, path: Path) -> Path:
    """Writes a new file; raises FileExistsError rather than replace one."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    return path


def replace(data: dict, path: Path) -> Path:
    """Replaces the file a resumed run started from (evals.run --resume). Only
    for that: `data` holds every run the old file held. Written next to it
    first, so a crash mid-write never loses the old file."""
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)
    return path
