"""The coach's plan tools (#119): propose_program and get_plan, the load rules
they apply (docs/training-plans.md section 5) and the derived status the Plan
view shows (#118). Offline, on the in-memory store."""

import json
from datetime import date, datetime, timedelta, timezone

import pytest

import api
import chat
import plans
import tools

TODAY = date(2026, 11, 18)          # a Wednesday
START = date(2026, 11, 23)          # next Monday


def day(offset: int) -> str:
    """A date `offset` days after the plan's start."""
    return (START + timedelta(days=offset)).isoformat()


def history(store, km: float = 6.0) -> None:
    """A run every other day for 30 days: 18 km in the last 7 days, longest `km`."""
    for days_ago in range(1, 30, 2):
        store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=days_ago)).isoformat(),
                              "duration_min": 36, "effort": 4, "distance_km": km})


TEMPO = "20 min at tempo effort between 10 min easy"


def run(offset: int, km: float, minutes: int = 36, effort: int = 4, kind: str | None = None) -> dict:
    """A planned run; Thursdays are tempo runs, Saturdays long runs, the rest easy (#135)."""
    weekday = (START + timedelta(days=offset)).weekday()
    kind = kind or {3: "tempo", 5: "long"}.get(weekday, "easy")
    target = {"duration_min": minutes, "effort": effort, "distance_km": km, "session_type": kind}
    if kind in ("intervals", "tempo"):
        target["workout"] = TEMPO
    return {"date": day(offset), "sport": "running", "title": kind.title() + " run", "target": target}


# Inside L1a, L1b and L2 for history(): 18.5, 19.6, 21.3 km, then a lighter week.
GOOD = [run(1, 6), run(3, 6), run(5, 6.5, 39, 5),
        run(8, 6), run(10, 6.5, 39, 5), run(12, 7.1, 43, 5),
        run(15, 6.5, 39), run(17, 7, 42, 5), run(19, 7.8, 47, 6),
        run(22, 5, 30, 3), run(24, 5, 30, 3), run(26, 6)]

# What the coach must know before proposing (#135): Tuesday, Thursday, Saturday.
ASKED = {"sessions_per_week": 3, "available_days": ["tuesday", "thursday", "saturday"],
         "injury_or_pain": "none", "user_said": ["3 days a week"]}


def body(**over) -> dict:
    return {"name": "4 weeks of running", "start_date": START.isoformat(), "weeks": 4,
            "week_meta": [{"index": 4, "kind": "deload"}],
            "rationale": "Runs grow at most 10% (L1a, P31); week 4 lighter (L2, P27).",
            "sessions": GOOD, **ASKED, **over}


def propose(store, **over):
    return plans.propose_program(store, today=TODAY, **body(**over))


# --- propose_program --------------------------------------------------------------------

def test_a_proposal_is_validated_and_never_stored(store):
    history(store)
    out = propose(store)
    assert out["proposal"] is True and out["stored"] is False
    assert store.plan_rows == [] and store.planned_rows == []
    assert out["plan"]["status"] == "proposed" and out["plan"]["source"] == "coach"
    assert out["plan"]["weekly_running_km"] == [18.5, 19.6, 21.3, 16.0]
    assert [w["kind"] for w in out["plan"]["weekly"]] == ["build", "build", "build", "deload"]
    # What Accept sends to POST /plans, which then stores it.
    assert out["accept"]["source"] == "coach" and len(out["accept"]["sessions"]) == 12
    assert any("L1a" in r and "P31" in r for r in out["rules_applied"])
    assert "taper_quality_free_days" in out["needs_source"]
    assert "taper_weeks" not in out["needs_source"]
    stored = plans.create_plan(store, out["accept"], today=TODAY)
    assert stored["status"] == "active" and len(stored["sessions"]) == 12


def test_a_run_more_than_10_percent_longer_than_recent_ones_is_refused(store):
    """L1a (P31): 6 km longest in 30 days, so 6.6 km at most."""
    history(store)
    sessions = [run(1, 6), run(3, 6), run(5, 7)] + GOOD[3:]
    with pytest.raises(ValueError, match=r"7 km run .* more than 10% longer .*\(L1a, P31\)"):
        propose(store, sessions=sessions)


def test_a_weekly_jump_over_10_percent_is_refused(store):
    """L1b (P29/P30): 18 km in the last 7 days, so 19.8 km in week 1 at most."""
    history(store)
    sessions = [run(0, 6), run(1, 6), run(3, 6), run(5, 6)] + GOOD[3:]
    with pytest.raises(ValueError, match=r"week 1 plans 24 km .* \(L1b"):
        propose(store, sessions=sessions, sessions_per_week=4,
                available_days=["monday", "tuesday", "thursday", "saturday"])


def test_a_lighter_week_doesnt_reset_the_weekly_base(store):
    """After lighter week 4, week 5 is compared with week 3, not week 4."""
    history(store)
    week5 = [run(29, 6.5), run(31, 7), run(33, 7.9, 47, 6)]  # 21.4 km <= 21.3 * 1.1
    out = propose(store, weeks=5, sessions=GOOD + week5)
    assert out["plan"]["weekly_running_km"][4] == 21.4


def test_every_4th_week_must_be_lighter(store):
    """L2 (P27): kind deload, and less planned load than the week before."""
    history(store)
    with pytest.raises(ValueError, match=r"week 4 must be a lighter week .*\(L2, P27\)"):
        propose(store, week_meta=[])
    heavy = GOOD[:9] + [run(22, 6.5, 60, 8), run(24, 6.5, 60, 8), run(26, 7, 60, 8)]
    with pytest.raises(ValueError, match="isn't below week 3"):
        propose(store, sessions=heavy)


def test_runs_need_a_distance_and_a_recent_run_to_build_from(store):
    with pytest.raises(ValueError, match="no run in the 30 days"):
        propose(store)  # no history at all: ask the user first
    history(store)
    no_km = [{**GOOD[0], "target": {"duration_min": 36, "effort": 4, "session_type": "easy"}}] + GOOD[1:]
    with pytest.raises(ValueError, match="needs a target distance_km"):
        propose(store, sessions=no_km)


def test_a_refusal_says_what_the_rules_allow(store):
    """So the coach can say plainly when a goal can't be reached in time."""
    history(store)
    with pytest.raises(ValueError) as e:
        propose(store, sessions=[run(1, 6), run(3, 6), run(5, 18)] + GOOD[3:])
    capacity = json.loads(str(e.value).split("Capacity: ", 1)[1])
    assert capacity["longest_run_30d_km"] == 6.0
    assert capacity["max_long_run_by_end_km"] == round(6 * 1.1 ** 3, 1)  # 3 build weeks
    assert "change it or tell the user plainly" in str(e.value)


def test_a_goal_date_sets_the_end_and_a_plan_starts_on_monday(store):
    history(store)
    goal = store.insert_goal({"kind": "run_pace", "band": "over_15km", "target_pace": 6.5,
                              "target_date": day(27), "created_on": TODAY.isoformat()})
    out = propose(store, weeks=None, goal_id=goal["id"])
    assert out["plan"]["weeks"] == 4 and out["goal"]["id"] == goal["id"]
    with pytest.raises(ValueError, match="starts on a Monday"):
        propose(store, start_date=day(1))


def test_one_plan_at_a_time(store):
    history(store)
    plans.create_plan(store, propose(store)["accept"], today=TODAY)
    with pytest.raises(ValueError, match="already has a plan .* propose_plan_change .* leave or finish this one"):
        propose(store)


def test_a_taper_cuts_running_by_at_least_40_percent(store):
    """L3 (#172, P34/P35): GOOD's week 4 keeps 16 of week 3's 21.3 km (75%),
    fine as a lighter week but too much for a taper; 12 km (56%) is a taper."""
    history(store)
    with pytest.raises(ValueError, match=r"the taper in week 4 averages 16\.0 km .* \(L3, P34/P35\)"):
        propose(store, week_meta=[{"index": 4, "kind": "taper"}])
    taper = GOOD[:9] + [run(22, 3.5, 25, 4), run(24, 4, 25, 6, kind="tempo"), run(26, 4.5, 28, 3)]
    out = propose(store, week_meta=[{"index": 4, "kind": "taper"}], sessions=taper)
    assert out["plan"]["weekly_running_km"][3] == 12.0
    assert not any("keep intensity" in n or "keep frequency" in n for n in out["notes"])


def test_the_tool_runs_through_run_tool_and_stays_unstored_with_auto_save(store):
    """Q5: the setting only changes how sessions are stored, never plans."""
    history(store)
    for auto_save in (False, True):
        assert "propose_program" in [t["name"] for t in tools.tools_for(auto_save)]
    # `today` pins the date (the coach's calls use the real one).
    out = json.loads(tools.run_tool(store, "propose_program", {**body(), "today": TODAY}))
    assert out["stored"] is False and store.plan_rows == []
    # /chat returns it as a proposal for the card, not as a logged session.
    turn = [{"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "propose_program",
                                                "input": body()}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1",
                                          "content": json.dumps(out)}]}]
    assert api.tool_results(turn, "propose_program") == [out]
    assert api.logged_sessions(turn) == []


# --- Asking first, session types and intensity (#135) -------------------------------------

def test_without_days_frequency_or_pain_the_coach_must_ask(store):
    history(store)
    for missing in ("sessions_per_week", "available_days", "injury_or_pain"):
        with pytest.raises(ValueError, match=f"missing {missing}: ask the user in one short message"):
            propose(store, **{missing: None})
    with pytest.raises(ValueError, match="weekday names"):
        propose(store, available_days=["someday"])


def test_sessions_fall_on_the_users_days_and_count(store):
    history(store)
    with pytest.raises(ValueError, match=r"is a Thursday, not one of the user's days \(Tuesday, Saturday\)"):
        propose(store, available_days=["tue", "Sat"])
    with pytest.raises(ValueError, match="week 1 has 3 sessions; the user said 2 a week"):
        propose(store, sessions_per_week=2)


def test_every_session_has_load_and_every_run_a_type_and_quality_a_workout(store):
    history(store)
    no_effort = [{**GOOD[0], "target": {**GOOD[0]["target"], "effort": None}}] + GOOD[1:]
    with pytest.raises(ValueError, match="needs duration_min and effort"):
        propose(store, sessions=no_effort)
    no_type = [{**GOOD[0], "target": {k: v for k, v in GOOD[0]["target"].items() if k != "session_type"}}] + GOOD[1:]
    with pytest.raises(ValueError, match="needs a session_type"):
        propose(store, sessions=no_type)
    bare_tempo = [GOOD[0], {**GOOD[1], "target": {k: v for k, v in GOOD[1]["target"].items() if k != "workout"}}] + GOOD[2:]
    with pytest.raises(ValueError, match="a tempo session needs a concrete workout"):
        propose(store, sessions=bare_tempo)


def test_session_types_and_workouts_are_part_of_the_target():
    t = plans.validate_target("running", {"session_type": "intervals", "workout": " 6 x 800 m at 10 km pace, 90 s jog rest "})
    assert t == {"session_type": "intervals", "workout": "6 x 800 m at 10 km pace, 90 s jog rest"}
    with pytest.raises(ValueError, match="session_type must be one of"):
        plans.validate_target("running", {"session_type": "sprint"})
    with pytest.raises(ValueError, match="not valid for this climbing session"):
        plans.validate_target("climbing", {"session_type": "easy"})
    assert plans.validate_target("climbing", {"workout": "4 x 4 on the blues"}) == {"workout": "4 x 4 on the blues"}


def all_easy(sessions=GOOD):
    """The same runs, every one easy (no quality session)."""
    offsets = [(date.fromisoformat(r["date"]) - START).days for r in sessions]
    return [run(o, r["target"]["distance_km"], r["target"]["duration_min"], r["target"]["effort"], kind="easy")
            for o, r in zip(offsets, sessions)]


# With pain: week 1 without a quality session, tempo from week 2 on.
EASY_START = all_easy(GOOD[:3]) + GOOD[3:]


def test_intensity_is_summarised_and_quality_is_required_without_pain(store):
    """#147: without pain, a build week with 3+ runs needs a quality session.
    The easy share (L8, P36) is shown, not checked; the other L8 numbers
    still need a source."""
    history(store)
    out = propose(store)
    assert out["intensity"][0] == {"week": 1, "runs": 3, "quality_sessions": 1, "easy_share": round(12.5 / 18.5, 2)}
    with pytest.raises(ValueError, match=r"week 1 has 3 runs and no quality session: add one \(strides, tempo or intervals\)"):
        propose(store, sessions=all_easy())
    # A lighter week needn't have one: only weeks 1-3 are named.
    with pytest.raises(ValueError) as e:
        propose(store, sessions=all_easy())
    assert "week 4 has" not in str(e.value)
    assert plans.RULES["easy_share_min"]["status"] == "sourced"  # yet week 1 is at 0.68: never refused
    for k in ("quality_sessions_per_week_max", "taper_quality_free_days"):
        assert plans.RULES[k] == {"value": None, "status": "needs source", "sources": []}


def test_what_the_user_said_and_their_pain_shape_the_result(store):
    history(store)
    out = propose(store, sessions=EASY_START, injury_or_pain="sore calves",
                  user_said=["I have sore calves", "3 days a week"])
    assert out["context"] == {"sessions_per_week": 3, "available_days": ["tuesday", "thursday", "saturday"],
                              "injury_or_pain": "sore calves", "user_said": ["I have sore calves", "3 days a week"]}
    assert any("never diagnose" in n and "physiotherapist" in n for n in out["notes"])
    assert not any("physiotherapist" in n for n in propose(store)["notes"])  # "none": no such note


def test_no_regular_plan_during_an_injury_pause(store):
    history(store)
    store.pauses.append({"id": 1, "start_date": TODAY.isoformat(), "planned_end": None, "ended_on": None,
                         "reason": "injury", "body_part": "calf", "pain": 4})
    with pytest.raises(ValueError, match="injury pause: propose no regular plan.*physiotherapist"):
        propose(store)
    # The coach has no tool to end a pause: when the injury is over, it points to End break.
    with pytest.raises(ValueError, match="say it is over.*End break.*you can't end it"):
        propose(store)
    store.pauses[0]["reason"] = "travel"  # a travel pause doesn't block a plan for later
    propose(store)


# --- The starting point, stated runs and quality with pain (#147) --------------------------

def test_week_one_starts_near_current_form_not_below_it(store):
    """The load rules cap increases; they are never a reason to start lower."""
    history(store)  # longest 6 km, about 21 km a week over 4 weeks
    tiny = [run(1, 2), run(3, 2, kind="tempo"), run(5, 3)] + GOOD[3:]
    with pytest.raises(ValueError, match=r"week 1's longest run \(3 km\) starts far below the recent longest \(6 km\)"):
        propose(store, sessions=tiny)
    with pytest.raises(ValueError, match=r"week 1 plans 7 km of running, far below the recent weekly average \(21.0 km\)"):
        propose(store, sessions=tiny)
    out = propose(store)
    assert out["capacity"]["start_long_run_km_at_least"] == 4.8  # 80% of 6
    assert out["capacity"]["start_weekly_km_at_least"] == 14.7  # 70% of 21
    assert out["capacity"]["running_weekly_avg_28d_km"] == 21.0
    assert plans.RULES["start_floor"]["status"] == "app default"  # never cited as research


def test_with_pain_the_floor_is_lower(store):
    history(store)
    week1 = [run(1, 3.5), run(3, 3.5, kind="tempo"), run(5, 4)]  # 11 km, long 4 km
    with pytest.raises(ValueError, match="starts far below"):
        propose(store, sessions=week1 + GOOD[3:])
    # With pain, hard sessions wait, and the floor is 60% of the longest run;
    # from that lower start the weeks grow within 10% again.
    later = all_easy([run(8, 3.5), run(10, 4), run(12, 4.5), run(15, 4), run(17, 4), run(19, 5)])
    lighter = [run(22, 3, 20, 3, kind="easy"), run(24, 3, 20, 3, kind="easy"), run(26, 3, 20, 3, kind="easy")]
    out = propose(store, sessions=all_easy(week1) + later + lighter,
                  injury_or_pain="slight knee pain", pain_level=1)
    assert out["capacity"]["start_long_run_km_at_least"] == 3.6  # 60% of 6


def test_week_one_compares_with_the_four_week_average_not_one_light_week(store):
    """One light last week doesn't drag the L1b base below the usual."""
    for days_ago in range(7, 26, 2):  # nothing in the last 7 days, and no break of 14 days before the plan's first run
        store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=days_ago)).isoformat(),
                              "duration_min": 36, "effort": 4, "distance_km": 6.0})
    steady = [run(1, 5), run(3, 5), run(5, 6),            # 16 km: within 10% of the 15 km average
              run(8, 5), run(10, 5.5), run(12, 6.5),       # 17 km
              run(15, 5.5), run(17, 6), run(19, 7),        # 18.5 km
              run(22, 4, 24, 3), run(24, 4, 24, 3), run(26, 5, 24, 3)]
    out = propose(store, sessions=steady)  # compared with the 4-week average, not the empty last week
    assert out["capacity"]["running_last_7d_km"] == 0
    assert out["capacity"]["running_weekly_avg_28d_km"] == 15.0
    assert out["plan"]["weekly_running_km"][:3] == [16.0, 17.0, 18.5]


def test_a_run_the_user_mentions_counts_as_the_baseline(store):
    history(store)  # logged longest 6 km
    longer = [run(1, 6), run(3, 6), run(5, 8.5, 51, 5)] + GOOD[3:]
    with pytest.raises(ValueError, match="more than 10% longer"):
        propose(store, sessions=longer)
    out = propose(store, sessions=longer, recent_runs=[{"km": 8, "days_ago": 5}])
    assert out["context"]["baseline_from_user"] == ["8 km 5 days ago (stated in chat)"]
    assert out["capacity"]["longest_run_30d_km"] == 8.0
    assert any("runs the user stated" in n and "say so in the reason" in n for n in out["notes"])
    for bad, message in (([{"km": 8, "days_ago": 31}], "between 0 and 30"),
                         ([{"km": 8}], "days_ago must be a whole number"),
                         ([{"km": 0, "days_ago": 2}], "between 0 and 100"),
                         ([{"km": 8, "days_ago": 2, "pb": True}], "km and days_ago")):
        with pytest.raises(ValueError, match=message):
            propose(store, sessions=longer, recent_runs=bad)


def test_the_profile_longest_run_counts_only_if_said_in_the_last_30_days(store):
    import training_profile as tp
    history(store)
    longer = [run(1, 6), run(3, 6), run(5, 8.5, 51, 5)] + GOOD[3:]
    store.now = datetime(2026, 10, 10, tzinfo=timezone.utc)  # 39 days before TODAY
    store.save_profile(tp.validate_changes({"longest_run_km": 8}))
    with pytest.raises(ValueError, match="more than 10% longer"):
        propose(store, sessions=longer)
    store.now = datetime(2026, 11, 15, tzinfo=timezone.utc)
    store.save_profile(tp.validate_changes({"longest_run_km": 8}))
    out = propose(store, sessions=longer)
    assert out["context"]["baseline_from_user"] == [
        "8 km longest recent run (from the profile, updated 2026-11-15; counts for the longest run only)"]


def test_strides_count_as_quality(store):
    history(store)
    strides = [{**r, "target": {**r["target"], "session_type": "strides", "workout": "easy 6 km with 6 x 20 s strides"}}
               if r["target"]["session_type"] == "tempo" else r for r in GOOD]
    assert propose(store, sessions=strides)["intensity"][0]["quality_sessions"] == 1


def test_with_pain_hard_sessions_wait_and_stop_above_two(store):
    history(store)
    pain = {"injury_or_pain": "slight pain in right knee"}
    with pytest.raises(ValueError, match=r"week 1 has a quality session with reported pain \(the first week\)"):
        propose(store, **pain, pain_level=1)
    out = propose(store, sessions=EASY_START, **pain, pain_level=1)  # tempo from week 2: fine at 1/10
    assert any("only while pain stays at or below 2/10" in n and "say this in the reason" in n for n in out["notes"])
    with pytest.raises(ValueError, match=r"week 2 has a quality session with reported pain \(pain at 3/10\)"):
        propose(store, sessions=EASY_START, **pain, pain_level=3)
    assert propose(store, sessions=all_easy(), **pain, pain_level=3)["context"]["pain_level"] == 3


def test_the_coach_is_told_never_to_change_the_goal_or_start_low():
    # The goal rule is for plans and plan changes, so it is in the prompt; the
    # start rule is used while filling in propose_program, so it is in its description.
    desc = next(t for t in tools.TOOLS if t["name"] == "propose_program")["description"]
    assert "START NEAR CURRENT FORM" in desc and "keep the goal" in desc
    assert "recent_runs" in desc and "PBs" in desc
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    assert "Never change their goal (e.g. half marathon to 5 km) without asking" in prompt
    assert "doesn't set the start" in prompt  # the example


def test_the_coach_is_told_to_ask_first():
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    assert "Ask only for what is missing, all in one short message" in prompt
    # propose_program refuses a plan without injury_or_pain, so the coach asks for it too.
    assert "and any injury or pain. Ask only for what is missing" in prompt
    # Pain the user already described is not a reason to ask again (#135 eval regression).
    assert "Pain or an injury the user already described is enough" in prompt
    # Severe pain is the exception: no plan, rest and a professional (the Safety
    # rule's referral wording stays as it was).
    # One place (Plans) splits pain now, severe pain and pain that is gone.
    assert "Pain they have now gets a conservative plan" in prompt
    assert "severe, sharp or worsening pain gets no plan: say to rest and see a physiotherapist or a doctor" in prompt
    assert "conservative plan" not in chat.SYSTEM_PROMPT.split("# Safety")[1]
    assert "if pain persists or gets worse, suggest seeing a physiotherapist or a doctor" in prompt
    # Pain the user says is gone: no questions, no cap, one line, and the profile cleared by proposal.
    assert "Pain they say is gone" in prompt and "is resolved" in prompt
    assert "no questions about it and no conservative cap" in prompt
    assert "one line saying to stop and tell you if it comes back" in prompt
    assert "If their profile still lists it, propose clearing it with propose_profile_update" in prompt
    desc = next(t for t in tools.TOOLS if t["name"] == "propose_program")["description"]
    assert "never guessed" in desc and "user_said" in desc and "quality sessions" in desc
    # Left out, injury_or_pain falls back to the profile, so a resolved pain is passed as 'none'.
    pain = next(t for t in tools.TOOLS if t["name"] == "propose_program")["input_schema"]["properties"]
    assert "'none' (also when they say it is gone)" in pain["injury_or_pain"]["description"]


def test_the_coach_is_told_plans_need_accept_and_the_ratio_is_only_a_warning():
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    assert "only the user's Accept saves it" in prompt and "save it" in prompt
    assert "propose one unasked" in prompt
    load = next(t for t in tools.TOOLS if t["name"] == "get_training_load")["description"]
    assert "rough warning signal" in load and "never call any range of it safe" in load
    assert "0.8-1.3" not in load and "moderate range" not in load


# --- Derived status and get_plan -------------------------------------------------------------

def test_status_done_today_upcoming_not_done_skipped_paused(store):
    history(store)
    plan = plans.create_plan(store, propose(store)["accept"], today=TODAY)
    ids = [s["id"] for s in plan["sessions"]]
    # Week 1: the Tuesday run done (a run logged that day, linked), Thursday skipped.
    done = store.insert_session({"sport": "running", "date": day(1), "duration_min": 40, "effort": 5,
                                 "distance_km": 6.2})
    plans.link_planned(store, ids[0], done)
    plans.skip_planned(store, ids[1], "Travel")
    # A pause over week 3's Thursday.
    store.pauses.append({"id": 1, "start_date": day(16), "planned_end": day(18), "ended_on": None,
                         "reason": "illness"})
    out = plans.get_plan(store, plan["id"], today=date.fromisoformat(day(5)))  # Saturday, week 1
    state = {s["id"]: s["state"] for s in out["sessions"]}
    assert state[ids[0]] == "done" and out["sessions"][0]["done"]["distance_km"] == 6.2
    assert state[ids[1]] == "skipped"
    assert state[ids[2]] == "today"
    assert state[ids[3]] == "upcoming"
    assert state[ids[7]] == "paused"
    assert out["current_week"] == 1
    later = plans.get_plan(store, plan["id"], today=date.fromisoformat(day(9)))
    assert {s["id"]: s["state"] for s in later["sessions"]}[ids[2]] == "not_done"


def test_only_a_linked_session_makes_a_planned_one_done(store):
    """#117 replaces the temporary rule (same sport, same day counts as done):
    a session that isn't linked counts for nothing."""
    history(store)
    plan = plans.create_plan(store, propose(store)["accept"], today=TODAY)
    store.insert_session({"sport": "running", "date": day(1), "duration_min": 40, "effort": 5,
                          "distance_km": 6})
    out = plans.get_plan(store, plan["id"], today=date.fromisoformat(day(2)))
    assert [s["state"] for s in out["sessions"] if s["date"] == day(1)] == ["not_done"]


def test_get_plan_for_the_coach(store):
    assert plans.plan_for_coach(store, today=TODAY) == {"plan": None}
    history(store)
    plan = plans.create_plan(store, propose(store)["accept"], today=TODAY)
    out = json.loads(json.dumps(plans.plan_for_coach(store, today=date.fromisoformat(day(2)))))
    assert out["plan"]["id"] == plan["id"] and out["plan"]["current_week"] == 1
    assert len(out["this_and_next_week"]) == 6  # weeks 1 and 2
    assert "get_plan" in [t["name"] for t in tools.TOOLS]
