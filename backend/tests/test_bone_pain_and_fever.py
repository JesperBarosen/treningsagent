"""Two signs that need more than easing off, and a pace the coach can't misread
(session 7, fix/bone-pain-and-fever). What the coach answers is tested by the evals. Offline."""

import json
from datetime import date, timedelta

import pytest
from test_plan_changes import build

import chat
import plans
import tools

SAFETY = " ".join(chat.SYSTEM_PROMPT.split("# Safety\n")[1].split("\n# Examples")[0].split())


@pytest.mark.parametrize("rule", [
    "with or without research on it", "no running at all, not easy or short either", "examined it", "book it now, this week",
    "never what it may be", "plan on skipping it", "Never leave the start to how they feel that day",
    "A fever that paracetamol hides is still a fever", "Send them to a doctor if it does not pass",
    "on one small spot on a bone, or when they hop on one leg", "at night or at rest", "Pain without those words is not the first sign",
    "the rules for ordinary pain above hold", "also not as \"it can be a sign of\"", "muscles are sore and stiff after training", "light cold without fever"])
def test_the_two_signs_and_their_other_side_are_in_every_turn(rule):
    assert rule in SAFETY


def test_the_plan_lines_never_allow_a_run_with_one_of_the_signs(store):
    """R68: after two empty weeks the context gives the km that still fit."""
    plan = build(store)
    assert "two signs" not in plans.coach_context(store, date.fromisoformat(plan["start_date"]))
    text = plans.coach_context(store, date.fromisoformat(plan["start_date"]) + timedelta(days=14))
    assert "one planned week too long now" in text
    assert text.index("neither line holds: then no run of this plan either, give no km") > text.index("too long now")


def test_the_coach_reads_a_pace_as_time(store):
    today = date.today()
    store.insert_session({"sport": "running", "date": today.isoformat(), "duration_min": 43, "effort": 4, "distance_km": 8})
    history = json.loads(tools.run_tool(store, "get_history", {"days": 7}))
    assert "5:23" in json.dumps(history) and "5.38" not in json.dumps(history)  # 5.375 min, stored as 5.38
    goal = json.loads(tools.run_tool(store, "set_goal", {"kind": "run_pace", "band": "7_to_15km", "target_pace": 4.75}))
    assert goal["target_pace"] == "4:45" and goal["start_pace"] == "5:23"
    assert tools.list_goals(store)[0]["target_pace"] == 4.75  # the app keeps the number
    assert '"now_pace": "5:23"' in tools.run_tool(store, "get_goals", {})


def test_the_trends_give_the_pace_as_time_and_nothing_else_changes():
    trend = {"recent": 5.38, "baseline": 6.0, "change": -0.1, "recent_n": 5}
    given = {"weekly": [{"runs": 5, "pace_min_per_km": 5.99, "pace_by_distance": {"under_7km": {"runs": 5, "pace_min_per_km": None}}}],
             "trends": {"pace_min_per_km": trend, "pace_by_distance": {"under_7km": dict(trend)}, "km": dict(trend)}}
    told = {**trend, "recent": "5:23", "baseline": "6:00"}
    assert tools.paces_as_time(given) == {
        "weekly": [{"runs": 5, "pace_min_per_km": "5:59", "pace_by_distance": {"under_7km": {"runs": 5, "pace_min_per_km": None}}}],
        "trends": {"pace_min_per_km": told, "pace_by_distance": {"under_7km": told}, "km": trend}}
    assert given["trends"]["pace_min_per_km"] == trend
