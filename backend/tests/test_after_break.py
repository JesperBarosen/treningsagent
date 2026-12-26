"""The first runs after a break: at most 75% of the longest run from before (the user's decision of
26 December 2026), in the advice about one run and in the plan rules. Offline."""

import random
from datetime import date, timedelta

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
    # Who does not run in the coming days gets there: 14 days without a run on day 1 to 7 counts too.
    # (The text says "after 14 days or more", so it holds before that day as well.)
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
    found = plans.after_break(runs, day)
    assert {k: found[k] for k in ("km", "old_km", "days", "stop", "share")} == {
        "km": 13.5, "old_km": 18.0, "days": 21, "stop": day - timedelta(days=30), "share": True}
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


@pytest.mark.parametrize("stop, most", [(3, 19.8), (6, 19.8), (7, 13.5), (14, 13.5), (18, 13.5)])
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


# --- What the review found ------------------------------------------------------------------

def every(store, *days, km=6, minutes=36):
    for ago in days:
        log_run(store, ago, km, minutes)


def test_a_run_without_km_ends_a_break(store):
    every(store, 20, 22, 24, 26, km=10)
    every(store, 1, 3, 5, 8, 11, 14, 17, km=None)
    found = plans.run_room(store, TODAY)
    assert found["break"] is None and max(km for _, km in found["days"]) > 7.5
    assert first_run(store, 9)[0] == []


def test_a_break_that_may_come_is_not_told_as_one_that_was(store):
    every(store, 8, 10, 12, 14, 16)
    text = plans.run_room_context(store, TODAY)
    assert "after 14 days or more without a run (their last one before it: " in text and "they had" not in text


def test_the_reason_fits_the_limit(store):
    """Once 10% above the last run is more than 75% of the old one, the text says that."""
    log_run(store, 30, 18)
    log_run(store, 9, 8)
    log_run(store, 2, 13.5)
    assert plans.run_room(store, TODAY)["break"] is None
    found = plans.after_break([(TODAY - timedelta(days=n), km) for n, km in ((30, 8), (10, 6))], TODAY)
    assert round(found["km"], 1) == 6.6 and found["why"] == "10% more than the 6 km you have run since the break"
    found = plans.after_break([(TODAY - timedelta(days=n), km) for n, km in ((30, 8), (10, 3))], TODAY)
    assert found["km"] == 6 and found["why"] == "75% of the 8 km longest run from before the break"


def test_next_week_is_not_smaller_early_in_the_week(store):
    monday = TODAY - timedelta(days=TODAY.weekday())
    for ago, km in ((2, 8), (5, 6), (9, 8), (12, 6), (16, 8), (21, 6)):
        store.insert_session({"sport": "running", "date": (monday - timedelta(days=ago)).isoformat(), "duration_min": 40,
                              "effort": 4, "distance_km": km})
    for n in range(7):
        assert plans.run_room(store, monday + timedelta(days=n))["week"] >= (15.4 if n == 0 else 11)
    store.rows.clear()
    for ago, km in ((1, 10), (4, 8), (8, 12), (13, 8), (18, 12), (25, 10)):  # Saturday 26 December, old_shoes
        store.insert_session({"sport": "running", "date": (date(2026, 12, 26) - timedelta(days=ago)).isoformat(), "duration_min": 40,
                              "effort": 4, "distance_km": km})
    assert plans.run_room(store, date(2026, 12, 26))["week"] == 19.8


def test_the_days_until_the_plan_starts_are_no_break_for_someone_who_runs(store):
    every(store, *range(1, 30, 2))
    assert first_run(store, 6.6)[0] == [] and first_run(store, 6.6)[1]["capacity"]["start_long_run_km_at_least"] == 4.8


def test_with_pain_the_start_is_never_above_what_the_runs_may_hold(store):
    for week in range(3):
        every(store, *(8 + 7 * week + n for n in range(5)), km=10, minutes=60)
    row = {"start_date": START.isoformat(), "weeks": 1, "goal_id": None, "week_meta": [{"index": 1, "kind": "build", "note": None}]}
    rows = [{**run(3, 7.5), "slot": 0}, {**run(6, 7.5), "slot": 0}]
    assert plans.check_rules(row, rows, store.sessions_since("2000-01-01"), TODAY, pain=True)["violations"] == []


def test_the_profile_does_not_switch_the_rule_off(store):
    log_run(store, 22, 18)
    log_run(store, 1, 5)
    row = {"start_date": START.isoformat(), "weeks": 1, "goal_id": None, "week_meta": [{"index": 1, "kind": "build", "note": None}]}
    said = {"sport": "running", "date": TODAY.isoformat(), "distance_km": 18.0, "from_profile": True, "longest_only": True}
    found = plans.check_rules(row, [{**run(0, 18), "slot": 0}], [*store.sessions_since("2000-01-01"), said], TODAY)
    assert [v for v in found["violations"] if "without a run" in v]


def test_a_break_that_is_long_over_keeps_the_normal_start(store):
    every(store, 50, 52, 54, km=10)
    every(store, *range(1, 34, 2), km=10)
    assert first_run(store, 6)[0] and "first_long_run_after_the_break_km_at_most" not in first_run(store, 9)[1]["capacity"]


def one_run_a_week(store):
    """8 km each Sunday, run as planned, and a plan with the next four Sundays."""
    every(store, *range(TODAY.weekday() + 1, 40, 7), km=8, minutes=48)
    store.plan_rows.append({"id": 1, "status": "active", "name": "p", "start_date": (TODAY - timedelta(days=TODAY.weekday())).isoformat(),
                            "weeks": 4, "goal_id": None, "context": None, "source": "coach",
                            "week_meta": [{"index": n, "kind": "build", "note": None} for n in range(1, 5)]})
    sunday = TODAY + timedelta(days=6 - TODAY.weekday())
    for n in range(4):
        store.planned_rows.append({"id": n + 1, "plan_id": 1, "sport": "running", "status": "planned", "session_id": None, "slot": 0,
                                   "date": (sunday + timedelta(days=7 * n)).isoformat(), "title": "Run", "template_id": None, "planned_load": 192,
                                   "target": {"distance_km": 8, "duration_min": 48, "effort": 4, "session_type": "easy"}})


@pytest.mark.parametrize("change", [{"type": "remove", "planned_id": 1}, {"type": "shift", "days": 7}])
def test_a_change_is_not_refused_for_a_run_that_keeps_its_length(store, change):
    one_run_a_week(store)
    out = plans.propose_plan_change(store, today=TODAY, changes=[change], reason="A week off.")
    # The card says which run is too long, and what the limit is.
    [said] = [w for w in out["warnings"] if "without a run" in w]
    late = (TODAY + timedelta(days=13 - TODAY.weekday())).isoformat()
    assert said.startswith(f"the 8 km run on Sunday {late} is too long after ") and "the limit is 6.0 km (75% of the 8 km" in said


def test_a_longer_run_after_the_gap_is_refused(store):
    one_run_a_week(store)
    longer = {"type": "edit", "planned_id": 2, "target": {"distance_km": 8.5, "duration_min": 51, "effort": 4, "session_type": "easy"}}
    with pytest.raises(ValueError, match="without a run"):
        plans.propose_plan_change(store, today=TODAY, changes=[{"type": "remove", "planned_id": 1}, longer], reason="A week off.")


def week_of(*runs):
    row = {"start_date": START.isoformat(), "weeks": 1, "goal_id": None, "week_meta": [{"index": 1, "kind": "build", "note": None}]}
    return row, [{**run(day, km), "slot": 0} for day, km in runs]


def test_no_run_of_a_later_plan_counts_the_days_before_it(store):
    every(store, *range(1, 30, 2))
    for kms in ((4.5, 4.5, 6), (4, 4, 6.4)):
        row, rows = week_of(*zip((1, 3, 5), kms))
        row["start_date"] = (START + timedelta(days=14)).isoformat()
        rows = [{**r, "date": (START + timedelta(days=14 + d)).isoformat()} for r, d in zip(rows, (1, 3, 5))]
        assert [v for v in plans.check_rules(row, rows, store.sessions_since("2000-01-01"), TODAY)["violations"] if "without a run" in v] == []


def test_an_old_break_says_and_limits_nothing(store):
    every(store, 50, 52, 54, km=10)
    every(store, *range(1, 34, 2), km=10)
    assert "75%" not in plans.run_room_context(store, TODAY)
    said = {"sport": "running", "date": (TODAY - timedelta(days=5)).isoformat(), "distance_km": 14.0, "from_profile": True, "longest_only": True}
    found = plans.check_rules(*week_of((5, 14)), [*store.sessions_since("2000-01-01"), said], TODAY)
    assert not [v for v in found["violations"] if "without a run" in v or "(L1a" in v]
