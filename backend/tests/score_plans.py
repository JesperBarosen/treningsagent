"""How well a pasted plan is read (plan_reading.py), against answers written by hand. Calls Claude and costs money, so it is no test.

    python -m tests.score_plans [--runs 3] [--save DIR | --replay DIR] [--pages DIR] [--counts] FILE.txt ...

Beside each FILE.txt stands FILE.json: {"today", "start_date"?, "sessions": [{"date", "sport", "km", "min"}]} for every session from today on. A session is
right when its day, sport, distance and time are right. When the text gives no start, the score takes the one in the answer, as the user would. --save keeps
the answers of the model, --replay scores saved ones, --pages writes what the page gets, and --counts prints no line of the plan (for a private one)."""

import argparse
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import limits
import plan_import
import plan_reading


def sessions_of(page: dict, start: date) -> list[tuple[date | None, dict]]:
    return [(None if s["at"] is None else start + timedelta(days=s["at"]), s) for w in page["weeks"] for s in w["sessions"]]


def differs(want: dict, s: dict) -> list[str]:
    km = s["km"] if s["sport"] == "running" else None
    if s["kind"] == "race" and km is None:
        km = want.get("km")     # the text only names the race
    name, sports = s["name"], {s["sport"]}
    if re.search("hang|finger", name, re.I):
        sports |= {"climbing", "strength"}
    if re.search("core|kjerne|mage|plank", name, re.I):
        sports |= {"strength", "other"}
    out = [] if want["sport"] in sports else [f"sport {s['sport']}"]
    for what, got, right, slack in (("km", km, want.get("km"), 0.101), ("min", s["min"], want.get("min"), 0.5)):
        if (got is None) != (right is None) or got and abs(got - right) > slack:
            out.append(f"{what} {got} for {right}")
    return out


def compare(got: list, want: list[dict], today: date) -> tuple[int, list[tuple[str, str]]]:
    left = [g for g in got if (g[0] is None or g[0] >= today) and "done" not in g[1]["flags"]]
    right, wrong, missed = 0, [], []
    for w in want:
        same = next((g for g in left if g[0] and g[0].isoformat() == w["date"] and not differs(w, g[1])), None)
        if same:
            left.remove(same)
            right += 1
        else:
            missed.append(w)
    for w in missed:
        near = next((g for g in left if g[0] and g[0].isoformat() == w["date"]), None)
        if near:
            left.remove(near)
        wrong.append((w["date"], "; ".join(differs(w, near[1])) if near else "missing"))
    return right, wrong + [(str(g[0] or "no day"), "extra") for g in left]


def score(page: dict, answer: dict) -> tuple[int, int, list, str]:
    """Right, of how many, what is wrong, and what the user had to do about the start."""
    today, want, start = date.fromisoformat(answer["today"]), answer["sessions"], page["start"]["date"]
    given, note = answer.get("start_date"), ""
    if start is None:
        note = "asks for the start"
        choices = [plan_reading.monday(date.fromisoformat(given))] if given else [plan_reading.monday(today) + timedelta(weeks=k) for k in range(-26, 30)]
        start = max(choices, key=lambda s: compare(sessions_of(page, s), want, today)[0])
    elif given and (right := plan_reading.monday(date.fromisoformat(given))).isoformat() != start:
        note, start = f"start moved from {start}", right
    else:
        start = date.fromisoformat(start)
    right, wrong = compare(sessions_of(page, start), want, today)
    return right, len(want), wrong, note


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--runs", type=int, default=1)
    for name in ("--save", "--replay", "--pages"):
        ap.add_argument(name, type=Path)
    ap.add_argument("--counts", action="store_true")
    ap.add_argument("files", nargs="+", type=Path)
    args = ap.parse_args()
    client = None
    if not args.replay:
        import anthropic
        import env
        env.load()
        client = anthropic.Anthropic()

    def one(job: tuple[Path, int]):
        file, k = job
        answer = json.loads(file.with_suffix(".json").read_text(encoding="utf-8"))
        text = plan_import.usable(file.read_text(encoding="utf-8") + (f"\n{answer['said_after']}" if answer.get("said_after") else ""))
        today, calls, begun, name = date.fromisoformat(answer["today"]), [], time.perf_counter(), f"{file.stem}.{k}.json"
        if args.replay:
            raw = json.loads((args.replay / name).read_text(encoding="utf-8"))
        else:
            try:
                raw = plan_import.ask(client, text, today, begun, calls.append)
            except plan_import.NoReading as e:
                return file, k, None, answer, calls, time.perf_counter() - begun, str(e)
        page = plan_import.page(raw, text, today)
        for folder, what in ((args.save, raw), (args.pages, page)):
            if folder:
                folder.mkdir(parents=True, exist_ok=True)
                (folder / name).write_text(json.dumps(what, ensure_ascii=False), encoding="utf-8")
        return file, k, page, answer, calls, time.perf_counter() - begun, ""

    right = of = 0
    spent = 0.0
    with ThreadPoolExecutor(4) as pool:
        for file, k, page, answer, calls, seconds, failed in pool.map(one, [(f, k) for f in args.files for k in range(1, args.runs + 1)]):
            cost = sum(limits.cost(c) for c in calls)
            spent += cost
            if page is None:
                of += len(answer["sessions"])
                print(f"{file.stem}.{k}: FAILED {failed}", flush=True)
                continue
            r, n, wrong, note = score(page, answer)
            right, of = right + r, of + n
            print(f"{file.stem}.{k}: {r}/{n}", note, f"[{seconds:.0f} s, ${cost:.4f}]" if calls else "", (f"{len(wrong)} wrong" if args.counts else wrong[:12]) if wrong else "", flush=True)
    print(f"TOTAL {right}/{of} ${spent:.4f}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
