"""The profile's newer fields: years of training, equipment, the time for one
session, and practical limits. Checks, the coach's context, and the time limit
in proposals. Offline, on the in-memory store; the database is in test_db_profile.py."""

import json

import pytest
from fastapi.testclient import TestClient

import api
import coach_notes
import plans
import test_plan_changes as pc
import test_propose_program as pp
import tools
import training_profile as tp

NEW = {"years_training": {"running": 4, "climbing": 1.5}, "equipment": "hangboard,\n dumbbells",
       "session_max_min": 45, "limits_note": "no training before 9"}
LONG = "Can Saturday be longer, an hour and a half?"


def test_the_fields_are_checked_and_cleared():
    assert tp.validate_changes(NEW) == {**NEW, "years_training": {"running": 4.0, "climbing": 1.5}}
    cleared = {"years_training": None, "equipment": " ", "session_max_min": None, "limits_note": ""}
    assert tp.validate_changes(cleared) == dict.fromkeys(NEW)
    assert tp.validate_changes({"years_training": {"running": None}}) == {"years_training": None}


@pytest.mark.parametrize("changes, message", [
    ({"years_training": {"football": 2}}, "for each sport"), ({"years_training": 4}, "for each sport"),
    ({"years_training": {"running": -1}}, "between 0 and 80"), ({"years_training": {"running": "four"}}, "a number"),
    ({"equipment": "x" * 301}, "at most 300"), ({"limits_note": 3}, "must be text"),
    ({"session_max_min": 5}, "10 to 600"), ({"session_max_min": 45.5}, "10 to 600"), ({"session_max_min": True}, "10 to 600"),
])
def test_bad_values_are_refused(changes, message):
    with pytest.raises(ValueError, match=message):
        tp.validate_changes(changes)


def test_the_coach_reads_them_and_an_empty_profile_adds_nothing(store):
    assert tp.coach_context(tp.read(store)) == "" == tp.coach_context({**tp.EMPTY, **dict.fromkeys(NEW)})
    text = tp.coach_context({**tp.EMPTY, **NEW})
    for line in ("at most 45 minutes for one session", "years of training: running 4, climbing 1.5",
                 "equipment: hangboard, dumbbells\n", "practical limits in their words: no training before 9\n"):
        assert line in text


def test_the_tool_and_the_api_take_them(store):
    assert set(tools.PROPOSE_PROFILE_UPDATE["input_schema"]["properties"]) == set(tp.FIELDS)
    out = json.loads(tools.run_tool(store, "propose_profile_update", NEW))
    assert out["before"] == dict.fromkeys(NEW) and store.profile is None
    api.app.dependency_overrides[api.get_store] = lambda: store
    try:
        http = TestClient(api.app)
        assert http.patch("/profile", json=out["changes"]).json()["session_max_min"] == 45

        def not_yet(changes):
            raise RuntimeError("can't be saved yet")
        store.save_profile = not_yet
        late = http.patch("/profile", json=out["changes"])
        assert (late.status_code, late.json()["detail"]) == (503, "can't be saved yet")
    finally:
        api.app.dependency_overrides.clear()


# --- The time for one session (P2) ------------------------------------------------------------

def test_a_plan_stays_within_the_time_for_one_session(store):
    pp.history(store)
    longest = max(s["target"]["duration_min"] for s in pp.GOOD)
    store.save_profile({"session_max_min": longest})
    assert pp.propose(store)["proposal"]  # exactly as long is fine
    store.save_profile({"session_max_min": longest - 1})
    with pytest.raises(ValueError, match=f"takes {longest} minutes; the user has at most {longest - 1}"):
        pp.propose(store)
    store.save_profile({"session_max_min": None})
    with pytest.raises(ValueError, match="at most 40"):  # said in the chat, with nothing in the profile
        pp.propose(store, session_max_min=40)


def test_longer_than_the_profile_needs_the_users_own_words(store):
    pp.history(store)
    store.save_profile({"session_max_min": 40})
    store.user_messages = ["Make me a plan", LONG]
    for said in ([], ["3 days a week"]):  # nothing quoted, or words the user never wrote
        with pytest.raises(ValueError, match="user's own words"):
            pp.propose(store, session_max_min=90, user_said=said)
    assert pp.propose(store, session_max_min=90, user_said=["Can Saturday be longer"])["proposal"]
    with pytest.raises(ValueError, match="at most 35"):  # less than the profile's needs no quote
        pp.propose(store, session_max_min=35, user_said=[])


def test_a_change_may_not_make_a_session_too_long(store):
    plan = pc.build(store)
    store.save_profile({"session_max_min": 40})
    easy, long = pc.session(plan, "Easy run"), pc.session(plan, "Long run", week=3)
    longer = [{"type": "edit", "planned_id": easy["id"], "target": {**easy["target"], "duration_min": 45}}]
    with pytest.raises(ValueError, match="takes 45 minutes; the user has at most 40"):
        pc.propose(store, longer)
    store.user_messages = [LONG]
    out = pc.propose(store, longer, session_max_min=90, user_said=["Can Saturday be longer"])
    assert pc.accept(store, out)
    # Week 3's long run was 47 minutes before the limit came: shorter is fine, also when it is still over.
    assert long["target"]["duration_min"] == 47
    for minutes in (44, 47):
        assert pc.propose(store, [{"type": "edit", "planned_id": long["id"],
                                   "target": {**long["target"], "duration_min": minutes, "effort": 4}}])


def test_without_a_limit_nothing_changes(store):
    pp.history(store)
    without = pp.propose(store)
    store.save_profile({"equipment": "treadmill", "years_training": {"running": 10}, "limits_note": "no hills"})
    assert pp.propose(store)["plan"] == without["plan"]
    assert plans._too_long([{"date": "x", "title": "y", "target": {"duration_min": 500}}], None) == []


# --- One home for each fact --------------------------------------------------------------------

@pytest.mark.parametrize("text, field", [
    ("Has 45 minutes for each session", "session_max_min"), ("Har bare 40 min til hver økt", "session_max_min"),
    ("Workouts can be at most 60 min", "session_max_min"),
    ("Has been climbing for 5 years", "years_training"), ("Har løpt i 10 år", "years_training"),
    ("Started running two years ago", "years_training"),
    ("Has a hangboard at home", "equipment"), ("Bought a treadmill", "equipment"), ("Har manualer hjemme", "equipment"),
    ("Can't train before 9", "limits_note"), ("Kan ikke trene etter 20", "limits_note"), ("Has no access to a track", "limits_note"),
])
def test_a_note_about_a_new_field_goes_to_the_profile(store, text, field):
    assert field in tp.FIELDS
    with pytest.raises(ValueError, match=field):
        coach_notes.propose(store, text=text, kind="circumstance")


@pytest.mark.parametrize("text", [
    "The treadmill feels harder than the road", "Prefers the hangboard to the campus board", "Felt strong after 45 minutes easy",
    "Runs after late shifts feel heavy", "Bouldering went better this year", "Sleeps badly before night shifts",
    "Long sessions leave the legs heavy for two days",
])
def test_an_observation_near_a_new_field_is_still_a_note(store, text):
    assert coach_notes.profile_field(text) is None
