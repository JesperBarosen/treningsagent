"""The first runs after a break: at most 75% of the longest run from before (the user's decision of
26 December 2026), in the advice about one run and in the plan rules. Offline."""

import random
from datetime import timedelta

import pytest
from test_load_advice import check
from test_propose_program import START, TODAY, run

import plans


def log_run(store, ago, km, minutes=60):
    store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=ago)).isoformat(),
                          "duration_min": minutes, "effort": 4, "distance_km": km})


def steady(store, stop, long=18, other=7.4):
    """40 km a week with a long run of 18 km, and the last run `stop` days ago."""
    for week in range(4):
        for n, km in ((0, long), (2, other), (4, other), (6, other)):
            log_run(store, stop + 7 * week + n, km)


@pytest.mark.parametrize("stop, today_most", [(7, 19.8), (13, 19.8), (14, 13.5), (18, 13.5), (21, 13.5), (25, 13.5)])
def test_one_run_after_a_break(store, stop, today_most):
    steady(store, stop)
    found = plans.run_room(store, TODAY)
    assert found["days"][0][1] <= today_most
    assert (found["days"][0][1] > 13.5) is (stop < 14)
    # A break that is not over grows: 14 days without a run on day 1 to 7 counts too.
    assert all(km <= 13.5 for day, km in found["days"] if (day - TODAY).days + stop >= 14)
    text = plans.run_room_context(store, TODAY)
    assert ("75% of the 18 km from before" in text) is (stop + 6 >= 14) and ("not from research" in text) is (stop + 6 >= 14)


def test_a_runner_without_a_break_gets_the_same_numbers(store, monkeypatch):
    rng = random.Random(3)
    for _ in range(200):
        store.rows.clear()
        ago = rng.randint(0, 6)
        while ago < 58:
            log_run(store, ago, rng.randint(30, 150) / 10)
            ago += rng.randint(1, 7)
        now = plans.run_room(store, TODAY)
        with monkeypatch.context() as m:
            m.setattr(plans, "after_break", lambda *a: None)
            assert plans.run_room(store, TODAY) == now
        assert now["break"] is None


def test_the_runs_since_the_break_take_over():
    day = TODAY
    runs = [(day - timedelta(days=30), 18.0), (day - timedelta(days=9), 8.0)]
    assert plans.after_break(runs, day) == {"km": 13.5, "old_km": 18.0, "days": 21}
    assert plans.after_break([*runs, (day - timedelta(days=2), 13.5)], day)["km"] == pytest.approx(14.85)
    assert plans.after_break(runs, day - timedelta(days=9))["days"] == 21
    assert plans.after_break([], day) is None and plans.after_break(runs[1:], day) is None


def test_when_the_old_runs_leave_the_window_the_normal_rule_is_lower():
    rng = random.Random(5)
    for _ in range(300):
        old = [(TODAY - timedelta(days=rng.randint(46, 80)), rng.randint(20, 200) / 10) for _ in range(5)]
        new = [(TODAY - timedelta(days=rng.randint(1, 13)), rng.randint(20, 200) / 10) for _ in range(3)]
        assert plans.after_break(old + new, TODAY)["km"] >= max(km for _, km in new) * 1.1


def test_no_number_after_four_weeks_without_a_run(store):
    steady(store, 28)
    assert plans.run_room(store, TODAY) is None and plans.run_room_context(store, TODAY) == ""


# --- The plan rules -----------------------------------------------------------------------

def first_run(store, km, **kw):
    """The problems of a plan whose first run (on Saturday of week 1) is this long."""
    found = check(store, km, **kw)
    return [v for v in found["violations"] if "without a run" in v or "L1a" in v or "starts far below" in v], found


@pytest.mark.parametrize("stop, most", [(3, 19.8), (7, 13.5), (14, 13.5), (18, 13.5)])
def test_the_first_long_run_of_a_plan_after_a_break(store, stop, most):
    steady(store, stop)
    assert first_run(store, most)[0] == []
    said, found = first_run(store, most + 0.5)
    assert len(said) == 1 and ("75% of the 18 km" in said[0]) is (stop >= 7)  # the plan starts next week, so a run 7 days ago is 15 days old by then
    assert ("first_long_run_after_the_break_km_at_most" in found["capacity"]) is (stop >= 7)
    # The start may be as low as with pain, so there is always room between the floor and the limit.
    assert found["capacity"]["start_long_run_km_at_least"] == (10.8 if stop >= 7 else 14.4)


def test_the_later_runs_of_the_plan_grow_from_the_first(store):
    steady(store, 12)
    assert not [v for v in check(store, 13, 14, 15)["violations"] if "without a run" in v]
    assert [v for v in check(store, 13, 18)["violations"] if "without a run" in v]


def test_pain_after_a_break_never_raises_the_limit(store):
    steady(store, 18)
    assert first_run(store, 14, pain=True)[0] and first_run(store, 11, pain=True)[0] == []


def test_the_longest_run_of_the_profile_does_not_hide_the_break(store):
    steady(store, 18)
    row = {"start_date": START.isoformat(), "weeks": 1, "goal_id": None, "week_meta": [{"index": 1, "kind": "build", "note": None}]}
    said = {"sport": "running", "date": TODAY.isoformat(), "distance_km": 18.0, "from_profile": True, "longest_only": True}
    found = plans.check_rules(row, [{**run(5, 18), "slot": 0}], [*store.sessions_since("2000-01-01"), said], TODAY)
    assert [v for v in found["violations"] if "without a run" in v]
    said["distance_km"] = 20.0  # a longer run that they told about is their longest from before
    found = plans.check_rules(row, [{**run(5, 14.9), "slot": 0}], [*store.sessions_since("2000-01-01"), said], TODAY)
    assert not [v for v in found["violations"] if "without a run" in v]


def test_the_break_rule_is_an_app_default():
    rule = plans.RULES["after_break"]
    assert (rule["value"], rule["days"], rule["status"], rule["sources"]) == (0.75, 14, "app default", [])
