"""Runs in an answer that are over the limits of a plan (run_check.py), and what the chat
loop does with them. The sentences are from answers that the user read. Offline."""

from datetime import date, timedelta

import pytest
from conftest import FakeClient, FakeStore, make_message

import chat
import clock
import plans
import run_check

SATURDAY = date(2026, 12, 26)
OLD_EXAM = [(2, 8, 46), (5, 6, 35), (9, 8, 46), (12, 6, 35), (16, 8, 46), (21, 6, 35)]
OLD_SHOES = [(1, 10, 57), (4, 8, 46), (8, 12, 70), (13, 8, 46), (18, 12, 70), (25, 10, 58)]


def with_runs(runs, today=SATURDAY):
    store = FakeStore()
    for ago, km, minutes in runs:
        store.insert_session({"sport": "running", "date": (today - timedelta(days=ago)).isoformat(),
                              "duration_min": minutes, "effort": 4, "distance_km": km})
    return store


# --- What the answer suggests --------------------------------------------------------------

@pytest.mark.parametrize("reply, runs", [
    ("- **Wednesday, 30 Dec: hilly long run, about 10 km (around 58 minutes), at easy effort.**", [("2026-12-30", 10)]),
    ("- **Tuesday (29 Dec), hill repeats:** about 45 minutes in total. Warm up 10 minutes easy.", [("2026-12-29", 7.5)]),
    ("- **Wednesday 30 Dec:** 5 km easy. Together that is 12 km.", [("2026-12-30", 5)]),
    ("- **Tuesday, 29 Dec: hill repeats, about 42 minutes.** Warm up 10 minutes easy, then 6 x 60 seconds.", [("2026-12-29", 7)]),
    ("Run 6 km on Monday and 8 km on Thursday.", [("2026-12-28", 6), ("2026-12-31", 8)]),
    ("Monday 6 km, Thursday 8,5 km.", [("2026-12-28", 6), ("2026-12-31", 8.5)]),
    ("Tirsdag kan du løpe 6-7 km rolig.", [("2026-12-29", 7)]),
    ("Tomorrow you can do 5 km. Keep it easy.", [("2026-12-27", 5)]),
    ("For next week, the long run is on Sunday 3 January.\n- **Sunday, long run:** about 6 km.", [("2027-01-03", 6)]),
    ("Next week:\n- Saturday: 6 km easy", [("2027-01-02", 6)]),
    ("- Mandag: rolig løpetur på 5 km\n- Onsdag: styrke, 40 min", [("2026-12-28", 5)]),
    # What was, what is usual, a limit for the week, a race, a plan, another sport, a question.
    ("You ran 8 km on Thursday and 6 km on Monday.", []), ("Today's 8 km is already in your log.", []),
    ("Friday has no room, since your 7 km run on Thursday uses it.", []), ("Your race on Sunday is 21 km.", []),
    ("You ran 14 km this week, and a usual week is 10.5 km.", []), ("- **Week 1 (28 Dec):** Monday 5 km, long run 9 km.", []),
    ("Climb on Tuesday for 90 minutes.", []), ("Not 10 km on Wednesday.", []), ("Do you want 10 km on Sunday?", []),
    ("Du løp 6 km på mandag.", []), ("Styrke på tirsdag etter løpeturen, cirka 45 minutter.", []), ("", [])])
def test_the_runs_an_answer_suggests(reply, runs):
    found = [(s["day"].isoformat(), round(s["km"], 1)) for s in run_check.suggested(reply, SATURDAY, 6)]
    assert found == runs


# --- The recorded faults -----------------------------------------------------------------

def test_old_shoes_a_long_run_the_day_after_hills():
    store = with_runs(OLD_SHOES)
    reply = ("- **Tuesday, 29 Dec: hill repeats, about 40 minutes.** Warm up 10 minutes easy.\n"
             "- **Wednesday, 30 Dec: hilly long run, about 10 km (around 58 minutes), at easy effort.**")
    [long] = run_check.too_long(reply, store, SATURDAY)
    assert (long["day"], long["km"]) == (date(2026, 12, 30), 10) and long["most"] < 6
    # Without the hills the day before, Wednesday has room for it.
    assert run_check.too_long(reply.split("\n")[1], store, SATURDAY) == []
    text = run_check.note(reply, store, SATURDAY)
    assert "10 km on Wednesday 2026-12-30" in text and f"at most {long['most']:g} km fits" in text


def test_a_choice_is_not_added_up_and_a_limit_is_checked():
    store = with_runs(OLD_SHOES)
    hills = "- **Tuesday, hill repeats:** about 7 km in total, around 50 minutes.\n"
    [long] = run_check.too_long(hills + "- **Wednesday, hilly long run:** up to 9 km at an easy effort.", store, SATURDAY)
    assert (long["km"], long["most"]) == (9, 5)
    assert run_check.too_long(hills + "If you want a longer run, drop the Tuesday hills and do the hilly run on Wednesday instead, up to about 10 km.",
                              store, SATURDAY) == []


def test_old_exam_one_more_run_on_top_of_a_usual_week():
    store = with_runs(OLD_EXAM)
    said = "Add one easy run of about 6 km at effort 3 to 4, on a day that doesn't follow another run, such as Friday or Saturday."
    assert run_check.one_too_many(said, store, SATURDAY) == {"km": 6, "week": 15.4, "usual": 14}
    assert "at most 15.4 km" in run_check.note(said, store, SATURDAY) and "15.4 km" in run_check.line(said, store, SATURDAY)
    assert run_check.one_too_many("You could add a harder part inside your usual 6 km.", store, SATURDAY) is None
    assert run_check.one_too_many("I would not add one more run of 6 km.", store, SATURDAY) is None
    three = "- **Monday:** about 6 km, easy.\n- **Thursday:** about 8 km, easy.\n- **Optional third day:** 3 to 4 km easy."
    assert run_check.note(three, store, SATURDAY)


@pytest.mark.parametrize("reply, km", [
    ("For example, two easy runs of about 5 km plus one longer run of about 6 km.", 16), ("Three runs of 5 to 6 km each.", 18), ("Tre rolige løpeturer på 6 km.", 18),
    ("Three runs of about 5 km each, or two runs of 7 km.", None), ("You ran two runs of 8 km.", None), ("One run of 8 km.", None)])
def test_runs_without_days_are_added_up(reply, km):
    store = with_runs(OLD_EXAM)
    found = run_check.too_many(reply, store, SATURDAY)
    assert (found and found["km"]) == km and (run_check.note(reply, store, SATURDAY) is None) is (km is None)


def test_the_same_run_on_two_days():
    long, _ = run_check.too_long("Monday and Thursday at about 8 km and 46 min each.", with_runs(OLD_EXAM), SATURDAY)
    assert (long["day"], long["most"]) == (date(2026, 12, 28), 7.4)


def test_runs_that_fit_are_left_alone():
    store = with_runs(OLD_EXAM)
    for fine in ("- **Monday:** 6 km easy.\n- **Thursday:** 8 km easy.", "Tuesday 6 km fits well.", "Run 6 km on Monday or on Tuesday.",
                 "Two runs next week, about 14 to 15 km in all.", "Rest on Sunday."):
        assert run_check.note(fine, store, SATURDAY) is None and run_check.line(fine, store, SATURDAY) is None


def test_no_limit_no_check():
    assert run_check.note("Run 30 km on Monday.", FakeStore(), SATURDAY) is None  # an empty log
    assert run_check.note("Run 30 km on Monday.", with_runs([(40, 10, 60)]), SATURDAY) is None  # none in 28 days


def test_a_day_with_a_run_of_the_plan_is_the_plans():
    store = with_runs(OLD_EXAM)
    store.plan_rows.append({"id": 1, "status": "active", "start_date": "2026-12-21", "weeks": 4})
    store.planned_rows.append({"id": 1, "plan_id": 1, "sport": "running", "status": "planned", "session_id": None, "slot": 1,
                               "date": "2026-12-28", "target": {"distance_km": 9}})
    assert run_check.note("Monday is the 9 km run.", store, SATURDAY) is None
    assert run_check.note("Run 9 km on Sunday too.", store, SATURDAY)


# --- The parts of a run ---------------------------------------------------------------------

HARDER = ("Saturday is the first day a run fits, so I'd keep it at your usual 6 km in about 36 minutes:\n\n- Run the first 20 minutes "
          "easy.\n- Run the next 10 minutes at a steady effort.\n- Finish with 15 minutes easy.\n- Optional: do 4 strides.")


@pytest.mark.parametrize("reply, found", [
    (HARDER, {"parts": 45, "run": 36}), (HARDER.replace("first 20", "first 15").replace("15 minutes easy.", "10 minutes easy."), None),
    ("6 km totalt, ca. 35 min:\n- 10 min rolig oppvarming.\n- 5 x 3 min hardt, med 2 min rolig jogg mellom.\n- 15 min nedjogg.", {"parts": 48, "run": 35}),
    ("About 40 minutes:\n- Warm up 10 minutes.\n- 5 x 3 min hard with 2 min jog.\n- Cool down 7 min.", None),
    ("Two runs of 36 minutes:\n- Monday: 36 minutes\n- Friday: 36 minutes", None), ("Run 36 minutes.", None)])
def test_the_parts_of_a_run_add_up(reply, found):
    assert run_check.parts_too_long(reply) == found


def test_the_note_about_the_parts():
    assert "take 45 minutes, and you call it a run of 36" in run_check.note(HARDER, FakeStore(), SATURDAY)
    assert run_check.line(HARDER, FakeStore(), SATURDAY) is None


# --- The chat loop ------------------------------------------------------------------------

TOO_MUCH, FITS = "Run 30 km tomorrow.", "Run 5 km on Tuesday."


@pytest.fixture
def runner():
    today = clock.today()
    return with_runs([(ago, 6, 36) for ago in range(2, 28, 2)], today)


def ask(store, *replies, messages=None):
    client = FakeClient(*[r if not isinstance(r, str) else make_message("end_turn", [{"type": "text", "text": r}]) for r in replies])
    messages = messages or [{"role": "user", "content": "how far tomorrow?"}]
    return chat.run_turn_full(client, store, messages, "c"), client, messages


def test_an_answer_over_the_limit_goes_back_once(runner):
    turn, client, messages = ask(runner, TOO_MUCH, FITS)
    assert turn.reply == FITS and len(client.requests) == 2
    assert "your answer suggests 30 km" in str(client.requests[1][-1])
    assert "30 km" not in str(messages)  # the held answer is not in the history


def test_the_second_answer_gets_the_limit_as_a_line(runner):
    turn, client, messages = ask(runner, TOO_MUCH, TOO_MUCH)
    assert len(client.requests) == 2 and turn.reply.startswith(TOO_MUCH) and "going by your log" in turn.reply
    assert "going by your log" in str(messages[-1])


def test_an_answer_that_fits_costs_no_second_call(runner):
    turn, client, _ = ask(runner, FITS)
    assert turn.reply == FITS and len(client.requests) == 1


def test_a_check_that_fails_never_costs_the_answer(runner, monkeypatch):
    monkeypatch.setattr(plans, "run_room", lambda *a, **k: 1 / 0)
    monkeypatch.setattr(plans, "run_room_context", lambda *a: "")
    assert ask(runner, TOO_MUCH)[0].reply == TOO_MUCH


def test_the_runs_of_a_plan_card_are_not_checked(runner):
    turn = [{"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "propose_program", "input": {}}]}]
    assert chat.proposed_a_plan(turn) and not chat.proposed_a_plan([{"role": "assistant", "content": "x"}])
