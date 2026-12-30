"""The weekly running limit as advice (fix/load-advice, docs/training-plans.md
section 5): up to 10% a week is normal, 10 to 30% only when the user asks to
build faster, above that refused. Pain, a listed injury or a recent injury
break keeps 10% hard. Offline, on the in-memory store."""

import json
import random
import re
from datetime import date, timedelta

import pytest
from conftest import FakeStore
from fastapi.testclient import TestClient
from test_propose_program import ASKED, START, TODAY, day, run

import api
import plans
import rule_proposals
import tools
import training_profile

FASTER = {"faster_than_default": True}
FASTER_ARG = {"faster": True}  # the same, for check_rules


def log(store, days_ago: int, km: float, today: date = TODAY) -> None:
    store.insert_session({"sport": "running", "date": (today - timedelta(days=days_ago)).isoformat(),
                          "duration_min": round(km * 6), "effort": 4, "distance_km": km})


def steady(store, today: date = TODAY, kms=(10, 5, 5)) -> None:
    """20 km a week for four weeks: 10, 5 and 5 km on days 1, 3 and 5."""
    for week in range(4):
        for days_ago, km in zip((1, 3, 5), kms):
            log(store, days_ago + 7 * week, km, today)


def weeks_of(*weeks) -> list[dict]:
    """Tuesday, Thursday and Saturday runs, one triple of km per week."""
    return [run(7 * i + offset, km, round(km * 6)) for i, week in enumerate(weeks)
            for offset, km in zip((1, 3, 5), week)]


EASY_WEEK = (5, 5, 8)                                                    # 18 km, the lighter week 4
NORMAL = weeks_of((5.5, 6, 10.5), (6, 7, 11), (6.5, 7.5, 12), EASY_WEEK)  # 22, 24, 26 km
FAST = weeks_of((6.5, 6.5, 11), (7, 7.5, 11.5), (8.5, 9, 12.5), EASY_WEEK)  # 24, 26, 30: +20, +8.3, +15.4%


def propose(store, sessions=NORMAL, today: date = TODAY, **over):
    return plans.propose_program(store, today=today, **{
        "name": "4 weeks of running", "start_date": START.isoformat(), "weeks": 4,
        "week_meta": [{"index": 4, "kind": "deload"}], "rationale": "Week 4 is lighter (L2, P27).",
        "sessions": sessions, **ASKED, **over})


def refusal(store, sessions, **over) -> str:
    with pytest.raises(ValueError, match="load rules") as e:
        propose(store, sessions, **over)
    return str(e.value)


def check(store, *weekly_km, kinds=None, **kw) -> dict:
    """check_rules on a plan with one run a week, to look at the weekly steps alone."""
    kinds = kinds or ["build"] * len(weekly_km)
    row = {"start_date": START.isoformat(), "weeks": len(weekly_km), "goal_id": None,
           "week_meta": [{"index": i + 1, "kind": k, "note": None} for i, k in enumerate(kinds)]}
    rows = [{**run(7 * i + 5, km), "slot": 0} for i, km in enumerate(weekly_km)]
    return plans.check_rules(row, rows, store.sessions_since("2000-01-01"), TODAY, **kw)


def l1b(checks: dict) -> list[str]:
    return [v for v in checks["violations"] if "(L1b" in v]


# --- L1: the steps -----------------------------------------------------------------------

@pytest.mark.parametrize("km, pct, level", [
    (20, 0, "normal"), (22, 10, "normal"), (22.02, 10.1, "advice"), (24, 20, "advice"), (26, 30, "advice"),
    (26.02, 30.1, "over")])
def test_each_step_has_a_level(store, km, pct, level):
    steady(store)
    checks = check(store, km, faster=True)
    [step] = checks["steps"]
    assert (step["week"], step["km"], step["base_km"], step["pct"], step["level"]) == (1, km, 20, pct, level)
    assert bool(l1b(checks)) == (level == "over")
    assert bool(checks["load_advice"]) == (level == "advice")
    # Without the user's wish to build faster, everything over 10% is refused.
    assert bool(l1b(check(store, km))) == (level != "normal")


@pytest.mark.parametrize("base", [18.3, 19.7, 21.1, 23.3])
def test_10_and_30_percent_to_the_nearest_100_m_pass(store, base):
    for week in range(5):
        log(store, 2 + 7 * week, base)
    assert not l1b(check(store, round(base * 1.1, 1)))
    assert not l1b(check(store, round(base * 1.3, 1), faster=True))
    assert l1b(check(store, round(base * 1.1, 1) + 0.02))
    assert l1b(check(store, round(base * 1.3, 1) + 0.02, faster=True))


def test_a_limit_is_judged_in_km_with_one_decimal(store):
    """14.6 km allows 16.06, so 16.1 km: it passed before, and a refusal must never name less than it allows."""
    for week in range(5):
        log(store, 2 + 7 * week, 14.6)
    checks = check(store, 16.1)
    assert not l1b(checks) and checks["load_advice"] is None
    for km, kw in ((17, {}), (25, FASTER_ARG)):
        [problem] = l1b(check(store, km, **kw))
        named = float(re.search(r"at most ([\d.]+) km$", problem)[1])
        assert not l1b(check(store, named, **kw))
    # A week at the maximum is never shown as more than the maximum.
    assert check(store, 19, faster=True)["load_advice"]["max_pct"] == 30


@pytest.mark.parametrize("weeks", [(20, 20), (17.3, 14.6), (30, 11)])
def test_the_km_a_two_week_refusal_names_passes(store, weeks):
    for days_ago, km in zip((2, 9, 16, 23, 30), (weeks[0], weeks[1], 14, 14, 14)):
        log(store, days_ago, km)
    [problem, *_] = l1b(check(store, 60, faster=True))
    named = float(re.search(r"at most ([\d.]+) km$", problem)[1])
    assert not l1b(check(store, named, faster=True)) and l1b(check(store, named + 0.1, faster=True))


@pytest.mark.parametrize("step, ok", [(1.14, True), (1.20, False), (1.29, False)])
def test_two_steep_weeks_in_a_row_may_add_30_percent_together(store, step, ok):
    steady(store)
    checks = check(store, 20 * step, round(20 * step * step, 2), faster=True)
    assert (not l1b(checks)) == ok
    if not ok:
        [problem] = l1b(checks)
        assert "week 2" in problem and "the full week two before it" in problem and "at most 26 km" in problem


def test_a_lighter_week_is_skipped_when_looking_back(store):
    steady(store)
    kinds = ["build", "deload", "build"]
    assert not l1b(check(store, 24, 15, 26, kinds=kinds, faster=True))   # 26 is 30% over 20
    assert l1b(check(store, 24, 15, 28.8, kinds=kinds, faster=True))     # 20% twice, with a break between


def test_a_jump_in_the_users_own_log_leaves_only_the_default(store):
    """16, 16, 16 and then 24 km: week 1 may still grow 10%, but not 20% on top of the jump."""
    for week, km in enumerate((24, 16, 16, 16, 16)):
        log(store, 2 + 7 * week, km)
    assert not l1b(check(store, 26.4, faster=True))
    assert l1b(check(store, 28.8, faster=True))


# --- L1: when 10% is hard ------------------------------------------------------------------

def test_a_faster_plan_is_offered_only_when_the_user_asked(store):
    steady(store)
    text = refusal(store, FAST)
    assert "more than 10% above 20 km (L1b" in text
    assert "at most 22 km" in text  # the coach can fix the week in one go
    assert "asked, in this chat" in text and "ask for a faster version" in text
    out = propose(store, FAST, **FASTER)
    assert out["proposal"] and out["plan"]["weekly_running_km"][:3] == [24, 26, 30]


def test_the_flag_must_be_a_real_boolean(store):
    steady(store)
    with pytest.raises(ValueError, match="faster_than_default must be true or false"):
        propose(store, FAST, faster_than_default="yes")


def test_pain_in_the_chat_keeps_10_percent(store):
    steady(store)
    easy = [{**s, "target": {k: v for k, v in s["target"].items() if k != "workout"} | {"session_type": "easy"}}
            for s in FAST]
    text = refusal(store, easy, **FASTER, injury_or_pain="sore knee")
    assert "more than 10% above 20 km (L1b" in text and "You mentioned pain or an injury" in text


@pytest.mark.parametrize("days_ago, hard", [(0, True), (27, True), (28, True), (29, False)])
def test_a_recent_injury_break_keeps_10_percent(store, days_ago, hard):
    steady(store)
    ended = (TODAY - timedelta(days=days_ago)).isoformat()
    store.pauses.append({"id": 1, "start_date": "2026-10-01", "planned_end": None, "ended_on": ended,
                         "reason": "injury", "body_part": "calf", "pain": 3})
    if hard:
        text = refusal(store, FAST, **FASTER)
        assert "injury break (calf" in text and "10%" in text
        assert propose(store, **FASTER)["load_limit"]["reason"] == "break"
    else:
        assert propose(store, FAST, **FASTER)["load_advice"]
        assert propose(store, **FASTER)["load_limit"] is None


def test_a_travel_break_changes_nothing(store):
    steady(store)
    store.pauses.append({"id": 1, "start_date": "2026-10-01", "planned_end": None,
                         "ended_on": (TODAY - timedelta(days=3)).isoformat(), "reason": "travel",
                         "body_part": None, "pain": None})
    assert propose(store, FAST, **FASTER)["load_advice"]


def test_a_source_the_user_approved_moves_the_default_but_not_the_maximum(store, monkeypatch):
    steady(store)
    rule = plans.RULES["max_weekly_run_increase"]
    rules = {**plans.RULES, "max_weekly_run_increase": {**rule, "value": 0.2}}
    assert not l1b(check(store, 24, rules=rules))                       # 20% is this user's normal
    assert check(store, 24, rules=rules)["load_advice"] is None
    assert l1b(check(store, 25, rules=rules))
    assert check(store, 25, rules=rules, faster=True)["load_advice"]["default_pct"] == 20
    assert l1b(check(store, 26.02, rules=rules, faster=True))           # 30% stays the maximum
    assert l1b(check(store, 24, 28.8, rules=rules, faster=True))
    assert l1b(check(store, 24, rules=rules, faster=True, strict=True))  # pain: at most 10%
    low = {**plans.RULES, "max_weekly_run_increase": {**rule, "value": 0.05}}
    assert l1b(check(store, 22, rules=low, faster=True, strict=True))   # and a lower one stays lower


# --- L10: U1 and U2 --------------------------------------------------------------------------

def test_a_listed_injury_is_named_with_the_profile(store):
    """U2. Also when the coach passes "none", because the profile still lists it."""
    steady(store)
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "right knee", "pain": 2}]}))
    limit = propose(store, **FASTER)["load_limit"]
    assert limit["reason"] == "profile" and limit["pct"] == 10
    assert "right knee (pain 2/10)" in limit["text"] and "profile" in limit["text"] and "healed" in limit["text"]
    text = refusal(store, FAST, **FASTER)
    assert limit["text"] in text
    # Card and coach say it when it holds the user back. A normal plan is not tied to an injury
    # that may have healed (the eval case plan_pain_resolved).
    normal = propose(store)
    assert normal["load_limit"] is None and "right knee" not in str(normal)
    for asked in (FASTER, {"goal_weekly_km": 40}):
        out = propose(store, **asked)
        assert out["load_limit"] == limit and any(limit["text"] in n for n in out["notes"])


@pytest.mark.parametrize("approved", [0.2, 0.3])
def test_an_injury_that_lowers_an_approved_limit_is_named(store, monkeypatch, approved):
    """The user approved more than 10% as their normal, so the injury holds them back on every plan."""
    steady(store)
    monkeypatch.setattr(plans, "rules_for", lambda _: rules_with(approved))
    assert propose(store)["load_limit"] is None
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "right knee"}]}))
    out = propose(store)
    assert "right knee" in out["load_limit"]["text"] and any("right knee" in n for n in out["notes"])


def test_a_strict_limit_changes_nothing_else(store):
    """An injury in the profile that the user says is gone: no lower start floor, no ban on tempo runs."""
    steady(store)
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "right knee"}]}))
    out = propose(store)
    assert out["intensity"][0]["quality_sessions"] == 1
    assert out["capacity"]["start_long_run_km_at_least"] == 8
    assert not any("mentioned injury or pain" in n for n in out["notes"])


def test_a_normal_plan_short_of_the_goal_says_a_faster_version_exists(store):
    """U1: a hint, and no faster weeks."""
    steady(store)
    out = propose(store, goal_weekly_km=40)
    assert out["load_advice"] is None and max(out["plan"]["weekly_running_km"]) == 26
    assert "26 km" in out["faster_hint"] and "40 km" in out["faster_hint"] and "ask" in out["faster_hint"]
    assert any("one sentence" in n and "unasked" in n for n in out["notes"])
    assert propose(store, goal_weekly_km=25)["faster_hint"] is None  # reached
    assert propose(store)["faster_hint"] is None                     # no goal known
    assert propose(store, FAST, goal_weekly_km=40, **FASTER)["faster_hint"] is None


@pytest.mark.parametrize("said, km", [
    ("Make me a 4-week plan. I run about 18 km a week now and want to get to 40 km a week. Three runs a week.", 40),
    ("I want to go from 20 to 40 km per week.", 40), ("My goal is 40 km a week.", 40), ("I want to reach 35-40 km a week", 40),
    ("Jeg vil opp til å nå 40 km i uka.", 40), ("I run about 40 km a week now.", None), ("I used to run up to 40 km a week.", None),
    ("I'm used to 40 km a week.", None), ("I run 30 to 40 km a week.", None), ("I run up to 40 km a week now.", None), ("I hit 40 km a week last year.", None),
    ("My training went up to 40 km a week last summer.", None), ("I want a plan. I run up to 40 km a week.", None), ("I want to run 40 km a week.", 40),
    ("Can you get me to 40 km per week?", 40), ("I don't want to get to 40 km a week.", None), ("I want to run a 40 km race.", None)])
def test_the_weekly_goal_is_read_from_the_users_words(store, said, km):
    """The coach left goal_weekly_km out in most eval runs, so the user never heard of the faster version."""
    assert plans._weekly_goal_in(["Hi", said, "No pain."]) == km
    steady(store)
    store.user_messages = [said]
    assert bool(propose(store)["faster_hint"]) is bool(km)
    assert propose(store, goal_weekly_km=25)["faster_hint"] is None  # what the coach passed comes first


def test_a_race_goal_beyond_the_last_long_run_gives_the_hint_too(store):
    """The longest run is held by L1a, which a faster plan does not change: the hint is for a race that
    L1a leaves room for. 10 km can grow to 13.3 km in three weeks, and 12 km to 16."""
    steady(store)
    goal = store.insert_goal({"kind": "run_pace", "band": "over_15km", "target_pace": 6.5,
                              "target_date": day(27), "created_on": TODAY.isoformat()})
    out = propose(store, goal_id=goal["id"])
    assert out["capacity"]["max_long_run_by_end_km"] == 13.3 and out["faster_hint"] is None
    log(store, 20, 12)
    out = propose(store, goal_id=goal["id"])
    assert out["capacity"]["max_long_run_by_end_km"] == 16
    assert "12 km" in out["faster_hint"] and "15 km" in out["faster_hint"]


def test_no_hint_when_10_percent_is_hard(store):
    steady(store)
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "right knee"}]}))
    assert propose(store, goal_weekly_km=40)["faster_hint"] is None


# --- L11: what the advice says ----------------------------------------------------------------

def test_the_advice_names_the_weeks_and_the_cautious_km(store):
    steady(store)
    out = propose(store, FAST, **FASTER)
    advice = out["load_advice"]
    assert advice["weeks"] == [
        {"week": 1, "from_km": 20, "km": 24, "pct": 20, "cautious_km": 22},
        {"week": 3, "from_km": 26, "km": 30, "pct": 15.4, "cautious_km": 28.6}]
    assert (advice["default_pct"], advice["limit_pct"], advice["max_pct"]) == (10, 30, 20)
    assert "faster than the cautious default" in advice["text"] and "week 1" in advice["text"]
    assert any("slower version" in n for n in out["notes"])
    assert out["accept"]["context"]["faster_than_default"] is True
    json.dumps(out)


def test_above_20_percent_the_advice_gives_damsted_with_its_limits(store):
    steady(store)
    above = check(store, 25, faster=True)["load_advice"]["text"]
    for words in ("Damsted 2019", "first three weeks", "wide", "8 and 14 weeks", "no significant difference"):
        assert words in above
    assert "Damsted" not in check(store, 23, faster=True)["load_advice"]["text"]


SENTENCE = re.compile(r"[^.!?;]*\b(?:safe|safely|proven|proves?)\b[^.!?;]*", re.IGNORECASE)
DENIES = re.compile(r"\b(?:not|never|no|isn't|none|nor)\b", re.IGNORECASE)


def test_no_text_calls_30_percent_safe_or_proven(store):
    steady(store)
    tool_texts = [json.dumps(t) for t in tools.TOOLS if t["name"] in ("propose_program", "propose_plan_change")]
    out = propose(store, FAST, **FASTER)
    texts = [out["load_advice"]["text"], *out["notes"], *out["rules_applied"],
             plans.RULES["max_weekly_run_increase"]["text"],
             rule_proposals.ALLOWED["max_weekly_run_increase"]["text"](0.2), *tool_texts]
    assert "not a proven limit" in out["load_advice"]["text"]
    for text in texts:
        for m in SENTENCE.finditer(text):
            assert DENIES.search(m.group()), m.group()


def test_the_nielsen_entry_is_marked_as_read_from_the_abstract_only():
    import research_library as rl
    p = rl.read_paper(rl.PAPERS_DIR / "nielsen-2014.yaml")
    assert not p.get("reviewed_by") and not p.get("reviewed_on") and p["recommended"] is False
    assert "abstract only" in p["evidence_reason"] and "abstract only" in p["claims"][0]["context"]
    assert (p["pmid"], p["doi"], p["sample_size"]) == ("25155475", "10.2519/jospt.2014.5164", 874)
    assert "no significant difference" in p["claims"][0]["text"] and "0.96 to 2.66" in p["claims"][0]["text"]
    assert "nielsen-2014:c1" in plans.RULES["max_weekly_run_increase"]["sources"]
    damsted = rl.read_paper(rl.PAPERS_DIR / "damsted-2018.yaml")["claims"][0]["text"]
    assert "distance-related" in damsted


# --- The short start stays true (fix/short-start-reason) ----------------------------------------

def short_history(store) -> None:
    for days_ago in (2, 4, 9, 11, 16, 18, 23, 25):  # 10 km a week
        log(store, days_ago, 5)
    store.save_profile(training_profile.validate_changes({"longest_run_km": 15}))


def short_plan(*week1) -> list[dict]:
    return weeks_of(week1, (3, 3.5, 5), (3.5, 3.5, 5.5), (3, 3, 4))


def test_the_short_start_says_what_a_faster_week_holds(store):
    short_history(store)
    normal = propose(store, short_plan(3, 3, 5))["short_start"]
    assert "The week can hold at most 11 km in all, 10% more than the 10 km you ran in the last 7 days" in normal
    faster = propose(store, short_plan(3.5, 3.5, 5.5), **FASTER)["short_start"]
    assert "The week holds 12.5 km in all, 25% more than the 10 km you ran in the last 7 days" in faster
    # Week 1 kept to the default in a plan that is faster later: 11 km is the default's limit, not the week's.
    kept = propose(store, short_plan(3, 3, 5), **FASTER)["short_start"]
    assert "At the cautious default, the week can hold at most 11 km in all" in kept


# --- L2: saving -----------------------------------------------------------------------------

def test_saving_works_the_choice_out_again_and_stores_it(store):
    steady(store)
    accept = propose(store, FAST, **FASTER)["accept"]
    assert accept["context"] == {"injury_or_pain": "none", "faster_than_default": True,
                                 "checked_on": TODAY.isoformat(), "injuries_seen": "none"}
    plan = plans.create_plan(store, accept, today=TODAY)
    assert plan["load_choice"] == {"choice": "faster", "max_pct": 20, "default_pct": 10, "limit_pct": 30,
                                   "chosen_on": TODAY.isoformat()}


def test_a_normal_plan_stores_no_choice(store):
    steady(store)
    assert plans.create_plan(store, propose(store)["accept"], today=TODAY).get("load_choice") is None


@pytest.mark.parametrize("context", [None, {}, {"checked_on": TODAY.isoformat()}, {"faster_than_default": False}])
def test_saving_refuses_a_faster_coach_plan_without_the_users_wish(store, context):
    steady(store)
    accept = {**propose(store, FAST, **FASTER)["accept"], "context": context}
    if context is None:
        del accept["context"]
    with pytest.raises(ValueError, match=r"more than 10% above 20 km \(L1b.*ask the coach"):
        plans.create_plan(store, accept, today=TODAY)
    assert store.plan_rows == []


def test_saving_refuses_a_coach_plan_over_30_percent_whatever_the_client_says(store):
    steady(store)
    accept = propose(store, FAST, **FASTER)["accept"]
    accept["sessions"] = weeks_of((8, 8, 11), (8, 8, 11), (8, 8, 11), EASY_WEEK)  # 27 km: 35%
    with pytest.raises(ValueError, match="more than 30% above 20 km"):
        plans.create_plan(store, accept, today=TODAY)


def test_an_injury_added_after_the_proposal_stops_a_faster_plan(store):
    steady(store)
    accept = propose(store, FAST, **FASTER)["accept"]
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    with pytest.raises(ValueError, match="left calf"):
        plans.create_plan(store, accept, today=TODAY)


def test_saving_a_few_days_later_judges_the_plan_as_it_was_proposed(store):
    """The user logs a run and saves the profile in between: the same history as at the proposal counts."""
    for days_ago in (2, 4, 9, 11):
        log(store, days_ago, 5)
    store.save_profile(training_profile.validate_changes({"longest_run_km": 10}))
    store.profile["updated_at"] = "2026-11-17T08:00:00+00:00"
    stated = [{"km": 5, "days_ago": 0}, {"km": 5, "days_ago": 6}]
    sessions = weeks_of((6, 6, 8), (6.5, 6.5, 8.5), (7, 7, 9), (5, 5, 6))
    accept = propose(store, sessions, recent_runs=stated)["accept"]
    assert accept["context"]["recent_runs"] == stated
    later = TODAY + timedelta(days=3)
    log(store, 1, 3, later)
    store.profile["updated_at"] = f"{later.isoformat()}T08:00:00+00:00"
    assert plans.create_plan(store, accept, today=later)["status"] == "active"


def test_a_proposal_is_good_for_7_days(store):
    steady(store)
    accept = {**propose(store)["accept"], "start_date": (START + timedelta(days=7)).isoformat()}
    accept["sessions"] = [{**s, "date": (date.fromisoformat(s["date"]) + timedelta(days=7)).isoformat()}
                          for s in accept["sessions"]]
    with pytest.raises(ValueError, match="more than 7 days old"):
        plans.create_plan(store, accept, today=TODAY + timedelta(days=8))
    for bad, message in ((TODAY + timedelta(days=1), "future"), ("soon", "YYYY-MM-DD")):
        with pytest.raises(ValueError, match=message):
            plans.create_plan(store, {**accept, "context": {"checked_on": str(bad)}}, today=TODAY)


def test_a_plan_made_by_hand_always_saves_and_keeps_the_choice(store):
    steady(store)
    body = {"name": "Mine", "start_date": START.isoformat(), "weeks": 4, "source": "user",
            "sessions": weeks_of((10, 10, 15), (5, 5, 5), (5, 5, 5), (5, 5, 5))}
    plan = plans.create_plan(store, body, today=TODAY)
    assert plan["load_choice"] == {"choice": "own", "max_pct": 75, "default_pct": 10, "limit_pct": 30,
                                   "chosen_on": TODAY.isoformat()}


@pytest.fixture
def http(store):
    api.app.dependency_overrides[api.get_store] = lambda: store
    yield TestClient(api.app)
    api.app.dependency_overrides.clear()


def test_the_api_checks_a_coach_plan_and_ignores_the_clients_advice(store, http):
    today = date.today()
    start = today + timedelta(days=7 - today.weekday())
    steady(store, today)
    shift = (start - START).days

    def moved(sessions):
        return [{**s, "date": (date.fromisoformat(s["date"]) + timedelta(days=shift)).isoformat()} for s in sessions]

    out = plans.propose_program(store, **{"name": "Faster", "start_date": start.isoformat(), "weeks": 4,
                                          "week_meta": [{"index": 4, "kind": "deload"}], "rationale": "You asked.",
                                          "sessions": moved(FAST), **ASKED, **FASTER})
    lying = {k: v for k, v in out["accept"].items() if k != "context"} | {"load_choice": {"choice": "faster"},
                                                                         "load_advice": None}
    r = http.post("/plans", json=lying)
    assert r.status_code == 422 and "L1b" in r.json()["detail"]
    r = http.post("/plans", json=out["accept"])
    assert r.status_code == 201, r.text
    assert r.json()["load_choice"]["choice"] == "faster"
    assert http.get("/plans").json()["current"]["load_choice"]["max_pct"] == 20


# --- L3: changes to an accepted faster plan ------------------------------------------------------

@pytest.fixture
def faster_plan(store) -> dict:
    steady(store)
    return plans.create_plan(store, propose(store, FAST, **FASTER)["accept"], today=TODAY)


def change(store, changes, **kw):
    return plans.propose_plan_change(store, today=TODAY, changes=changes, reason="As you asked.", **kw)


def edit(plan, week: int, title: str, **target) -> dict:
    s = next(s for s in plan["sessions"] if s["week"] == week and s["title"] == title)
    return {"type": "edit", "planned_id": s["id"], "target": {**s["target"], **target}}


def accepted(store, plan, out) -> dict:
    a = out["accept"]
    return plans.apply_plan_change(store, plan["id"], a["version"], a["changes"], a["context"], today=TODAY)["plan"]


@pytest.mark.parametrize("week, title, km", [
    (1, "Easy run", 6.4),    # a little less in the steep week
    (3, "Easy run", 8.3),
    (4, "Easy run", 5.1),    # a little more in the lighter week
])
def test_a_small_edit_to_a_faster_plan_passes(store, faster_plan, week, title, km):
    out = change(store, [edit(faster_plan, week, title, distance_km=km)])
    assert out["load_advice"] is None  # nothing new to say yes to
    plan = accepted(store, faster_plan, out)
    assert plan["load_choice"] == faster_plan["load_choice"]


def test_moving_a_run_in_a_faster_plan_passes(store, faster_plan):
    s = next(s for s in faster_plan["sessions"] if s["week"] == 1 and s["title"] == "Tempo run")
    friday = (date.fromisoformat(s["date"]) + timedelta(days=1)).isoformat()
    assert change(store, [{"type": "move", "planned_id": s["id"], "date": friday}])["changes"]


def test_a_change_that_makes_a_step_steeper_is_refused(store, faster_plan):
    with pytest.raises(ValueError, match=r"week 1 plans 24\.5 km .*more than 10% above 20 km \(L1b"):
        change(store, [edit(faster_plan, 1, "Easy run", distance_km=7)])


def test_a_steeper_step_the_user_asked_for_is_advice(store, faster_plan):
    out = change(store, [edit(faster_plan, 1, "Easy run", distance_km=7)], **FASTER)
    assert [w["week"] for w in out["load_advice"]["weeks"]] == [1]
    assert out["accept"]["context"]["faster_than_default"] is True
    assert accepted(store, faster_plan, out)["load_choice"]["max_pct"] == 22.5
    with pytest.raises(ValueError, match=r"more than 30% above 20 km \(L1b, the most the app allows\)"):
        change(store, [edit(store_plan(store), 1, "Easy run", distance_km=9)], **FASTER)


def store_plan(store) -> dict:
    return plans.get_plan(store, plans.current_plan(store)["id"], TODAY)


def test_an_injury_keeps_a_change_at_10_percent_but_not_an_edit_that_adds_nothing(store, faster_plan):
    store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    with pytest.raises(ValueError, match="left calf"):
        change(store, [edit(faster_plan, 1, "Easy run", distance_km=7)], **FASTER, injury_or_pain="none")
    assert change(store, [edit(faster_plan, 3, "Easy run", distance_km=8.4)], injury_or_pain="none")["changes"]


def test_the_slower_version_of_an_accepted_plan_clears_the_choice(store, faster_plan):
    slower = [edit(faster_plan, 1, "Long run", distance_km=9), edit(faster_plan, 2, "Long run", distance_km=9.5),
              edit(faster_plan, 3, "Long run", distance_km=8.9)]  # 22, 24, 26.4 km
    out = change(store, slower)
    assert accepted(store, faster_plan, out)["load_choice"] is None


def test_a_whole_week_shift_keeps_a_faster_plans_steps(store, faster_plan):
    out = change(store, [{"type": "shift", "days": 7, "from_date": (START + timedelta(days=14)).isoformat()}])
    assert out["plan"]["weeks"] == 5


def test_the_coach_sees_the_choice_in_get_plan(store, faster_plan):
    assert plans.plan_for_coach(store, today=TODAY)["plan"]["load_choice"]["choice"] == "faster"


# --- Changes can't pass the limit (reviewer F1) --------------------------------------------------

LONG = ((5.5, 6, 10.5), (6, 7, 11), (6.5, 7.5, 12), EASY_WEEK)


def long_plan(store, *more) -> dict:
    steady(store)
    return plans.create_plan(store, {
        "name": "8 weeks", "start_date": START.isoformat(), "weeks": 8, "source": "user",
        "week_meta": [{"index": 4, "kind": "deload"}, {"index": 8, "kind": "deload"}],
        "sessions": weeks_of(*LONG, *more)}, today=TODAY)


def in_week(plan, week) -> list[dict]:
    return [s for s in plan["sessions"] if s["week"] == week]


def to_km(plan, week, *kms) -> list[dict]:
    return [{"type": "edit", "planned_id": s["id"], "target": {**s["target"], "distance_km": km}}
            for s, km in zip(in_week(plan, week), kms)]


@pytest.fixture
def skipped_weeks(store) -> dict:
    """The last full week has 26 km; weeks 5 and 6 are down to one run of 6 km, and week 7 has 26 km."""
    plan = long_plan(store, (6, 7, 11), (6, 7, 11), (7, 7.5, 11.5), EASY_WEEK)
    for week in (5, 6):
        for s in in_week(plan, week)[1:]:
            plans.skip_planned(store, s["id"])
    return store_plan(store)


@pytest.mark.parametrize("asked", [{}, FASTER])
@pytest.mark.parametrize("injured", [False, True])
def test_raising_small_weeks_together_never_hides_a_jump(store, skipped_weeks, asked, injured):
    if injured:
        store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    plan = skipped_weeks
    changes = [to_km(plan, 5, 9)[0], to_km(plan, 6, 9)[0], *to_km(plan, 7, 13, 13, 13)]
    with pytest.raises(ValueError, match=r"week 7 plans 39 km of running.*\(L1b"):
        change(store, changes, **asked)


def test_a_week_that_is_over_can_still_go_down_or_move(store, skipped_weeks):
    plan = skipped_weeks
    assert change(store, to_km(plan, 7, 6.5, 7, 11))["changes"]
    s = in_week(plan, 7)[1]
    friday = (date.fromisoformat(s["date"]) + timedelta(days=1)).isoformat()
    assert change(store, [{"type": "move", "planned_id": s["id"], "date": friday}])["changes"]


@pytest.mark.parametrize("lower", ["remove", "lighter"])
def test_a_week_made_smaller_is_no_room_for_a_bigger_next_one(store, lower):
    """Less in week 2 alone never makes week 3 a jump, but week 3 may not grow in the same change on
    km that are no longer planned: 26.4 km is 10% above the old week 2, and far more above the new one."""
    plan = long_plan(store, EASY_WEEK, EASY_WEEK, EASY_WEEK, EASY_WEEK)
    first = in_week(plan, 2)[0]["id"]
    less = ({"type": "remove", "planned_id": first} if lower == "remove" else
            {"type": "lighter", "week": 2, "sessions": [{"planned_id": first, "remove": True}]})
    assert change(store, [less])["changes"]
    assert change(store, to_km(plan, 3, 6.9))["changes"]  # 26.4 km, with week 2 as it was
    with pytest.raises(ValueError, match=r"week 3 plans 26\.4 km of running.*\(L1b"):
        change(store, [less, *to_km(plan, 3, 6.9)])


@pytest.mark.parametrize("lower", ["remove", "lighter"])
def test_two_accepted_changes_in_a_row_hide_nothing_either(store, lower):
    plan = long_plan(store, EASY_WEEK, EASY_WEEK, EASY_WEEK, EASY_WEEK)
    first = in_week(plan, 2)[0]["id"]
    less = ({"type": "remove", "planned_id": first} if lower == "remove" else
            {"type": "lighter", "week": 2, "sessions": [{"planned_id": first, "remove": True}]})
    accepted(store, plan, change(store, [less]))
    plan = store_plan(store)
    with pytest.raises(ValueError, match=r"week 3 plans 26\.4 km of running.*\(L1b"):
        change(store, to_km(plan, 3, 6.9))
    assert change(store, to_km(plan, 3, 6.4))["changes"]


# --- Round 2: shifts, runs without km, empty weeks and moves over the week border ----------------------

def moved_to(s, days: int) -> dict:
    return {"type": "move", "planned_id": s["id"],
            "date": (date.fromisoformat(s["date"]) + timedelta(days=days)).isoformat()}


def test_the_rest_of_a_split_week_may_move_a_week_before_a_lighter_week(store):
    """G1: ill in week 3 after Tuesday. 19.5 km land in the break week, out of a week of 26 km."""
    steady(store)
    plan = plans.create_plan(store, propose(store)["accept"], today=TODAY)
    thursday = (START + timedelta(days=17)).isoformat()
    out = change(store, [{"type": "shift", "days": 7, "from_date": thursday}])
    assert [round(w["km"], 1) for w in _km_by_week(accepted(store, plan, out))] == [22, 24, 6.5, 19.5, 18]


def _km_by_week(plan) -> list[dict]:
    return [{"km": sum(s["target"].get("distance_km") or 0 for s in in_week(plan, w + 1) if s["status"] != "skipped")}
            for w in range(plan["weeks"])]


def test_a_shift_by_some_days_may_spill_into_an_empty_week(store):
    steady(store)
    plans.create_plan(store, {"name": "Mine", "start_date": START.isoformat(), "weeks": 4, "source": "user",
                              "sessions": weeks_of((5.5, 6, 10.5), (5.5, 6, 10.5))}, today=TODAY)
    thursday = (START + timedelta(days=10)).isoformat()
    assert change(store, [{"type": "shift", "days": 4, "from_date": thursday}])["changes"]


def minutes_only(sessions, weeks) -> list[dict]:
    last = [START + timedelta(days=7 * w) for w in weeks]
    return [{**s, "target": {k: v for k, v in s["target"].items() if k != "distance_km"}}
            if any(m <= date.fromisoformat(s["date"]) < m + timedelta(days=7) for m in last) else s for s in sessions]


def test_runs_without_km_are_refused_in_words_also_with_the_flag(store):
    """G2."""
    steady(store)
    bare = minutes_only(FAST, range(4))
    with pytest.raises(ValueError, match="distance_km"):
        propose(store, bare, **FASTER)
    accept = {**propose(store, FAST, **FASTER)["accept"]}
    with pytest.raises(ValueError, match="distance_km"):
        plans.create_plan(store, {**accept, "sessions": minutes_only(accept["sessions"], range(4))}, today=TODAY)


def test_a_hand_made_plan_in_minutes_can_be_changed_with_the_flag(store):
    steady(store)
    plan = plans.create_plan(store, {"name": "Mine", "start_date": START.isoformat(), "weeks": 4, "source": "user",
                                     "sessions": minutes_only(NORMAL, range(4))}, today=TODAY)
    assert change(store, [moved_to(plan["sessions"][0], 1)], **FASTER)["changes"]


def test_the_short_start_of_a_week_without_km_is_not_worked_out_from_the_next_week(store):
    short_history(store)
    rows = [{**r, "slot": 0} for r in minutes_only(short_plan(3.5, 3.5, 5.5), [0])]
    row = {"start_date": START.isoformat(), "weeks": 4, "goal_id": None,
           "week_meta": [{"index": i + 1, "kind": "build", "note": None} for i in range(4)]}
    history = store.sessions_since("2000-01-01") + [
        {"sport": "running", "date": TODAY.isoformat(), "distance_km": 15, "longest_only": True, "from_profile": True}]
    checks = plans.check_rules(row, rows, history, TODAY, faster=True)
    assert "At the cautious default" in checks["short_start_plain"] and "holds 0" not in checks["short_start"]


@pytest.mark.parametrize("asked", [{}, FASTER])
@pytest.mark.parametrize("injured", [False, True])
def test_km_cut_from_two_weeks_make_no_room_in_an_empty_one(store, asked, injured):
    """G3: 26, 26 and 0 km become 6, 6 and 28.6."""
    plan = long_plan(store, (6, 8, 12), (6, 8, 12), (), EASY_WEEK)
    if injured:
        store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    cut = [{"type": "remove", "planned_id": s["id"]} for w in (5, 6) for s in in_week(plan, w)[1:]]
    new = [{"type": "add", "session": s} for s in weeks_of((), (), (), (), (), (), (8, 8, 12.6))]
    with pytest.raises(ValueError, match=r"week 7 plans 28\.6 km of running.*\(L1b"):
        change(store, [*cut, *new], **asked)


@pytest.fixture
def flat_weeks(store) -> dict:
    """Two weeks of 40 km, with a run of 4 km on the Sunday between them."""
    for week in range(4):
        for days_ago, km in ((1, 14), (3, 12), (5, 14)):
            log(store, days_ago + 7 * week, km)
    sessions = weeks_of((12, 10, 14), (12, 14, 14), (12, 14, 14), (8, 8, 10)) + [run(6, 4, 24)]
    return plans.create_plan(store, {"name": "Flat", "start_date": START.isoformat(), "weeks": 4, "source": "user",
                                     "week_meta": [{"index": 4, "kind": "deload"}], "sessions": sessions}, today=TODAY)


def sunday_run(plan) -> dict:
    return next(s for s in plan["sessions"] if s["target"]["distance_km"] == 4)


@pytest.mark.parametrize("injured", [False, True])
def test_an_ordinary_run_can_move_a_day_over_the_week_border(store, flat_weeks, injured):
    """36 and 44 km, from 40 and 40. Nothing is added, so week 2 is judged on the 40 km that were planned."""
    if injured:
        store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    out = change(store, [moved_to(sunday_run(flat_weeks), 1)])
    assert out["load_advice"] is None
    plan = accepted(store, flat_weeks, out)
    assert [w["km"] for w in _km_by_week(plan)] == [36, 44, 40, 26]
    # And it is no way in: the next run can't follow it, and week 2 can't grow.
    with pytest.raises(ValueError, match=r"week 2 plans .*\(L1b"):
        change(store, [moved_to(next(s for s in in_week(plan, 1) if s["title"] == "Easy run"), 7)])
    with pytest.raises(ValueError, match=r"week 2 plans .*\(L1b"):
        change(store, to_km(plan, 2, 4.1) if in_week(plan, 2)[0]["target"]["distance_km"] == 4 else to_km(plan, 2, 12.1))


def test_the_stored_choice_is_the_one_on_the_card(store, flat_weeks):
    """H1: week 1 gives up 4 km and week 2 gets 3, so the card says 36 to 43 km. The plan stores that too."""
    long = in_week(flat_weeks, 2)[0]
    out = change(store, [{"type": "remove", "planned_id": sunday_run(flat_weeks)["id"]},
                         {"type": "edit", "planned_id": long["id"], "target": {**long["target"], "distance_km": 15}}],
                 **FASTER)
    assert out["load_advice"]["max_pct"] == 19.4
    assert accepted(store, flat_weeks, out)["load_choice"]["max_pct"] == 19.4


@pytest.mark.parametrize("injured", [False, True])
def test_a_shift_after_a_move_hides_no_km(store, injured):
    """H2: week 1's long run moves to week 8, and that week shifts. Its old km stay in week 1, not in week 2."""
    for week in range(4):
        for days_ago, km in ((1, 14), (3, 12), (5, 14)):
            log(store, days_ago + 7 * week, km)
    full, easy = (12, 14, 14), (8, 8, 10)
    plan = plans.create_plan(store, {
        "name": "Flat", "start_date": START.isoformat(), "weeks": 8, "source": "user",
        "week_meta": [{"index": 4, "kind": "deload"}, {"index": 8, "kind": "deload"}],
        "sessions": weeks_of(full, full, full, easy, full, full, full, (8, 8))}, today=TODAY)
    if injured:
        store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
    grown = in_week(plan, 2)[0]
    with pytest.raises(ValueError, match=r"week 2 plans 44 km .*\(L1b"):
        change(store, [moved_to(in_week(plan, 1)[-1], 49),
                       {"type": "shift", "days": 7, "from_date": (START + timedelta(days=49)).isoformat()},
                       {"type": "edit", "planned_id": grown["id"], "target": {**grown["target"], "distance_km": 16}}])


def test_a_run_may_move_a_day_and_the_rest_a_week(store, flat_weeks):
    """H2, the other way: the moved run isn't one that the shift found in week 2."""
    monday = (START + timedelta(days=7)).isoformat()
    out = change(store, [moved_to(sunday_run(flat_weeks), 1), {"type": "shift", "days": 7, "from_date": monday}])
    assert [w["km"] for w in _km_by_week(accepted(store, flat_weeks, out))] == [36, 0, 44, 40, 26]


@pytest.mark.parametrize("extra", ["cut", "longer", "add"])
def test_a_move_with_more_than_the_move_is_judged_on_the_real_weeks(store, flat_weeks, extra):
    plan, sunday = flat_weeks, sunday_run(flat_weeks)
    long1 = max(in_week(plan, 1), key=lambda s: s["target"]["distance_km"])
    more = {"cut": {"type": "remove", "planned_id": long1["id"]},          # week 1 loses more than moved
            "longer": to_km(plan, 2, 11.9, 14.05, 14.05)[1],               # week 2 gains more than moved
            "add": {"type": "add", "session": run(8, 0.1, 5)}}[extra]
    extra_changes = [more]
    if extra != "cut":  # the longest run gives way, so that the old 40 km would still allow the week
        extra_changes.append({"type": "edit", "planned_id": in_week(plan, 2)[-1]["id"],
                              "target": {**in_week(plan, 2)[-1]["target"], "distance_km": 13.9}})
        if extra == "add":
            extra_changes[0]["session"]["target"]["distance_km"] = 0.2
    with pytest.raises(ValueError, match=r"week 2 plans .*\(L1b"):
        change(store, [moved_to(sunday, 1), *extra_changes], sessions_per_week=5)


# --- The rule, stated on its own, against random plans and changes ---------------------------------------

def _random_plan(rng, store) -> dict | None:
    km, rows, meta = 20.0, [], []
    for w in range(rng.choice((6, 8))):
        easy = w % 4 == 3
        meta.append({"index": w + 1, "kind": "deload" if easy else "build"})
        km = km if easy else km * rng.choice((1, 1.05, 1.1, 1.25))
        if rng.random() < 0.08:
            continue  # a week without runs
        for offset, share in zip(rng.sample(range(7), 3), (0.3, 0.3, 0.4)):
            rows.append(run(7 * w + offset, round(km * share * (0.6 if easy else 1), 1), 40))
            if rng.random() < 0.06:
                del rows[-1]["target"]["distance_km"]
    if not rows:
        return None
    return plans.create_plan(store, {"name": "Random", "start_date": START.isoformat(), "weeks": len(meta),
                                     "week_meta": meta, "source": "user", "sessions": rows}, today=TODAY)


def _random_changes(rng, plan) -> list[dict]:
    open_ = [s for s in plan["sessions"] if s["status"] != "skipped"]
    out = []
    shift = None
    if rng.random() < 0.25:
        shift = ({"type": "shift", "days": rng.choice((1, 2, 3, 5, 7, 7, 14)),
                    "from_date": (START + timedelta(days=rng.randrange(7 * plan["weeks"]))).isoformat()})
    for s in rng.sample(open_, min(len(open_), rng.randint(0 if shift else 1, 4))):
        kind = rng.choice(("edit", "edit", "edit", "move", "move", "remove", "add", "lighter"))
        if kind == "edit" and s["target"].get("distance_km"):
            km = round(s["target"]["distance_km"] * rng.choice((0.4, 0.8, 0.95, 1.03, 1.1, 1.3)), 1)
            out.append({"type": "edit", "planned_id": s["id"], "target": {**s["target"], "distance_km": km}})
        elif kind == "move":
            out.append(moved_to(s, rng.choice((-3, -1, 1, 1, 2, 7))))
        elif kind == "remove":
            out.append({"type": "remove", "planned_id": s["id"]})
        elif kind == "add":
            out.append({"type": "add", "session": run(rng.randrange(7 * plan["weeks"]), rng.choice((2, 4, 8)), 30)})
        elif kind == "lighter":
            out.append({"type": "lighter", "week": s["week"], "sessions": [{"planned_id": s["id"], "remove": True}]})
    if shift:
        out.insert(rng.randint(0, len(out)), shift)
    return out


def _runs(plan) -> dict[int, tuple[date, float]]:
    return {s["id"]: (date.fromisoformat(s["date"]), s["target"].get("distance_km") or 0)
            for s in plan["sessions"] if s["status"] != "skipped"}


def _breaks_the_rule(before: dict, after: dict, changes: list[dict], limit: float) -> tuple[list[str], int]:
    """The rule in plain words: a full week that a change gave more km is at most `limit` over the full
    week before it, or over that week's old km when the only thing between them is runs that moved over.
    Km a shift brings along are not given by the change. Returns what breaks it, and how many weeks it judged."""
    week = lambda d: (d - START).days // 7
    old, new = _runs(before), _runs(after)
    for shift in (c for c in changes if c["type"] == "shift"):  # it takes the runs that were planned from that day
        first = date.fromisoformat(shift["from_date"])
        old = {i: (d + timedelta(days=shift["days"]) if d >= first else d, km) for i, (d, km) in old.items()}
    total = lambda runs, w: sum(km for d, km in runs.values() if week(d) == w)
    full = [m["kind"] == "build" for m in after["week_meta"]]
    broken, judged, base_week = [], 0, None
    for w in range(after["weeks"]):
        now, gained = total(new, w), total(new, w) - total(old, w)
        if full[w] and now and gained > 0.001:
            judged += 1
            base = 20 if base_week is None else total(new, base_week)
            if base_week is not None:
                lost = total(old, base_week) - base
                over = sum(min(km, new[i][1]) for i, (d, km) in old.items()
                           if i in new and week(d) == base_week and week(new[i][0]) == w)
                if lost <= gained + 0.001 and gained <= over + 0.001:
                    base = max(base, total(old, base_week))
            if round(now, 2) > round(base * (1 + limit), 1):
                broken.append(f"week {w + 1}: {now:g} km after {base:g} km")
        if full[w] and now:
            base_week = w
    return broken, judged


def test_no_random_change_gets_past_the_rule():
    """450 seeds, and the ones that found a fault in a longer run (83: a shift and an added run; 1674: a
    shift and a move)."""
    accepted_, judged = 0, 0
    for seed in (*range(450), 1674):
        rng = random.Random(seed)
        store = FakeStore()
        steady(store)
        injured, asked = rng.random() < 0.25, rng.random() < 0.35
        plan = _random_plan(rng, store)
        if plan is None:
            continue
        if injured:
            store.save_profile(training_profile.validate_changes({"injuries": [{"body_part": "left calf"}]}))
        limit = 0.3 if asked and not injured else 0.1
        for _ in range(4):  # changes in a row, each on what the last one left
            before = store_plan(store)
            changes = _random_changes(rng, before)
            if not changes:
                continue
            try:
                out = change(store, changes, sessions_per_week=14, **(FASTER if asked else {}))
            except ValueError:
                continue  # any other error fails the test
            after = accepted(store, before, out)
            broken, n = _breaks_the_rule(before, after, changes, limit)
            assert not broken, (seed, broken, changes, _km_by_week(before), _km_by_week(after))
            accepted_, judged = accepted_ + 1, judged + n
    assert accepted_ > 300 and judged > 60, (accepted_, judged)  # or it proves nothing


# --- What the rules allow, and the words for it (reviewer F2, C1, C4, C5) ----------------------------

def rules_with(value: float) -> dict:
    rule = plans.RULES["max_weekly_run_increase"]
    text = rule_proposals.ALLOWED["max_weekly_run_increase"]["text"](value)
    return {**plans.RULES, "max_weekly_run_increase": {**rule, "value": value, "text": text}}


@pytest.mark.parametrize("value, faster, best", [
    (0.1, False, (22, 24.2, 26.6)), (0.1, True, (26, 26, 33.8)), (0.2, False, (24, 26, 31.2)),
    (0.3, False, (26, 26, 33.8)), (0.05, False, (21, 22.1, 23.2))])
def test_the_capacity_is_the_largest_build_the_rules_accept(store, value, faster, best):
    steady(store)
    kw = {"rules": rules_with(value), "faster": faster}
    checks = check(store, *best, **kw)
    assert not l1b(checks) and checks["capacity"]["max_weekly_running_by_end_km"] == best[-1]
    assert l1b(check(store, *best[:-1], best[-1] + 0.1, **kw))


def test_the_capacity_counts_a_jump_in_the_users_own_log(store):
    for week, km in enumerate((24, 16, 16, 16, 16)):
        log(store, 2 + 7 * week, km)
    assert check(store, 26.4, faster=True)["capacity"]["max_weekly_running_by_end_km"] == 26.4


@pytest.mark.parametrize("text", [
    "none", "No", "nothing", "no pain", "No pain.", "none reported", "no injuries", "no pain or injuries",
    "No injury or pain", "no pain, no injuries", "no pain and no injury", "no injuries reported", "None mentioned",
    "no known injuries", "no pain/injury", "not injured", "nothing hurts", "n/a"])
def test_no_pain_in_other_words_is_no_pain(text):
    assert not plans._is_pain(text)


@pytest.mark.parametrize("text", [
    "sore knee", "left shin hurts a little", "no, but my knee is sore", "no pain at rest", "no pain except the calf",
    "no longer painful", "no new pain", "not much", "none today, sore yesterday", "no severe pain", "pain",
    "no injury and pain", "No, pain when running", "no injury but pain", "nothing serious", "no pain when walking",
    "not sure", "unknown", "calf, none reported", "minor", "?", "no pain right now", "injury", "no improvement"])
def test_real_or_doubtful_pain_always_counts(text):
    assert plans._is_pain(text)


def test_the_refusal_of_a_fast_start_names_the_right_period(store):
    """Oldest week first: 30, 20, 11 and 19 km. The week before the last 7 days had 11 km, not the average."""
    for days_ago, km in ((23, 30), (16, 20), (9, 11), (2, 19)):
        log(store, days_ago, km)
    [problem] = l1b(check(store, 25.9, faster=True))
    assert "15.2 km" in problem and "average" in problem and "4 weeks before" in problem and "jump" not in problem


def test_the_refusal_names_the_week_before_when_that_is_what_counts(store):
    for days_ago, km in ((23, 10), (16, 10), (9, 16), (2, 24)):
        log(store, days_ago, km)
    [problem] = l1b(check(store, 28, faster=True))
    assert "16 km" in problem and "the 7 days before" in problem and "average" not in problem


def test_the_rule_text_is_true_for_an_approved_value(store):
    text = lambda v: rules_with(v)["max_weekly_run_increase"]["text"]
    assert text(0.3).startswith("weekly running distance at most 30% above") and "only if you ask" not in text(0.3)
    assert "over two" in text(0.3) and "at most 10% with pain" in text(0.3) and "not a proven limit" in text(0.3)
    assert "only if you ask" in text(0.2) and "at most 10% with pain" in text(0.2)
    assert "only if you ask" in text(0.05) and "at most 10% with pain" not in text(0.05)


def test_with_an_approved_30_percent_no_refusal_offers_a_faster_plan(store, monkeypatch):
    steady(store)
    monkeypatch.setattr(plans, "rules_for", lambda s: rules_with(0.3))
    text = refusal(store, weeks_of((8, 8, 11), (8, 8, 11), (8, 8, 11), EASY_WEEK))
    assert "faster_than_default" not in text and "at most 26 km" in text


# --- What the coach is told -----------------------------------------------------------------------

def test_the_tools_say_when_a_faster_plan_is_allowed():
    for name in ("propose_program", "propose_plan_change"):
        tool = next(t for t in tools.TOOLS if t["name"] == name)
        field = tool["input_schema"]["properties"]["faster_than_default"]
        assert field["type"] == "boolean" and "only when the user asked" in field["description"]
        assert "faster_than_default" not in tool["input_schema"]["required"]
    desc = next(t for t in tools.TOOLS if t["name"] == "propose_program")["description"]
    changes = next(t for t in tools.TOOLS if t["name"] == "propose_plan_change")["description"]
    assert "full week two before" in changes and "pain" in changes and "stays at 10%" in changes
    assert "slower version" in desc and "ask for a faster version" in desc and "unasked" in desc
