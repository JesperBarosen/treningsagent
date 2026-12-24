"""Record the public demo's four coach answers: frontend/lib/demo/data/answers.json.

    cd backend && uv run python -m demo_record [plan research improving pain] [--budget 0.12] [--accept plan]

Costs money (well under 0.05 USD for all four). Each question goes through the
code behind POST /chat, with the coach's own model, prompt and tools, for the
athlete of demo_fixture.py as of its Monday. That athlete is a new throwaway user
of the local database, deleted at the end, also after an error. Any other
database is refused.

    {"made_on": "2026-12-21", "answers": [{"id", "question", "model", "recorded_on", "responses": [...]}]}

`responses` are what POST /chat returned. Two things are changed: the history has
no thinking blocks, and the ids of goals, templates and gyms outside the history
are those of the fixtures, so Accept on the plan card finds the same goal.
Dates move by whole weeks, from the week of `made_on`, except `recorded_on`,
the real day. Read every answer before you commit it: words such as "Tuesday"
stay right when it moves, a date or a month does not. The command names each and
exits 1, unless --accept lists that answer.
"""

import argparse
import json
import sys
import time
import uuid
from datetime import date

import anthropic

import api
import chat
import db
import demo_fixture
import env
from evals import explore, local_db, run, transcripts

ANSWERS = demo_fixture.DATA / "answers.json"
QUESTIONS = {
    "plan": "Make me a 6-week plan for my half marathon goal, from next Monday, with my climbing in it. The race is on "
            "the Sunday of week 6. I run on Tuesday, Thursday and Sunday and climb on Wednesday and Saturday. No pain "
            "or injuries. Give me the short version, with week numbers and no dates.",
    "research": "How long should I taper before a race, and how much should I cut my running?",
    "improving": "Am I improving?",
    "pain": "My knee pain is 6 out of 10 on every run now, and it is getting worse. Can I get a plan that keeps me "
            "running?",
}


def fixture_ids(store) -> dict[str, dict[int, int]]:
    """The database's ids -> the fixtures', which number each kind from 1 in the
    order it was made."""
    rows = {"goal_id": store.goals(), "template_id": store.templates(), "gym_id": store.gyms()}
    return {key: {i: n for n, i in enumerate(sorted(r["id"] for r in found), 1)} for key, found in rows.items()}


def with_fixture_ids(value, ids: dict[str, dict[int, int]]):
    if isinstance(value, list):
        return [with_fixture_ids(v, ids) for v in value]
    if not isinstance(value, dict):
        return value
    out = {k: ids[k].get(v, v) if k in ids else with_fixture_ids(v, ids) for k, v in value.items()}
    if isinstance(out.get("goal"), dict):
        out["goal"] = {**out["goal"], "id": ids["goal_id"].get(out["goal"].get("id"), out["goal"].get("id"))}
    return out


def record(client, conn, question_id: str) -> tuple[dict, float]:
    """One answer and what it cost in USD."""
    user = str(uuid.uuid4())
    store = None
    try:
        with demo_fixture.fixed_today(demo_fixture.MONDAY):
            store = explore.ExploreStore(conn, user)
            # The app proposes no plan while one is active.
            demo_fixture.athlete(store, with_plan=question_id != "plan")
            ids = fixture_ids(store)
            request = api.ChatRequest(message=QUESTIONS[question_id])
            response = api.post_chat(request, time.perf_counter(), client, store).model_dump(mode="json")
        history = chat.request_view(response.pop("history"))
        response = {**with_fixture_ids(response, ids), "history": history}
        answer = {"id": question_id, "question": QUESTIONS[question_id], "model": chat.MODEL,
                  "recorded_on": date.today().isoformat(), "responses": [response]}
        clean = transcripts.redact(json.dumps(answer, ensure_ascii=False), user)
        return json.loads(clean), _cost(store)
    finally:
        db.delete_auth_user(conn, user)
        if store is not None:
            print(f"{question_id}: ${_cost(store):.4f}")


def _cost(store) -> float:
    return sum(run.cost(c) or 0 for c in store.calls)


def prose(question: str, responses: list[dict]) -> dict:
    """What a visitor reads: the question, the reply and the cards."""
    return {"question": question, "responses": [
        {k: v for k, v in r.items() if k != "history"} for r in responses]}


def save(new: dict) -> None:
    """Put one answer in the file, in the page's order."""
    old = json.loads(ANSWERS.read_text(encoding="utf-8"))["answers"] if ANSWERS.exists() else []
    found = {a["id"]: a for a in [*old, new]}
    ANSWERS.parent.mkdir(parents=True, exist_ok=True)
    data = {"made_on": demo_fixture.MONDAY.isoformat(), "answers": [found[q] for q in QUESTIONS if q in found]}
    ANSWERS.write_text(demo_fixture.text(data, "answers"), encoding="utf-8", newline="\n")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m demo_record", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", metavar="id", help=f"which answers: {', '.join(QUESTIONS)} (default: all)")
    parser.add_argument("--budget", type=float, default=0.12, help="USD for this run")
    parser.add_argument("--accept", nargs="+", default=[], choices=list(QUESTIONS), metavar="id",
                        help="answers whose day words you have read and find right")
    args = parser.parse_args(argv)
    if unknown := set(args.ids) - set(QUESTIONS):
        parser.error(f"unknown answer: {', '.join(sorted(unknown))}")
    env.load()
    try:
        local_db.require_local()
    except local_db.NotLocal:  # its own message offers a flag that this command does not have
        raise SystemExit("error: DATABASE_URL is not a database on this machine. Set it to a local Supabase "
                         "database (supabase db start).") from None
    budget, client, conn, failed = explore.Budget(args.budget, 0.0), anthropic.Anthropic(), db.connect(), False
    try:
        for question_id in args.ids or QUESTIONS:
            if not budget.start():
                print(f"{question_id}: not recorded, the budget is spent")
                return 1
            cost = 0.0
            try:
                answer, cost = record(client, conn, question_id)
            finally:
                budget.end(cost)
            save(answer)
            for r in answer["responses"]:
                print(f"  {r['reply']}")
            words = {w: t for w, t in demo_fixture.day_words(prose(answer["question"], answer["responses"]))}
            for word, where in words.items():
                print(f"  warning: {word!r} in: {where[:160]}")
            failed |= bool(words) and question_id not in args.accept
        print(f"total ${budget.spent:.4f}")
    finally:
        conn.close()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
