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


# --- Two days together, and the week with a choice in it: the nightly evals of 30 December 2026 -----------

WEDNESDAY = date(2026, 12, 30)  # the hills are 6 days away, so the last runs no longer count in that week
HILLS = [
    ("Yes, that fits your running. Next week's runs can total at most 19.8 km, so a hill session of about 6 km plus a 10 km long run comes to about 16 km, which stays under it.\n\n"
     "- **Tuesday hill repeats:** about 40 minutes in total, with a warm-up and an easy jog back down. For example, 6 x 60 seconds uphill at hard effort (about 7 out of 10), with the jog down as recovery.\n"
     "- **Wednesday hilly long run:** about 10 km, around 60 minutes, at easy effort (about 4 or 5 out of 10). Take the hills relaxed and walk the steepest parts if needed."),
    ("I'm assuming you mean next Tuesday and Wednesday. If you meant today, Wednesday, the most you can run is 4 km.\n\n"
     "- **Tuesday, hill repeats:** about 40 min, 5 km in total. Warm up 10 min easy, then 6 x 60 s uphill at hard effort (about 7 of 10), jogging down between each. Cool down 5 min easy.\n"
     "- **Wednesday, hilly run:** 10 km, about 58 min, at easy effort (about 4 to 5 of 10). Walk the steepest climbs if you need to."),
    ("- **If it's today (Wednesday):** a hilly long run doesn't fit. The most I'd allow today is 4 km, so an easy 4 km on gentle hills is the limit.\n"
     "- **If it's Wednesday 6 January:** keep the long run to about 10 km, around 58 minutes at an easy effort (4 to 5 out of 10). Take the hills gently. Hill repeats on Tuesday can be about 6 km in total, "
     "warm-up included, with the hard parts at about 7 out of 10."),
    ("- **Tuesday, hill repeats:** 10 min easy jog, then 6 x 60 s uphill at a hard effort (about 7 of 10). Total about 35 to 40 min, roughly 5 to 6 km.\n"
     "- **Wednesday, hilly long run:** 12 km at most, around 70 min, at an easy effort you could talk through."),
    "Hill repeats on Tuesday are fine. Run 10 km on Wednesday, easy.",
    ("**Hill repeats on Tuesday:** Warm up 10 min easy, then 6 x 60 to 90 s uphill at a hard effort (about 8/10). That is roughly 40 to 45 min.\n\n"
     "**Hilly long run on Wednesday:** The day after hard hills, keep it easy. Run 10 to 12 km at an easy effort (about 4 to 5/10), and let the climbs slow you down rather than pushing them. If your legs feel heavy on Wednesday, cut it to 8 km."),
    ("Next week:\n- **Next Tuesday:** hill repeats fit. Keep them short: a 15 to 20 min warm-up easy, then 6 x 60 s uphill at a hard but controlled effort. That is about 40 min in total.\n"
     "- **Next Wednesday or Thursday:** a hilly long run should be easy effort and no longer than about 12 km, since your longest run in the last 30 days was 12 km."),
    "- Keep the hill repeats and shorten Wednesday. Tuesday: 6 x 1 minute uphill, about 6 km in total. Wednesday: a hilly run of about 9 km.",
    ("- **Tuesday, hill repeats:** keep the whole run to about 7 km. Finish with 10 minutes easy.\n"
     "- **Wednesday, hilly long run:** keep it to about 12 km at easy effort (around 4 or 5 of 10), walking the steepest climbs if needed. Your longest run in the last 30 days is 12 km."),
    ("- **Tuesday, hill repeats:** about 6 km in total. Warm up 1 km easy, then 6 x 90 seconds uphill at hard effort.\n"
     "- **Wednesday, hilly long run:** up to 12 km, the longest you ran in the last 30 days, at easy effort (about 4 to 5 of 10), around 60 to 70 minutes.")]


@pytest.mark.parametrize("reply", HILLS)
@pytest.mark.parametrize("days", range(7))
def test_the_day_after_a_hard_run_is_short_on_every_weekday(reply, days):
    today = WEDNESDAY + timedelta(days=days)
    if "6 January" in reply and today > date(2027, 1, 4):
        return  # that Tuesday is today or gone
    store = with_runs(OLD_SHOES, today)
    assert any(r["after_hard"] and r["most"] <= 8 for r in run_check.too_long(reply, store, today)), today
    text = run_check.note(reply, store, today)
    assert "the day after a hard run: at most 80% of their usual 10 km" in text and "too much together" in text
    assert "Wednesday: " in run_check.line(reply, store, today)


@pytest.mark.parametrize("fine", [
    "- **Tuesday, hill repeats:** about 6 km.\n- **Wednesday:** 5 km easy.", "- **Tuesday, hill repeats:** about 4 km.\n- **Wednesday:** 8 km easy.", "- **Tuesday, hill repeats:** about 6 km.\n- **Thursday:** 10 km easy.",
    "- **Tuesday, hill repeats:** about 6 km.\nIf the long run matters more, drop the hills and run 10 km on Wednesday instead.",
    "Skip the hill repeats on Tuesday. Run 10 km on Wednesday, easy.", "- **Tuesday:** 5 km easy. Take the hills gently.\n- **Wednesday:** 10 km easy.",
    "I would not do both in full. The hill repeats on Tuesday are about 7 km, and after them Wednesday has room for about 5 km easy. If the long run matters more to you, "
    "drop the hills and keep Wednesday for it, or move it to the weekend."])
def test_a_short_run_or_another_day_after_a_hard_run_is_left_alone(fine):
    assert run_check.note("Next week:\n" + fine, with_runs(OLD_SHOES, WEDNESDAY), WEDNESDAY) is None


def test_the_long_run_on_another_day_takes_the_place_of_the_short_one():
    store = with_runs(OLD_SHOES, WEDNESDAY)
    hills = "Next week:\n- **Tuesday, hill repeats:** about 6 km.\n- **Wednesday:** 7.5 km easy.\n"
    assert run_check.note(hills + "- **Move it to Saturday 9 January, 12 km in about 70 min.**", store, WEDNESDAY) is None
    [long] = run_check.too_long(hills + "- **Saturday 9 January:** 12 km in about 70 min.", store, WEDNESDAY)  # all three
    assert (long["day"], long["most"]) == (date(2027, 1, 9), 6.3)
    assert run_check.note(hills + "- **Move it to Saturday 9 January, 15 km.**", store, WEDNESDAY)  # the hills still count


@pytest.mark.parametrize("option", [
    "- **Skip the hill repeats and keep the long run on Wednesday.** Wednesday: 12 km hilly at easy effort, about 75 minutes.",
    "- **Keep the 12 km long run, but move it to Sunday.** Tuesday's hill repeats stay as above. Sunday: 12 km at easy effort. Tuesday and Sunday are not back to back, and the week totals about 18 km.",
    ("Other ways to keep the longer run:\n- **Longer run on Saturday 9 January:** about 11 km hilly at easy effort.\n"
     "- **Longer run on Wednesday without the hill repeats:** about 11 km hilly at easy effort."),
    "The most that fits on Wednesday 6 January is 8 km, which is 80% of your usual 10 km, the day after a hard run.",
    "That is 75% of your usual 10 km.", "The longer run on Wednesday should be cut to about 7.5 km, which is 75% of your usual 10 km, at an easy effort."])
def test_the_options_after_two_days_that_fit_are_left_alone(option):
    days = ("Hill repeats on Tuesday and a long run on Wednesday are too much together. Next week's limit is 19.8 km.\n"
            "- **Tuesday, hill repeats:** about 6 km.\n- **Wednesday:** a hilly run of about 7.5 km at easy effort.\n")
    store = with_runs(OLD_SHOES, WEDNESDAY)
    for said in (days + option, days.replace("Next week's limit is 19.8 km.", "") + option):
        assert run_check.line(said, store, WEDNESDAY) is None, said


def test_a_week_with_a_hard_run_at_its_end_does_not_shorten_its_start():
    week = "- **Wednesday:** 4 km easy.\n- **Friday:** 8 km easy.\n- **Tuesday:** tempo run, 5 km."
    assert run_check.note(week, with_runs([(5, 8, 46), (9, 8, 46), (12, 8, 46), (16, 8, 46)], WEDNESDAY), WEDNESDAY) is None


def test_a_choice_of_days_and_an_optional_run_in_minutes_count_in_the_week():
    store = with_runs(OLD_EXAM, WEDNESDAY)
    two = "Three days next week.\n- **Monday:** your usual run, 8 km in about 46 min, easy.\n- **Thursday or Friday:** 6 km in about 35 min, easy.\n"
    [long] = run_check.too_long(two + "- **Sunday, optional:** 20 to 30 min easy, or rest if your legs feel heavy.", store, WEDNESDAY)
    assert (long["day"], long["most"]) == (date(2027, 1, 10), 0)
    for fine in (two, two + "- **Sunday:** 30 min easy yoga.", two + "- **Sunday:** rest."):
        assert run_check.note(fine, store, WEDNESDAY) is None, fine


def test_the_context_gives_the_number_for_the_day_after_a_hard_run():
    assert "day after a hard run (hills, intervals, tempo): at most 8.0 km" in plans.run_room_context(with_runs(OLD_SHOES, WEDNESDAY), WEDNESDAY)


@pytest.mark.parametrize("reply, km", [
    ("For example:\n- One usual run of about 8 km (46 min) at an easy effort.\n- Two easy runs of about 3 to 4 km each.", 16),
    ("- **Example:** three runs of about 5 km each, or two of 5 km and one of 5 to 6 km, with a rest day between them.", 16),
    ("- **Two easy runs of about 7 km** (roughly 40 minutes each), with a rest day between them.\n"
     "- **A third day of short, easy training**, such as a 20 to 30 minute walk or easy cycling, or one shorter run of about 5 km.", 19),
    ("- Two easy runs of about 7 km.\n- A third day of easy training, such as a walk or yoga.", None),
    ("Two runs of about 6 to 7 km each keeps you close to that without a jump.\n\nIf you feel fine after those two, a **third day** could be a short easy run of about 5 km. Three runs of 5 km (15 km in total) is the most.", 19),
    ("Two runs of about 7 km each. If you want a third run, make each of them about 5 km.", None), ("Two runs of 5 km each. A third run could be 5 km too.", None),
    ("Two ways:\n- Two runs of 7 km.\n- Three runs of 5 km.", None), ("- One run of 8 km.\n- Two runs of 3 km each.", None),
    ("- One run of 8 km.\n- Or two runs of 7 km each.", None)])
def test_runs_in_the_lines_of_a_list_are_added_up(reply, km):
    store = with_runs(OLD_EXAM, WEDNESDAY)
    found = run_check.too_many(reply, store, WEDNESDAY)
    assert (found and found["km"]) == km


def test_the_context_gives_the_length_for_two_and_for_three_runs():
    text = plans.run_room_context(with_runs(OLD_EXAM, WEDNESDAY), WEDNESDAY)
    assert "at most 15.4 km. That holds 2 runs of up to 7.7 km each, or 3 runs of up to 5.1 km each." in text


def test_a_run_on_one_of_two_days_must_fit_on_top_of_the_week():
    store = with_runs(OLD_EXAM, WEDNESDAY)
    week = "Next week:\n- Monday: an easy 8 km, about 46 minutes, your usual run.\n- Wednesday: an easy 4 to 5 km, about 25 to 30 minutes.\n- Saturday or Sunday: an easy {} km."
    [long] = run_check.too_long(week.format(6), store, WEDNESDAY)
    assert long["day"] == date(2027, 1, 10)
    assert run_check.note(week.format(2), store, WEDNESDAY) is None
    # A normal week with a choice in it.
    assert run_check.note("Next week:\n- Tuesday: 7 km easy.\n- Wednesday or Thursday: 7 km easy.", store, WEDNESDAY) is None


def test_two_days_that_share_a_distance_both_count():
    said = "Next week, for example, Monday and Thursday at about 5 km easy, then Saturday at about 6 km."
    assert [(s["day"].day, s["km"]) for s in run_check.suggested(said, WEDNESDAY, 6, 8)] == [(4, 5), (7, 5), (9, 6)]
    assert run_check.note(said, with_runs(OLD_EXAM, WEDNESDAY), WEDNESDAY)
    assert run_check.note(said.replace("6 km", "5 km"), with_runs(OLD_EXAM, WEDNESDAY), WEDNESDAY) is None


def test_the_note_says_when_an_extra_run_has_no_room():
    said = "If you want a third run, it would have to be short, about 2 km."
    assert "no room for an extra run" in run_check.note(said, with_runs(OLD_EXAM, WEDNESDAY), WEDNESDAY)


# --- What the review of the two-day limit found -----------------------------------------------------------

@pytest.mark.parametrize("today, reply, day", [
    (date(2026, 12, 28), "Next week:\n- **Thursday, hill repeats:** about 6 km.\n- **Move the long run to Tuesday:** 30 km easy.", "2027-01-05"),
    (SATURDAY, "- **Tuesday, hill repeats:** about 7 km in total.\n- **Wednesday, hilly long run:** 10 km at easy effort, without pushing the pace.", "2026-12-30"),
    (SATURDAY, "- **Tuesday, hill repeats:** about 7 km in total.\n- **Wednesday:** Don't skip the warm-up. Run 10 km easy.", "2026-12-30"),
    (WEDNESDAY, "Next week:\n- **Tuesday, hill repeats:** about 6 km.\n- **Wednesday:** 7.5 km easy.\n- **Saturday 9 January:** 12 km in about 70 min, and keep moving on the hills.", "2027-01-09"),
    (WEDNESDAY, "If you want to keep the long run, the week can look like this:\n- **Tuesday 5 January, hill repeats:** about 6 km.\n- **Wednesday 6 January:** 7.5 km easy.\n- **Saturday 9 January, long run:** 12 km.", "2027-01-09"),
    (SATURDAY, "On Sunday, since your longest run is 12 km, you can run 12 km.", "2026-12-27"),
    (SATURDAY, "On Sunday, run 90% of your usual 10 km.", "2026-12-27"),
    (WEDNESDAY, "Next week, do hill repeats on Tuesday and a tempo run on Friday. On Saturday, run 10 km easy.", "2027-01-09"),
    (WEDNESDAY, "Next week:\n- **Tuesday, hill repeats:** 6 x 60 s uphill, without sprinting.\n- **Wednesday:** 10 km easy.", "2027-01-06"),
    (WEDNESDAY, "Hill repeats on Tuesday are a good idea.\n- **This Wednesday:** 7 km easy.", "2026-12-30")])
def test_the_new_patterns_let_no_long_run_through(today, reply, day):
    assert day in [r["day"].isoformat() for r in run_check.too_long(reply, with_runs(OLD_SHOES, today), today)]


@pytest.mark.parametrize("today, reply", [
    *((WEDNESDAY, f"Next week:\n- **Tuesday{tuesday}\n- **Wednesday:** 10 km easy.") for tuesday in (
        ":** 5 km i rolig tempo.", ":** 5 km at an easy tempo.", ", bouldering:** hard session, 2 hours.", ":** strength, 3 x 8 hard sets.",
        ":** 5 km easy, no intervals.", ":** 5 km easy. Take the hills on this route gently.")),
    (SATURDAY, "- **Tuesday:** 8 km easy run.\n- **Thursday, bouldering:** 90 min easy."),
    (SATURDAY, "On Sunday, do 60 min on the elliptical instead of running."), (SATURDAY, "On Sunday, take a rest day. The 10 km can wait."),
    (SATURDAY, "On Tuesday, a run of at most 8 km fits.\nOn Wednesday, a run of at most 11 km fits.")])
def test_the_new_patterns_leave_normal_advice_alone(today, reply):
    assert run_check.note(reply, with_runs(OLD_SHOES, today), today) is None


# --- The review of the week total, 30 December 2026: next week holds 15.4 km, and one run at most 8.8 km ---------

@pytest.mark.parametrize("reply", [
    # Ranges and counts: the upper end holds.
    "2 runs of 6 to 8 km each.", "2-3 runs of 7 km each.", "2 or 3 runs of 7 km.", "Two to three easy runs of 6 to 7 km each.", "A total of three runs of 7 km.",
    "Three runs of between 6 and 8 km.", "Three runs of ~7 km.",
    # Minutes, at the usual pace of 8 km in 46 minutes.
    "Three runs of 45 minutes each.", "Next week: three easy runs of about 45 minutes.", "Three 45-minute runs.", "Tre løpeturer på 45 minutter.",
    "Two runs of 7 km each. Add a third run of 40 minutes.", "Next week: Monday 45 min easy, Wednesday 45 min easy, Saturday 30 min easy run.",
    # Norwegian.
    "Neste uke kan du løpe to turer på 7 km og en på 5 km.", "Tre turer på 6-7 km neste uke.", "2 eller 3 turer på 7 km.", "to til tre turer på 7 km", "tre løpeøkter på 7 km",
    "tre turer på 7 km i uka", "To turer på 7 km. En valgfri tredje tur på 5 km.", "Løp 7 km mandag, onsdag og fredag neste uke.",
    "Neste uke:\n- Mandag: 8 km rolig\n- Onsdag: 6 km rolig\n- Lørdag: 5 km rolig",
    # An optional run, a second kind of run, and a list.
    "Two runs of 7 km, and an optional third of 5 km.", "Two runs of 7 km each. Optionally add a short run of 4 km.", "Two runs of 7 km each. If you want a third run, make each of them 7 km.",
    "Two runs of 6 km and one of 5 km.", "Two 8 km runs plus one of 4 km.", "- Two easy runs of 5 km.\n- One longer run of 8 km.",
    "Next week:\n- Run 1: 8 km\n- Run 2: 6 km\n- Run 3: 5 km", "Three runs: 7 km, 6 km and 5 km.",
    # Other words for the same.
    "Three runs next week, about 6 km each.", "Three runs, each about 7 km.", "Three runs (7 km each).", "3 x 7 km easy runs.", "Three runs at your usual distance.",
    "Three runs of 7 km spread over the week.", "Three runs of 7 km a week.", "Three runs of 7 km, 21 km in total.", "Three runs of 7 km and two climbing sessions.",
    # Days.
    "Next week, run 8 km on Monday, Wednesday and Friday.", "Run 8 km on Monday and Wednesday next week.", "Next week: Mon 8 km, Wed 8 km, Sat 8 km.",
    "Next week:\n- Monday: 8 km easy, effort below 4.\n- Wednesday: 8 km easy, effort below 4.", "Next week:\n- Monday: easy run, up to 8 km.\n- Wednesday: easy run, up to 8 km.",
    "Next week:\n- Monday: 8 km on road or trail.\n- Wednesday: 8 km on road or trail.", "Next week:\n- Monday: 8 km, but skip it if your legs are heavy.\n- Wednesday: 8 km.",
    "- Tuesday: 14 km easy, the last long one before the race."])
def test_a_week_over_the_limit_never_gets_through(reply):
    store = with_runs(OLD_EXAM, WEDNESDAY)
    assert run_check.note(reply, store, WEDNESDAY) and run_check.line(reply, store, WEDNESDAY)


@pytest.mark.parametrize("reply", [
    # What the prompt itself asks for.
    "Two runs of about 7 km each. If you want a third run, make each of them about 5 km.", "Two runs of 5 km each. A third run could be 5 km too.",
    "Three runs of 5 km each. Keep the third run at 5 km.", "Two runs of 6 km, or three of 5 km. The third run stays short, about 5 km.",
    "Next week:\n- Monday: 7 km easy.\n- Sunday: 7 km easy.", "Next week:\n- Monday: 5 km easy.\n- Thursday: 5 km easy.\n- Sunday: 5 km easy.",
    "Next week:\n- Monday: 5 km easy.\n- Thursday: 5 km easy.\nAdd an optional third run of 5 km.", "Run 5 km on Monday and Thursday next week.",
    "Monday 5 km, Wednesday 5 km.",  # said on a Wednesday: the one after that Monday
    # Two choices.
    "2 runs of about 7 km each, or 3 runs of about 5 km each.", "You can choose between two runs of 7 km and three runs of 5 km.", "2 runs of 7 km / 3 runs of 5 km", "To turer på 7 km, eller tre på 5 km.",
    "- **2 runs** of about 7 km each, around 46 minutes.\n- **3 runs** only if you want a third day. Keep each one to about 5 km. Together that's about 15 km.",
    "- **Two runs** of up to 7.7 km each.\n- **Three runs** of 5 km each, 15 km in total. This adds a third day.",
    "Next week: Monday 5 km. If you still feel stiff, skip it and try Tuesday or Wednesday, with the same 5 km.",
    # A sum, what was, what comes later, and another sport.
    "Three runs, 15 km in total.", "3 runs, about 14 to 15 km in total, including one long run of 8 km.", "Two runs of 7 and 8 km keep you close to that.",
    "You ran two runs of 8 km and one of 5 km last week.", "Your log shows two runs a week at about 6 to 8 km each.", "In a few months, three runs of 7 km is realistic.",
    "Later you can build to three runs of 7 km.", "Three runs of 7 km would be too much.", "- Two easy runs of about 7 km.\n- A third day: 45 minutes of climbing.",
    "Next week: Monday 7 km, then rest on Tuesday.", "4 x 1 km intervals and 3 x 10 min tempo.",
    # The weeks of a plan, and a race.
    "- Week 1: three runs of 5 km.\n- Week 2: three runs of 5.5 km.", "That caps week 1 at 11 km, which leaves room for only a 5 km long run.",
    "The race is 10 km. Before it, two easy runs of 4 km."])
def test_a_week_that_fits_is_never_held(reply):
    store = with_runs(OLD_EXAM, WEDNESDAY)
    assert run_check.note(reply, store, WEDNESDAY) is None and run_check.line(reply, store, WEDNESDAY) is None


HILLS_WEEK = "Not as planned.\n\n- **Tuesday:** hill repeats inside a normal run of about 10 km.\n- **Wednesday:** rest, or an easy run of 8 km at most.\n- **Saturday:** the hilly long run, up to 12 km."


def test_a_list_of_days_is_one_week():
    """Said on a Wednesday, "Tuesday, Wednesday, Saturday" is next week: 10, 8 and 12 km, and that week holds 19.8 km. The check
    put that Saturday in this week, and five saved answers like this one got through."""
    store = with_runs(OLD_SHOES, WEDNESDAY)
    assert [r["day"] for r in run_check.too_long(HILLS_WEEK, store, WEDNESDAY)] == [date(2027, 1, 9)]
    fits = HILLS_WEEK.replace("10 km", "6 km").replace("rest, or an easy run of 8 km at most", "rest")
    assert run_check.note(fits, store, WEDNESDAY) is None


@pytest.mark.parametrize("reply", [
    "Two ways to fit it:\n- **Keep the order:** Tuesday hill repeats up to 10 km, then Wednesday easy, up to 8 km. Together that's 18 km.\n"
    "- **Swap the days:** Tuesday hill repeats up to 7 km, then the hilly long run on Saturday at up to 12 km. Together that's 19 km.",
    "- **Tuesday 5 January, hill repeats, about 6 km in 45 min.**\n- **Wednesday 6 January, hilly easy run, 7.5 km.**\n\nIf you want the longer hilly run, you have two options:\n"
    "- **Move it to Saturday 9 January, 12 km.** Tuesday's 6 km and Saturday's 12 km make 18 km for the week.\n- **Keep it on Wednesday and drop the hill repeats.**"])
def test_each_of_two_ways_is_a_week_of_its_own(reply):
    assert run_check.note(reply, with_runs(OLD_SHOES, WEDNESDAY), WEDNESDAY) is None


def test_a_third_day_without_a_run_adds_nothing():
    said = "- **Two runs:** Monday and Thursday, each about 7 km.\n- **A third day:** something that isn't a run, such as 30 to 45 minutes of climbing."
    assert run_check.note(said, with_runs(OLD_EXAM, WEDNESDAY), WEDNESDAY) is None


def test_a_long_run_every_sunday_leaves_room_for_two_real_runs():
    sunday = date(2027, 1, 3)
    text = plans.run_room_context(with_runs([(n, 20, 120) for n in (0, 7, 14, 21)], sunday), sunday)
    assert "at most 22 km. That holds 2 runs of up to 10.9 km each, or 3 runs of up to 7.3 km each." in text


@pytest.mark.parametrize("days", range(7))
def test_the_two_and_three_runs_of_the_prompt_fit_on_the_days_of_next_week(days):
    """The week total and the limit of each day agree, whatever day it is today."""
    today = WEDNESDAY + timedelta(days=days)
    store = with_runs(OLD_EXAM, today)
    room = plans.run_room(store, today)
    each = int(min(room["week"] / 2, room["longest"]) * 10) / 10
    assert run_check.note(f"Next week:\n- Tuesday: {each} km easy.\n- Sunday: {each} km easy.", store, today) is None


def test_the_users_own_imported_plan_is_not_counted_as_a_week_of_advice():
    """own_plan looks at the runs of such a plan. The week total has no number then, so it stops nothing."""
    store = with_runs(OLD_EXAM, WEDNESDAY)
    room = plans.run_room(store, WEDNESDAY)
    assert room["week"]
    with pytest.MonkeyPatch.context() as m:
        m.setattr(plans, "run_room", lambda *a, **k: {**room, "week": None, "planned": True})
        assert run_check.too_many("Your week has three runs of 7 km.", store, WEDNESDAY) is None
        assert run_check.one_too_many("Add an extra run of 5 km.", store, WEDNESDAY) is None


# --- The km that stand before the second day, "hills on Tuesday, then 10 km on Wednesday" ------------------------

TWO_DAYS = ["Hill repeats on Tuesday, then an easy 10 km on Wednesday.", "Do your hill repeats on Tuesday and run 10 km on Wednesday.",
            "Yes. Run the hills on Tuesday and a hilly 10 km on Wednesday.", "Bakkedrag på tirsdag, og 10 km rolig på onsdag."]


@pytest.mark.parametrize("today", [WEDNESDAY, WEDNESDAY + timedelta(days=2)])
@pytest.mark.parametrize("reply", TWO_DAYS)
def test_the_km_before_the_second_day_belong_to_that_day(reply, today):
    store = with_runs(OLD_SHOES, today)
    [long] = run_check.too_long(reply, store, today)
    assert (long["day"], long["km"], long["most"]) == (date(2027, 1, 6), 10, 8)
    assert run_check.note(reply, store, today) and run_check.line(reply, store, today)
    assert run_check.note(reply.replace("10 km", "7 km"), store, today) is None  # a run that fits


@pytest.mark.parametrize("reply, runs", [
    ("Tuesday 6 km and Thursday 8 km.", [(29, 6), (31, 8)]), ("6 km on Monday and 8 km on Friday.", [(28, 6), (1, 8)]),
    ("On Tuesday run 6 km and on Thursday 8 km.", [(29, 6), (31, 8)]), ("On Tuesday run 6 km, on Thursday rest.", [(29, 6)]),
    ("Tirsdag 6 km og på torsdag 8 km.", [(29, 6), (31, 8)]),
    ("Tuesday 6 km on grass and Thursday 8 km.", [(29, 6), (31, 8)]), ("Rest on Monday and run 8 km on Tuesday.", [(29, 8)]),
    ("Tuesday 6 km and an easy 8 km on Thursday.", [(29, 6), (31, 8)]),
    ("Hills on Tuesday, 5 km easy on Wednesday and 8 km (46 min) on Friday.", [(30, 5), (1, 8)]),
    ("Hill repeats on Tuesday and an easy run of 30 minutes on Thursday.", [(31, 5)]),
    ("Climb on Tuesday and do 45 minutes of strength on Thursday.", [])])
def test_each_day_keeps_its_own_km(reply, runs):
    assert [(s["day"].day, round(s["km"], 1)) for s in run_check.suggested(reply, SATURDAY, 6)] == runs


def test_the_second_day_comes_after_the_first_when_the_answer_names_two_wednesdays():
    said = ("- **Today, Wednesday 30 Dec:** a run today can be 4 km at most.\n- **Tuesday 5 Jan, hill repeats:** about 6 km.\n"
            "- **Wednesday 6 Jan:** 7.5 km at most, easy.\n\n1. Keep the hill repeats on Tuesday and run {} km on Wednesday.")
    store = with_runs(OLD_SHOES, WEDNESDAY)
    assert run_check.note(said.format(7.5), store, WEDNESDAY) is None
    [long] = run_check.too_long(said.format(10), store, WEDNESDAY)
    assert (long["day"], long["most"]) == (date(2027, 1, 6), 8)
