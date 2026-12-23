"""How runs the user stated count in the running baseline: a stated run that is
already logged counts once, and the profile's longest run adds no weekly km
(docs/training-plans.md section 5). Offline, on the in-memory store."""

import json
import random
import re
from datetime import date, datetime, timedelta, timezone

import pytest

import plans
import tools
import training_profile
from conftest import FakeStore
from test_propose_program import GOOD, START, TODAY, history, propose, run


def log(store, days_ago: int, km: float | None) -> None:
    store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=days_ago)).isoformat(),
                          "duration_min": 40, "effort": 4, "distance_km": km})


def profile_longest(store, km: float, days_ago: int) -> None:
    at = TODAY - timedelta(days=days_ago)
    store.now = datetime(at.year, at.month, at.day, tzinfo=timezone.utc)
    store.save_profile(training_profile.validate_changes({"longest_run_km": km}))


def baseline(store, recent_runs=None) -> dict:
    """The capacity, and the km L1b compares week 1 with (None: no weekly
    limit), read from the refusal of a week 1 that is far too long."""
    with pytest.raises(ValueError, match="breaks the load rules") as refused:
        propose(store, sessions=[run(1, 60), run(3, 60), run(5, 60)] + GOOD[3:], recent_runs=recent_runs)
    text = str(refused.value)
    limit = re.search(r"week 1 plans 180 km of running, more than 10% above ([\d.]+) km \(L1b", text)
    capacity = json.loads(text.split("Capacity: ")[1])
    return {**capacity, "week_1_base": float(limit[1]) if limit else None}


WEEKLY = ("running_last_7d_km", "running_weekly_avg_28d_km", "start_weekly_km_at_least",
          "max_weekly_running_by_end_km", "week_1_base")


def weekly(b: dict) -> dict:
    return {k: b[k] for k in WEEKLY}


# --- C1: logged runs sent again ---------------------------------------------------------

def test_logged_runs_sent_again_as_recent_runs_count_once(store):
    history(store)
    logged = baseline(store)
    assert (logged["running_last_7d_km"], logged["running_weekly_avg_28d_km"], logged["week_1_base"]) == (18, 21, 21)
    again = [{"km": 6, "days_ago": d} for d in range(1, 20, 2)]
    assert baseline(store, again) == logged
    # Nothing was added, so the card and the coach don't say that something was.
    out = propose(store, recent_runs=again)
    assert "baseline_from_user" not in out["context"]
    assert not any("runs the user stated" in n for n in out["notes"])


def test_logged_runs_sent_again_one_day_off_all_count_once(store):
    """A run every day, each stated a day early: the exact-day matches must not
    leave the last one over."""
    for days_ago in (1, 2, 3):
        log(store, days_ago, 5)
    logged = baseline(store)
    assert baseline(store, [{"km": 5, "days_ago": d} for d in (2, 3, 4)]) == logged


# --- C2: the profile's longest run ------------------------------------------------------

def test_the_profile_longest_run_adds_no_weekly_km(store):
    history(store)
    before = baseline(store)
    profile_longest(store, 8, days_ago=3)
    after = baseline(store)
    assert weekly(after) == weekly(before)
    assert (before["longest_run_30d_km"], after["longest_run_30d_km"]) == (6, 8)
    # 25 km fits 26 km (18 + the profile's 8), but not the 21 km they really run a week.
    sessions = [run(1, 8), run(3, 8.5), run(5, 8.5)] + GOOD[3:]
    with pytest.raises(ValueError, match=r"week 1 plans 25 km of running, more than 10% above 21 km \(L1b"):
        propose(store, sessions=sessions)


def test_the_baseline_names_only_what_adds_to_it(store):
    history(store)
    profile_longest(store, 8, days_ago=3)
    out = propose(store, recent_runs=[{"km": 6, "days_ago": 1}, {"km": 7, "days_ago": 2}])
    assert out["context"]["baseline_from_user"] == [
        "7 km 2 days ago (stated in chat)",
        "8 km longest recent run (from the profile, updated 2026-11-15; counts for the longest run only)"]
    [note] = [n for n in out["notes"] if "runs the user stated" in n]
    assert "7 km 2 days ago" in note and "longest run only" in note and "6 km" not in note
    # A later run at least as long: the profile's longest run changes nothing.
    out = propose(store, recent_runs=[{"km": 8, "days_ago": 2}])
    assert out["context"]["baseline_from_user"] == ["8 km 2 days ago (stated in chat)"]


# --- C3: near matches -------------------------------------------------------------------

@pytest.mark.parametrize("logged, stated, last_7", [
    ([(4, 10.0)], [(3, 10)], 10),                       # 1 day off
    ([(4, 10.0)], [(5, 10)], 10),
    ([(4, 9.6)], [(4, 10)], 9.6),                       # rounded km: the logged one counts
    ([(4, 3.5)], [(4, 4)], 3.5),                        # within 0.5 km, more than 10%
    ([(4, 20.0)], [(5, 22)], 20),                       # within 10%, more than 0.5 km
    ([(4, 8.0)], [(4, 8.8)], 8),                        # exactly 10%
    ([(4, 10.0)], [(2, 10)], 20),                       # 2 days off
    ([(4, 10.0)], [(4, 5)], 15),                        # clearly another distance
    ([(4, 3.5)], [(4, 4.1)], 7.6),
    ([(4, 10.0)], [(4, 10), (4, 10)], 20),              # two runs on one day, one logged
    ([(4, 10.0)], [(3, 10), (4, 10.5)], 20),            # the exact day first: the other run adds 10
    ([(4, 10.0)], [(4, 10.9), (4, 10)], 20.9),          # then the closest distance
    ([(4, None)], [(4, 10)], 10),                       # a logged run without a distance matches nothing
    ([(4, None), (4, 5.0)], [(4, 10)], 15),
])
def test_near_matches(store, logged, stated, last_7):
    for days_ago, km in logged:
        log(store, days_ago, km)
    out = baseline(store, [{"days_ago": d, "km": km} for d, km in stated])
    assert out["running_last_7d_km"] == out["week_1_base"] == last_7


def test_a_logged_climb_matches_no_stated_run(store):
    store.insert_session({"sport": "climbing", "date": (TODAY - timedelta(days=4)).isoformat(),
                          "duration_min": 60, "effort": 5, "distance_km": 10})
    log(store, 6, 5)
    assert baseline(store, [{"days_ago": 4, "km": 10}])["running_last_7d_km"] == 15


# --- C4: never without a weekly limit (guards: the same before and after) ---------------

@pytest.mark.parametrize("logged, updated, base", [
    ([], 3, 8),              # only the profile, updated in the last 7 days
    ([], 10, 2),             # only the profile, in the 4-week average
    ([(4, None)], 3, 8),     # a logged run without a distance gives no weekly km
    ([(29, 7.0)], 3, 8),     # a logged run before the 4 weeks gives none either
])
def test_the_profile_alone_still_gives_week_1_a_limit(store, logged, updated, base):
    for days_ago, km in logged:
        log(store, days_ago, km)
    profile_longest(store, 8, days_ago=updated)
    assert baseline(store)["week_1_base"] == base


def test_the_profile_alone_is_named_as_the_weekly_baseline_too(store):
    profile_longest(store, 8, days_ago=3)
    # 8.8 km at most in week 1, so three runs have no room for 80% of 8 km.
    weeks = [(1, 2.5), (3, 2.5), (5, 3.5), (8, 2.5), (10, 3), (12, 3.8), (15, 3), (17, 3), (19, 4.2)]
    lighter = [run(22, 2.5, 20, 3), run(24, 2.5, 20, 3), run(26, 3, 25, 3)]
    out = propose(store, sessions=[run(offset, km) for offset, km in weeks] + lighter)
    assert out["context"]["baseline_from_user"] == [
        "8 km longest recent run (from the profile, updated 2026-11-15)"]
    assert any("the profile's longest run is 8 km" in n and "no other run with a distance is known from the last 4 weeks" in n
               for n in out["notes"])
    # On the card: no "km you ran", because the weekly km come from the profile too.
    assert out["short_start"] == (
        "Week 1 has a long run of 3.5 km, and the longest recent run in your profile is 8 km. The week can hold at most "
        "8.8 km in all, and the other 2 runs need room too. No other run with a distance is known from the last 4 weeks. "
        "If you ran more than this, tell the coach.")


def test_a_match_logged_before_the_four_weeks_keeps_the_limit(store):
    """Logged 28 days ago, stated as 27: the logged run is outside the 4-week
    average, so dropping the stated one would leave week 1 with no limit."""
    log(store, 28, 8)
    assert baseline(store, [{"km": 8, "days_ago": 27}])["week_1_base"] == 2


def test_the_profile_adds_no_weekly_km_when_a_stated_run_gives_the_base(store):
    """The same match with a profile: the stated run gives the week its limit,
    so the profile's longest run, maybe the same run, adds nothing."""
    log(store, 28, 8)
    profile_longest(store, 8, days_ago=10)
    stated = [{"km": 8, "days_ago": 27}]
    assert baseline(store, stated)["week_1_base"] == 2
    _, said = plans.stated_runs(stated, store.get_profile(), TODAY, store.sessions_since("2026-10-01"))
    assert said == ["8 km 27 days ago (stated in chat)",
                    "8 km longest recent run (from the profile, updated 2026-11-08; counts for the longest run only)"]


# --- A long run in the profile that the week has no room for ----------------------------
# The weekly limit (L1b) stays; the long run's start floor gives way.

def short_history(store, longest: float = 15) -> None:
    """10 km in the last 7 days, so at most 11 km in week 1; 80% of 15 km is 12 km."""
    for days_ago in (2, 4, 9, 11):
        log(store, days_ago, 5)
    profile_longest(store, longest, days_ago=3)


def short_plan(*week1) -> list[dict]:
    later = [run(8, 3), run(10, 3.5), run(12, 5.5), run(15, 3.5), run(17, 3.5), run(19, 6),
             run(22, 3, 25, 3), run(24, 3, 25, 3), run(26, 4, 30, 3)]
    return [run(offset, km) for offset, km in week1] + later


def refusal(store, sessions, **over) -> str:
    with pytest.raises(ValueError, match="breaks the load rules") as refused:
        propose(store, sessions=sessions, **over)
    return str(refused.value)


def test_week_1_starts_with_a_shorter_long_run_when_the_week_has_no_room(store):
    short_history(store)
    out = propose(store, sessions=short_plan((1, 3), (3, 3), (5, 5)))
    assert out["plan"]["weekly_running_km"][0] == 11
    assert out["capacity"]["start_long_run_km_at_least"] == 4  # not 12: 11 km less two runs of 3.5
    [note] = [n for n in out["notes"] if "starts at 5 km" in n]
    assert "80% of it is 12.0 km" in note and "at most 11.0 km" in note and "L1b" in note
    assert "the profile's longest run is 15 km" in note and "beside 2 other runs of 3.5 km" in note
    assert "one or two" in note and "offer to raise it" in note and "not in the log" in note
    # The plan card shows the same reason itself, in plain words without rule codes.
    assert out["short_start"] == (
        "Week 1 has a long run of 5 km, and the longest recent run in your profile is 15 km. The week can hold at most "
        "11 km in all, 10% more than the 10 km you ran in the last 7 days, and the other 2 runs need room too. "
        "If you ran more than this, tell the coach.")


def test_a_run_before_the_four_weeks_isnt_named_as_a_run_in_them(store):
    """Logged 29 days ago: in the 30 days of the longest run, not in the 28 of the weekly km."""
    log(store, 29, 7)
    profile_longest(store, 8, days_ago=3)
    weeks = [(1, 2.5), (3, 2.5), (5, 3.5), (8, 2.5), (10, 3), (12, 3.8), (15, 3), (17, 3), (19, 4.2)]
    lighter = [run(22, 2.5, 20, 3), run(24, 2.5, 20, 3), run(26, 3, 25, 3)]
    out = propose(store, sessions=[run(offset, km) for offset, km in weeks] + lighter)
    known = "o other run with a distance is known from the last 4 weeks"
    assert known in out["short_start"] and "km you ran" not in out["short_start"]
    assert any(known in n for n in out["notes"])


def test_the_card_reason_names_no_other_runs_when_there_are_none(store):
    log(store, 10, 20)
    log(store, 12, 4)
    out = propose(store, sessions=[run(5, 6.5), run(12, 7), run(19, 7.5), run(26, 5, 35, 3)])
    assert out["short_start"] == (
        "Week 1 has a long run of 6.5 km, and your longest run in the last 30 days is 20 km. The week can hold at most "
        "6.6 km in all, 10% more than your average of 6 km a week over the last 4 weeks. "
        "If you ran more than this, tell the coach.")


@pytest.mark.parametrize("week1, problem", [
    ([(5, 12)], "week 1 plans 12 km of running, more than 10% above 10 km (L1b"),
    ([(1, 3), (3, 3), (5, 5.5)], "week 1 plans 11.5 km of running, more than 10% above 10 km (L1b"),
])
def test_the_weekly_limit_never_gives_way(store, week1, problem):
    short_history(store)
    text = refusal(store, short_plan(*week1))
    assert problem in text
    # The coach learns what to change: the long run, not the limit.
    assert "80% of it is 12.0 km" in text and "keep the weekly limit" in text and "shorter long run" in text


def week_1_problems(store, *kms, pain=False) -> list[str]:
    """What check_rules says about a one-week plan with these runs."""
    plan = {"start_date": START.isoformat(), "weeks": 1, "goal_id": None, "week_meta": [{"index": 1, "kind": "build"}]}
    rows = [{**run(i, km), "slot": 0} for i, km in enumerate(kms)]
    logged = store.sessions_since("2000-01-01")
    extra, _ = plans.stated_runs(None, store.get_profile() or {}, TODAY, logged)
    checks = plans.check_rules(plan, rows, logged + extra, TODAY, pain=pain)
    assert checks["violations"] or sum(kms) <= checks["capacity"]["running_last_7d_km"] * 1.1 + 0.05
    return checks["violations"]


@pytest.mark.parametrize("logged, longest, week", [
    ([(1, 6), (3, 6), (5, 12)], None, (9.6, 5.6, 5.6, 5.6)),        # one run more than before
    ([(1, 5), (2, 5), (4, 5), (6, 5)], 10, (8, 4.6, 4.6, 4.6)),
    ([(1, 10), (4, 10)], None, (8, 7, 7)),
    ([(1, 5), (4, 15)], None, (12, 5, 5)),                          # the long run isn't a usual other run
    ([(1, 6), (4, 12)], None, (9.6, 5.1, 5.1)),
])
def test_the_full_start_stays_when_a_normal_week_has_room_for_it(store, logged, longest, week):
    for days_ago, km in logged:
        log(store, days_ago, km)
    if longest:
        profile_longest(store, longest, days_ago=3)
    assert week_1_problems(store, *week) == []
    shorter = week_1_problems(store, week[0] - 0.6, *week[1:])
    assert any(f"at least {week[0]:.1f} km" in p for p in shorter)


@pytest.mark.parametrize("ok, short, long", [
    ((10.5,), (9,), (11.5,)),                 # one run: about this week's km, never above the limit
    ((7.5, 3), (5.5, 5.5), (8, 4)),
    ((4, 3.5, 3.5), (3.5, 3.5, 3.5), (5, 4, 3)),
])
def test_the_short_start_has_a_floor_and_the_limit_a_ceiling(store, ok, short, long):
    short_history(store)
    assert week_1_problems(store, *ok) == []
    assert any("starts far below" in p for p in week_1_problems(store, *short))
    assert any("(L1b" in p for p in week_1_problems(store, *long))


def test_missing_runs_raise_the_start_again(store):
    short_history(store)
    text = refusal(store, short_plan((1, 3), (3, 3), (5, 5)), recent_runs=[{"km": 15, "days_ago": 5}])
    assert "at least 12.0 km" in text and "keep the weekly limit" not in text  # 25 km a week has room


def test_a_logged_long_run_isnt_blamed_on_the_profile(store):
    log(store, 10, 20)
    log(store, 12, 4)
    text = refusal(store, short_plan((5, 12)))
    assert "the profile's longest run" not in text
    assert "the longest run in the last 30 days is 20 km" in text and "beside" not in text  # one run planned


def test_no_note_when_the_long_run_starts_near_the_longest(store):
    history(store)
    out = propose(store)
    assert not any("offer to raise it" in n for n in out["notes"]) and out["short_start"] is None


def make_plan(store, sessions) -> list[dict]:
    """A plan made in the app, so not checked against the load rules. Its first week."""
    plans.create_plan(store, {"name": "Mine", "start_date": START.isoformat(), "weeks": 4, "source": "user",
                              "week_meta": [{"index": 4, "kind": "deload"}], "sessions": sessions}, today=TODAY)
    return sorted(store.planned_rows, key=lambda r: r["date"])[:3]


def change(store, *changes) -> dict:
    return plans.propose_plan_change(store, today=TODAY, reason="It fits better", changes=list(changes),
                                     available_days=["tuesday", "wednesday", "thursday", "saturday"],
                                     sessions_per_week=4, injury_or_pain="none")


def edit(planned: dict, km: float) -> dict:
    return {"type": "edit", "planned_id": planned["id"], "target": {**planned["target"], "distance_km": km}}


def test_a_short_start_can_be_changed_later(store):
    """The plan-change check reads the same floor, so a shorter start isn't a problem there."""
    short_history(store)
    log(store, 12, 15)  # logged, because plan changes don't read the profile's longest run
    first, _, long = make_plan(store, short_plan((1, 3), (3, 3), (5, 5)))
    assert len(change(store, edit(first, 2.5), edit(long, 5.5))["changes"]) == 2


def test_a_new_run_doesnt_make_an_old_floor_problem_new(store):
    """The least km depends on how many runs the week has; the problem is the same one."""
    short_history(store)
    log(store, 12, 15)
    make_plan(store, [run(1, 2), run(3, 2), run(5, 2.5)])  # under the floor of 4 km before any change
    assert change(store, {"type": "add", "session": run(2, 2)})["changes"]  # and of 2.8 km after it


def test_the_coach_is_told_not_to_copy_the_profile_into_recent_runs():
    desc = next(t for t in tools.TOOLS if t["name"] == "propose_program")["description"]
    assert "reads the profile's longest run itself: put it in recent_runs only when the user says which day" in desc
    assert "the long run starts shorter, never a higher limit" in desc and "two rules conflict" not in desc


# --- C5: for any history ----------------------------------------------------------------

def leftovers(stated, logged) -> list[list]:
    """Every way to pair stated with logged runs one to one that leaves the
    fewest stated runs over: what is left. By brute force, not by plans.py."""
    def ways(i, free):
        if i == len(stated):
            return [[]]
        days, km = stated[i]
        out = [[stated[i], *rest] for rest in ways(i + 1, free)]
        for j in free:
            d, k = logged[j]
            if k and abs(d - days) <= 1 and abs(k - km) <= max(0.5, 0.1 * k) + 1e-9:
                out += ways(i + 1, free - {j})
        return out
    all_ways = ways(0, frozenset(range(len(logged))))
    fewest = min(map(len, all_ways))
    return [w for w in all_ways if len(w) == fewest]


def base_of(runs) -> float:
    """The higher of the last 7 days and the 4-week average, as L1b takes it
    for a plan that starts next Monday."""
    return max(sum(km or 0 for d, km in runs if d <= 6), sum(km or 0 for d, km in runs if d <= 27) / 4)


def test_the_weekly_base_stays_between_the_logged_km_and_the_unmatched_ones():
    rng = random.Random(5)
    seen = {"matched": 0, "added": 0, "fallback": 0}
    for _ in range(400):
        store = FakeStore()
        logged = [(rng.randint(0, 31), rng.choice([None, 5.0, 5.4, 8.0, 10.0, 10.8]))
                  for _ in range(rng.randint(0, 5))]
        for days_ago, km in logged:
            log(store, days_ago, km)
        stated = [(rng.randint(0, 30), rng.choice([5.0, 6.0, 8.0, 10.0, 11.0])) for _ in range(rng.randint(0, 2))]
        stated += [(min(30, max(0, d + rng.choice([-1, 0, 0, 1]))), round(km))
                   for d, km in logged if km and rng.random() < 0.6]
        rng.shuffle(stated)
        profile = []
        if rng.random() < 0.5:
            profile = [(rng.randint(0, 30), 12.0)]
            profile_longest(store, 12.0, days_ago=profile[0][0])
        case = f"logged {logged}, stated {stated}, profile {profile}"

        base = baseline(store, [{"days_ago": d, "km": km} for d, km in stated])["week_1_base"] or 0
        before = base_of(logged + stated + profile)  # every run added, as it was
        possible = [base_of(logged + left) for left in leftovers(stated, logged)]
        assert base >= base_of(logged) - 0.001, case
        assert base <= before + 0.001, case
        assert (base > 0) == (before > 0), case  # never without a limit where there was one
        if max(possible) == 0:  # no other km in the 4 weeks: the stated runs count, then the profile
            assert base == pytest.approx(base_of(stated) or before, abs=0.001), case
            seen["fallback"] += base > 0
        else:
            assert min(possible) - 0.001 <= base <= max(possible) + 0.001, case
        seen["matched"] += len(leftovers(stated, logged)[0]) < len(stated)
        seen["added"] += base > base_of(logged)
    assert min(seen.values()) >= 10, seen  # the histories cover each path
