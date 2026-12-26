"""The texts that the app draws in its own way: the limit under an answer (run_check.line)
and the lines of a plan change card. The real functions make them here, and
frontend/tests/server-texts.test.tsx reads the same file, so a new wording on one side
fails on the other. Offline."""

import json
from datetime import date, timedelta
from pathlib import Path

from conftest import FakeStore
from test_plan_changes import build, propose, session
from test_run_check import OLD_EXAM, SATURDAY, with_runs

import plans
import run_check

FILE = Path(__file__).parent / "fixtures" / "server_texts.json"


def limit(reply: str) -> dict:
    return {"reply": reply, "line": run_check.line(reply, with_runs(OLD_EXAM), SATURDAY)}


def proposals() -> dict[str, dict]:
    """The lines and warnings of one proposal for each kind of change, on a plan that starts today."""
    out = {}
    for name in ("move", "move_week", "slot", "remove", "add", "edit", "rename", "lighter", "shift", "after_a_break"):
        store = FakeStore()
        plan = build(store)
        monday = date.fromisoformat(plan["start_date"])
        tue, thu, sat = session(plan, "Easy run"), session(plan, "Tempo run"), session(plan, "Long run")
        next_tue, last_tue = session(plan, "Easy run", 2), session(plan, "Easy run", 3)
        if name == "after_a_break":  # the last run was 10 days before the plan
            store.rows[:] = [r for r in store.rows if r["date"] <= (monday - timedelta(days=10)).isoformat()]
        day = lambda n: (monday + timedelta(days=n)).isoformat()  # noqa: E731
        skip = lambda s: {"type": "remove", "planned_id": s["id"]}  # noqa: E731
        found = propose(store, {
            "move": [{"type": "move", "planned_id": thu["id"], "date": day(4)}],
            "move_week": [skip(next_tue), {"type": "move", "planned_id": last_tue["id"], "date": day(13)}],
            "slot": [{"type": "move", "planned_id": tue["id"], "date": tue["date"], "slot": 1}],
            "remove": [skip(next_tue)],
            "add": [skip(next_tue), {"type": "add", "session": {"date": day(13), "sport": "climbing", "title": "Easy climbing",
                                                                "target": {"duration_min": 60, "effort": 4}}}],
            "edit": [{"type": "edit", "planned_id": tue["id"], "target": {**tue["target"], "duration_min": 30, "distance_km": 5}}],
            "rename": [{"type": "edit", "planned_id": sat["id"], "title": "Easy long run"}],
            "lighter": [{"type": "lighter", "week": 2, "sessions": [{"planned_id": next_tue["id"], "duration_min": 30, "distance_km": 5}]}],
            "shift": [{"type": "shift", "days": 7}],
            "after_a_break": [skip(tue), skip(thu)],
        }[name], today=monday)
        out[name] = {"changes": [{k: c[k] for k in ("type", "label", "description")} for c in found["changes"]],
                     "warnings": found["warnings"]}
    return out


def made() -> dict:
    return {
        "limits": {
            "day": limit("Run 20 km on Monday, easy."),
            "days": limit("Run 20 km on Monday, easy. Run 20 km on Thursday."),
            "weeks": limit("Run 20 km on Monday 28 December. Run 25 km on Monday 4 January."),
            "none": limit("Run 20 km on Sunday, easy."),
            "week": limit("Add one easy run of about 6 km, on a day that suits you."),
        },
        "proposals": proposals(),
    }


def test_the_file_has_what_the_server_writes():
    assert json.loads(FILE.read_text(encoding="utf-8")) == made(), (
        "a text changed: update the file, and lib/app-limit.ts or lib/rule-words.ts in the frontend when it no longer fits")


def test_every_type_of_change_is_in_the_file():
    kinds = {c["type"] for p in made()["proposals"].values() for c in p["changes"]}
    assert kinds == set(plans.CHANGE_TYPES)
