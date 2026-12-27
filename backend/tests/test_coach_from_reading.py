"""The faults the user found in 30 read chats (docs/sessions/okt-7.md): each rule
that code can decide, in code. The chats themselves stay out of the repo."""

import json
import random
from datetime import date, timedelta

import pytest

from fastapi.testclient import TestClient

import api
import chat
import clock
import europepmc
import grades
import log_facts
import plans
import tools
import training_profile as tp
from test_plan_changes import TODAY, accept, build, propose, session

MONDAY = date(2026, 11, 23)


def hang(offset, title="Hangboard", effort=5, sport="climbing", **target):
    return {"date": (MONDAY + timedelta(days=offset)).isoformat(), "sport": sport, "title": title,
            "target": {"duration_min": 20, "effort": effort, **target}}


def program(store, sessions, pain="none", spw=7, **kw):
    return plans.propose_program(store, today=TODAY, name="Fingers", start_date=MONDAY.isoformat(), weeks=4,
                                 week_meta=[{"index": 4, "kind": "deload"}], rationale="Finger strength.",
                                 sessions_per_week=spw, available_days=list(plans.WEEKDAYS), injury_or_pain=pain,
                                 sessions=sessions, **kw)


def spread(step, title="Hangboard"):
    return [hang(d, title, 5 if d < 21 else 4) for d in range(0, 28, step)]


# --- 1a: finger load and hard sessions with pain, in every sport ---------------------------

@pytest.mark.parametrize("pain", ["one finger is a bit sore, normal when you climb", "sore elbow", "skulder verker litt",
                                  "something hurts a little"])
@pytest.mark.parametrize("title", ["Hangboard", "Easy fingerboard", "Max hangs", "Fingerbrett"])
def test_no_hangboard_while_something_the_hands_use_hurts(store, pain, title):
    with pytest.raises(ValueError, match="no hangboard until the pain is gone"):
        program(store, [hang(1, title), hang(22, title, 4)], pain, spw=2)


def test_leg_pain_does_not_stop_hangboard_and_the_workout_text_counts(store):
    assert program(store, [hang(1), hang(4), hang(22, effort=4)], "left shin, 2 out of 10")["proposal"]
    with pytest.raises(ValueError, match="no hangboard"):
        program(store, [hang(1, "Finger care", workout="6 x 10 s dead hangs")], "finger")


def test_a_finger_injury_in_the_profile_counts_when_the_coach_says_none(store):
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "ring finger", "pain": 2}]}))
    with pytest.raises(ValueError, match="the profile lists ring finger"):
        program(store, [hang(1)])


# From the eval runs of 24 and 25 December 2026: healed calves counted as pain, so the plan lost its strides.
@pytest.mark.parametrize("said", ["none, calves are fine now", "none; user says calves are fine now",
                                  "none (user says calves are fine now)", "none today, sore yesterday",
                                  "no pain, calves are fine now", "no, but my knee is sore", "no pain at rest"])
def test_none_with_a_remark_is_sent_back_and_never_read_as_no_pain(store, said):
    with pytest.raises(ValueError, match="exactly 'none'"):
        program(store, spread(3), pain=said)
    move = {"type": "move", "planned_id": session(build(store), "Tempo run")["id"],
            "date": (TODAY + timedelta(days=10)).isoformat()}
    with pytest.raises(ValueError, match="exactly 'none'"):
        propose(store, [move], injury_or_pain=said)
    assert plans._is_pain(said)  # a stored plan still reads it on the safe side


def test_accept_takes_a_card_from_before_and_a_profile_text_as_they_are(store):
    easy = session(build(store), "Easy run", week=2)
    move = {"type": "move", "planned_id": easy["id"], "date": (date.fromisoformat(easy["date"]) + timedelta(days=1)).isoformat()}
    card = propose(store, [move], injury_or_pain="calves")
    card["accept"]["context"]["injury_or_pain"] = "none, calves are fine now"
    assert accept(store, card)
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "none right now", "pain": 1}]}))
    assert plans._change_context(store)["injury_or_pain"] == "none right now"


def test_healthy_fingers_still_get_rest_days(store):
    with pytest.raises(ValueError, match="never two days in a row"):
        program(store, spread(1))
    with pytest.raises(ValueError, match="at most 3"):
        program(store, [hang(0), hang(2), hang(4), hang(6)])
    assert program(store, spread(7) + [hang(d + 3) for d in (0, 7, 14)])["proposal"]


def test_hard_climbing_waits_with_pain_like_quality_runs(store):
    hard = [hang(1, "Limit bouldering", 8)]
    with pytest.raises(ValueError, match="hard climbing session"):
        program(store, hard, "sore knee")
    later = [hang(1, "Easy climbing", 4), hang(9, "Limit bouldering", 8)]
    with pytest.raises(ValueError, match="pain at 3/10"):
        program(store, later, "sore knee", pain_level=3)
    assert program(store, later, "sore knee", pain_level=2)["proposal"]
    assert program(store, hard)["proposal"]


def test_a_saved_coach_plan_is_checked_for_finger_pain_again(store):
    out = program(store, [hang(1)])
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "finger", "pain": 4}]}))
    with pytest.raises(ValueError, match="no hangboard"):
        plans.create_plan(store, out["accept"], today=TODAY)
    own = {**out["accept"], "source": "user"}
    with pytest.raises(ValueError, match="new since this card: finger"):  # the card did not show the warning about it
        plans.create_plan(store, own, today=TODAY)
    own["context"] = {**own["context"], "injuries_seen": plans._injuries_key(store.get_profile()["injuries"])}
    plans.create_plan(store, own, today=TODAY)  # their own plan is theirs


def test_a_change_adds_no_hard_session_while_something_hurts(store):
    plan = build(store)
    easy = session(plan, "Easy run", 2)
    to_intervals = [{"type": "edit", "planned_id": easy["id"], "title": "Intervals", "target": {
        **easy["target"], "session_type": "intervals", "workout": "5 x 800 m, 90 s jog"}}]
    with pytest.raises(ValueError, match="while something hurts"):
        propose(store, to_intervals, injury_or_pain="shin, fine when warm")
    assert propose(store, to_intervals)["change_proposal"]


def test_with_pain_no_session_gets_harder_or_comes_sooner(store):
    """A swap keeps the number of hard sessions, so each session is compared with itself."""
    plan = build(store)
    tempo, easy = session(plan, "Tempo run", 2), session(plan, "Easy run", 2)
    sooner = (date.fromisoformat(tempo["date"]) - timedelta(days=1)).isoformat()
    for change in ({"type": "edit", "planned_id": tempo["id"], "target": {
                        **tempo["target"], "effort": 9, "session_type": "intervals", "workout": "8 x 400 m"}},
                   {"type": "edit", "planned_id": easy["id"], "target": {**easy["target"], "effort": 9}},
                   {"type": "move", "planned_id": tempo["id"], "date": sooner}):
        with pytest.raises(ValueError, match="while something hurts"):
            propose(store, [change], injury_or_pain="shin", pain_level=8)
    with pytest.raises(ValueError, match="while something hurts"):  # one out, one in
        propose(store, [{"type": "remove", "planned_id": tempo["id"]},
                        {"type": "edit", "planned_id": easy["id"], "target": {
                            **easy["target"], "session_type": "tempo", "workout": "20 min tempo"}}], injury_or_pain="shin")
    later = (date.fromisoformat(tempo["date"]) + timedelta(days=1)).isoformat()
    assert propose(store, [{"type": "move", "planned_id": tempo["id"], "date": later}], injury_or_pain="shin")


def test_hangboard_in_a_plan_gets_no_longer_with_a_sore_finger(store):
    out = program(store, [hang(1), hang(8), hang(22, effort=4)])
    plan = plans.create_plan(store, out["accept"], today=TODAY)
    planned = plan["sessions"][0]
    edit = [{"type": "edit", "planned_id": planned["id"], "target": {"duration_min": 40, "effort": 5}}]
    with pytest.raises(ValueError, match="while something hurts"):
        propose(store, edit, injury_or_pain="sore finger", pain_level=1)
    assert propose(store, [{"type": "edit", "planned_id": planned["id"], "target": {"duration_min": 10, "effort": 3}}],
                   injury_or_pain="sore finger")


def test_an_injury_that_comes_before_accept_counts(store):
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calves", "pain": 3}]}))
    out = program(store, [hang(1, "Limit bouldering", 8), hang(22, "Easy climbing", 4)])  # calves are fine now
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calves", "pain": 3}, {"body_part": "knee", "pain": 4}]}))
    with pytest.raises(ValueError, match="hard climbing session"):
        plans.create_plan(store, out["accept"], today=TODAY)
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calves", "pain": 3}]}))
    assert plans.create_plan(store, out["accept"], today=TODAY)["id"]


@pytest.fixture
def http(store):
    api.app.dependency_overrides[api.get_store] = lambda: store
    yield TestClient(api.app)
    api.app.dependency_overrides.clear()


KNEE = {"body_part": "knee", "pain": 4}


def test_an_injury_that_comes_before_accept_counts_over_http(store, http, monkeypatch):
    """R8 of the second review: the API dropped the field, so the check never ran in the app."""
    monkeypatch.setattr(clock, "today", lambda: TODAY)
    out = program(store, [hang(1, "Limit bouldering", 8), hang(22, "Easy climbing", 4)])
    store.save_profile(tp.validate_changes({"injuries": [KNEE]}))
    refused = http.post("/plans", json=out["accept"])
    assert refused.status_code == 422 and "hard climbing session" in refused.text
    assert store.plans() == []


def test_an_injury_that_comes_before_a_change_is_accepted_counts(store):
    """R9 of the second review."""
    plan = build(store)
    easy = session(plan, "Easy run", 2)
    out = propose(store, [{"type": "edit", "planned_id": easy["id"], "title": "Intervals", "target": {
        **easy["target"], "session_type": "intervals", "workout": "5 x 800 m, 90 s jog"}}], injury_or_pain="none")
    store.save_profile(tp.validate_changes({"injuries": [KNEE]}))
    with pytest.raises(ValueError, match="while something hurts"):
        accept(store, out)
    store.save_profile(tp.validate_changes({"injuries": []}))
    assert accept(store, out)["applied"]


def test_only_a_new_or_worse_injury_stops_accept(store):
    """R15 of the second review: an injury that gets better is no reason to refuse."""
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "calves", "pain": 3}, KNEE]}))
    out = program(store, [hang(1, "Limit bouldering", 8), hang(22, "Easy climbing", 4)])
    for injuries, ok in (([{"body_part": "calves", "pain": 5}, KNEE], False),
                         ([{"body_part": "calves", "pain": 3}, {"body_part": "knee", "pain": 1}], True)):
        store.save_profile(tp.validate_changes({"injuries": injuries}))
        if ok:
            assert plans.create_plan(store, out["accept"], today=TODAY)["id"]
        else:
            with pytest.raises(ValueError, match="hard climbing session"):
                plans.create_plan(store, out["accept"], today=TODAY)


def test_a_run_called_easy_at_a_hard_effort_is_hard_with_pain(store):
    """R10 of the second review."""
    for days_ago in range(1, 30, 2):
        store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=days_ago)).isoformat(),
                              "duration_min": 36, "effort": 4, "distance_km": 6.0})
    def runs_at(effort):
        return [hang(d, "Easy run", effort if d == 1 else 4 if d < 21 else 3, "running", session_type="easy",
                     distance_km=6 if d < 21 else 4, duration_min=36 if d < 21 else 24)
                for d in (1, 3, 5, 8, 10, 12, 15, 17, 19, 22, 24, 26)]
    assert program(store, runs_at(4), "shin", spw=3, pain_level=8)["proposal"]
    with pytest.raises(ValueError, match="hard running session"):
        program(store, runs_at(9), "shin", spw=3, pain_level=8)


def test_other_hangs_are_no_easier_hangboard(store):
    """R11 of the second review."""
    out = program(store, [hang(1, workout="3 x 10 s"), hang(22, effort=4)])
    planned = plans.create_plan(store, out["accept"], today=TODAY)["sessions"][0]
    edit = [{"type": "edit", "planned_id": planned["id"], "target": {
        "duration_min": 20, "effort": 5, "workout": "10 x 10 s max hangs, 20 kg added"}}]
    with pytest.raises(ValueError, match="while something hurts"):
        propose(store, edit, injury_or_pain="sore finger")


def test_a_heavier_hang_by_template_or_title_is_no_easier_one(store):
    """R23 of the third review."""
    store.template_rows = [{"id": 7, "name": "Fingerboard", "sport": "climbing", "fields": []}]
    old = {"sport": "climbing", "title": "Fingers", "template_id": 7, "target": {"duration_min": 20, "effort": 5, "workout": "3 x 10 s"}}
    heavier = {**old, "target": {**old["target"], "workout": "10 x 10 s, 20 kg added"}}
    assert not plans._only_lowers(old, heavier, store.template_rows)
    light = {**old, "template_id": None, "title": "Light hangs"}
    assert not plans._only_lowers(light, {**light, "title": "Max hangs, 20 kg added"})
    assert plans._only_lowers(light, {**light, "target": {**old["target"], "duration_min": 10}})


def test_an_injury_without_a_number_hides_no_strong_one(store):
    """R21 and R25 of the third review."""
    knee, ankle = {"body_part": "knee", "pain": 8}, {"body_part": "ankle"}
    assert (plans._worst([knee, {**ankle, "pain": None}]), plans._worst([{**knee, "pain": 1}, {**ankle, "pain": None}]),
            plans._worst([{**knee, "pain": 1}, {**ankle, "pain": 2}]), plans._worst([])) == (8, None, 2, None)
    out = program(store, [hang(1, "Easy climbing", 4), hang(9, "Limit bouldering", 8), hang(22, "Easy climbing", 4)])
    store.save_profile(tp.validate_changes({"injuries": [knee, ankle]}))
    with pytest.raises(ValueError, match="hard climbing session"):
        plans.create_plan(store, out["accept"], today=TODAY)


def test_a_low_pain_hides_no_injury_without_a_number_in_a_change(store):
    plan = build(store)
    easy = session(plan, "Easy run", 2)
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "ankle", "pain": 1}, {"body_part": "knee"}]}))
    with pytest.raises(ValueError, match="while something hurts"):
        propose(store, [{"type": "edit", "planned_id": easy["id"], "title": "Intervals", "target": {
            **easy["target"], "session_type": "intervals", "workout": "5 x 800 m, 90 s jog"}}])


@pytest.mark.parametrize("old, new, less", [
    ({"distance_km": 8, "duration_min": 45, "effort": 7, "session_type": "tempo", "workout": "20 min tempo"},
     {"distance_km": 7, "duration_min": 40, "effort": 7, "session_type": "intervals", "workout": "6 x 800 m"}, False),
    ({"distance_km": 8, "duration_min": 45, "effort": 8, "session_type": "intervals", "workout": "8 x 400 m"},
     {"distance_km": 8, "duration_min": 44, "effort": 8, "session_type": "intervals", "workout": "12 x 400 m"}, False),
    ({"distance_km": 8, "duration_min": 45, "effort": 8, "session_type": "intervals", "workout": "8 x 400 m"},
     {"distance_km": 5, "duration_min": 25, "effort": 8, "session_type": "intervals", "workout": "4 x 400 m"}, True),
    ({"distance_km": 8, "session_type": "intervals", "workout": "8 x 400 m"},
     {"distance_km": 5, "session_type": "intervals", "workout": "4 x 400 m"}, True),
    ({"distance_km": 8, "duration_min": 45, "effort": 8, "session_type": "intervals", "workout": "8 x 400 m"},
     {"distance_km": 7.5, "duration_min": 42, "effort": 7, "session_type": "tempo", "workout": "15 min tempo"}, True)])
def test_new_words_for_a_hard_run_are_less_only_when_the_run_is(old, new, less):
    """R22 and R27 of the third review."""
    a, b = ({"sport": "running", "title": "Run", "target": t} for t in (old, new))
    assert plans._only_lowers(a, b) is less


def test_a_hard_session_that_was_there_is_no_new_problem(store):
    """R26 of the third review: the message named only the week's first hard session."""
    plan = build(store)
    long2 = next(p for p in store.planned_rows if p["id"] == session(plan, "Long run", 2)["id"])
    long2["target"] = {**long2["target"], "effort": 7}
    day = (date.fromisoformat(long2["date"]) - timedelta(days=1)).isoformat()
    store.planned_rows.append({**long2, "id": 99, "date": day, "sport": "climbing", "title": "Limit bouldering",
                               "target": {"duration_min": 60, "effort": 8}})
    assert propose(store, [{"type": "remove", "planned_id": 99}, {"type": "shift", "days": 7}], injury_or_pain="shin", pain_level=5)


def test_a_tempo_run_needs_its_workout_also_when_it_gets_shorter(store):
    """R14 of the second review."""
    tempo = session(build(store), "Tempo run", 2)
    edit = {"distance_km": 5, "duration_min": 30, "effort": 4, "session_type": "tempo"}
    with pytest.raises(ValueError, match="concrete workout"):
        propose(store, [{"type": "edit", "planned_id": tempo["id"], "target": edit}])


def test_fewer_intervals_are_easier_also_with_pain(store):
    """R16 of the second review."""
    plan = build(store)
    row = next(p for p in store.planned_rows if p["id"] == session(plan, "Tempo run", 2)["id"])
    row["target"] = {"distance_km": 6.5, "duration_min": 45, "effort": 8, "session_type": "intervals", "workout": "8 x 400 m"}

    def edit(**target):
        return [{"type": "edit", "planned_id": row["id"], "target": {**row["target"], **target}}]
    assert propose(store, edit(distance_km=4, duration_min=25, effort=7, workout="4 x 400 m"), injury_or_pain="shin")
    with pytest.raises(ValueError, match="while something hurts"):
        propose(store, edit(workout="16 x 400 m"), injury_or_pain="shin")


@pytest.mark.parametrize("pain, loads", [
    ("tweaked my bicep on a heel hook", True), ("knee sore after a heel hook", False), ("shin", False),
    ("neck and knee", True), ("something is off", True), ("none", False), ("venstre legg", False),
    ("sore pinky after my foot slipped", True), ("popped my A2 when my foot cut loose", True), ("lower back and hip", True),
    ("my shin pain is back", False), ("the knee pain came back", False), ("Achilles tendon", False), ("wrist tendon", True),
    ("knee hurts since my foot slipped", False), ("vondt i fingrene og kneet", True), ("vondt i hendene og leggen", True),
    ("vondt i skuldrene og hofta", True), ("sore tendon and a stiff knee", True), ("patellar tendon", False),
    ("knee sore since I got back to running", False),
    ("vondt i skuldra og kneet", True), ("vondt i armene og kneet", True), ("broke my pinky toe", False)])
def test_which_pain_the_hangboard_loads(pain, loads):
    assert plans._loads_fingers(pain) is loads


@pytest.mark.parametrize("title, found", [
    ("20 mm edge hangs", True), ("No-hangs", True), ("Crimp block", True), ("Hanging leg raises", False), ("Easy climbing", False),
    ("6 x 10 s on a 20mm edge", True), ("Hang cleans", False), ("Hang power cleans", False), ("Max hangs", True),
    ("Tension block pick-ups, 5 x 10 s", True), ("6 x 10 s half crimp on 20 mm", True), ("Maks heng 5 x 10 s", True),
    ("Pull-ups", False), ("Easy crimpy boulders", False),
    ("Easy slab, no full crimp", False), ("Open crimp, 20 mm, 6 reps", True),
    ("Half crimp, 5 x 10 seconds, 20 kg", True), ("5 x 10 sek, half crimp", True), ("Easy V2s, no full crimp", False)])
def test_finger_training_is_found_by_name(title, found):
    assert plans.is_hangboard(hang(1, title)) is found


# --- 1b: an easier day ---------------------------------------------------------------------

def test_an_easier_day_is_one_change_and_later_weeks_stay(store):
    plan = build(store)
    for title, target in (("Tempo run", {"duration_min": 40, "effort": 2, "distance_km": 6, "session_type": "easy"}),
                          ("Long run", {"duration_min": 18, "effort": 3, "distance_km": 3, "session_type": "easy"})):
        for week in (1, 2, 3):
            s = session(plan, title, week)
            out = propose(store, [{"type": "edit", "planned_id": s["id"], "title": "Easy run", "target": {
                **target, "distance_km": min(target["distance_km"], s["target"]["distance_km"])}}])
            assert [c["type"] for c in out["changes"]] == ["edit"]
            same = [w for w in range(4) if w != week - 1]
            assert [out["weekly_after"][w] for w in same] == [out["weekly_before"][w] for w in same]


def test_skipping_is_never_refused(store):
    plan = build(store)
    ids = [s["id"] for s in plan["sessions"] if s["week"] == 2]
    assert len(propose(store, [{"type": "remove", "planned_id": i} for i in ids])["changes"]) == 3


def test_an_increase_beside_an_easier_day_is_still_checked(store):
    """Random mixes: what the rules refuse alone, they refuse beside an easier day."""
    plan = build(store)
    rng = random.Random(7)
    refused = 0
    for _ in range(120):
        up, down = rng.sample([s for s in plan["sessions"] if s["week"] < 4], 2)
        if up["week"] == down["week"]:
            continue  # less in the same week can really make room
        more = {"type": "edit", "planned_id": up["id"], "target": {
            **up["target"], "distance_km": round(up["target"]["distance_km"] * rng.uniform(1.0, 2.0) + 0.1, 1)}}
        less = {"type": "edit", "planned_id": down["id"], "target": {
            **down["target"], "distance_km": round(down["target"]["distance_km"] * rng.uniform(0.4, 0.9), 1)}}
        try:
            propose(store, [more])
        except ValueError:
            refused += 1
            for changes in ([more, less], [less, more]):
                with pytest.raises(ValueError, match="break the plan's rules"):
                    propose(store, changes)
    assert refused > 20


@pytest.mark.parametrize("change", [
    {"effort": 5}, {"distance_km": 6.6}, {"session_type": "intervals", "workout": "8 x 400 m"},
    {"duration_min": 60}])
def test_only_lower_means_lower_in_every_way(store, change):
    easy = session(build(store), "Easy run")
    assert not plans._only_lowers(easy, {**easy, "target": {**easy["target"], **change}})


def test_the_coach_knows_the_plan_or_that_there_is_none(store):
    assert "no training plan now" in chat.turn_context(store, False)
    build(store, clock.today())
    text = chat.turn_context(store, False)
    assert "'4 weeks of running'" in text and "Leave plan" in text and "no training plan" not in text


def test_an_easier_edit_keeps_what_a_session_must_say(store):
    plan = build(store)
    with pytest.raises(ValueError, match="needs duration_min and effort"):
        propose(store, [{"type": "edit", "planned_id": session(plan, "Easy run")["id"],
                         "target": {"distance_km": 4, "effort": 3}}])


# --- 1c: the log's own numbers --------------------------------------------------------------

def runs(store, *pairs, today):
    for days_ago, km in pairs:
        store.insert_session({"sport": "running", "date": (today - timedelta(days=days_ago)).isoformat(),
                              "duration_min": round(km * 6), "effort": 4, "distance_km": km})


def test_an_empty_log_says_so(store):
    assert "no sessions in the last 365 days" in log_facts.coach_context(store, TODAY)


def test_a_last_run_43_days_ago_is_named_with_the_weeks_before_it(store):
    runs(store, (43, 8), (46, 10), (50, 6), (57, 6), (90, 30), today=TODAY)
    facts = log_facts.compute(store, TODAY)
    assert facts["last"] == {"running": TODAY - timedelta(days=43)}
    assert facts["before_break"] == {"km_a_week": 10.0, "weeks": 3, "longest": 10.0}
    assert facts["longest_30_days"] is None and facts["km_avg_28_days"] == 0
    text = log_facts.coach_context(store, TODAY)
    assert "(43 days ago)" in text and "about 10 km a week over the last 3 weeks" in text


def test_the_numbers_equal_a_plain_sum(store):
    rng = random.Random(3)
    pairs = [(d, round(rng.uniform(3, 15), 1)) for d in range(0, 60) if rng.random() < 0.5]
    runs(store, *pairs, (-2, 40), today=TODAY)  # one dated later than today never counts
    store.insert_session({"sport": "climbing", "date": TODAY.isoformat(), "duration_min": 90, "effort": 7})
    facts = log_facts.compute(store, TODAY)
    assert facts["km_last_7_days"] == round(sum(km for d, km in pairs if d < 7), 1)
    assert facts["km_avg_28_days"] == round(sum(km for d, km in pairs if d < 28) / 4, 1)
    assert facts["longest_30_days"][0] == max(km for d, km in pairs if d < 30)
    into = TODAY.weekday()
    assert facts["km_this_week"] == round(sum(km for d, km in pairs if d <= into), 1)
    assert [km for _, km in facts["km_weeks"]] == [
        round(sum(km for d, km in pairs if into + 7 * (n - 1) < d <= into + 7 * n), 1) for n in (4, 3, 2, 1)]
    assert facts["last"]["climbing"] == TODAY


def test_one_run_and_a_pause(store):
    runs(store, (2, 7), today=TODAY)
    store.pauses.append({"id": 1, "start_date": (TODAY - timedelta(days=1)).isoformat(), "planned_end": None,
                         "ended_on": None, "reason": "travel", "body_part": None, "pain": None, "note": None,
                         "resume_choice": None})
    facts = log_facts.compute(store, TODAY)
    assert (facts["km_last_7_days"], facts["km_avg_28_days"], facts["longest_30_days"]) == (7, 1.8, (7, TODAY - timedelta(days=2)))
    assert facts["before_break"] is None
    text = chat.turn_context(store, False, TODAY)
    assert "paused tracking" in text and "7 km" in text


def test_a_climb_dated_tomorrow_is_not_the_hardest_sent(store):
    for days, grade in ((-1, "V9"), (3, "V4")):
        store.insert_session({"sport": "climbing", "date": (TODAY - timedelta(days=days)).isoformat(), "duration_min": 60,
                              "effort": 6}, [{"grade": grade, "grade_system": "v", "sent": True, "style": "boulder",
                                              "attempts": None, "gym_id": None, "gym_grade_id": None, "grade_ordinal": None}])
    assert log_facts.compute(store, TODAY)["hardest_sent"] == "V4"


def test_the_facts_are_in_every_turn_after_the_cached_part(store):
    runs(store, (1, 7.5), today=clock.today())
    first, second = chat.system_blocks(store, auto_save=False)
    assert "7.5 km" in second["text"] and "7.5 km" not in first["text"]


# --- 1d: what the app can't do --------------------------------------------------------------

def test_the_prompt_says_that_there_are_no_reminders():
    assert "no reminders" in chat.SYSTEM_PROMPT


# --- 1e: a strange run, and a send that is not a flash ---------------------------------------

def draft(store, name="draft_session", **kw):
    body = {"sport": "running", "date": clock.today().isoformat(), "duration_min": 32, "effort": 3, "distance_km": 10}
    return json.loads(tools.run_tool(store, name, {**body, **kw}))


@pytest.mark.parametrize("name", ["draft_session", "log_session"])
def test_a_strange_run_waits_for_the_users_answer(store, name):
    runs(store, (3, 6), (9, 8), today=clock.today())
    with pytest.raises(ValueError, match="check this run with the user first: 3:12 per km"):
        draft(store, name)
    assert len(store.rows) == 2
    out = draft(store, name, confirmed=True)
    assert out["distance_km"] == 10 and "confirmed" not in out


def test_a_normal_run_and_a_good_day_are_not_questioned(store):
    assert draft(store, duration_min=50, effort=6)["draft"]
    runs(store, (3, 6), (9, 8), today=clock.today())
    assert draft(store, duration_min=50, effort=7)["draft"]  # 5:00 against 6:00
    with pytest.raises(ValueError, match="world's best"):
        draft(store, duration_min=25, effort=9)


def test_a_strange_run_with_an_empty_log(store):
    with pytest.raises(ValueError, match="effort 3 doesn't fit"):
        draft(store)
    assert draft(store, effort=9)["draft"]


def climbing(store, **climb):
    return json.loads(tools.run_tool(store, "draft_session", {
        "sport": "climbing", "date": clock.today().isoformat(), "duration_min": 60, "effort": 6,
        "climbs": [{"grade": "blue", "style": "boulder", "sent": True, **climb}]}))


def test_only_a_stated_flash_is_a_flash(store):
    assert climbing(store)["climbs"][0]["attempts"] is None
    assert climbing(store, attempts=3)["climbs"][0]["attempts"] == 3
    flashed = climbing(store, flash=True)["climbs"][0]
    assert flashed["attempts"] == 1 and "flash" not in flashed
    with pytest.raises(ValueError, match="set flash true if the user said"):
        climbing(store, attempts=1)
    with pytest.raises(ValueError, match="sent on the first attempt"):
        climbing(store, flash=True, sent=False)


# --- 1f: facts -----------------------------------------------------------------------------

def test_a_long_abstract_keeps_its_results():
    text = "Aim. " + "Method words here. " * 400 + "Results: the group improved by 3%."
    out = europepmc._untrusted(text)
    assert out.startswith("<untrusted_abstract>Aim.") and out.endswith("improved by 3%.</untrusted_abstract>")
    assert " … " in out and len(out) < europepmc.ABSTRACT_MAX + 60


def test_font_to_v_comes_from_the_apps_own_table(store):
    assert grades.font_in_v("6B+") == "V4 to V5" and grades.font_in_v("7A") == "V6"
    assert "6B+ = V4 to V5" in tools.LIST_TEMPLATES["description"]
