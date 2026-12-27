"""A change in the user's own plan when its runs only have minutes (plan_limits.new_in_minutes): only a new run or week over
the limits refuses it. Offline, and without api.py."""

from datetime import date, timedelta

import pytest

import plans

TODAY = date(2026, 12, 23)  # a Wednesday
START = date(2026, 12, 28)


def saved(store, minutes: dict[int, int], start: date = START, weeks: int = 4) -> list[dict]:
    """An own plan with {day of the plan: minutes}, as it is stored."""
    rows = [{"date": (start + timedelta(days=d)).isoformat(), "slot": 0, "sport": "running", "title": "Easy run", "template_id": None,
             "target": {"duration_min": m}} for d, m in sorted(minutes.items())]
    store.insert_plan({"name": "Mine", "goal_id": None, "start_date": start.isoformat(), "weeks": weeks, "rationale": None, "source": "user",
                       "week_meta": [{"index": i + 1, "kind": "build", "note": None} for i in range(weeks)]}, rows)
    return sorted(store.planned_sessions(), key=lambda p: p["date"])


def propose(store, *changes) -> dict:
    return plans.propose_plan_change(store, today=TODAY, changes=list(changes), reason="You asked for it.")


def edit(session: dict, minutes: int) -> dict:
    return {"type": "edit", "planned_id": session["id"], "target": {"duration_min": minutes}}


def move(session: dict, day: int) -> dict:
    return {"type": "move", "planned_id": session["id"], "date": (START + timedelta(days=day)).isoformat()}


def a_jump_in_week_4() -> dict[int, int]:
    return {7 * w + d: m for w in range(4) for d, m in ((1, 40), (5, 120 if w == 3 else 60))}


def under_way(store, minutes: dict[int, int]) -> list[dict]:
    """A plan from 14 December with its first three runs done, and the same 40 and 60 minutes a week in the log before it."""
    start = date(2026, 12, 14)
    for ago in range(1, 29):
        day = start - timedelta(days=ago)
        if day.weekday() in (1, 5):
            store.insert_session({"sport": "running", "date": day.isoformat(), "duration_min": 40 if day.weekday() == 1 else 60, "effort": 4})
    sessions = saved(store, minutes, start=start)
    for s in sessions[:3]:
        done = store.insert_session({"sport": "running", "date": s["date"], "duration_min": s["target"]["duration_min"], "effort": 4})
        store.update_planned(s["id"], {"session_id": done})
    return sessions


@pytest.mark.parametrize("minutes", [110, 120, 130])
def test_a_jump_in_another_week_does_not_hide_a_new_one(store, minutes):
    sessions = saved(store, a_jump_in_week_4())
    with pytest.raises(ValueError, match=f"{minutes} min run .* at most 66 min"):
        propose(store, edit(sessions[5], minutes))


def test_a_run_over_the_limit_can_move_and_get_shorter(store):
    long = saved(store, a_jump_in_week_4())[7]
    assert propose(store, move(long, 27))
    assert propose(store, edit(long, 100))
    assert propose(store, move(long, 27), edit(long, 100))


def test_the_rest_of_a_week_over_the_limit_can_move_a_week_later(store):
    """The finished run stays, so the week that arrives has less than the old one, and another number."""
    under_way(store, {1: 40, 5: 60, 8: 40, 12: 120, 15: 40, 19: 60, 22: 40, 26: 60})
    assert propose(store, {"type": "shift", "days": 7})


def test_a_week_over_the_limit_can_lose_a_run_but_not_get_more(store):
    sessions = saved(store, {1: 50, 5: 50, 8: 50, 12: 50, 14: 20, 15: 60, 17: 50, 19: 20, 22: 40, 26: 30})
    short = next(s for s in sessions if s["date"] == (START + timedelta(days=19)).isoformat())
    assert propose(store, move(short, 24))
    with pytest.raises(ValueError, match="week 3 has 160 min"):
        propose(store, edit(short, 30))


def test_a_whole_plan_can_move_a_week_later(store):
    saved(store, a_jump_in_week_4())
    assert propose(store, {"type": "shift", "days": 7})


@pytest.mark.parametrize("days", [7, 10, 14])
def test_a_shift_with_a_gap_before_the_next_run_is_not_refused(store, days):
    under_way(store, {7 * w + d: m for w in range(4) for d, m in ((1, 40), (5, 60))})
    assert propose(store, {"type": "shift", "days": days})


def even(weeks: int = 4) -> dict[int, int]:
    return {7 * w + d: m for w in range(weeks) for d, m in ((0, 40), (2, 30), (3, 40), (6, 20))}


def test_a_lighter_week_does_not_make_the_next_one_too_long(store):
    sessions = saved(store, even())
    assert propose(store, {"type": "remove", "planned_id": sessions[3]["id"]}, move(sessions[6], 11))


def test_a_lighter_week_does_not_let_the_next_one_get_longer(store):
    sessions = saved(store, even())
    with pytest.raises(ValueError, match="week 2 has 140 min"):
        propose(store, {"type": "remove", "planned_id": sessions[3]["id"]}, edit(sessions[7], 30))
    with pytest.raises(ValueError, match="week 2 has 145 min"):
        propose(store, {"type": "remove", "planned_id": sessions[3]["id"]}, {"type": "add", "session": {
            "date": (START + timedelta(days=11)).isoformat(), "sport": "running", "title": "Easy run", "target": {"duration_min": 15}}})
