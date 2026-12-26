"""Weeks the user did not run don't count as run (session 7, fix/missed-weeks): the next
week of a plan under way is judged against the log, and nothing changes without a tap."""

import copy
import random
from datetime import date, timedelta

import pytest

import plans
import training_profile as tp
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
    assert found["longest_run_km"] == 7.8 and found["allowed_run_km"] == 4.5  # 75% of the 6 km from before two weeks without a run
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
    for share, only in ((1, None), (0.75, None), (1, ("Tempo run", "Long run")), (1, ("Easy run", "Tempo run"))):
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
    assert now(store, plan)["allowed_km"] == 20.4  # 10% above the 18.5 km of week 1, the last full week


def test_the_long_run_missed_twice_in_a_row_no_longer_counts(store):
    plan = build(store)
    for row in store.planned_rows:
        week = plans.week_index(plan, row["date"])
        if row["title"] == "Long run" and week < 4:
            row["target"] = {**row["target"], "distance_km": {1: 14, 2: 16, 3: 17}[week]}
    plan = plans.get_plan(store, plan["id"], MONDAY)
    run_week(store, plan, 1, 1.6, ("Easy run", "Tempo run"))  # over 70% of the week, no long run
    assert now(store, plan, MONDAY + timedelta(days=7)) is None
    run_week(store, plan, 2, 1.6, ("Easy run", "Tempo run"))
    assert now(store, plan)["allowed_run_km"] == 11.4  # 10% above the longest run that was run, 10.4 km


def test_skipped_weeks_count_as_not_run_in_a_change_too(store):
    """R1 of the review."""
    plan = build(store)
    for s in plan["sessions"]:
        if s["week"] < 3:
            plans.skip_planned(store, s["id"])
    long3 = session(plan, "Long run", 3)
    assert now(store, plan)
    with pytest.raises(ValueError, match="L1b"):
        propose(store, [{"type": "edit", "planned_id": long3["id"], "target": {
            **long3["target"], "distance_km": 8, "duration_min": 49}}], today=WEEK3)


def test_after_four_empty_weeks_a_change_makes_no_week_longer(store):
    """R2 of the review: with nothing to build from there was no limit at all."""
    plan = build(store)
    store.rows = [r for r in store.rows if r["date"] < "2026-10-25"]
    long4 = session(plan, "Long run", 4)
    longer = {**long4["target"], "distance_km": 15, "duration_min": 95}
    with pytest.raises(ValueError, match="to build from"):
        propose(store, [{"type": "edit", "planned_id": long4["id"], "target": longer}], today=MONDAY + timedelta(days=21))


def test_a_shorter_week_that_was_run_is_what_the_next_one_builds_from(store):
    """R4 of the review."""
    plan = build(store)
    for row in store.planned_rows:
        if plans.week_index(plan, row["date"]) == 3:
            row["target"] = {**row["target"], "distance_km": 3}
    store.plan_rows[0]["week_meta"][3]["kind"] = "build"
    run_week(store, plans.get_plan(store, plan["id"], WEEK3), 3)
    found = now(store, plan, MONDAY + timedelta(days=21))
    assert found["week"] == 4 and found["km"] == 16 and found["allowed_km"] < 11


def test_a_shift_after_a_pause_and_a_shorter_later_run_are_accepted(store):
    """R5 of the review."""
    plan = build(store)
    store.pauses.append({"id": 1, "start_date": MONDAY.isoformat(), "planned_end": None, "ended_on": WEEK3.isoformat(),
                         "reason": "travel", "body_part": None, "pain": None, "note": None, "resume_choice": None})
    assert propose(store, [{"type": "shift", "days": 14}], today=WEEK3)["change_proposal"]
    long3 = session(plan, "Long run", 3)
    day = (date.fromisoformat(long3["date"]) + timedelta(days=1)).isoformat()
    assert propose(store, [{"type": "move", "planned_id": long3["id"], "date": day},
                           {"type": "edit", "planned_id": long3["id"], "target": {
                               **long3["target"], "distance_km": 7, "duration_min": 42}}], today=WEEK3)


def test_a_short_jog_in_a_break_hides_nothing(store):
    """R6 of the review."""
    plan = build(store)
    for w in store.plan_rows[0]["week_meta"][:2]:
        w.update(kind="deload", note="break")
    store.planned_rows = [p for p in store.planned_rows if p["date"] >= WEEK3.isoformat()]
    store.rows = [r for r in store.rows if r["date"] < "2026-11-10"]
    log_run(store, MONDAY, 1)
    log_run(store, MONDAY + timedelta(days=8), 1)
    assert now(store, plan)["allowed_km"] < 12


def test_an_old_pause_is_not_the_reason(store):
    """R8 of the review."""
    plan = build(store)
    store.pauses.append({"id": 1, "start_date": MONDAY.isoformat(), "planned_end": None,
                         "ended_on": (MONDAY + timedelta(days=7)).isoformat(), "reason": "travel", "body_part": None,
                         "pain": None, "note": None, "resume_choice": None})
    assert "After your break" not in now(store, plan)["text"]


def test_a_run_without_distance_in_a_low_week_is_known(store):
    """R9 of the review."""
    plan = build(store)
    store.rows = []
    easy = session(plan, "Easy run", 2)
    plans.link_planned(store, easy["id"], log_run(store, date.fromisoformat(easy["date"]), None))
    assert "up to" in now(store, plan)["text"]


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


def test_an_old_problem_hides_no_longer_run(store):
    """R10 of the second review: the messages of finished runs cancelled a new one."""
    plan = build(store)
    easy, tempo = session(plan, "Easy run", 3), session(plan, "Tempo run", 3)
    with pytest.raises(ValueError, match="L1a"):
        propose(store, [{"type": "edit", "planned_id": easy["id"], "target": {**easy["target"], "distance_km": 7.1}},
                        {"type": "edit", "planned_id": tempo["id"], "target": {**tempo["target"], "distance_km": 6.4}}],
                today=WEEK3)


def test_the_check_goes_on_until_the_user_is_back_on_the_plan(store):
    """R11 of the second review."""
    plan = build(store)
    row = store.plan_rows[0]
    row["weeks"], row["week_meta"] = 7, [{"index": i, "kind": "build", "note": None} for i in range(1, 8)]
    store.planned_rows = [p for p in store.planned_rows if plans.week_index(row, p["date"]) < 3]
    for week, km in ((3, 10), (4, 11), (5, 12), (6, 13), (7, 24)):
        for n in range(2):
            day = MONDAY + timedelta(days=7 * (week - 1) + 1 + 2 * n)
            store.planned_rows.append({**store.planned_rows[0], "id": 100 * week + n, "date": day.isoformat(),
                                       "target": {"distance_km": km / 2, "duration_min": 40, "effort": 4, "session_type": "easy"}})
            if week < 7:
                log_run(store, day, km / 2)
    found = now(store, plan, MONDAY + timedelta(days=42))
    assert (found["km"], found["allowed_km"], found["after_pause"]) == (24, 14.3, False)


def test_an_injury_break_keeps_the_increase_at_ten_percent(store):
    """R12 of the second review."""
    plan = build(store)
    store.plan_rows[0]["load_choice"] = {"choice": "faster", "max_pct": 25}
    store.plan_rows[0]["week_meta"][3]["kind"] = "build"
    for p in store.planned_rows:
        if plans.week_index(plan, p["date"]) == 3:
            p["target"] = {**p["target"], "distance_km": 3}
    run_week(store, plans.get_plan(store, plan["id"], WEEK3), 3)
    today = MONDAY + timedelta(days=21)
    assert now(store, plan, today)["allowed_km"] == 11.2  # 9 km was run, and the plan may grow 25%
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calf", "pain": 2}]}))
    assert now(store, plan, today)["allowed_km"] == 9.9


def test_skipping_the_rest_of_a_week_makes_no_room_in_it(store):
    """R13 of the second review."""
    plan = build(store)
    for s in plan["sessions"]:
        if s["week"] == 3:
            plans.skip_planned(store, s["id"])
    add = [{"type": "add", "session": {"date": (WEEK3 + timedelta(days=d)).isoformat(), "sport": "running", "title": "Easy run",
                                       "target": {"distance_km": 6.5, "duration_min": 40, "effort": 4, "session_type": "easy"}}}
           for d in (1, 3, 5)]
    with pytest.raises(ValueError, match="L1b"):
        propose(store, add, today=WEEK3)


def test_running_less_never_allows_more(store):
    """M3, on the app's own limits, with lighter and break weeks in every place."""
    rng = random.Random(7)
    top, seen = float("inf"), 0
    for _ in range(1500):
        store.__init__()
        build(store)
        row, planned = copy.deepcopy(store.plan_rows[0]), copy.deepcopy(store.planned_rows)
        for w in row["week_meta"]:
            w["kind"] = rng.choice(("build", "build", "deload"))
            w["note"] = "break" if w["kind"] == "deload" and rng.random() < 0.3 else None
        for p in planned:
            p["target"]["distance_km"] = round(rng.uniform(3, 12), 1)
            p["status"] = rng.choice(("planned", "planned", "planned", "skipped"))
        row["load_choice"] = rng.choice((None, {"choice": "faster", "max_pct": 25}))
        logged = [(MONDAY + timedelta(days=d), round(rng.uniform(1, 12), 1))
                  for d in sorted(rng.sample(range(0, 28), rng.randint(1, 14)))]
        less = [(d, round(km * rng.choice((0, 0.3, 0.6, 0.9, 1)), 1)) for d, km in logged]
        today = MONDAY + timedelta(days=rng.randint(7, 27))
        history = store.sessions_since(rng.choice(("2026-01-01", "2026-11-01", "2027-01-01")))

        def allowed(runs):
            rows = history + [{"id": 900 + i, "sport": "running", "date": d.isoformat(), "distance_km": km}
                              for i, (d, km) in enumerate(runs) if km]
            now = plans.limits_now(row, planned, rows, today) or {}
            return [top if now.get(k) is None else now[k] for k in ("allowed_km", "allowed_run_km")]
        a, b = allowed(less), allowed(logged)
        assert a[0] <= b[0] and a[1] <= b[1], (today, logged, less, row["week_meta"], planned)
        seen += a[0] < b[0]
    assert seen > 100


@pytest.mark.parametrize("weekday", range(7))
def test_the_case_seeds_say_what_they_should(weekday):
    today = date(2026, 12, 7) + timedelta(days=weekday)
    for name, expected in (("missed_two_weeks_third_shorter", True), ("ran_the_weeks_keeps_plan", False)):
        case = evals_run.load_cases([name], today=today)[0]
        store = evals_run.MemoryStore()
        evals_run.seed(store, case["seed"], today)
        assert ("too long now" in plans.coach_context(store, today)) is expected, (name, today)


def _hurt(store, how):
    if how == "injury in the profile":
        store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calf", "pain": 2}]}))
    else:
        store.pauses.append({"id": 1, "start_date": "2026-11-10", "planned_end": None, "ended_on": "2026-11-24",
                             "reason": how.split()[0], "body_part": None, "pain": None, "note": None,
                             "resume_choice": None})


@pytest.mark.parametrize("how", ["injury in the profile", "injury break", "illness break"])
def test_with_an_injury_or_illness_only_what_was_run_counts(store, how):
    """The user's decision: 50% and 70% never hold when something hurts or the user was ill."""
    for share, only in ((0.75, None), (1, ("Easy run", "Tempo run"))):
        store.__init__()
        plan = build(store)
        run_week(store, plan, 1, share)
        run_week(store, plan, 2, share, only)
        assert now(store, plan) is None
        _hurt(store, how)
        found = now(store, plan)
        assert found["km"] == 21.3 and found["allowed_km"] < 20
        assert found["text"] in plans.coach_context(store, WEEK3)


@pytest.mark.parametrize("ago, counts", [(14, True), (15, False)])
def test_an_illness_counts_for_14_days_and_an_injury_for_28(store, ago, counts):
    """The user's decision: a cold does not hold a healthy user back for four weeks."""
    plan = build(store)
    run_week(store, plan, 1)
    run_week(store, plan, 2, 0.75)
    _hurt(store, "illness break")
    store.pauses[0]["ended_on"] = (WEEK3 - timedelta(days=ago)).isoformat()
    assert bool(now(store, plan)) is counts
    store.pauses[0]["reason"] = "injury"
    assert now(store, plan)


def test_an_old_illness_break_and_a_travel_break_change_nothing(store):
    plan = build(store)
    run_week(store, plan, 1)
    run_week(store, plan, 2, 0.75)
    _hurt(store, "travel break")
    assert now(store, plan) is None
    store.pauses[0].update(reason="illness", start_date="2026-10-20", ended_on="2026-10-30")
    assert now(store, plan) is None


def test_weeks_that_were_run_in_full_stand_with_an_injury_too(store):
    plan = build(store)
    run_week(store, plan, 1)
    run_week(store, plan, 2)
    _hurt(store, "injury in the profile")
    assert now(store, plan) is None


def test_with_pain_in_the_chat_a_change_is_judged_by_what_was_run(store):
    plan = build(store)
    run_week(store, plan, 1, 0.75)
    run_week(store, plan, 2, 0.75)
    easy3 = session(plan, "Easy run", 3)
    longer = [{"type": "edit", "planned_id": easy3["id"], "target": {**easy3["target"], "distance_km": 6.7, "duration_min": 40}}]
    assert propose(store, longer, today=WEEK3)["change_proposal"]
    for said in ("my calf hurts", "I have a cold"):
        with pytest.raises(ValueError, match="L1[ab]"):
            propose(store, longer, today=WEEK3, injury_or_pain=said, pain_level=2)


def _run_without_distance(store, plan, weeks, minutes):
    for s in plan["sessions"]:
        if s["week"] in weeks:
            logged = log_run(store, date.fromisoformat(s["date"]), None, duration_min=minutes)
            next(p for p in store.planned_rows if p["id"] == s["id"])["session_id"] = logged


def test_a_run_that_stopped_early_counts_by_its_minutes_when_something_hurts(store):
    """R33: without a distance it counted as the whole planned run."""
    plan = build(store)
    _run_without_distance(store, plan, (1, 2), 10)
    assert now(store, plan) is None
    _hurt(store, "injury in the profile")
    found = now(store, plan)
    assert found["allowed_km"] < 14 and found["allowed_run_km"] <= 6.6
    store.__init__()
    plan = build(store)
    _run_without_distance(store, plan, (1, 2), 90)  # longer than planned is no more km than planned
    _hurt(store, "injury in the profile")
    assert now(store, plan) is None


def test_the_coach_knows_what_fits_if_something_hurts(store):
    """R36: pain said only in the chat."""
    plan = build(store)
    run_week(store, plan, 1, 0.75)
    run_week(store, plan, 2, 0.75)
    told = plans.coach_context(store, WEEK3)
    assert "too long now" not in told and "Only if something hurts or they are ill now: Week 3 has 21.3 km" in told
    _hurt(store, "injury in the profile")
    told = plans.coach_context(store, WEEK3)
    assert "too long now" in told and "Only if something hurts" not in told


def test_runs_already_missed_this_week_are_nothing_to_build_from_when_something_hurts(store):
    """R37: the current week counted as planned until its last run was done."""
    plan = build(store)
    run_week(store, plan, 1)
    friday = MONDAY + timedelta(days=11)
    easy3 = session(plan, "Easy run", 3)
    longer = [{"type": "edit", "planned_id": easy3["id"], "target": {**easy3["target"], "distance_km": 6.7, "duration_min": 40}}]
    assert propose(store, longer, today=friday)["change_proposal"]
    _hurt(store, "injury in the profile")
    with pytest.raises(ValueError, match="L1b"):
        propose(store, longer, today=friday)


def test_the_coach_gets_the_lower_limit_too_when_the_week_is_already_too_long(store):
    """R44: week 1 was run and the lighter week 2 was not."""
    plan = build(store)
    store.plan_rows[0]["week_meta"] = [{**w, "kind": "deload" if w["index"] in (2, 4) else "build"}
                                       for w in store.plan_rows[0]["week_meta"]]
    run_week(store, plan, 1)
    told = plans.coach_context(store, WEEK3)
    assert "up to 20.4 km" in told and "Only if something hurts or they are ill now: Week 3" in told
    _hurt(store, "injury in the profile")
    assert "Only if something hurts" not in plans.coach_context(store, WEEK3)


def test_todays_run_that_stopped_early_counts_as_what_it_was(store):
    """R51: 3 of the 6 planned km today, and the plan's 6 km still counted for the longest run."""
    plan = build(store)
    tempo = session(plan, "Tempo run", 2)
    today = date.fromisoformat(tempo["date"])
    store.rows.clear()  # only this run in the log
    logged = log_run(store, today, 3)
    next(p for p in store.planned_rows if p["id"] == tempo["id"])["session_id"] = logged
    really = plans.real_running(store.plan_rows[0], store.planned_rows, store.rows, today, hurting=True)
    after = {**session(plan, "Long run", 2), "date": (today + timedelta(days=2)).isoformat()}
    rows = [{**p, "session_id": logged} if p["id"] == tempo["id"] else p for p in store.planned_rows if p["id"] == tempo["id"]]
    found = plans.check_rules(store.plan_rows[0], [*rows, after], store.rows, today, really=really)
    assert any("longest run in the 30 days before it (3 km)" in v for v in found["violations"])


def test_a_missed_long_run_this_week_never_counts_when_something_hurts(store):
    """R48 and R49: enough other km in the week hid it."""
    plan = build(store)
    friday = MONDAY + timedelta(days=11)
    run_week(store, plan, 1)
    for day in (7, 8, 9, 10):
        log_run(store, MONDAY + timedelta(days=day), 5)
    row, planned = store.plan_rows[0], store.planned_rows
    tempo = session(plan, "Tempo run", 2)
    found = plans.real_running(row, planned, store.rows, friday, hurting=True)
    assert tempo["id"] in found["not_run"] and 2 not in found["bases"]
    assert plans.real_running(row, planned, store.rows, friday) is None


def test_a_missed_lighter_week_is_no_free_rest_when_something_hurts(store):
    plan = build(store)
    meta = [{**w, "kind": "deload" if w["index"] in (2, 4) else "build"} for w in store.plan_rows[0]["week_meta"]]
    store.plan_rows[0]["week_meta"] = meta
    run_week(store, plan, 1)
    assert now(store, plan)["allowed_km"] == 20.4
    _hurt(store, "injury in the profile")
    assert now(store, plan)["allowed_km"] < 18


def test_something_that_hurts_never_allows_more(store):
    """Random weeks: the limit with an injury is at most the one without, and at most 10% above
    the biggest week that was really run."""
    rng = random.Random(7)
    for _ in range(300):
        store.__init__()
        plan = build(store)
        for w in store.plan_rows[0]["week_meta"]:
            w["kind"] = rng.choice(("build", "build", "deload"))
        for week in (1, 2, 3):
            for s in plan["sessions"]:
                if s["week"] == week and rng.random() < 0.7:
                    log_run(store, date.fromisoformat(s["date"]), round(s["target"]["distance_km"] * rng.uniform(0.3, 1.2), 1))
        today = MONDAY + timedelta(days=7 * rng.choice((1, 2, 3)))
        row, planned = store.plan_rows[0], store.planned_rows
        logged = [r for r in store.rows if r["date"] < today.isoformat()]
        plain = plans.limits_now(row, planned, logged, today) or {}
        hurt = plans.limits_now(row, planned, logged, today, hurting=True) or {}
        real = [sum(r["distance_km"] for r in logged if 0 <= (date.fromisoformat(r["date"]) - MONDAY).days // 7 - w < 1)
                for w in range(-4, 4)]
        for key in ("allowed_km", "allowed_run_km"):
            if plain.get(key) is not None:
                assert hurt.get(key) is not None and hurt[key] <= plain[key] + 0.1
        if hurt.get("allowed_km") is not None:
            assert hurt["allowed_km"] <= max(real) * 1.1 + 0.1
