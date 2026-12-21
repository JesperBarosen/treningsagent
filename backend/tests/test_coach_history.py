"""The coach's get_history (tools.coach_history): a smaller shape, a day cap, a detail switch.
GET /sessions keeps the full shape the frontend reads."""

import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

import api
import tools
from conftest import FakeClient
from evals import run

TODAY = date(2026, 11, 16)
CLIMBS = [{"grade": "blue", "style": "boulder", "sent": True, "attempts": 1},
          {"grade": "red", "style": "boulder", "sent": False}]

# Every field a concise session may have. Anything else is a regression.
CONCISE_ALLOWED = {"id", "sport", "date", "duration_min", "effort", "notes", "distance_km",
                   "elevation_m", "climbing_style", "hardest_grade", "routes_count", "tags",
                   "template", "fields", "load", "pace_min_per_km", "climbs_sent", "hardest_sent_grade"}


def seeded(store, today: date = TODAY) -> None:
    day = lambda back: (today - timedelta(days=back)).isoformat()  # noqa: E731
    tools.log_session(store, "climbing", day(1), 90, 7, notes="gym day", tags=["tired"],
                      climbs=CLIMBS)
    tools.log_session(store, "running", day(0), 50, 6, distance_km=10.0, elevation_m=120)
    t = tools.add_starters(store, ["Fingerboard"])[0]
    tools.log_session(store, "other", day(2), 40, 7, template_id=t["id"],
                      values={"protocol": "max_hangs",
                              "hangs": [{"sets": 6, "reps": 10, "edge_mm": 20, "load": 10}]})


def test_concise_has_no_field_outside_the_allow_list(store):
    seeded(store)
    for row in store.rows:  # the database returns an empty tags list on every row
        row.setdefault("tags", [])
    sessions = tools.coach_history(store, 30, today=TODAY)
    assert [s["date"] for s in sessions] == ["2026-11-14", "2026-11-15", "2026-11-16"]
    for s in sessions:
        assert set(s) <= CONCISE_ALLOWED, set(s) - CONCISE_ALLOWED
        assert "id" in s  # link_planned_session needs it
    other, climbing, running = sessions
    assert other["template"] == "Fingerboard"
    assert other["fields"]  # the labelled values stay: "your hangs went from +6 to +10 kg"
    assert "custom_values" not in other and "template_id" not in other
    assert climbing["climbs_sent"] == 1 and climbing["hardest_sent_grade"] == "blue"
    assert climbing["notes"] == "gym day" and climbing["tags"] == ["tired"]
    assert running["pace_min_per_km"] == 5.0 and running["load"] == 300
    assert "tags" not in running  # an empty list says nothing


def test_concise_is_the_default_and_detailed_is_the_full_history(store):
    seeded(store)
    assert tools.coach_history(store, 30, today=TODAY) == tools.coach_history(
        store, 30, "concise", TODAY)
    detailed = tools.coach_history(store, 30, "detailed", TODAY)
    assert detailed == tools.get_history(store, 30, TODAY)
    other, climbing, _ = detailed
    assert [c["grade"] for c in climbing["climbs"]] == ["blue", "red"]
    assert other["custom_values"]["protocol"] == "max_hangs" and other["fields"]
    assert "template_id" in other


def test_days_over_90_are_refused_with_a_pointer_to_get_training_load(store):
    assert tools.coach_history(store, 90, today=TODAY) == []
    with pytest.raises(ValueError, match="get_training_load") as e:
        tools.coach_history(store, 91, today=TODAY)
    assert "90" in str(e.value)
    with pytest.raises(ValueError, match="get_training_load"):
        tools.run_tool(store, "get_history", {"days": 91})


def test_unknown_detail_is_refused(store):
    with pytest.raises(ValueError, match="detail"):
        tools.coach_history(store, 7, "everything", TODAY)


def test_the_tool_definition_matches_the_cap_and_the_detail_values():
    schema = next(t for t in tools.TOOLS if t["name"] == "get_history")
    props = schema["input_schema"]["properties"]
    assert props["days"]["maximum"] == tools.HISTORY_MAX_DAYS == 90
    assert props["detail"]["enum"] == ["concise", "detailed"]
    assert schema["input_schema"]["required"] == ["days"]
    # The longer-span tools are named in the cap's error, where the coach needs them, not here.
    assert "detailed" in schema["description"] and "at most 90" in schema["description"]


def test_run_tool_returns_compact_json_without_changing_other_tools(store):
    seeded(store)
    text = tools.run_tool(store, "get_history", {"days": 30})
    assert ", " not in text and '": ' not in text
    assert json.loads(text) == tools.coach_history(store, 30)
    assert ": " in tools.run_tool(store, "list_templates", {})  # other tools keep json.dumps' default


def test_get_sessions_keeps_the_full_shape_and_its_own_day_limit(store):
    today = date.today()
    seeded(store, today)
    tools.log_session(store, "running", (today - timedelta(days=200)).isoformat(), 30, 4)
    api.app.dependency_overrides[api.get_client] = lambda: FakeClient()
    api.app.dependency_overrides[api.get_store] = lambda: store
    try:
        http = TestClient(api.app)
        body = http.get("/sessions", params={"days": 366}).json()
    finally:
        api.app.dependency_overrides.clear()
    assert len(body) == 4  # past the coach's 90-day cap
    assert body[:3] == tools.get_history(store, 366)[:3]
    climbing = next(s for s in body if s["sport"] == "climbing")
    assert [c["grade"] for c in climbing["climbs"]] == ["blue", "red"]
    fingerboard = next(s for s in body if s.get("template"))
    assert {"template_id", "custom_values", "fields", "id"} <= set(fingerboard)


# The eval cases whose baseline run called get_history (results/2026-12-18-baseline.json),
# all with the 30-day window their seed fills.
BASELINE_CASES = ["plan_honest_about_time", "plan_keeps_the_goal", "plan_no_invented_science",
                  "plan_proposed_when_asked", "plan_respects_weekly_increase",
                  "plan_starts_near_current_form", "plan_uses_stated_recent_run",
                  "plan_uses_what_user_said"]


@pytest.mark.parametrize("case_id", BASELINE_CASES)
def test_the_coach_result_is_smaller_on_the_baseline_cases(case_id):
    today = date.today()
    case = run.load_case(run.CASES_DIR / f"{case_id}.json", today)
    store = run.MemoryStore()
    run.seed(store, case["seed"], today)
    for row in store.rows:  # the database returns an empty tags list on every row
        row.setdefault("tags", [])
    before = len(json.dumps(tools.get_history(store, 30)))
    after = len(tools.run_tool(store, "get_history", {"days": 30}))
    print(f"{case_id}: {before} -> {after} chars ({1 - after / before:.0%} smaller)")
    assert after <= before * 0.85  # the 30 % target needs load or pace dropped; see the PR notes
