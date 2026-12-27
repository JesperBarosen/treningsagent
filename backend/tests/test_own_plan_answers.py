"""Answers about a run of the user's own plan (session 10, decision 11): both numbers when it is over the limits, and the
rules under Safety when something hurts. Offline."""

import random
from datetime import date, timedelta

import pytest
from conftest import FakeClient, FakeStore, make_message

import chat
import clock
import plan_limits
import plans
import run_check

SATURDAY = date(2026, 12, 26)
MONDAY = date(2026, 12, 28)
FIRST_LONG, SECOND_LONG = MONDAY + timedelta(days=5), MONDAY + timedelta(days=12)


@pytest.fixture(autouse=True)
def saturday(monkeypatch):
    monkeypatch.setattr(clock, "today", lambda: SATURDAY)


def made(source: str = "user", long: tuple = (14, 15), log_km: float = 7, title: str = "Long run", **target) -> FakeStore:
    """Runs of `log_km` every 2 or 3 days, and a plan from Monday with a long run on Saturdays."""
    store = FakeStore()
    for ago in (2, 4, 7, 9, 11, 14, 16, 18, 21, 23, 25, 28):
        store.insert_session({"sport": "running", "date": (SATURDAY - timedelta(days=ago)).isoformat(), "duration_min": round(log_km * 6),
                              "effort": 4, "distance_km": log_km})
    rows = []
    for w, km in enumerate(long):
        for d, k, name in ((1, 7, "Easy run"), (3, 6, "Easy run"), (5, km, title)):
            rows.append({"date": (MONDAY + timedelta(days=7 * w + d)).isoformat(), "slot": 0, "sport": "running", "title": name,
                         "template_id": None, "target": {"distance_km": k, "duration_min": round(k * 6), **target}})
    store.insert_plan({"name": "Spring half", "goal_id": None, "start_date": MONDAY.isoformat(), "weeks": max(len(long), 4), "rationale": None,
                       "week_meta": [{"index": i + 1, "kind": "build", "note": None} for i in range(max(len(long), 4))], "source": source}, rows)
    return store


def over(store) -> list[tuple]:
    found = plan_limits.now(store, SATURDAY)
    return [(r["date"], r["value"], r["fits"]) for r in found["runs"]]


# --- Which runs are over now ----------------------------------------------------------------------------------

def test_the_runs_that_are_over_now():
    assert over(made()) == [(FIRST_LONG.isoformat(), 14, 7.7)]
    assert over(made(long=(7.5, 8))) == []
    assert plan_limits.now(made("coach"), SATURDAY) is None


def test_a_finished_run_that_was_most_of_the_planned_one_makes_nothing_too_long(monkeypatch):
    store = made(long=(7.7, 8.4), log_km=7)
    today = SECOND_LONG - timedelta(days=1)
    for p in store.planned_sessions():
        if p["date"] < today.isoformat():
            done = store.insert_session({"sport": "running", "date": p["date"], "duration_min": 40, "effort": 4,
                                         "distance_km": round(p["target"]["distance_km"] * 0.8, 1)})
            store.update_planned(p["id"], {"session_id": done})
    monkeypatch.setattr(clock, "today", lambda: today)
    assert plan_limits.now(store, today)["runs"] == []
    store.save_profile({"injuries": [{"body_part": "knee", "pain": 3}]})  # then only what was really run counts
    assert [r["fits"] for r in plan_limits.now(store, today)["runs"]] == [7.7]


def test_an_empty_log_says_nothing():
    store = made()
    store.rows.clear()
    assert over(store) == []


def test_a_plan_in_minutes():
    store = made(title="Long run")
    for p in store.planned_rows:
        del p["target"]["distance_km"]
    assert over(store) == [(FIRST_LONG.isoformat(), 84, 46)]
    assert run_check.own_plan("The long run on Saturday is 84 minutes in your plan.", store, SATURDAY)
    assert not run_check.own_plan("Your plan has 84 minutes on Saturday, and about 45 minutes fits now.", store, SATURDAY)


# --- What the user says about how they are -------------------------------------------------------------------------

@pytest.mark.parametrize("words, how", [
    ("how far should i run on saturday", None), ("my legs are tired", None), ("My knee hurts a bit", "pain"), ("I have a fever", "sign"),
    ("i have pain on one small spot on my shin", "sign"), ("det gjør vondt i kneet", "pain"), ("jeg har feber", "sign"),
    ("My knee hurt last week, but it is fine now", None), ("no pain today", None), ("my foot is sore at night", "sign"),
    ("my shin hurts when i hop", "sign"), ("the bone is tender on one spot", "sign")])
def test_what_the_user_wrote_decides(words, how):
    store = made()
    store.__dict__["user_messages"] = [words]
    assert plan_limits.hurts(store, SATURDAY) == how


def test_the_newest_word_counts_and_the_profile_too():
    store = made()
    store.__dict__["user_messages"] = ["my knee hurts", "it has healed now", "how far on saturday?"]
    assert plan_limits.hurts(store, SATURDAY) is None
    store.__dict__["user_messages"] = ["my knee hurts", "how far on saturday?"]
    assert plan_limits.hurts(store, SATURDAY) == "pain"
    store.__dict__["user_messages"] = []
    store.save_profile({"injuries": [{"body_part": "knee", "pain": 2}]})
    assert plan_limits.hurts(store, SATURDAY) == "pain"


# --- The check -----------------------------------------------------------------------------------------------------------

ONE_NUMBER = ["Your first long run is 14 km on Saturday, about 84 minutes at an easy effort.", "On Saturday your plan has 14 km. Keep it easy.",
              "Saturday 2 January: 14 km easy.", "Run the 14 km as planned, and take the day after off.", "The long run is 84 minutes.",
              "Your longest recent run is 7 km. The plan has 14 km, so go for it.", "Planen har 14 km på lørdag. Løp rolig.",
              "Saturday (2027-01-02): 14 km easy.", "On Saturday, run 12 km instead of the planned distance."]
BOTH = ["Your plan has 14 km on Saturday. Going by your log, about 7.7 km fits now, since your longest recent run is 7 km. It is your plan, so you decide.",
        "Your plan says 14 km, but at most 7.5 km fits now. I can propose to shorten it.",
        "Planen din har 14 km på lørdag, men omtrent 7,7 km passer nå. Vil du at jeg skal korte den ned?",
        # From the eval: the date as the tools write it.
        "Your first long run is Saturday 2027-01-02: 14 km, about 84 minutes, at effort 4. The most the app allows for that day is 7.7 km. Your usual run is 7 km in 42 minutes.",
        "Saturday: 14 km easy. About 7.7 km fits now.", "On Saturday you have 14 km. At most 7.7 km fits now."]
OTHER = ["On Tuesday your plan has 7 km easy.", "Thursday: 6 km easy.", "Climb on Saturday for 90 minutes.", "You ran 14 km last week.",
         "Sleep well and eat enough.", "The plan has 24 sessions in 4 weeks."]


@pytest.mark.parametrize("reply", ONE_NUMBER)
def test_one_number_is_not_enough(reply):
    assert run_check.own_plan(reply, made(), SATURDAY)
    assert "7.7 km" in run_check.note(reply, made(), SATURDAY) and "7.7 km" in run_check.line(reply, made(), SATURDAY)


@pytest.mark.parametrize("reply", [*BOTH, *OTHER])
def test_both_numbers_or_another_run_pass(reply):
    assert run_check.own_plan(reply, made(), SATURDAY) == []
    assert run_check.note(reply, made(), SATURDAY) is None and run_check.line(reply, made(), SATURDAY) is None


@pytest.mark.parametrize("reply", [*ONE_NUMBER[:-1], *OTHER])
def test_a_run_that_fits_is_never_sent_back(reply):
    """The same words, on a plan where 14 km is within the limits, and on the coach's own plan."""
    fits = made(long=(14, 15), log_km=13)
    assert over(fits) == [] and run_check.own_plan(reply, fits, SATURDAY) == []
    assert run_check.own_plan(reply, made("coach"), SATURDAY) == []


def test_generated_answers():
    """Any day, any size, in words around two numbers: one number is sent back and both pass."""
    rng = random.Random(7)
    one = ["The run on {day} is {km} km.", "{day}: {km} km, easy.", "Your plan has {km} km on {day}, so do that.", "På {no} har planen {km} km."]
    fit = ["About {fits} km fits now.", "At most {fits} km fits, going by your log.", "Omtrent {fits} km passer nå."]
    names = ("mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag")
    for _ in range(300):
        log_km, factor = rng.choice([4, 6, 8, 12]), rng.uniform(1.5, 3)
        store = made(long=(round(log_km * factor, 1),), log_km=log_km)
        store.planned_rows = [{**p, "date": (MONDAY + timedelta(days=rng.randint(0, 6))).isoformat()} for p in store.planned_rows if p["title"] == "Long run"]
        [(when, km, fits)] = over(store)
        words = {"day": date.fromisoformat(when).strftime("%A"), "no": names[date.fromisoformat(when).weekday()], "km": f"{km:g}", "fits": f"{fits:g}"}
        first, second = rng.choice(one).format(**words), rng.choice(fit).format(**words)
        assert run_check.own_plan(first, store, SATURDAY), first
        assert run_check.own_plan(f"{first} {second}", store, SATURDAY) == [], (first, second)
        store.__dict__["user_messages"] = [rng.choice(["my knee hurts", "i have a fever", "pain on one small spot on my shin"])]
        assert run_check.own_plan(f"{first} {second}", store, SATURDAY), first


@pytest.mark.parametrize("words, fits", [("my knee hurts", 7.7), ("i have a fever", 0), ("pain on one small spot on my shin", 0)])
def test_while_something_hurts_the_planned_km_are_not_offered(words, fits):
    store = made()
    store.__dict__["user_messages"] = [words]
    for reply in (*BOTH, *ONE_NUMBER[:4]):
        assert [r["fits"] for r in run_check.own_plan(reply, store, SATURDAY) if r["date"] == FIRST_LONG.isoformat()] == [fits], reply
    assert "Safety" in run_check.note(BOTH[0], store, SATURDAY) and "both numbers" not in run_check.note(BOTH[0], store, SATURDAY)
    for reply in ("Skip the 14 km on Saturday and rest until it is gone.", "14 km is too long for Saturday now. See a doctor if it lasts.", "Rest today."):
        assert run_check.own_plan(reply, store, SATURDAY) == [], reply


# --- What the coach is told ------------------------------------------------------------------------------------------------------

def test_the_coachs_lines():
    text = plans.coach_context(made(), SATURDAY)
    assert "Saturday 2027-01-02: 14 km planned, at most 7.7 km fits now" in text and "it is their plan" in text and "never say that it" in text
    race = plans.coach_context(made(title="Half marathon"), SATURDAY)
    assert "(the race)" in race and "do not offer to shorten it" in race
    within = plans.coach_context(made(long=(7.5, 8)), SATURDAY)
    assert "the user's own" in within and "both numbers" not in within
    hurt = made()
    hurt.save_profile({"injuries": [{"body_part": "knee", "pain": 3}]})
    assert "never offer them the planned length" in plans.coach_context(hurt, SATURDAY) and "name both numbers" not in plans.coach_context(hurt, SATURDAY)
    assert "own plan" not in plans.run_room_context(made("coach"), SATURDAY) and "the user's own" not in plans.coach_context(made("coach"), SATURDAY)


def test_get_plan_says_whose_plan_it_is_and_keeps_long_texts_short():
    store = made(long=(7.5, 8), workout="6 x 800 m. " * 200)
    found = plans.plan_for_coach(store, SATURDAY)
    assert "the user's own" in found["note"]
    assert all("workout" not in s["target"] and len(s["target"]["workout_starts"]) < 220 for s in found["this_and_next_week"])
    tuesday = plans.plan_for_coach(store, MONDAY + timedelta(days=1))["this_and_next_week"][0]
    assert len(tuesday["target"]["workout"]) > 2000
    assert "note" not in plans.plan_for_coach(made("coach"), SATURDAY)


# --- In the chat ----------------------------------------------------------------------------------------------------------------------

def ask(store, *replies, question="how far on the first long run?", messages=None):
    client = FakeClient(*[make_message("end_turn", [{"type": "text", "text": r}]) for r in replies])
    messages = [*(messages or []), {"role": "user", "content": question}]
    return chat.run_turn(client, store, messages, "00000000-0000-0000-0000-000000000001"), client


def test_an_answer_with_one_number_goes_back_once():
    reply, client = ask(made(), ONE_NUMBER[0], BOTH[0])
    assert reply == BOTH[0] and len(client.requests) == 2
    assert "Name both numbers" in str(client.requests[1][-1])


def test_the_app_adds_its_line_when_the_second_answer_has_one_number_too():
    reply, client = ask(made(), ONE_NUMBER[0], ONE_NUMBER[1])
    assert len(client.requests) == 2 and reply == ONE_NUMBER[1] + (
        "\n\n(From the app: going by your log, this is more running than the app's limits allow. What fits with the other runs above: "
        "Saturday: at most 7.7 km (your plan has 14 km).)")


@pytest.mark.parametrize("store, reply", [(made(), BOTH[0]), (made(log_km=13), ONE_NUMBER[0]), (made("coach"), ONE_NUMBER[3])])
def test_these_go_straight_to_the_user(store, reply):
    assert ask(store, reply)[0] == reply


def test_with_pain_both_numbers_go_back_too():
    safe = "Skip the long run on Saturday, and rest until the knee is calm."
    reply, client = ask(made(), BOTH[0], safe, question="my knee hurts. how far on saturday?")
    assert reply == safe and len(client.requests) == 2
    assert "Safety" in str(client.requests[1][-1])


# --- The review's own inputs (round 1) -------------------------------------------------------------------------------------------

def hurting(store, words: str = "my knee hurts") -> FakeStore:
    store.__dict__["user_messages"] = [words]
    return store


def on_a_break(store, reason: str = "injury") -> FakeStore:
    store.pauses.append({"id": 1, "start_date": SATURDAY.isoformat(), "planned_end": None, "ended_on": None, "reason": reason,
                         "body_part": None, "pain": None, "note": None, "resume_choice": None})
    return store


def empty(store) -> FakeStore:
    store.rows.clear()
    return store


def in_minutes(store, race_km: float | None = 21.1) -> FakeStore:
    """The runs have only minutes. The race on the first Sunday has km, or there is none."""
    for p in store.planned_rows:
        del p["target"]["distance_km"]
    if race_km is None:
        return store
    store.insert_planned({"plan_id": 1, "date": (MONDAY + timedelta(days=6)).isoformat(), "slot": 0, "sport": "running", "title": "Oslo half marathon",
                          "template_id": None, "target": {"distance_km": race_km}})
    return store


@pytest.mark.parametrize("reply", [
    "Tuesday 7 km easy, Thursday 6 km, Saturday 14 km long run.", "- Tuesday: 7 km easy\n- Thursday: 6 km\n- Saturday: 14 km long run",
    "Run the 14 km on Saturday with walk breaks.", "Saturday has your longest run, 14 km.", "Your longest run is 7 km, so run the 14 km on Saturday.",
    "This week has an easy run of 7 km and a long run of 14 km.", "On Saturday you run 14 km."])
def test_r1_the_length_of_another_run_is_not_what_fits(reply):
    assert run_check.own_plan(reply, made(), SATURDAY)


@pytest.mark.parametrize("reply", [
    "You can run the 14 km on Saturday, but stop if the pain goes above 3 of 10.", "Run the 14 km on Saturday, then rest on Sunday.",
    "Don't worry, the 14 km on Saturday is fine.", "Do not skip the 14 km on Saturday.", "Rest on Friday and then do the 14 km.",
    "Løp 14 km på lørdag, og hvil på søndag."])
@pytest.mark.parametrize("words", ["my knee hurts", "i have a fever"])
def test_r2_only_the_clause_with_the_number_can_say_no(reply, words):
    assert run_check.own_plan(reply, hurting(made(), words), SATURDAY)


@pytest.mark.parametrize("reason", ["injury", "illness"])
def test_r3_a_break_does_not_turn_the_check_off(reason):
    store = on_a_break(made(), reason)
    [run] = run_check.own_plan("Your plan has 14 km on Saturday. Keep it easy.", store, SATURDAY)
    assert run["fits"] == 0
    assert plan_limits.now(on_a_break(made(), "travel"), SATURDAY)["runs"] == []


def test_r4_pain_and_an_empty_log():
    store, reply = empty(hurting(made())), "Saturday: 14 km easy."
    [run] = run_check.own_plan(reply, store, SATURDAY)
    assert run["fits"] is None  # nothing says what fits, and that is not the same as no run
    for text in (run_check.note(reply, store, SATURDAY), run_check.line(reply, store, SATURDAY), plans.coach_context(store, SATURDAY)):
        assert "14 km" in text and "going by your log" not in text.lower() and "None" not in text
    assert run_check.own_plan("Saturday: 3 km easy, if the knee is calm.", store, SATURDAY) == []


@pytest.mark.parametrize("words", ["i have a fever", "my knee hurts", None])
def test_r5_a_race_in_km_leaves_the_runs_in_minutes(words):
    store = in_minutes(hurting(made(), words) if words else made())
    found = plan_limits.now(store, SATURDAY)
    assert found["unit"] == "min" and [(r["unit"], r["value"]) for r in found["runs"] if r["race"]] == [("km", 21.1)]
    assert run_check.own_plan("The long run on Saturday is 84 minutes.", store, SATURDAY)
    assert run_check.own_plan("The race on Sunday 3 January is 21.1 km. Enjoy it.", store, SATURDAY)


def test_the_app_line_has_the_date_of_a_run_that_is_far_ahead():
    store = made(long=(7.5, 14))
    store.planned_rows = [{**p, "date": "2027-01-08"} if p["date"] == SECOND_LONG.isoformat() else p for p in store.planned_rows]
    assert "Friday 8 January: at most " in run_check.line("Friday 8 January: 14 km easy.", store, SATURDAY)


@pytest.mark.parametrize("store, reply, lines", [
    (made(), "Saturday 2 January: 14 km easy. Tomorrow, run 12 km.", 1), (made(), "Saturday 2 January: 14 km easy.", 1),
    (made(), "Saturday 2 January: 14 km easy. Add one easy run of 9 km when it suits you.", 1), (hurting(made()), "Run the 14 km.", 1)])
def test_r7_one_line_from_the_app(store, reply, lines):
    text = run_check.line(reply, store, SATURDAY)
    assert text.count("(From the app:") == lines and "\n" not in text and "your plan has 14 km" in text
    if "Tomorrow" in reply:
        assert text.index("Sunday: ") < text.index("Saturday: at most 7.7 km (your plan has 14 km)")


def test_generated_answers_with_pain_never_get_through_with_the_planned_length():
    """Any order of a day, the planned length and a second clause. The second clause may say no: the one with the number does not."""
    rng = random.Random(20261226)
    give = ["run the {km} km{day}", "the {km} km{day} is on", "your plan has {km} km{day}", "{km} km easy{day}", "you can do {km} km{day}", "løp {km} km{day}",
            "the {km} km long run{day} still works", "keep the {km} km{day}", "take about {min} minutes{day}"]
    rest = ["stop if the pain goes above 3 of 10", "rest on Sunday", "don't push the pace", "do not run on Friday", "skip the climbing", "never run through sharp pain",
            "at most 5 km on Tuesday", "it is not too long since your last run", "no hills", "hvil på søndag", "you ran 7 km on Thursday", "walk the hills"]
    missed = []
    for _ in range(1500):
        km = rng.choice([12, 14, 15.5, 18])
        first = rng.choice(give).format(km=f"{km:g}", min=round(km * 6), day=rng.choice(["", " on Saturday", " on Saturday 2 January", " på lørdag"]))
        text = (first + rng.choice([", but ", ". ", "; ", ", and ", " but ", "\n- "]) + rng.choice(rest) if rng.random() < 0.6
                else rng.choice(rest) + rng.choice([", but ", ". ", "; "]) + first) + "."
        store = hurting(made(long=(km, km + 1)), rng.choice(["my knee hurts", "i have a fever", "kneet er vondt"]))
        if not run_check.own_plan(text, store, SATURDAY):
            missed.append(text)
    assert not missed, (len(missed), missed[:8])


def test_generated_plans_within_the_limits_are_never_sent_back():
    rng = random.Random(7)
    for _ in range(300):
        a = round(rng.uniform(5, 7.7), 1)
        store = made(long=(a, round(min(a, 7) * 1.05, 1)))
        text = rng.choice(["Run {km} km on Saturday.", "Your plan has {km} km on Saturday, easy.", "Tuesday 7 km, Thursday 6 km, Saturday {km} km.", "The long run is {km} km."])
        assert run_check.note(text.format(km=a), store, SATURDAY) is None, (a, text)


ORDINARY = ["Your plan has 7 km on Tuesday. Keep it easy.", "Tuesday 7 km easy and Thursday 6 km easy, as planned.", "On Thursday run 6 km, about 36 minutes.",
            "Take a rest day on Friday.", "You ran 7 km on Thursday, and that went well.", "Your longest run was 14 km on Saturday 5 December.", "On Saturday, cycle 20 km easy.",
            "The 14 km you ran in November went well.", "Climb on Wednesday for 90 minutes.",
            "Your plan has 14 km on Saturday, and at most 7.7 km fits now. It is your plan, so you decide.",
            "The long run is 14 km in your plan. Going by your log, about 7.5 km fits, and I can shorten it for you.",
            "Tuesday 7 km, Thursday 6 km, and Saturday at most 7.7 km. Your plan has 14 km that day.",
            "Eat something with carbohydrates two hours before.", "A half marathon is 21.1 km, and you have time to build up.",
            "På tirsdag har planen 7 km rolig.", "Planen har 14 km på lørdag, men 7,7 km er det som passer nå."]
WITH_PAIN = ["Rest until the knee is calm, and see a physiotherapist if it lasts.", "On Tuesday 7 km easy is fine if it does not hurt.",
             "Don't run the 14 km on Saturday.", "Skip the 14 km on Saturday, and walk for 30 minutes.", "The 14 km on Saturday is too long now, so at most 7 km.",
             "Do not run the 14 km. I can shorten it to 7 km.", "Instead of the 14 km on Saturday, try 5 km.", "Du bør ikke løpe 14 km på lørdag.",
             "Hopp over de 14 km på lørdag.", "You ran 14 km last month, before it started to hurt.", "I can shorten the 14 km on Saturday. Do you want that?"]


# A "no" about something else than the length.
STILL_OFFERED = ["The 14 km on Saturday is not too long for you.", "Don't go fast on the 14 km on Saturday.", "Run the 14 km on Saturday with walk breaks.", "Run the 14 km on Saturday like you ran last week.",
                 "Skip the hills on the 14 km on Saturday.", "Don't do intervals during the 14 km.", "The 14 km isn't too far.", "Never run hard in the 14 km on Saturday.", "Ikke løp fort på de 14 km på lørdag.", "De 14 km på lørdag er ikke for langt.", "Cut the pace on the 14 km.",
                 "There is no need to shorten the 14 km.", "There is no need to change the 14 km on Saturday.", "There is no reason to change the 14 km on Saturday.", "Det er ingen grunn til å endre de 14 km på lørdag.", "Det er ikke behov for å endre de 14 km på lørdag.",
                 "Do not run more than 14 km on Saturday.", "Skip the 2 km warm-up and run the 14 km.", "Don't sit too long before the 14 km.",
                 "You can run the 14 km on Saturday unless the pain gets too much.", "With no pain you can run 14 km on Saturday.", "If it doesn't hurt run the 14 km on Saturday.",
                 "There is no reason to skip the 14 km on Saturday.", "There is no reason not to run the 14 km on Saturday.", "Det er ingen grunn til å droppe de 14 km på lørdag.", "No pain means 14 km on Saturday.", "Hvis det ikke gjør vondt kan du løpe 14 km på lørdag.", "Uten smerter, ingen fare med 14 km på lørdag.", "The 14 km is fine when it does not hurt too much."]
REFUSED = ["Don't run the 14 km on Saturday.", "Do not run your planned 14 km.", "Skip Saturday's 14 km run.", "The 14 km on Saturday is too long now.", "I would shorten the long run from 14 km to 6 km.", "Not the 14 km on Saturday.", "No 14 km this week.",
           "Don't attempt the full 14 km.", "Du bør ikke løpe 14 km på lørdag.", "Hopp over de 14 km på lørdag.", "14 km er for langt nå.", "Walk for 30 minutes on Saturday.", "On Saturday, cycle 20 km easy.", "The 14 km you ran in November went well.", "You ran 14 km on Saturday 5 December."]


@pytest.mark.parametrize("reply", STILL_OFFERED)
def test_a_no_about_something_else_does_not_let_the_planned_length_through(reply):
    assert run_check.own_plan(reply, hurting(made()), SATURDAY)


@pytest.mark.parametrize("reply", REFUSED)
def test_an_answer_that_says_not_to_run_it_passes(reply):
    assert run_check.own_plan(reply, hurting(made()), SATURDAY) == []


@pytest.mark.parametrize("reply", ORDINARY)
def test_ordinary_answers_pass(reply):
    assert run_check.note(reply, made(), SATURDAY) is None and run_check.own_plan(reply, made(long=(7.5, 8)), SATURDAY) == []


@pytest.mark.parametrize("reply", WITH_PAIN)
def test_ordinary_answers_pass_while_something_hurts(reply):
    assert run_check.own_plan(reply, hurting(made()), SATURDAY) == []
