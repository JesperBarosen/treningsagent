"""Faults the user found when they read 24 answers about notes (session 7, fix/notes-from-reading):
a limit for one sport, advice about one run, and where the notes are. Offline."""

import random
from datetime import timedelta
from pathlib import Path

import pytest
from test_plan_changes import TODAY, build

import chat
import coach_notes
import plans
import training_profile as tp


def log_run(store, ago, km, minutes=36):
    return store.insert_session({"sport": "running", "date": (TODAY - timedelta(days=ago)).isoformat(),
                                 "duration_min": minutes, "effort": 4, "distance_km": km})


def said(store, *messages):
    chat.remember_words(store, [{"role": "user", "content": m} for m in messages])


# --- Days for one sport -------------------------------------------------------------------

@pytest.mark.parametrize("text, sport", [
    ("I can only climb Mondays and Wednesdays", "climbing"), ("husk at jeg bare kan klatre mandager og onsdager", "climbing"),
    ("I can only run on Tuesdays", "running"), ("kan bare løpe på lørdager", "running"),
    ("I can only train on Mondays", None), ("Jeg kan bare trene tirsdag og lørdag", None),
    ("I run on Tuesdays and climb on Thursdays", None), ("I can only climb twice a week", None),
    ("my climbing sessions are on Mondays", None)])
def test_the_sport_that_the_days_are_for(text, sport):
    assert coach_notes.sport_of_days(text) == sport


def test_days_for_one_sport_are_no_training_days(store):
    said(store, "remember that I can only climb Mondays and Wednesdays")
    with pytest.raises(ValueError, match="for climbing only. Put it in limits_note"):
        tp.propose_update(store, preferred_days=["monday", "wednesday"])
    out = tp.propose_update(store, limits_note="Can only climb Mondays and Wednesdays")
    assert out["changes"] == {"limits_note": "Can only climb Mondays and Wednesdays"}
    with pytest.raises(ValueError, match="limits_note"):  # and no note
        coach_notes.propose(store, TODAY, text="Can only climb Mondays and Wednesdays", kind="circumstance")


@pytest.mark.parametrize("messages", [
    ["I can only train Mondays and Wednesdays"], ["I climbed on Monday", "I can train Mondays and Wednesdays"],
    ["I run on Monday and climb on Wednesday"], ["yes please"], []])
def test_days_for_all_training_still_go_to_the_profile(store, messages):
    said(store, *messages)
    assert tp.propose_update(store, preferred_days=["monday", "wednesday"])["changes"]["preferred_days"] == ["monday", "wednesday"]
    assert coach_notes.profile_field("Can only train on Mondays") == "preferred_days"


# --- Room for one more run -----------------------------------------------------------------

def test_no_room_after_a_week_with_double_the_km(store):
    for ago, km in ((1, 6), (3, 6), (5, 6), (9, 4), (12, 4), (16, 4), (19, 4), (23, 4), (26, 4)):
        log_run(store, ago, km)
    room = [km for _, km in plans.run_room(store, TODAY)["days"]]
    assert room == [0, 0, 0, 0, 6.6, 6.6, 6.6]  # when the runs of 3 and 5 days ago are more than a week old: 10% over the longest
    text = plans.run_room_context(store, TODAY)
    assert "today " in text and "no run" in text and text in chat.turn_context(store, False, TODAY)


def test_a_steady_runner_has_room_for_the_usual_run(store):
    for ago in range(2, 30, 2):
        log_run(store, ago, 6)
    found = plans.run_room(store, TODAY)
    assert (found["usual_km"], found["usual_min"]) == (6, 36)
    assert found["days"][0][1] >= 5


def test_room_never_breaks_a_limit_of_the_plan(store):
    rng = random.Random(7)
    for _ in range(300):
        store.rows.clear()
        runs = [(rng.randint(0, 40), rng.randint(20, 150) / 10) for _ in range(rng.randint(0, 14))]
        for ago, km in runs:
            log_run(store, ago, km)
        found = plans.run_room(store, TODAY)
        recent = [(ago, km) for ago, km in runs if ago < 30]
        assert (found is None) == (not recent)
        for n, (_, km) in enumerate(found["days"] if found else []):
            assert km == 0 or plans.SHORTEST_RUN_KM <= km <= max(k for _, k in recent) * 1.1 + 0.051
            if km and found["known"]:
                week = sum(k for ago, k in runs if ago <= 6 - n)
                before = max(sum(k for ago, k in runs if 7 - n + m <= ago <= 13 - n + m) for m in range(3))
                usual = sum(k for ago, k in runs if ago < 28) / 4
                assert week + km <= max(before, usual) * 1.1 + 0.11


def test_a_new_runner_gets_the_longest_run_as_the_only_limit(store):
    log_run(store, 2, 5)
    found = plans.run_room(store, TODAY)
    assert not found["known"] and {km for _, km in found["days"]} == {5.5}
    assert "too short for a weekly limit" in plans.run_room_context(store, TODAY)


def test_runs_of_the_plan_take_their_room(store):
    build(store)
    with_plan = plans.run_room(store, TODAY + timedelta(days=5))
    text = plans.run_room_context(store, TODAY + timedelta(days=5))
    store.planned_rows.clear()
    free = plans.run_room(store, TODAY + timedelta(days=5))["days"]
    assert with_plan["planned"] and sum(km for _, km in with_plan["days"]) < sum(km for _, km in free)
    assert "on top of the plan's own" in text


def test_no_line_without_recent_runs_or_during_a_break(store):
    log_run(store, 43, 8)
    assert plans.run_room_context(store, TODAY) == ""
    log_run(store, 3, 8)
    assert plans.run_room_context(store, TODAY)
    store.start_pause({"start_date": TODAY.isoformat(), "planned_end": None, "reason": "travel", "body_part": None,
                       "pain": None, "note": None})
    assert plans.run_room_context(store, TODAY) == ""


# --- The notes page and the old note --------------------------------------------------------

def test_the_coach_names_the_page_as_the_app_does():
    you = Path(__file__).parents[2] / "frontend/app/you"
    assert '"What the coach remembers"' in (you / "you-view.tsx").read_text(encoding="utf-8")
    assert "What the coach remembers" in (you / "notes/notes-view.tsx").read_text(encoding="utf-8")
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    assert 'under You, on the page "What the coach remembers"' in prompt and "say that the old one stays" in prompt


def test_a_new_note_says_that_the_old_one_stays(store):
    ask = {"text": "Likes to run in the evening", "kind": "preference"}
    assert "stays" not in coach_notes.propose(store, TODAY, **ask)["for_coach"]
    coach_notes.create(store, {"text": "Likes to run in the morning", "kind": "preference"}, today=TODAY)
    told = coach_notes.propose(store, TODAY, **ask)["for_coach"]
    assert "the old one stays" in told and coach_notes.PAGE in told
