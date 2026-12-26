"""A plan the user already follows, stored as their own (session 10, feat/user-plans): its size, saving it,
replacing the plan they follow now, getting the old one back, and changing it later. Offline."""

import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

import api
import clock
import limits
import plans

TODAY = date(2026, 12, 23)  # a Wednesday
START = date(2026, 12, 28)
LONG_TEXT = ("6 x 800 m på 10 km-fart, 90 s rolig jogg. " * 80)[:3000].strip()  # Norwegian letters are 2 bytes in the database


def day(n: int) -> str:
    return (START + timedelta(days=n)).isoformat()


def run(n: int, km: float = 6, **over) -> dict:
    return {"date": day(n), "sport": "running", "title": "Easy run", "target": {"distance_km": km, "duration_min": round(km * 6)}, **over}


def body(weeks: int = 16, sessions: list | None = None, **over) -> dict:
    if sessions is None:
        sessions = [run(7 * w + d) for w in range(weeks) for d in (1, 3)]
    return {"name": "Spring half", "start_date": START.isoformat(), "weeks": weeks, "source": "user", "sessions": sessions, **over}


def three(n: int) -> list[dict]:
    return [run(n), {"date": day(n), "sport": "strength", "title": "Core", "target": {"duration_min": 20}},
            {"date": day(n), "sport": "climbing", "title": "Boulders", "target": {"duration_min": 60, "workout": LONG_TEXT}}]


def log(store, ago: int, km: float = 6, today: date = TODAY) -> int:
    return store.insert_session({"sport": "running", "date": (today - timedelta(days=ago)).isoformat(), "duration_min": round(km * 6),
                                 "effort": 4, "distance_km": km})


def pause(store, reason: str, **over) -> None:
    store.pauses.append({"id": len(store.pauses) + 1, "start_date": TODAY.isoformat(), "planned_end": None, "ended_on": None,
                         "reason": reason, "body_part": None, "pain": None, "note": None, "resume_choice": None, **over})


# --- U1: how large it may be -----------------------------------------------------------------

@pytest.mark.parametrize("weeks", [1, 3, 4, 12, 13, 16, 24])
def test_a_plan_of_the_users_own_has_1_to_24_weeks(store, weeks):
    plan = plans.create_plan(store, body(weeks), today=TODAY)
    assert plan["weeks"] == weeks and len(plan["week_meta"]) == weeks == len(plan["weekly"]) and plan["source"] == "user"
    assert len(plan["sessions"]) == 2 * weeks and plan["sessions"][-1]["week"] == weeks


@pytest.mark.parametrize("over, message", [
    ({"weeks": 25}, "between 1 and 24"), ({"weeks": 0}, "between 1 and 24"),
    ({"source": "coach", "weeks": 13}, "between 4 and 12"), ({"source": "coach", "weeks": 3}, "between 4 and 12"),
    ({"sessions": [run(1)] * 4}, "at most 3 planned sessions a day"),
    ({"source": "coach", "weeks": 6, "sessions": [run(1)] * 3}, "at most 2 planned sessions a day"),
    ({"weeks": 24, "sessions": [run(n) for n in range(168)] + [run(5)]}, "at most 168"),
    ({"sessions": [run(1, target={"workout": "x" * 3001})]}, "at most 3000"),
    ({"source": "coach", "weeks": 6, "sessions": [run(1, target={"workout": "x" * 161})]}, "at most 160")])
def test_a_plan_that_is_too_large_is_refused(store, over, message):
    with pytest.raises(ValueError, match=message):
        plans.create_plan(store, body(**over), today=TODAY)
    assert store.plan_rows == [] and store.planned_rows == []


def test_three_sessions_on_a_day_and_a_long_text_are_kept_as_they_are(store):
    plan = plans.create_plan(store, body(3, three(1)), today=TODAY)
    assert [(s["slot"], s["title"]) for s in plan["sessions"]] == [(0, "Easy run"), (1, "Core"), (2, "Boulders")]
    assert plan["sessions"][2]["target"]["workout"] == LONG_TEXT
    with pytest.raises(ValueError, match="at most 3"):
        plans.add_planned(store, {**run(1), "plan_id": plan["id"]})
    with pytest.raises(ValueError, match="at most 2"):  # a session outside a plan keeps two a day
        plans.add_planned(store, run(1))


def test_a_one_off_keeps_two_a_day_and_160_characters(store):
    plans.add_planned(store, run(1))
    plans.add_planned(store, run(1))
    with pytest.raises(ValueError, match="at most 2"):
        plans.add_planned(store, run(1))
    with pytest.raises(ValueError, match="at most 160"):
        plans.add_planned(store, run(2, target={"workout": LONG_TEXT}))


# --- U5: Accept ------------------------------------------------------------------------------

@pytest.mark.parametrize("reason, saved", [("injury", False), ("illness", False), ("travel", True), ("other", True)])
def test_accept_reads_an_active_pause_from_the_database(store, reason, saved):
    pause(store, reason)
    if saved:
        assert plans.create_plan(store, body(), today=TODAY)["id"]
        return
    with pytest.raises(ValueError, match=f"{reason} break is on"):
        plans.create_plan(store, body(), today=TODAY)
    store.pauses[0]["ended_on"] = TODAY.isoformat()
    assert plans.create_plan(store, body(), today=TODAY)["id"]


@pytest.mark.parametrize("ago, saved", [(0, True), (7, True), (8, False), (-1, False)])
def test_a_card_older_than_7_days_is_refused(store, ago, saved):
    accept = {**body(), "context": {"checked_on": (TODAY - timedelta(days=ago)).isoformat()}}
    if saved:
        assert plans.create_plan(store, accept, today=TODAY)["id"]
        return
    with pytest.raises(ValueError, match="days old|in the future"):
        plans.create_plan(store, accept, today=TODAY)
    assert store.plan_rows == []


def test_a_card_from_last_week_still_saves_a_plan_that_began_that_monday(store):
    """The card lives 7 days, so a weekend between the card and the tap is no reason to refuse."""
    accept = {**body(), "context": {"checked_on": "2027-01-01"}}
    assert plans.create_plan(store, accept, today=date(2027, 1, 5))["start_date"] == START.isoformat()
    store.__init__()
    with pytest.raises(ValueError, match="before this week"):
        plans.create_plan(store, body(), today=date(2027, 1, 5))


def test_an_injury_that_came_after_the_card_is_shown_first(store):
    """The card is where the user sees the warning, so a new injury asks for a new card. An injury that the card knew is no reason."""
    store.save_profile({"injuries": [{"body_part": "knee", "pain": 3}]})
    seen = plans._injuries_key(store.get_profile()["injuries"])
    accept = {**body(), "context": {"checked_on": TODAY.isoformat(), "injuries_seen": seen}}
    store.save_profile({"injuries": [{"body_part": "knee", "pain": 3}, {"body_part": "finger", "pain": 5}]})
    with pytest.raises(ValueError, match="finger"):
        plans.create_plan(store, accept, today=TODAY)
    store.save_profile({"injuries": [{"body_part": "knee", "pain": 2}]})
    assert plans.create_plan(store, accept, today=TODAY)["id"]


def test_a_plan_over_the_limits_is_never_refused_for_it(store):
    for ago in range(1, 29, 3):
        log(store, ago, 4)
    plan = plans.create_plan(store, body(4, [run(1, 30), run(8, 60), run(15, 90)]), today=TODAY)
    assert plan["load_choice"]["choice"] == "own" and plan["load_choice"]["max_pct"] > 100


def test_the_choice_that_is_stored_leaves_out_a_week_that_is_partly_gone(store):
    """A steady plan that starts in the middle of the week is no jump the week after."""
    for ago in range(3, 40):
        if (TODAY - timedelta(days=ago)).weekday() in (0, 2, 4, 6):
            log(store, ago, 10)
    monday = date(2026, 12, 21)
    sessions = [{**run(0, 10), "date": (monday + timedelta(days=7 * w + d)).isoformat()} for w in range(4) for d in (0, 2, 4, 6)]
    left = [s for s in sessions if s["date"] >= TODAY.isoformat()]
    plan = plans.create_plan(store, body(4, left, start_date=monday.isoformat()), today=TODAY)
    assert plan["load_choice"] is None


# --- U5 and U12: replace a plan, and get it back --------------------------------------------------

def test_the_new_plan_takes_the_place_of_the_one_it_names(store):
    old = plans.create_plan(store, body(6, three(1), name="Winter base"), today=TODAY)
    for wrong in ({}, {"replaces": 99}, {"replaces": None}):
        with pytest.raises(RuntimeError, match="already an active plan"):
            plans.create_plan(store, {**body(), **wrong}, today=TODAY)
    new = plans.create_plan(store, {**body(16, three(1)), "replaces": old["id"]}, today=TODAY)
    assert plans.current_plan(store)["id"] == new["id"]
    assert [s["slot"] for s in new["sessions"]] == [0, 1, 2]  # the old plan's sessions hold no place on the day
    left = plans.get_plan(store, old["id"], TODAY)
    assert (left["status"], left["ended_on"], len(left["sessions"])) == ("left", TODAY.isoformat(), 3)


def test_a_plan_that_has_ended_can_not_be_replaced(store):
    old = plans.create_plan(store, body(6), today=TODAY)
    plans.leave_plan(store, old["id"], today=TODAY)
    with pytest.raises(RuntimeError, match="has ended"):
        plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    assert plans.current_plan(store) is None


def test_a_new_plan_that_fails_leaves_the_old_one_as_it_was(store):
    old = plans.create_plan(store, body(6, name="Winter base"), today=TODAY)
    before = json.dumps((store.plan_rows, store.planned_rows))
    with pytest.raises(ValueError):
        plans.create_plan(store, {**body(25), "replaces": old["id"]}, today=TODAY)
    store.fail_next_change = True
    with pytest.raises(ValueError, match="a write failed"):
        plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    assert json.dumps((store.plan_rows, store.planned_rows)) == before


def test_the_old_plan_comes_back_with_its_sessions_and_its_links(store):
    old = plans.create_plan(store, body(6, name="Winter base"), today=TODAY)
    done = log(store, 0)
    plans.link_planned(store, old["sessions"][0]["id"], done)
    new = plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    back = plans.restore_plan(store, old["id"], today=TODAY)
    assert (back["status"], back["ended_on"], back["name"]) == ("active", None, "Winter base")
    assert back["sessions"][0]["session_id"] == done and back["sessions"][0]["state"] == "done"
    assert [s["title"] for s in back["sessions"]] == [s["title"] for s in old["sessions"]]
    gone = plans.get_plan(store, new["id"], TODAY)
    assert (gone["status"], gone["ended_on"]) == ("left", TODAY.isoformat())
    assert plans.restore_plan(store, old["id"], today=TODAY)["id"] == old["id"]  # a second tap changes nothing
    assert plans.current_plan(store)["id"] == old["id"]


def test_getting_it_back_is_both_or_neither(store):
    old = plans.create_plan(store, body(6), today=TODAY)
    new = plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    store.fail_next_change = True
    with pytest.raises(ValueError, match="a write failed"):
        plans.restore_plan(store, old["id"], today=TODAY)
    assert plans.current_plan(store)["id"] == new["id"] and plans.get_plan(store, old["id"], TODAY)["status"] == "left"


def test_a_plan_that_is_over_or_unknown_does_not_come_back(store):
    old = plans.create_plan(store, body(1), today=TODAY)
    new = plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    with pytest.raises(ValueError, match="last day"):
        plans.restore_plan(store, old["id"], today=START + timedelta(days=7))
    with pytest.raises(LookupError):
        plans.restore_plan(store, 99, today=TODAY)
    assert plans.current_plan(store)["id"] == new["id"]


def test_a_day_of_a_plan_that_was_replaced_is_free(store):
    old = plans.create_plan(store, body(6, three(1)), today=TODAY)
    new = plans.create_plan(store, {**body(16, [run(1), run(3)]), "replaces": old["id"]}, today=TODAY)
    moved = plans.move_planned(store, new["sessions"][1]["id"], day(1))
    assert (moved["date"], moved["slot"]) == (day(1), 1)


@pytest.fixture
def http(store):
    api.app.dependency_overrides[api.get_store] = lambda: store
    yield TestClient(api.app)
    api.app.dependency_overrides.clear()


def test_r6_the_day_of_the_race_reaches_the_server(http, store):
    """Then the week of the race is no choice of faster running."""
    today = clock.today()
    monday = plans.monday(today) + timedelta(days=7)
    for ago in range(1, 40, 2):
        log(store, ago, 8, today)
    sessions = [{**run(0, km), "date": (monday + timedelta(days=n)).isoformat()} for n, km in ((0, 8), (2, 8), (4, 6), (6, 21.1))]
    sent = {**body(1, sessions), "start_date": monday.isoformat()}
    context = {"checked_on": today.isoformat(), "injuries_seen": "none"}
    plan = http.post("/plans", json={**sent, "context": {**context, "race": sessions[-1]["date"]}}).json()
    assert plan["load_choice"] is None
    other = http.post("/plans", json={**sent, "context": context, "replaces": plan["id"]}).json()
    assert other["load_choice"]["choice"] == "own"


def test_the_routes(http, store):
    today = clock.today()
    monday = plans.monday(today) + timedelta(days=7)
    sent = {**body(16, []), "start_date": monday.isoformat(),
            "sessions": [{**run(0), "date": (monday + timedelta(days=n)).isoformat()} for n in range(3)]}
    old = http.post("/plans", json={**sent, "name": "Winter base"}).json()
    assert http.post("/plans", json=sent).status_code == 409
    assert http.post("/plans", json={**sent, "replaces": 99}).status_code == 409
    old_card = {**sent, "replaces": old["id"], "context": {"checked_on": (today - timedelta(days=8)).isoformat()}}
    assert http.post("/plans", json=old_card).status_code == 422
    card = {"checked_on": today.isoformat(), "injuries_seen": "none", "race": (monday + timedelta(days=2)).isoformat()}
    new = http.post("/plans", json={**sent, "replaces": old["id"], "context": card})
    assert new.status_code == 201, new.text
    assert http.get("/plans").json()["current"]["id"] == new.json()["id"]
    back = http.post(f"/plans/{old['id']}/restore")
    assert back.status_code == 200 and back.json()["name"] == "Winter base" and len(back.json()["sessions"]) == 3
    assert http.get("/plans").json()["current"]["id"] == old["id"]
    assert http.post("/plans/99/restore").status_code == 404


# --- U10: changed later ---------------------------------------------------------------------------

def with_a_full_day(store, weeks: int) -> dict:
    sessions = [s for w in range(weeks) for s in (run(7 * w + 1), run(7 * w + 5, 8))]
    sessions += three(3) + [run(9, 6, target={"distance_km": 5, "duration_min": 30, "workout": LONG_TEXT})]
    return plans.create_plan(store, body(weeks, sessions), today=TODAY)


def change(store, *changes) -> dict:
    out = plans.propose_plan_change(store, today=TODAY, changes=list(changes), reason="You asked for it.")
    return plans.apply_plan_change(store, out["plan"]["id"], out["accept"]["version"], out["accept"]["changes"],
                                   out["accept"]["context"], today=TODAY)["plan"]


def test_a_plan_of_16_weeks_can_be_changed_later(store):
    plan = with_a_full_day(store, 16)
    core = next(s for s in plan["sessions"] if s["title"] == "Core")
    boulders = next(s for s in plan["sessions"] if s["title"] == "Boulders")
    long = next(s for s in plan["sessions"] if s["date"] == day(9))
    plan = change(store, {"type": "edit", "planned_id": boulders["id"], "title": "Easy boulders"})
    assert next(s for s in plan["sessions"] if s["id"] == boulders["id"])["target"]["workout"] == LONG_TEXT
    plan = change(store, {"type": "edit", "planned_id": long["id"], "target": {**long["target"], "distance_km": 4}})
    plan = change(store, {"type": "move", "planned_id": core["id"], "date": day(1)})
    plan = change(store, {"type": "remove", "planned_id": boulders["id"]})
    later = change(store, {"type": "shift", "days": 7})
    assert later["weeks"] == 17 and len(later["sessions"]) == len(plan["sessions"])
    assert next(s for s in later["sessions"] if s["id"] == long["id"])["date"] == day(16)
    # And by hand, in the Plan view.
    assert plans.edit_planned(store, long["id"], {"title": "Repeats"})["target"]["workout"] == LONG_TEXT
    assert plans.move_planned(store, core["id"], day(12))["slot"] == 1


def test_a_run_that_only_has_minutes_can_be_changed_later(store):
    """The plan stays in minutes: nothing asks for km, and a jump in minutes is still refused."""
    sessions = [run(7 * w + d, target={"duration_min": m}) for w in range(4) for d, m in ((1, 40), (5, 60))]
    plan = plans.create_plan(store, body(4, sessions), today=TODAY)
    assert all(s["target"] == {"duration_min": m} for s, m in zip(plan["sessions"], (40, 60) * 4))
    first, long = plan["sessions"][2:4]
    change(store, {"type": "edit", "planned_id": first["id"], "title": "Hills"}, {"type": "move", "planned_id": first["id"], "date": day(9)})
    change(store, {"type": "edit", "planned_id": long["id"], "target": {"duration_min": 65}})
    with pytest.raises(ValueError, match="95 min run .* at most 66 min"):
        change(store, {"type": "edit", "planned_id": long["id"], "target": {"duration_min": 95}})
    with pytest.raises(ValueError, match="week 3 has 130 min"):
        change(store, {"type": "add", "session": run(16, target={"duration_min": 30})})
    later = change(store, {"type": "shift", "days": 7})
    assert later["weeks"] == 5 and [s["target"].get("distance_km") for s in later["sessions"]] == [None] * 8


def test_a_run_can_leave_a_week_that_stays_over_the_limit(store):
    minutes = ((1, 50), (5, 50), (8, 50), (12, 50), (14, 20), (15, 60), (17, 50), (19, 20), (22, 40), (26, 30))
    plan = plans.create_plan(store, body(4, [run(d, target={"duration_min": m}) for d, m in minutes]), today=TODAY)
    short = next(s for s in plan["sessions"] if s["date"] == day(19))
    assert next(s for s in change(store, {"type": "move", "planned_id": short["id"], "date": day(24)})["sessions"] if s["id"] == short["id"])["date"] == day(24)


def test_an_old_jump_does_not_hide_a_new_one_in_another_week(store):
    sessions = [run(7 * w + d, target={"duration_min": m}) for w in range(4) for d, m in ((1, 40), (5, 120 if w == 3 else 60))]
    plan = plans.create_plan(store, body(4, sessions), today=TODAY)
    with pytest.raises(ValueError, match="110 min run .* at most 66 min"):
        change(store, {"type": "edit", "planned_id": plan["sessions"][5]["id"], "target": {"duration_min": 110}})


def test_r5_a_race_in_km_does_not_let_a_jump_in_minutes_through(store):
    sessions = [run(7 * w + d, target={"duration_min": m}) for w in range(4) for d, m in ((1, 40), (5, 60))]
    sessions.append(run(27, title="Oslo half marathon", target={"distance_km": 21.1}))
    plan = plans.create_plan(store, body(4, sessions), today=TODAY)
    with pytest.raises(ValueError, match="95 min run .* at most 66 min"):
        change(store, {"type": "edit", "planned_id": plan["sessions"][3]["id"], "target": {"duration_min": 95}})
    change(store, {"type": "edit", "planned_id": plan["sessions"][3]["id"], "target": {"duration_min": 65}})


def test_the_users_text_stays_unless_the_run_becomes_another_kind(store):
    sessions = [run(1, target={"distance_km": 6, "duration_min": 36, "session_type": "intervals", "workout": LONG_TEXT}), run(3)]
    first = plans.create_plan(store, body(4, sessions), today=TODAY)["sessions"][0]
    shorter = change(store, {"type": "edit", "planned_id": first["id"], "target": {"distance_km": 5, "duration_min": 30, "session_type": "intervals"}})
    assert shorter["sessions"][0]["target"]["workout"] == LONG_TEXT
    easy = change(store, {"type": "edit", "planned_id": first["id"], "title": "Easy run",
                          "target": {"distance_km": 5, "duration_min": 30, "session_type": "easy"}})
    assert "workout" not in easy["sessions"][0]["target"]


def test_a_shifted_day_keeps_its_three_sessions(store):
    with_a_full_day(store, 16)
    later = change(store, {"type": "shift", "days": 7})
    assert [(s["slot"], s["title"]) for s in later["sessions"] if s["date"] == day(10)] == [
        (0, "Easy run"), (1, "Core"), (2, "Boulders")]


def test_the_third_session_has_a_name_of_its_own_in_a_change(store):
    plan = with_a_full_day(store, 4)
    core = next(s for s in plan["sessions"] if s["title"] == "Core")
    plans.skip_planned(store, core["id"])
    boulders = next(s for s in plan["sessions"] if s["title"] == "Boulders")
    other = next(s for s in plan["sessions"] if s["date"] == day(5))
    out = plans.propose_plan_change(store, today=TODAY, reason="x", changes=[
        {"type": "move", "planned_id": boulders["id"], "date": day(5), "slot": 2},
        {"type": "move", "planned_id": boulders["id"], "date": day(5), "slot": 1}])
    assert [c["description"].split()[-3] for c in out["changes"][1:]] == ["second"] and other["slot"] == 0


def test_a_plan_of_24_weeks_can_not_get_longer(store):
    with_a_full_day(store, 24)
    with pytest.raises(ValueError, match="25 weeks long; at most 24"):
        change(store, {"type": "shift", "days": 7})


def test_the_most_sessions_also_holds_when_one_is_added(store):
    plan = plans.create_plan(store, body(24, [run(n, 5) for n in range(168)]), today=TODAY)
    extra = {"date": day(1), "sport": "strength", "title": "Core", "target": {"duration_min": 20}}
    with pytest.raises(ValueError, match="at most 168"):
        plans.add_planned(store, {**extra, "plan_id": plan["id"]})
    with pytest.raises(ValueError, match="at most 168"):
        change(store, {"type": "add", "session": extra})


# --- The purpose of a model call ---------------------------------------------------------------------

def test_a_reading_of_a_plan_counts_in_the_budget_and_not_in_the_users_day(store):
    call = {"model": "claude-haiku-5-5", "input_tokens": 1000, "output_tokens": 100}
    store.log_model_call(call)
    store.log_model_call({**call, "purpose": limits.PLAN_READING})
    since = store.now - timedelta(hours=1)
    assert store.tokens_since(since) == 1100
    assert store.global_usage(since, since)[0]["day"]["input_tokens"] == 2000
