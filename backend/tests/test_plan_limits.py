"""The load limits and a plan that is the user's own (session 10): what is over, what can't be checked, and the safer
version (plan_limits.py). Offline."""

import copy
import random
from datetime import date, timedelta

import pytest

import plan_limits
import plans
from random_plans import TODAY, random_log, random_plan

MONDAY = date(2026, 12, 28)


def week(*runs, start: date = MONDAY, weeks: int | None = None, **target) -> tuple[dict, list[dict]]:
    """A plan from (day, km) pairs; day 0 is its first Monday."""
    rows, seen = [], {}
    for n, km in runs:
        day = (start + timedelta(days=n)).isoformat()
        rows.append({"date": day, "slot": seen.setdefault(day, 0), "sport": "running", "title": "Run",
                     "target": {**({"distance_km": km} if km else {}), **target}})
        seen[day] += 1
    return {"start_date": start.isoformat(), "weeks": weeks or max(n for n, _ in runs) // 7 + 1}, rows


def in_minutes(*runs, **kw) -> tuple[dict, list[dict]]:
    plan, rows = week(*runs, **kw)
    return plan, [{**r, "target": {"duration_min": r["target"]["distance_km"]}} for r in rows]


def steady(km: float = 10, every: tuple = (0, 2, 4, 6), today: date = TODAY, days: int = 42) -> list[dict]:
    """The same runs on the same weekdays, up to today."""
    dates = [today - timedelta(days=n) for n in range(days)]
    return [{"id": n, "sport": "running", "date": d.isoformat(), "distance_km": km, "duration_min": round(km * 6), "effort": 4}
            for n, d in enumerate(dates) if d.weekday() in every]


def of(found: dict, kind: str) -> list[tuple]:
    return [(f["rule"], f["week"], f["date"], f["value"], f["limit"]) for f in found["findings"] if f["kind"] == kind]


def why(found: dict) -> list[tuple]:
    return [(f["week"], f["why"]) for f in found["findings"] if f["kind"] == "cannot_check"]


# --- U4: three answers -----------------------------------------------------------------------------

EVEN = [(7 * w + d, 10) for w in range(3) for d in (0, 2, 4, 6)]


@pytest.mark.parametrize("name, plan, log, over, cannot", [
    ("fine", week(*EVEN), steady(), False, []),
    ("over", week(*EVEN, (12, 14)), steady(), True, []),
    ("no km", week(*EVEN[:4], (8, 0), *EVEN[4:]), steady(), False, [(2, "no_km"), (2, "no_km"), (3, "week_before")]),
    ("empty log", week(*EVEN), [], False, [(1, "no_history")]),
    ("empty log and a jump", week(*EVEN[:8], (14, 20), (16, 20)), [], True, [(1, "no_history")])])
def test_over_cannot_check_and_fine_are_three_answers(name, plan, log, over, cannot):
    found = plan_limits.judge(*plan, log, TODAY)
    assert (found["over"], why(found)) == (over, cannot), name
    assert found["offer_safer"] == over


def test_a_finding_has_the_numbers():
    found = plan_limits.judge(*week(*EVEN, (12, 14)), steady(), TODAY)
    [run, total] = [f for f in found["findings"] if f["kind"] == "over"][:2] if found["findings"][0]["date"] else found["findings"][1::-1]
    assert run == {"kind": "over", "rule": "L1a", "why": None, "week": 2, "date": "2027-01-09", "slot": 0, "value": 14, "limit": 11,
                   "base": 10, "percent": 40, "unit": "km", "estimated": False}
    assert (total["rule"], total["value"], total["limit"], total["base"], total["percent"]) == ("L1b", 54, 44, 40, 35)


def test_known_km_that_are_over_alone_are_over_also_with_an_unknown_run():
    assert plan_limits.judge(*week(*EVEN, (8, 0), (10, 10), (12, 10)), steady(), TODAY)["over"]


def test_the_run_after_a_break_in_the_plan_is_over_and_a_low_start_is_nothing():
    found = plan_limits.judge(*week((0, 10), (2, 10), (4, 10), (6, 10), (22, 9)), steady(), TODAY)
    assert of(found, "over") == [("break", 4, "2027-01-19", 9, 7.5)]
    assert plan_limits.judge(*week((1, 3), (3, 3)), steady(), TODAY)["findings"] == []


def test_a_plan_that_ends_within_the_limits_of_check_rules_agrees_with_it():
    """The runs that are over are the ones that check_rules finds, on plans with nothing unknown."""
    seen = 0
    for seed in range(300):
        rng = random.Random(seed)
        plan, rows = random_plan(rng, "user", no_km=0)
        log = [s for s in random_log(rng) if s["sport"] != "running" or s["distance_km"]]
        ours = plan_limits.judge(plan, rows, log, TODAY, gone=[])
        if why(ours):
            continue
        row = {**plan, "week_meta": ours["week_meta"]}
        theirs = plans.check_rules(row, [r for r in rows if r["date"] >= TODAY.isoformat()], log, TODAY)["findings"]
        assert [(f["date"], f["slot"]) for f in ours["findings"] if f["kind"] == "over" and f["date"]] == [
            (f["date"], f["slot"]) for f in theirs if f["rule"] in ("L1a", "break") and f["kind"] == "over"], seed
        seen += 1
    assert seen > 100


# --- Lighter weeks, from the numbers ------------------------------------------------------------------------

def kinds(found: dict) -> list[str]:
    return [w["kind"] for w in found["week_meta"]]


def test_the_kind_of_a_week_comes_from_its_km():
    plan, rows = week(*[(7 * w + d, km) for w, km in enumerate((10, 10, 8, 10)) for d in (0, 2, 4, 6)])
    plan["week_meta"] = [{"index": 2, "kind": "deload", "note": "Recovery"}]
    found = plan_limits.judge(plan, rows, steady(), TODAY)
    assert kinds(found) == ["build", "build", "deload", "build"] and not found["over"]
    assert found["week_meta"][1]["note"] == "Recovery"
    assert not of(found, "quiet")
    assert [f[:2] for f in of(plan_limits.judge(*week(*[(7 * w, 10) for w in range(5)]), steady(), TODAY), "quiet")] == [("L2", 5)]


def test_a_plan_without_running_has_nothing_to_find():
    plan, rows = week((0, 5), (7, 5), (14, 5), (21, 5))
    rows = [{**r, "sport": "climbing", "target": {"duration_min": 60}} for r in rows]
    found = plan_limits.judge(plan, rows, steady(), TODAY)
    assert found["findings"] == [] and found["race"] is None


# --- The race -------------------------------------------------------------------------------------------------

RACE = [(7 * w + d, km) for w, km in enumerate((10, 11, 6)) for d in (0, 2, 4)] + [(6, 10), (13, 11), (20, 21.1)]


def test_the_race_has_a_line_of_its_own():
    plan, rows = week(*RACE, (22, 6), (29, 10), (31, 10), weeks=5)
    race = MONDAY + timedelta(days=20)
    found = plan_limits.judge(plan, rows, steady(), TODAY, race=race)
    assert not found["over"] and [f[:4] for f in of(found, "race")] == [("L1a", 3, race.isoformat(), 21.1)]
    assert kinds(found)[2] == "taper"
    assert plan_limits.judge(plan, rows, steady(), TODAY)["over"]  # the same run, when nobody says that it is the race
    assert plan_limits.safer(plan, rows, steady(), TODAY, race=race)["changes"] == []


def test_the_race_does_not_hide_a_jump_in_the_training_of_its_week():
    plan, rows = week(*EVEN, *[(7 + d, 10) for d in (8, 10, 12)], (20, 21.1))
    found = plan_limits.judge(plan, rows, steady(), TODAY, race=MONDAY + timedelta(days=20))
    assert ("L1b", 3) in [f[:2] for f in of(found, "over")]


@pytest.mark.parametrize("longest, race_km, far", [(13, 21.1, True), (16, 21.1, False), (14, 21.1, True), (14.1, 21.1, False)])
def test_the_longest_run_before_the_race(longest, race_km, far):
    log = steady(12)
    plan, rows = week((0, 12), (6, longest), (20, race_km), (26, 30))
    race = MONDAY + timedelta(days=20)
    found = plan_limits.judge(plan, rows, log, TODAY, race=race)["race"]
    assert found == {"date": race.isoformat(), "km": race_km, "longest_before": longest, "unit": "km", "far_short": far}
    lower = plan_limits.safer(plan, rows, log, TODAY, race=race)
    assert lower["race"]["longest_before"] == min(longest, 13.2) and lower["race"]["far_short"] == (min(longest, 13.2) < race_km * 2 / 3)
    assert plan_limits.judge(plan, rows, log, TODAY)["race"] is None and plan_limits.safer(plan, rows, log, TODAY)["race"] is None


def test_r8_a_long_run_without_km_makes_far_short_unknown():
    race = MONDAY + timedelta(days=20)
    plan, rows = week((0, 8), (2, 8), (6, 1), (20, 21.1))
    rows[2]["target"] = {"duration_min": 120}
    assert plan_limits.judge(plan, rows, steady(8), TODAY, race=race)["race"]["far_short"] is None
    assert plan_limits.safer(plan, rows, steady(8), TODAY, race=race)["race"]["far_short"] is None
    rows[0]["target"] = {"distance_km": 16}  # long enough, whatever the other one is
    assert plan_limits.judge(plan, rows, steady(15), TODAY, race=race)["race"]["far_short"] is False


def test_a_long_run_in_the_log_counts_before_the_race():
    log = [*steady(10), {"id": 99, "sport": "running", "date": "2026-12-20", "distance_km": 18, "duration_min": 110, "effort": 5}]
    plan, rows = week((0, 10), (6, 21.1))
    assert plan_limits.judge(plan, rows, log, TODAY, race="2027-01-03")["race"]["longest_before"] == 18


# --- U11: imported on any day ------------------------------------------------------------------------------------

@pytest.mark.parametrize("weekday", range(7))
@pytest.mark.parametrize("sizes", [(10, 10, 10, 10), (7, 9, 7, 17)])
@pytest.mark.parametrize("deload", [False, True])
def test_a_steady_plan_is_never_over_on_any_day_of_the_week(weekday, sizes, deload):
    monday = date(2026, 12, 21)
    today = monday + timedelta(days=weekday)
    days = dict(zip((0, 2, 4, 6), sizes))
    text = [(7 * w + d, km * (0.7 if deload and w % 4 == 3 else 1)) for w in range(8) for d, km in days.items()]
    log = [{"id": n, "sport": "running", "date": (today - timedelta(days=n)).isoformat(), "distance_km": days[(today - timedelta(days=n)).weekday()],
            "duration_min": 60, "effort": 4} for n in range(60) if (today - timedelta(days=n)).weekday() in days]
    gone = [monday + timedelta(days=n) for n in days if n < weekday]
    plan, rows = week(*[t for t in text if t[0] >= weekday], start=monday, weeks=8)
    for logged in (log, [s for s in log if s["date"] != today.isoformat()], []):
        for known in (gone, None):
            found = plan_limits.judge(plan, rows, logged, today, gone=known)
            assert not found["over"], (weekday, len(logged), found["findings"])
            assert plan_limits.safer(plan, rows, logged, today, gone=known)["changes"] == []
    complete = plan_limits.judge(plan, rows, log, today, gone=gone)
    assert why(complete) == []
    missed = plan_limits.judge(plan, rows, [s for s in log if s["date"] < monday.isoformat()], today, gone=gone)
    assert why(missed) == ([(1, "days_gone"), (2, "week_before")] if gone else [])


# --- U3: the safer version of anything --------------------------------------------------------------------------------

def amounts(rows: list[dict], estimates: dict) -> list[tuple]:
    return [(s["target"].get("distance_km") or 0, s["target"].get("duration_min") or 0, estimates.get(key, 0)) for key, s in plan_limits.placed(rows)]


def case(seed: int) -> tuple[tuple, dict]:
    """A random plan of the user's own with a random log. In km, in minutes, in minutes with a speed, or mixed."""
    rng = random.Random(seed)
    monday = plans.monday(TODAY)
    start = rng.choice([monday, monday + timedelta(days=7), monday + timedelta(days=14)])
    log = random_log(rng)
    ran = sum(s.get("distance_km") or 0 for s in log if s["date"] > (TODAY - timedelta(days=28)).isoformat()) / 4
    plan, rows = random_plan(rng, "user", start=start, km_a_week=max(ran, 10) if rng.random() < 0.4 else None)
    gone = [d for d in {date.fromisoformat(r["date"]) for r in rows if r["sport"] == "running"} if d < TODAY]
    rows = [r for r in rows if r["date"] >= TODAY.isoformat()]
    unit, estimates = rng.choice(["km", "km", "min", "estimated", "mixed"]), {}
    for key, r in plan_limits.placed(rows):
        km = r["target"].get("distance_km")
        if r["sport"] == "running" and km and (unit in ("min", "estimated") or (unit == "mixed" and rng.random() < 0.3)):
            r["target"] = {**{k: v for k, v in r["target"].items() if k != "distance_km"}, "duration_min": max(1, round(km * 6))}
            if unit != "min":
                estimates[key] = round(km * rng.uniform(0.9, 1), 1)
    runs = [r for r in rows if r["sport"] == "running"]
    race = rng.choice(runs)["date"] if runs and rng.random() < 0.4 else None
    if race and rng.random() < 0.7:
        race = runs[-1]["date"]
    hurts = rng.random() < 0.25
    return (plan, rows, log, TODAY), {"race": race, "gone": rng.choice([gone, gone, None]), "estimates": estimates,
                                      "strict": hurts, "pain": hurts, "pain_level": rng.choice([None, 1, 2, 3, 6]) if hurts else None}


def test_the_safer_version_of_random_plans(capsys):
    count = {"plans": 2000, "over": 0, "safer": 0, "none": 0, "within": 0, "race": 0, "hard": 0}
    for seed in range(count["plans"]):
        args, kw = case(seed)
        plan, rows, log, today = args
        kept = copy.deepcopy((plan, rows, kw["estimates"]))
        found, lower = plan_limits.judge(*args, **kw), plan_limits.safer(*args, **kw)
        assert (plan, rows, kw["estimates"]) == kept, seed
        count["over"] += found["over"]
        count["race"] += any(f["kind"] == "race" for f in found["findings"])
        count["hard"] += found["hard"]
        if not found["offer_safer"]:
            count["within"] += 1
            assert lower["changes"] == [] and lower["reason"] is None and lower["week_meta"] == found["week_meta"], seed
            continue
        if lower["reason"]:
            assert found["over"] and lower["reason"] in ("under 2 km", "under 12 minutes") and lower["week"] and not lower["changes"], seed
            count["none"] += 1
            continue
        assert lower["changes"], seed
        count["safer"] += found["over"]
        new = plan_limits.apply(rows, lower["changes"])
        after = plan_limits.judge(plan, new, log, today, **{**kw, "estimates": lower["estimates"]})
        left = [f for f in after["findings"] if f["kind"] in ("over", "hard")]
        assert left == [], (seed, left)
        assert after["week_meta"] == lower["week_meta"] and after["race"] == lower["race"], seed
        # An estimate is never a number of the plan, and a changed session is one that changed.
        assert all("distance_km" not in c for c in lower["changes"] if (c["date"], c["slot"]) in kw["estimates"]), seed
        changed = {(c["date"], c["slot"]) for c in lower["changes"]}
        hard = {(f["date"], f["slot"]) for f in found["findings"] if f["kind"] == "hard"}
        assert len(new) == len(rows)
        for (key, old), now in zip(plan_limits.placed(rows), new):
            assert (old != now) == (key in changed), (seed, key)
            assert [old[k] for k in ("date", "slot", "sport")] == [now[k] for k in ("date", "slot", "sport")]
            if key not in hard:
                same = {k: v for k, v in old["target"].items() if k not in ("distance_km", "duration_min")}
                assert old["title"] == now["title"] and same == {k: v for k, v in now["target"].items() if k not in ("distance_km", "duration_min")}
            if old["sport"] != "running":
                assert old["target"].get("duration_min") == now["target"].get("duration_min")
        for was, is_now in zip(amounts(rows, kw["estimates"]), amounts(new, lower["estimates"])):
            assert all(b <= a for a, b in zip(was, is_now)) and (was[0] == 0) == (is_now[0] == 0), seed
        if kw["pain"]:
            problems, _ = plans.quality_check(new, {**plan, "week_meta": lower["week_meta"]}, True, kw["pain_level"])
            assert problems == [], seed
    with capsys.disabled():
        print(f"\n[plan_limits] {count}")
    assert count["safer"] + count["none"] == count["over"] and count["safer"] > 500 and count["within"] > 200 and count["race"] > 100


def test_the_safer_version_goes_no_lower_than_it_must():
    log = steady()
    plan, rows = week(*EVEN[:4], *[(7 + d, 15) for d in (0, 2, 4, 6)], *[(14 + d, 15) for d in (0, 2, 4, 6)])
    lower = plan_limits.safer(plan, rows, log, TODAY)
    assert [c["distance_km"] for c in lower["changes"]] == [11, 11, 11, 11, 12.1, 12.1, 12.1, 12.1]


def test_a_lighter_week_stays_a_lighter_week():
    plan, rows = week(*[(7 * w + d, km) for w, km in enumerate((10, 15, 12, 15)) for d in (0, 2, 4, 6)])
    assert kinds(plan_limits.judge(plan, rows, steady(), TODAY)) == ["build", "build", "deload", "build"]
    lower = plan_limits.safer(plan, rows, steady(), TODAY)
    assert [w["kind"] for w in lower["week_meta"]] == ["build", "build", "deload", "build"]


def test_no_safer_version_when_a_run_would_be_under_2_km():
    log = steady(3, every=(6,))
    plan, rows = week(*[(d, 3) for d in range(7)])
    lower = plan_limits.safer(plan, rows, log, TODAY)
    assert (lower["changes"], lower["reason"], lower["week"]) == ([], "under 2 km", 1)


def test_minutes_follow_the_km_and_other_words_stay():
    plan, rows = week((0, 10), (2, 10), (4, 10), (6, 14), duration_min=84, workout="Easy, then 3 km fast")
    lower = plan_limits.safer(plan, rows, steady(), TODAY)
    [change] = lower["changes"]
    assert change == {"date": "2027-01-03", "slot": 0, "distance_km": 11, "duration_min": 66}
    assert plan_limits.apply(rows, lower["changes"])[3]["target"] == {
        "distance_km": 11, "duration_min": 66, "workout": "Easy, then 3 km fast"}


def test_a_session_without_a_slot_goes_by_its_place_in_the_day():
    plan, rows = week((0, 10), (0, 14), (2, 10))
    bare = [{k: v for k, v in r.items() if k != "slot"} for r in rows]
    lower = plan_limits.safer(plan, bare, steady(), TODAY)
    assert [(c["date"], c["slot"]) for c in lower["changes"]] == [("2026-12-28", 1)]
    assert [s["target"]["distance_km"] for s in plan_limits.apply(bare, lower["changes"])] == [10, 11, 10]


# --- U13: something hurts -------------------------------------------------------------------------------------------------

def hard_plan() -> tuple[dict, list[dict]]:
    plan, rows = week(*[(7 * w + d, 10) for w in range(3) for d in (0, 2, 4, 6)])
    for w in range(3):
        rows[4 * w + 1] |= {"title": "Intervals", "target": {"distance_km": 10, "duration_min": 55, "effort": 8, "session_type": "intervals",
                                                              "workout": "6 x 800 m, 90 s jog"}}
        rows.append({"date": (MONDAY + timedelta(days=7 * w + 1)).isoformat(), "slot": 0, "sport": "climbing", "title": "Limit boulders",
                     "target": {"duration_min": 90, "effort": 9}})
    return plan, rows


@pytest.mark.parametrize("pain, level, weeks", [(False, None, []), (True, 2, [1]), (True, None, [1]), (True, 3, [1, 2, 3])])
def test_hard_sessions_while_something_hurts(pain, level, weeks):
    plan, rows = hard_plan()
    kw = {"pain": pain, "pain_level": level, "strict": pain}
    found, lower = plan_limits.judge(plan, rows, steady(), TODAY, **kw), plan_limits.safer(plan, rows, steady(), TODAY, **kw)
    assert sorted({f["week"] for f in found["findings"] if f["kind"] == "hard"}) == weeks
    assert (found["over"], found["hard"], found["offer_safer"]) == (False, pain, pain)
    assert len(lower["changes"]) == 2 * len(weeks)
    new = plan_limits.apply(rows, lower["changes"])
    assert plans.quality_check(new, {**plan, "week_meta": lower["week_meta"]}, True, level)[0] == [] or not pain
    if pain:
        assert new[1]["title"] == "Easy run" and new[1]["target"] == {
            "distance_km": 10, "duration_min": 55, "effort": 4, "session_type": "easy",
            "workout": "Your plan had: Intervals, effort 8. 6 x 800 m, 90 s jog"}
        assert new[12]["title"] == "Limit boulders" and new[12]["target"]["effort"] == 6 and new[12]["target"]["duration_min"] == 90
        assert new[12]["target"]["workout"] == "Your plan had: Limit boulders, effort 9."
    assert [s for s in new if s["title"] == "Intervals"] == [rows[4 * w + 1] for w in range(3) if w + 1 not in weeks]


def test_a_long_text_still_fits_after_the_change():
    plan, rows = week((0, 10), session_type="tempo", workout="å" * 3000)
    rows[0]["target"]["effort"] = 8
    lower = plan_limits.safer(plan, rows, steady(), TODAY, pain=True, pain_level=5)
    assert "own version" in lower["changes"][0]["workout"] and len(lower["changes"][0]["workout"]) < 200


# --- U15: runs in minutes ----------------------------------------------------------------------------------------------------

def test_an_estimate_is_used_and_never_stored():
    plan, rows = in_minutes((0, 60), (2, 60), (4, 60), (6, 90))
    estimates = {key: s["target"]["duration_min"] / 6 for key, s in plan_limits.placed(rows)}
    found = plan_limits.judge(plan, rows, steady(), TODAY, estimates=estimates)
    assert [(f["rule"], f["value"], f["limit"], f["unit"], f["estimated"]) for f in found["findings"] if f["kind"] == "over"] == [
        ("L1b", 45, 44, "km", True), ("L1a", 15, 11, "km", True)]
    lower = plan_limits.safer(plan, rows, steady(), TODAY, estimates=estimates)
    assert lower["changes"] == [{"date": "2027-01-03", "slot": 0, "duration_min": 66}] and lower["estimates"][("2027-01-03", 0)] == 11
    assert plan_limits.apply(rows, lower["changes"])[3]["target"] == {"duration_min": 66}
    mixed = plan_limits.judge(*week((0, 10), (2, 10), (4, 10), (6, 14)), steady(), TODAY)
    assert not any(f["estimated"] for f in mixed["findings"])


def test_minutes_without_a_speed_are_compared_as_minutes():
    plan, rows = in_minutes(*[(7 * w + d, m) for w, m in enumerate((25, 37.5)) for d in (0, 2, 4, 6)])
    for r in rows[4:]:
        r["target"]["duration_min"] = 38 if r["date"] < "2027-01-08" else 37
    for log in (steady(25 / 6), []):
        found = plan_limits.judge(plan, rows, log, TODAY)
        assert found["unit"] == "min" and ("L1b", 2, None, 150, 110) in of(found, "over")
        assert why(found) == ([] if log else [(1, "no_history")])
        lower = plan_limits.safer(plan, rows, log, TODAY)
        new = plan_limits.apply(rows, lower["changes"])
        assert sum(s["target"]["duration_min"] for s in new[4:]) in range(100, 111) and not any("distance_km" in c for c in lower["changes"])
        assert not plan_limits.judge(plan, new, log, TODAY)["over"]


def test_a_race_in_km_does_not_stop_a_plan_in_minutes():
    plan, rows = in_minutes((0, 60), (2, 60), (4, 60), (6, 60))
    rows[3]["target"] = {"distance_km": 21.1}
    found = plan_limits.judge(plan, rows, steady(), TODAY, race="2027-01-03")
    assert found["unit"] == "min" and why(found) == [] and found["race"] == {
        "date": "2027-01-03", "km": 21.1, "longest_before": 60, "unit": "min", "far_short": None}


def test_minutes_beside_km_cannot_be_compared():
    plan, rows = week(*EVEN)
    rows[2]["target"] = {"duration_min": 60}
    found = plan_limits.judge(plan, rows, steady(), TODAY)
    assert found["unit"] == "km" and why(found) == [(1, "no_km"), (1, "no_km"), (2, "week_before")]
