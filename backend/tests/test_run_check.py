"""Runs in an answer that are over the limits of a plan (run_check.py), and what the chat
loop does with them. The sentences are from answers that the user read. Offline."""

import json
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


@pytest.mark.parametrize("reply, runs", [
    ("- **Wednesday 30 December:** a hilly long run of up to 12 km, the most your recent long run allows.", [("2026-12-30", 12)]),
    ("Your longest recent run, on Sunday, was 12 km.", []), ("Your longest recent run is 12 km, on Sunday.", []),
    ("Wednesday is short because the most you can run next week, across all runs, is 22 km.", []),
    ("I counted the 14 km run as two days ago, last Sunday.", []), ("Add the 14 km Sunday run you mentioned.", []),
    ("Keep Sunday to 4 km easy, well under your longest run of 12 km.", [("2026-12-27", 4)]),
    ("- **Wednesday:** 5 km easy. That brings the week to 15 km.", [("2026-12-30", 5)]),
    ("You have 18 km this week, so keep Sunday to 4 km.", [("2026-12-27", 4)]), ("Skip Sunday's run and walk for 45 minutes.", []),
    ("No run on Sunday: 45 minutes of yoga is fine.", []), ("Your run today (6 km, 35 min, effort 4) is ready to save or review.", []),
    ("Monday 28 Dec: 6 km\nMonday 4 Jan: 8 km", [("2026-12-28", 6), ("2027-01-04", 8)]),
    ("Run 10 km on Sunday, and keep next week easy.", [("2026-12-27", 10)]), ("The day after tomorrow you can run 5 km.", [("2026-12-28", 5)]),
    ("Kjør 5 km i overmorgen.", [("2026-12-28", 5)]),
    ("Run 10 km on Sunday, with the last 2 km a bit faster.", [("2026-12-27", 10)]),
    ("Run 10 km on Sunday, not faster than you can talk.", [("2026-12-27", 10)]), ("On Sunday, no more than 10 km.", [("2026-12-27", 10)]),
    ("My plan for you: 10 km on Sunday.", [("2026-12-27", 10)]), ("Don't run 10 km on Sunday.", []), ("My records still show 10 km for Monday, so the 12 km isn't there yet.", []),
    ("Hill repeats on Tuesday and a long run on Wednesday work if the two total 8 km for Wednesday after Tuesday's 4 km, 12 km in all.", [])])
def test_the_wordings_that_the_review_found(reply, runs):
    assert [(s["day"].isoformat(), round(s["km"], 1)) for s in run_check.suggested(reply, SATURDAY, 6)] == runs


@pytest.mark.parametrize("fine", [
    "On Monday run 6 km or rest, and on Thursday 8 km.", "Add one easy run of 5 km on Thursday.", "After the 10 km on Saturday, take an extra rest day.",
    "Stick to easy runs of 8 km.", "Next week can hold 15.4 km of running in all."])
def test_normal_advice_is_left_alone(fine):
    assert run_check.note(fine, with_runs(OLD_EXAM), SATURDAY) is None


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


def test_the_weekly_number_does_not_refuse_a_faster_plan():
    line = next(s for s in plans.run_room_context(with_runs(OLD_EXAM), SATURDAY).split("\n") if "next week together" in s)
    assert "15.4 km" in line and "faster_than_default" in line


def test_a_run_said_in_km_or_minutes_is_one_run_and_no_choice():
    said = "- **Two runs:** keep your Monday and Thursday pattern, each about 8 km or 46 minutes at an easy effort (around 4 out of 10)."
    assert [r["day"].isoformat() for r in run_check.too_long(said, with_runs(OLD_EXAM), SATURDAY)] == ["2026-12-28", "2026-12-31"]


def test_up_to_on_a_line_with_a_session_is_a_run_that_takes_room():
    hills = ("- **Tuesday, hill repeats:** up to 8 km in about 46 minutes.\n"
             "- **Wednesday, hilly long run:** up to 11.8 km, keeping the total under 19.8 km.")
    assert [(r["day"].isoformat(), r["km"]) for r in run_check.too_long(hills, with_runs(OLD_SHOES), SATURDAY)] == [("2026-12-30", 11.8)]
    only_what_fits = "- **Tuesday:** at most 8 km.\n- **Wednesday:** at most 11.8 km."
    assert run_check.too_long(only_what_fits, with_runs(OLD_SHOES), SATURDAY) == []


def test_less_than_the_usual_run_is_not_the_usual_run():
    store = with_runs(OLD_SHOES)
    for less in ("Keep Sunday easy, about half your usual distance.", "On Sunday, 20 minutes easy, shorter than your usual run.",
                 "Hold søndag rolig, omtrent halvparten av din vanlige distanse.", "Run Sunday at 40% of your usual distance."):
        assert run_check.note(less, store, SATURDAY) is None, less
    assert run_check.note("On Sunday, run your usual distance.", store, SATURDAY)


@pytest.mark.parametrize("said, km", [
    ("- **Sunday:** 2 km easy, then 8 km steady.", 8), ("- **Sunday:** 2 km easy. Then 8 km steady.", 8), ("- **Sunday:** 2 km easy and 8 km steady.", 8),
    ("- **Sunday:** 4 km easy, well under your longest run of 12 km.", 4), ("- **Sunday:** 4 km easy. That brings the week to 15 km.", 4),
    ("- **Sunday:** 4 km easy, which leaves 8 km for the rest of next week.", 4), ("- **Sunday:** 4 km easy. Your usual run is 10 km.", 4),
    ("- **Sunday:** 4 km easy. Then a 6 km walk.", 4), ("- **Sunday:** 4 km easy. Keep the pace of your usual run.", 4),
    ("- **Sunday:** 4 km easy. That makes 22 km for the week.", 4), ("- **Sunday:** 4 km easy. You have 18 km in the past 7 days.", 4),
    ("- **Sunday:** 2 km easy, then ~8 km steady.", 8), ("- **Søndag:** 2 km rolig, deretter 8 km jevnt.", 8), ("- **Sunday:** 4 km easy, then 5 km of walking.", 4),
    ("- **Sunday:** 4 km easy, and that makes 22 km for the week.", 4), ("- **Sunday:** 4 km easy and 22 km for the week.", 4),
    ("- **Sunday:** 4 km easy. You have run 10 km and 8 km in the last 5 days.", 4),
    ("- **Sunday:** 2 km easy, then 8 km steady, at effort 3 or 4.", 8), ("- **Sunday:** 2 km easy, then 8 km steady. Skip it if you are tired.", 8),
    ("- **Sunday:** 2 km easy, then 8 km steady. Monday is a rest day.", 8), ("- **Sunday:** 2 km easy, then 8 km steady, which brings the week to 15 km.", 8),
    ("- **Sunday:** 2 km easy, then run about 8,5 km steady.", 8.5), ("- **Sunday:** 4 km easy, or 2 km easy and 1 km of strides.", 4)])
def test_a_line_holds_the_whole_run_and_not_only_its_warm_up(said, km):
    assert [s["km"] for s in run_check.suggested(said, SATURDAY, 6, 10)] == [km]


def test_the_parts_of_one_day_are_not_given_to_the_next_day_on_the_line():
    said = "- **Monday:** 2 km easy, then 5 km steady. On Tuesday, 2 km easy."
    assert [(s["day"].isoformat(), s["km"]) for s in run_check.suggested(said, SATURDAY, 6, 10)] == [("2026-12-28", 5), ("2026-12-29", 2)]
    assert run_check.note(said, with_runs(OLD_EXAM), SATURDAY) is None


def test_a_sentence_with_the_sum_of_the_week_in_norwegian_is_left_alone():
    assert run_check.suggested("- **Søndag:** 4 km rolig, og 22 km i uka totalt.", SATURDAY, 6, 10) == []


def test_the_usual_distance_has_a_number():
    said = "For example Monday and Thursday at your usual distance, and a short easy run on Saturday."
    assert [r["day"].isoformat() for r in run_check.too_long(said, with_runs(OLD_EXAM), SATURDAY)] == ["2026-12-28", "2026-12-31"]
    assert run_check.too_long("Thursday is good for your usual run.", with_runs(OLD_EXAM), SATURDAY) == []
    assert run_check.too_long("Your usual run is 8 km, on Monday or Thursday.", with_runs(OLD_EXAM), SATURDAY) == []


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
    ("About 36 minutes:\n- Warm up 15 min easy\n- 6 x 1 min hard, then 10 min easy\n- Finish with 5 min easy", None),
    ("About 36 minutes:\n- Warm up 15 min easy\n- 6 x 1 min hard, then 10 min easy jog\n- Finish with 5 min easy", None),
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


def test_a_draft_of_todays_run_is_no_advice(runner):
    said = "Nice, 30 km today in 35 minutes. It is ready to save or review."
    assert run_check.note(said, runner, clock.today()) and run_check.note(said, runner, clock.today(), drafted=True) is None


@pytest.mark.parametrize("sport, ago, calls", [("running", 0, 1), ("climbing", 0, 2), ("running", 1, 2)])
def test_only_a_draft_of_todays_run_switches_the_check_off_for_today(runner, sport, ago, calls):
    drafted = {"draft": True, "sport": sport, "date": (clock.today() - timedelta(days=ago)).isoformat(), "duration_min": 90, "effort": 6}
    turn = [{"role": "user", "content": "logged it. how far can I run tonight?"},
            {"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "draft_session", "input": {}}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": json.dumps(drafted)}]}]
    assert chat.drafted_todays_run(turn[1:]) is (calls == 1)
    said = "Run 30 km tonight."
    assert (run_check.note(said, runner, clock.today(), chat.drafted_todays_run(turn[1:])) is None) is (calls == 1)


def test_an_old_open_card_does_not_switch_the_check_off(runner):
    card = [{"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "propose_program", "input": {}}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "{}"}]},
            {"role": "assistant", "content": [{"type": "text", "text": "Here is a plan."}]}]
    talk = [m for n in range(4) for m in ({"role": "user", "content": f"q{n}"}, {"role": "assistant", "content": [{"type": "text", "text": "a"}]})]
    last = {"role": "user", "content": "how far tomorrow?"}
    first = {"role": "user", "content": "make a plan"}
    assert len(ask(runner, TOO_MUCH, FITS, messages=[first, *card, last])[1].requests) == 1
    assert len(ask(runner, TOO_MUCH, FITS, messages=[first, *card, *talk, last])[1].requests) == 2


def test_the_runs_of_a_plan_card_are_not_checked(runner):
    turn = [{"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "propose_program", "input": {}}]}]
    ok = {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "{}"}]}
    refused = {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t", "content": "Error: too long", "is_error": True}]}
    assert chat.proposed_a_plan([*turn, ok]) and not chat.proposed_a_plan([*turn, refused])
    assert not chat.proposed_a_plan([{"role": "assistant", "content": "x"}])
