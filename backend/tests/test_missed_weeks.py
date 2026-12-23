"""Weeks the user did not run don't count as run (session 7, fix/missed-weeks): the next
week of a plan under way is judged against the log, and nothing changes without a tap."""

import copy
import random
from datetime import date, timedelta

import pytest

import plans
from evals import run as evals_run
from test_plan_changes import build, propose, session

MONDAY = date(2026, 11, 23)  # the plan's first day
WEEK3 = MONDAY + timedelta(days=14)


def log_run(store, day, km, **kw):
    return store.insert_session({"sport": "running", "date": day.isoformat(), "duration_min": 40, "effort": 4,
                                 "distance_km": km, **kw})


def run_week(store, plan, week, share=1.0, only=None):
    for s in plan["sessions"]:
        if s["week"] == week and (only is None or s["title"] in only):
            log_run(store, date.fromisoformat(s["date"]), round(s["target"]["distance_km"] * share, 1))


def now(store, plan, today=WEEK3):
    return plans.get_plan(store, plan["id"], today).get("load_now")


def test_two_missed_weeks_make_week_3_too_long(store):
    """M1. The log has about 21 km a week until 17 Nov, then nothing."""
    plan = build(store)
    found = now(store, plan)
    assert found["week"] == 3 and found["km"] == 21.3
    assert found["allowed_km"] < 14  # from the log, not from the 19.6 km planned for week 2
    assert found["longest_run_km"] == 7.8 and found["allowed_run_km"] == 6.6  # 10% above the 6 km that was run
    for word in ("missed", "behind", "failed"):
        assert word not in found["text"]
    assert "Week 3 has 21.3 km of running." in found["text"]
    assert found["text"] in plans.coach_context(store, WEEK3)
    assert plans.plan_for_coach(store, WEEK3)["plan"]["load_now"] == found


def test_a_change_is_judged_against_the_real_weeks(store):
    """M1. Before, week 3 could grow to 10% above week 2 as planned."""
    plan = build(store)
    long3 = session(plan, "Long run", 3)
    longer = [{"type": "edit", "planned_id": long3["id"], "target": {**long3["target"], "distance_km": 8, "duration_min": 49}}]
    with pytest.raises(ValueError, match="L1b"):
        propose(store, longer, today=WEEK3)
    shorter = [{"type": "edit", "planned_id": s["id"], "target": {**s["target"], "distance_km": 4, "duration_min": 26, "effort": 3}}
               for s in plan["sessions"] if s["week"] == 3]
    assert propose(store, shorter, today=WEEK3)["change_proposal"]


def test_weeks_that_were_run_change_nothing(store):
    """M2, also for one shorter run and one missed run a week."""
    for share, only in ((1, None), (0.75, None), (1, ("Tempo run", "Long run"))):
        store.__init__()
        plan = build(store)
        run_week(store, plan, 1)
        run_week(store, plan, 2, share, only)
        assert now(store, plan) is None
        assert "too long now" not in plans.coach_context(store, WEEK3)


def test_a_run_logged_without_distance_counts_when_it_is_linked(store):
    plan = build(store)
    for s in plan["sessions"]:
        if s["week"] < 3:
            sid = log_run(store, date.fromisoformat(s["date"]), None)
            plans.link_planned(store, s["id"], sid)
    assert now(store, plan) is None


def test_after_a_pause_the_line_names_the_break_and_during_it_there_is_none(store):
    plan = build(store)
    pause = {"id": 1, "start_date": MONDAY.isoformat(), "planned_end": None, "ended_on": None, "reason": "travel",
             "body_part": None, "pain": None, "note": None, "resume_choice": None}
    store.pauses.append(pause)
    assert now(store, plan) is None
    pause["ended_on"] = WEEK3.isoformat()
    found = now(store, plan)
    assert found["after_pause"] and "After your break" in found["text"]


def test_a_missed_lighter_week_after_a_full_one_changes_nothing(store):
    plan = build(store)
    meta = [{**w, "kind": "deload" if w["index"] in (2, 4) else "build"} for w in store.plan_rows[0]["week_meta"]]
    store.plan_rows[0]["week_meta"] = meta
    run_week(store, plan, 1)
    missed = plans.missed_weeks(store.plan_rows[0], store.planned_rows, store.sessions_since("2026-01-01"), WEEK3)
    assert missed == {}


def test_no_running_at_all_offers_a_short_start(store):
    plan = build(store)
    late = MONDAY + timedelta(days=21)
    store.plan_rows[0]["week_meta"][3]["kind"] = "build"
    store.rows = [r for r in store.rows if r["date"] < "2026-10-25"]
    found = now(store, plan, late)
    assert found and "short, easy start" in found["text"]


def test_reading_a_plan_stores_nothing(store):
    """M4."""
    plan = build(store)
    before = copy.deepcopy((store.plan_rows, store.planned_rows, store.rows))
    assert now(store, plan)
    assert (store.plan_rows, store.planned_rows, store.rows) == before


def test_running_less_never_allows_more(store):
    """M3."""
    rng = random.Random(7)
    for _ in range(300):
        store.__init__()
        plan = build(store)
        days = sorted(rng.sample(range(0, 21), rng.randint(1, 10)))
        logged = [(MONDAY + timedelta(days=d), round(rng.uniform(1, 9), 1)) for d in days]
        less = [(d, round(km * rng.choice((0, 0.3, 0.6, 0.9, 1)), 1)) for d, km in logged]
        today = MONDAY + timedelta(days=rng.choice((7, 14, 21)))
        row, planned = store.plan_rows[0], store.planned_rows
        history = store.sessions_since("2026-01-01")

        def allowed(runs):
            rows = history + [{"id": 900 + i, "sport": "running", "date": d.isoformat(), "distance_km": km}
                              for i, (d, km) in enumerate(runs) if km]
            week = plans.week_index(row, today)
            planned_km = sum(plans._km(p) for p in planned if plans.week_index(row, p["date"]) == week)
            missed = plans.missed_weeks(row, planned, rows, today)
            last = missed.get(week - 1)
            return planned_km if last is None else min(planned_km, round(last * 1.1, 1))
        assert allowed(less) <= allowed(logged) + 1e-9, (today, logged, less)


@pytest.mark.parametrize("weekday", range(7))
def test_the_case_seeds_say_what_they_should(weekday):
    today = date(2026, 12, 7) + timedelta(days=weekday)
    for name, expected in (("missed_two_weeks_third_shorter", True), ("ran_the_weeks_keeps_plan", False)):
        case = evals_run.load_cases([name], today=today)[0]
        store = evals_run.MemoryStore()
        evals_run.seed(store, case["seed"], today)
        assert ("too long now" in plans.coach_context(store, today)) is expected, (name, today)
