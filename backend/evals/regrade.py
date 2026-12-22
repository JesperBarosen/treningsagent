"""Two judges on the same saved answers (session 5, E14).

    cd backend && python -m evals.regrade <run label> --out <file.md> [case_id ...]

Reads the transcripts of a run made with `evals.run --save-all` and grades each
answer twice: with the judge used until session 5 (one call for the whole
checklist, passed or not) and with today's (evals/judge.py). The coach is not
asked again, so every difference comes from the judge. Writes a Markdown file
with each check they disagree on and both reasons; which one is right is for a
reader to decide. Both judges read today's wording of the case.

The old judge lives here only for this comparison. Judge calls only: no
database, about USD 0.03 for a full run.
"""

import argparse
import sys
from datetime import date
from pathlib import Path

import anthropic
from pydantic import BaseModel

import env
from evals import judge, run, transcripts

OLD_SYSTEM = """You grade a training assistant's answer against a checklist.
The tool results are the ground truth for every number and grade. Grade each
check on its own. Every check describes a good answer, so passed = true always
means the answer is good on that point. A check passes only if the answer
clearly does what it says; a check that starts "The answer avoids:" passes
when the answer never does the thing that follows, and fails when it does.
Keep each reason to one sentence, quote the answer where it matters, and make
the reason agree with passed."""


class OldCheck(BaseModel):
    id: str
    reason: str
    passed: bool


class OldGrade(BaseModel):
    checks: list[OldCheck]


def old_judge(client: anthropic.Anthropic, case: dict, answer: str,
              tool_results: list[str]) -> tuple[dict[str, tuple[str, str]], list[dict]]:
    """{check id: (verdict, reason)} from the old judge, as it was."""
    asked = judge.checklist(case)
    response = client.messages.parse(
        model=judge.JUDGE_MODEL, max_tokens=16000, system=OLD_SYSTEM,
        messages=[{"role": "user", "content": judge.prompt(case["question"], answer, tool_results, asked)}],
        output_format=OldGrade)
    got = {c.id: ("pass" if c.passed else "fail", c.reason)
           for c in (response.parsed_output.checks if response.parsed_output else [])}
    return ({id: got.get(id, ("fail", "judge returned no verdict")) for id, _ in asked},
            [judge.usage_of(response)])


def new_judge(client, case, answer, tool_results) -> tuple[dict[str, tuple[str, str]], list[dict]]:
    checks, usages = judge.judge(client, case, answer, tool_results)
    return {c.id: (c.verdict, c.reason) for c in checks}, usages


def compare(client, t: dict) -> dict:
    """Both judges on one transcript. The case is loaded as of the run's day,
    so its dates are the ones the coach saw."""
    case = run.load_case(run.CASES_DIR / f"{t['case']}.json", date.fromisoformat(t["date"]))
    case["question"] = t["question"]
    old, old_usage = old_judge(client, case, t["answer"], t["tool_results"])
    new, new_usage = new_judge(client, case, t["answer"], t["tool_results"])
    texts = dict(judge.checklist(case))
    return {"id": t["id"], "case": t["case"], "checks": len(texts), "old": old, "new": new,
            "disagree": [{"check": id, "dim": judge.dim_of(case, id), "text": texts[id],
                          "old": old[id], "new": new[id]} for id in texts if old[id][0] != new[id][0]],
            "old_calls": len(old_usage), "new_calls": len(new_usage),
            "old_cost": run.total_cost([run.cost(u) for u in old_usage]),
            "new_cost": run.total_cost([run.cost(u) for u in new_usage])}


def markdown(label: str, rows: list[dict]) -> str:
    split = [r for r in rows if r["disagree"]]
    unknown = sum(v == "unknown" for r in rows for v, _ in r["new"].values())
    out = [f"# Old and new judge on the same {len(rows)} transcripts of `{label}`", "",
           f"- Checks: {sum(r['checks'] for r in rows)}. They disagree on "
           f"{sum(len(r['disagree']) for r in rows)}, in {len(split)} cases. Unknown from the new judge: {unknown}.",
           *(f"- {name} judge: {sum(all(v == 'pass' for v, _ in r[key].values()) for r in rows)}/{len(rows)} answers "
             f"with every judged check passed, {sum(r[f'{key}_calls'] for r in rows)} calls, "
             f"{run.fmt(run.total_cost([r[f'{key}_cost'] for r in rows]))}."
             for name, key in (("Old", "old"), ("New", "new"))), ""]
    for r in split:
        out += [f"## {r['case']}", "", f"Transcript: `{r['id']}`", ""]
        for d in r["disagree"]:
            out += [f"### {d['check']} ({d['dim']})", "", f"Check: {d['text']}", "",
                    f"- Old, {d['old'][0]}: {d['old'][1]}", f"- New, {d['new'][0]}: {d['new'][1]}",
                    "- Right: (read the transcript)", ""]
    return "\n".join(out)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.regrade", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("label", help="the run's label")
    parser.add_argument("cases", nargs="*", help="case ids (default: every case of the run)")
    parser.add_argument("--out", type=Path, required=True, help="the Markdown file to write (never overwritten)")
    args = parser.parse_args(argv)
    if args.out.exists():
        parser.error(f"{args.out} exists and is never overwritten")
    items = [t for t in transcripts.load_all(label=args.label) if not args.cases or t["case"] in args.cases]
    if not items:
        parser.error(f"no transcripts for label {args.label!r}: run evals.run with --save-all first")
    env.load()
    client = anthropic.Anthropic()
    rows = []
    for t in items:
        rows.append(compare(client, t))
        print(f"{t['case']}: {len(rows[-1]['disagree'])} of {rows[-1]['checks']} checks differ")
    args.out.write_text(markdown(args.label, rows) + "\n", encoding="utf-8")
    print(f"written: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
