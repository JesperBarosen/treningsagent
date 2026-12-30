"""How a pasted plan is cut and put together (plan_pieces.py, plan_reading.py), with saved answers of the model. Nothing here calls Claude."""

import json
import random
import re
from datetime import date, timedelta

import pytest

import plan_import
import plan_reading
from plan_pieces import marked, split
from tests import plan_readings, score_plans

TODAY = date(2026, 12, 30)      # a Wednesday


def random_text(seed: int) -> str:
    r = random.Random(seed)
    parts = ["Week 3", "Tue", "5 km", "1,5 km", "12-14 km", "|", "\t", ";", ",", " / ", "(3 x 1 min, easy)", "(", ")", ".", " ", "\n", "\n\n", "|---|---|", "Søndag", "3.5 mi", "Rest. Then", "•", "—"]
    return "".join(r.choice(parts) for _ in range(r.randint(1, 80)))


@pytest.mark.parametrize("text", [plan_readings.text_of(n) for n in plan_readings.FILES] + [random_text(i) for i in range(300)])
def test_every_letter_and_digit_is_in_exactly_one_piece(text):
    pieces, lines = split(text), text.split("\n")
    covered = [(p.line, i) for p in pieces for i in range(p.start, p.end)]
    assert len(covered) == len(set(covered)) and [p.n for p in pieces] == list(range(1, len(pieces) + 1))
    assert {(n, i) for n, line in enumerate(lines, 1) for i, c in enumerate(line) if re.match(r"\w", c)} <= set(covered)
    assert all(p.text == lines[p.line - 1][p.start:p.end] and p.row < p.n and p.col < p.n for p in pieces)
    assert re.sub(r"\W|<\d+>", "", re.sub(r"<\d+>", "", marked(text, pieces))) == re.sub(r"\W", "", text)


def test_a_cell_knows_its_row_and_its_column():
    pieces = split("Week | Tue | Thu\n--- | --- | ---\n1 | 5 km | 6 km\n2 | rest | 7 km\n\nGood luck")
    at = {p.text: p for p in pieces}
    assert at["7 km"].row == at["2"].n and at["7 km"].col == at["Thu"].n and at["Good luck"].col == 0


def week(number=0, *sessions, head=(1,), **more) -> dict:
    return {"head": list(head), "number": number, "sessions": [{"p": [2], "day": "Tue", "sport": "running", **s} for s in sessions], **more}


def answer(*weeks, count="up", how="none", **start) -> dict:
    return {"count": count, "start": {"how": how, **start}, "weeks_said": 0, "weeks": list(weeks), "unused": []}


def settled(raw: dict, today=TODAY) -> dict:
    return plan_reading.settle(raw, split("a\nb\nc\nd"), today)


@pytest.mark.parametrize("raw, start, places", [
    (answer(week(1, {}), week(2, {}), week(4, {})), None, [0, 1, 3]),                                                       # the text gives no start
    (answer(week(1, {}), week(2, {}), how="date", date="2027-01-06", week=1), "2027-01-04", [0, 1]),                        # a Wednesday: its Monday
    (answer(week(5, {}), week(6, {}), how="date", date="2026-11-30", week=1), "2026-12-28", [0, 1]),
    (answer(week(3, {}), week(4, {}), how="now", week=4), "2026-12-21", [0, 1]),
    (answer(week(53, {}), week(1, {}), week(2, {}), count="calendar"), "2026-12-28", [0, 1, 2]),
    (answer(week(2, {}), week(3, {}), count="calendar"), "2027-01-11", [0, 1]),
    (answer(week(3, {}), week(2, {}), week(0, {"kind": "race"}), count="down", how="race", date="2027-01-31"), "2027-01-04", [0, 1, 3]),
    (answer(week(0, {"date": "2027-01-05"}), week(0, {"date": "2027-01-19"}), count="none"), "2027-01-04", [0, 2]),
    (answer(week(0, {}, monday="2027-01-06"), week(0, {}), count="none"), "2027-01-04", [0, 1]),
    (answer(week(2, {"date": "2027-01-12"}), week(1, {"date": "2027-01-05"})), "2027-01-04", [0, 1]),                       # written in another order
    (answer(week(1, {"date": "2027-01-05"}), week(2, {"date": "2099-01-05"})), "2027-01-04", [0, 1]),                       # a misread year
])
def test_a_week_has_the_place_that_its_date_or_its_number_gives(raw, start, places):
    page = settled(raw)
    assert page["start"]["date"] == start and [w["place"] for w in page["weeks"]] == places


def test_a_day_is_never_chosen_and_a_wrong_weekday_is_named():
    page = settled(answer(week(1, {"day": "none"}, {"day": "Tue", "date": "2027-01-06"}), how="date", date="2027-01-04", week=1))
    none, wrong = page["weeks"][0]["sessions"]
    assert none["at"] is None and wrong["at"] == 2 and "weekday" in wrong["flags"]


def test_what_the_answer_does_not_name_is_missed_and_two_parts_of_a_week_are_one():
    raw = answer(week(1, {"p": [2, 99]}), week(1, {"p": [2]}, head=[]))
    raw["unused"] = [{"p": "3-3, 77", "why": "rest"}]
    page = settled(raw)
    assert len(page["weeks"]) == 1 and len(page["weeks"][0]["sessions"]) == 2 and page["weeks"][0]["sessions"][0]["p"] == [2]
    assert page["unused"] == {"3": "rest", "4": "missed"}


def named(page: dict) -> set[int]:
    out = {int(n) for n in page["unused"]}
    for w in page["weeks"]:
        out |= {*w["head"], *(n for o in w["off"] for n in o["p"]), *(n for s in w["sessions"] for n in [*s["p"], *s["about"]])}
    return out | {n for p in page["pieces"] if p["n"] in out for n in (p["row"], p["col"]) if n}


@pytest.mark.parametrize("seed", range(200))
def test_no_answer_however_broken_can_hide_a_piece(seed):
    """Pieces that are not there, that are named twice or by nobody, and days, dates and amounts that make no sense."""
    r = random.Random(seed)
    text = random_text(seed) + "\nweek 1 run"
    some = lambda: [r.randint(-2, 60) for _ in range(r.randint(0, 5))]
    dates = [None, "", "2027-01-05", "1999-01-01", "2027-13-40", "soon"]
    raw = {"count": r.choice(["up", "down", "calendar", "none"]), "weeks_said": r.randint(-3, 99),
           "start": {"how": r.choice(["date", "now", "race", "none"]), "p": some(), "date": r.choice(dates), "week": r.randint(-2, 60)},
           "weeks": [{"head": some(), "number": r.randint(-3, 60), "monday": r.choice(dates), "off": [{"p": some(), "day": "Mon"}],
                      "sessions": [{"p": some(), "day": r.choice([*plan_reading.DAYS, "none"]), "sport": r.choice(["running", "other"]), "date": r.choice(dates), "dist": r.choice([0, -1, 5, 1e9]),
                                    "unit": r.choice(["km", "m", "mil"]), "min": r.choice([0, 45, 1e9]), "about": r.choice(["", "3-9", "50-2", "1-99999999", "x"]), "flags": []} for _ in range(r.randint(0, 3))]}
                     for _ in range(r.randint(0, 5))],
           "unused": [{"p": "1-4, 900", "why": "rest"}]}
    page = plan_import.page(raw, text, TODAY)
    assert named(page) == {p["n"] for p in page["pieces"]}
    assert all(0 <= w["place"] <= 2 * plan_reading.FURTHEST for w in page["weeks"])
    json.dumps(page)


@pytest.mark.parametrize("name", list(plan_readings.FILES))
def test_the_saved_readings(name):
    """Each piece has a place, the score is as when it was read, and the frontend's tests see the same page."""
    page, answer = plan_readings.shown(name), plan_readings.answer_of(name)
    assert named(page) == {p["n"] for p in page["pieces"]}
    right, of, wrong, _ = score_plans.score(page, answer)
    assert right == of, wrong
    assert page == json.loads((plan_readings.HERE / "plans_shown" / f"{name}.json").read_text(encoding="utf-8")), "run: python -m tests.plan_readings"


def test_the_score_sees_a_wrong_a_missing_and_an_extra_session():
    page, answer = plan_readings.shown("short"), plan_readings.answer_of("short")
    sessions = page["weeks"][0]["sessions"]
    sessions[0]["at"] += 1
    sessions[1]["km"] += 1
    page["weeks"][1]["sessions"].pop()
    right, of, wrong, _ = score_plans.score(page, answer)
    assert of - right == 3 and len(wrong) == 4


def test_the_request_has_no_tools_and_no_plan_outside_its_message():
    request = plan_reading.request("Week 1\nTue: 5 km", TODAY)
    assert set(request) == {"model", "max_tokens", "system", "output_config", "messages"} and len(request["messages"]) == 1
    assert "<2>Tue: 5 km" in request["messages"][0]["content"] and "2026-12-28 (week 53)" in request["messages"][0]["content"]


@pytest.mark.parametrize("today", ["2026-12-21", "2026-12-30", "2027-01-04", "2027-01-11"])
def test_week_1_comes_after_week_53_on_every_day_that_it_is_read(today):
    raw = answer(week(53, {}), week(1, {}), week(2, {}), count="calendar")
    page = settled(raw, date.fromisoformat(today))
    assert page["start"]["date"] == "2026-12-28" and [w["place"] for w in page["weeks"]] == [0, 1, 2]


def test_the_number_of_a_week_is_the_one_in_its_name():
    text = "Start: 4 January 2027\nTue and Thu\nWeek 1\n5 km\nWeek 2\n6 km"
    raw = answer(week(3, {"p": [4]}, head=[3]), week(5, {"p": [6]}, head=[5]), how="date", date="2027-01-04", week=3)     # the numbers of the pieces
    page = plan_import.page(raw, text, TODAY)
    assert [w["number"] for w in page["weeks"]] == [1, 2] and [w["place"] for w in page["weeks"]] == [0, 1] and page["start"]["date"] == "2027-01-04"
    assert raw["weeks"][0]["number"] == 3       # the saved answer stays as it was
    right = answer(week(2, {"p": [2]}, head=[]), week(3, {"p": [2, 4]}, head=[]))     # with no head the number stays
    assert [w["number"] for w in plan_import.page(right, "wk1 - tues 6k\nwk1 weds gym\nx\nwk3 - same", TODAY)["weeks"]] == [2, 3]


def test_a_range_of_weeks_keeps_its_numbers():
    text = "Start: 4 January 2027\nWeek 1-3: Tuesday 5 km"
    raw = answer(week(1, {}, head=[]), week(2, {}, head=[]), week(3, {}, head=[]), how="date", date="2027-01-04", week=1)
    assert [w["place"] for w in plan_import.page(raw, text, TODAY)["weeks"]] == [0, 1, 2]


@pytest.mark.parametrize("numbers, sports, places", [
    ([1, 2, 1, 2], "rrrr", [0, 1, 2, 3]), ([1, 2, 3, 1, 2, 1], "rrrrrr", [0, 1, 2, 3, 4, 5]),
    ([1, 2, 1, 2], "rrss", [0, 1]),         # the gym has its own week 1 beside the runs
    ([1, 1, 2, 2], "rrrr", [0, 1]),         # a week in two parts
    ([3, 2, 1], "rrr", [0, 1, 2]),
])
def test_numbers_that_begin_again(numbers, sports, places):
    page = settled(answer(*(week(n, {"sport": {"r": "running", "s": "strength"}[s]}) for n, s in zip(numbers, sports))))
    assert [w["place"] for w in page["weeks"]] == places


@pytest.mark.parametrize("weeks, places", [
    ([(1, "2027-01-04"), (2, None), (1, "2027-01-25"), (2, None)], [0, 1, 3, 4]),       # block 2 begins after a week off
    ([(1, "2027-01-04"), (2, None), (3, "2027-01-25"), (4, None)], [0, 1, 3, 4]),
    ([(1, "2027-01-04"), (2, None), (1, None), (2, None)], [0, 1, 2, 3]), ([(1, "2027-01-04"), (2, None), (4, None)], [0, 1, 3]),
])
def test_a_week_with_no_date_is_counted_from_the_last_one_with_a_date(weeks, places):
    page = settled(answer(*(week(n, {}, monday=d) for n, d in weeks)))
    assert [w["place"] for w in page["weeks"]] == places and page["start"]["date"] == "2027-01-04"


def test_the_day_of_the_race_is_the_last_race():
    raw = answer(week(1, {}), week(2, {"kind": "race"}), week(3, {}), week(4, {"kind": "race"}), how="race", date="2027-05-16")
    assert settled(raw)["start"]["date"] == "2027-04-19"


def test_ten_weeks_to_go_is_after_twelve():
    page = settled(answer(week(12, {}), week(10, {}), count="down", how="now", week=10), date(2027, 1, 18))
    assert page["start"]["date"] == "2027-01-04"


LINES = "Week 1: Tue 5 km easy; Thu 6x400 m; Sun 10 km\nWeek 2: Tue 6 km easy; Thu 5x1000 m; Sun 12 km"


@pytest.mark.parametrize("text, lost", [
    (LINES, "Thu 6x400 m"), (LINES, "Week 2: Tue 6 km easy"), ("Week 1: Tue 5.5 km; Thu 6.5 km; Sun 10.5 km\nWeek 2: Tue 6.5 km; Thu 7.5 km; Sun 12.5 km", "Thu 6.5 km"),
    ("Week 1: Mon gym; Wed climbing; Fri yoga\nWeek 2: Mon gym; Wed bouldering; Fri run", "Wed climbing"),
    ("Mon 5 km\tWed 6 km\tSun 12 km\nMon 6 km\tWed 7 km\tSun 14 km", "Wed 6 km"), ("| 5 easy | 6 easy | 12 long |\n| 6 easy | 7 easy | 14 long |", "6 easy"),
])
def test_a_lost_session_in_the_first_line_or_column_of_a_table_is_missed(text, lost):
    pieces = split(text)
    kept = [p.n for p in pieces if p.text != lost]
    raw = answer(week(1, *({"p": [n]} for n in kept)))
    page = plan_import.page(raw, text, TODAY)
    assert {page["pieces"][int(n) - 1]["text"] for n in page["unused"]} == {lost}


def test_only_what_the_answer_names_counts_as_used():
    text = "Week\tMon\tTue 18:00\tLong run\n1\t5 km\t6 km\t12 km"
    page = plan_import.page(answer(week(1, {"p": [6]}, {"p": [7]}, {"p": [8]}, head=[5])), text, TODAY)
    assert page["unused"] == {"1": "missed", "2": "missed", "3": "missed", "4": "missed"} and [p["col"] for p in page["pieces"][5:]] == [2, 3, 4]
