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
    limit = re.search(r"week 1 (?:plans 180 km of running, more than|may hold at most [\d.]+ km:) 10% above ([\d.]+) km "
                      r"\(L1b", text)
    capacity = json.loads(text.split("Capacity: ")[1]) if "Capacity: " in text else {}  # none in a conflict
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
    week = [run(1, 2.5), run(3, 2.5), run(5, 3.5)]  # the long run is under the floor of 6.4 km
    with pytest.raises(ValueError, match="starts far below"):
        propose(store, sessions=week + GOOD[3:])
    _, said = plans.stated_runs(None, store.get_profile(), TODAY, [])
    assert said == ["8 km longest recent run (from the profile, updated 2026-11-15)"]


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


# --- The long-run floor against the weekly limit ----------------------------------------

def refusal(store, week1, **over) -> str:
    with pytest.raises(ValueError, match="breaks the load rules") as refused:
        propose(store, sessions=week1 + GOOD[3:], **over)
    return str(refused.value)


@pytest.mark.parametrize("week1", [
    [run(1, 3), run(3, 3), run(5, 5)],     # under the floor
    [run(5, 12)],                          # over the weekly limit
    [run(5, 11.5)],                        # both
])
def test_a_floor_above_the_weekly_limit_is_named_as_a_conflict(store, week1):
    for days_ago in (2, 4, 9, 11):
        log(store, days_ago, 5)
    profile_longest(store, 15, days_ago=3)
    text = refusal(store, week1)
    assert "two load rules conflict" in text
    assert "at least 12.0 km" in text and "at most 11.0 km" in text
    assert "the profile's longest run (15 km) is much longer than the runs in the last 4 weeks" in text
    assert "other sessions don't help" in text and "which runs of the last 4 weeks are not logged" in text
    assert "if that longest run is still right" in text  # an old or wrong profile value ends it too
    assert "Do not retry" not in text  # another start date can pass
    # Nothing that asks for another try, or shows a way around the rule.
    assert "starts far below" not in text and "change it" not in text and "Capacity" not in text
    assert "deload" not in text and "lighter" not in text


def test_a_conflict_can_depend_on_the_start_date(store):
    """L1b's last 7 days end the day before the start, so an earlier Monday can hold more."""
    for days_ago, km in ((7, 10), (8, 10), (2, 5)):
        log(store, days_ago, km)
    assert "conflict" in refusal(store, [run(5, 8)])
    earlier = [{**s, "date": (date.fromisoformat(s["date"]) - timedelta(days=7)).isoformat()} for s in GOOD[3:]]
    with pytest.raises(ValueError, match="breaks the load rules") as refused:
        propose(store, start_date=(START - timedelta(days=7)).isoformat(), sessions=[run(-2, 8)] + earlier)
    assert "week 1" not in str(refused.value) and "conflict" not in str(refused.value)  # only later weeks jump


def test_the_conflict_ends_when_the_user_names_the_missing_runs(store):
    for days_ago in (2, 4, 9, 11):
        log(store, days_ago, 5)
    profile_longest(store, 15, days_ago=3)
    text = refusal(store, [run(5, 12)], recent_runs=[{"km": 15, "days_ago": 5}])
    assert "conflict" not in text and "Capacity" in text  # now an ordinary refusal: later weeks jump


def test_a_conflict_from_a_logged_long_run_doesnt_blame_the_profile(store):
    log(store, 10, 20)
    text = refusal(store, [run(5, 5)])
    assert "two load rules conflict" in text and "the profile's longest run" not in text
    assert "the longest run in the last 30 days (20 km) is much longer" in text


@pytest.mark.parametrize("longest, conflict", [(13.8, False), (14, True)])
def test_the_conflict_starts_where_no_week_1_can_pass(store, longest, conflict):
    """At most 11 km in week 1: a floor of 11.04 km fits within the rounding, 11.2 km doesn't."""
    for days_ago in (2, 4):
        log(store, days_ago, 5)
    profile_longest(store, longest, days_ago=3)
    text = refusal(store, [run(5, 11)])
    assert ("conflict" in text) == conflict
    assert not re.search("week 1", text) or conflict  # without a conflict, week 1 passes


def test_the_coach_is_told_not_to_copy_the_profile_into_recent_runs():
    desc = next(t for t in tools.TOOLS if t["name"] == "propose_program")["description"]
    assert "reads the profile's longest run itself: put it in recent_runs only when the user says which day" in desc
    assert "or says that two rules conflict: then ask the user" in desc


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
