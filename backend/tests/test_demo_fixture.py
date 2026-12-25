"""The public demo's files (feat/demo, D2, D9 and D10): the seven fixtures, the
four recorded answers, and the recorder. No API, no database."""

import importlib
import inspect
import json
import re
from datetime import date, timedelta
from pathlib import Path

import pytest
from conftest import FakeClient, FakeStore, make_message

import db
import plans

DATA = Path(__file__).resolve().parents[2] / "frontend" / "lib" / "demo" / "data"
REMOTE = "postgresql://postgres.abc:hunter2-very-secret@aws-0-eu.pooler.example.com:6543/postgres"
LOCAL = "postgresql://postgres:postgres@127.0.0.1:55422/postgres"
ISO = re.compile(r"\d{4}-\d{2}-\d{2}")
DAYS = range(7)


@pytest.fixture
def demo():
    return importlib.import_module("demo_fixture")


@pytest.fixture
def recorder(monkeypatch):
    for name in ("PGHOST", "PGHOSTADDR", "PGSERVICE"):
        monkeypatch.delenv(name, raising=False)
    module = importlib.import_module("demo_record")
    monkeypatch.setattr(module.env, "load", lambda: None)
    return module


def day_file(n: int) -> dict:
    return json.loads((DATA / f"day-{n}.json").read_text(encoding="utf-8"))


def papers() -> dict[str, dict]:
    return json.loads((DATA / "research.json").read_text(encoding="utf-8"))


def answers() -> dict[str, dict]:
    return {a["id"]: a for a in json.loads((DATA / "answers.json").read_text(encoding="utf-8"))["answers"]}


def leaves(value, key=None):
    """(key, text) for every string; the items of a list have the list's key."""
    if isinstance(value, dict):
        for k, v in value.items():
            yield from leaves(v, k)
    elif isinstance(value, list):
        for v in value:
            yield from leaves(v, key)
    elif isinstance(value, str):
        yield key, value


def keys(value):
    if isinstance(value, dict):
        for k, v in value.items():
            yield k
            yield from keys(v)
    elif isinstance(value, list):
        for v in value:
            yield from keys(v)


# --- The seven fixtures ---------------------------------------------------------------

@pytest.mark.parametrize("n", DAYS)
def test_the_committed_file_is_what_the_script_makes_now(demo, n):
    """Changed a tool, a rule or the API? Run `python -m demo_fixture` again."""
    assert (DATA / f"day-{n}.json").read_text(encoding="utf-8") == demo.text(demo.build(n))


def test_the_committed_papers_are_the_library_now(demo):
    assert (DATA / "research.json").read_text(encoding="utf-8") == demo.text(demo.papers())


def test_the_real_date_changes_nothing(demo):
    with demo.fixed_today(date(2031, 3, 5)):
        made = demo.text(demo.build(2))
    assert made == demo.text(demo.build(2))
    assert demo.plans.date is date  # and the clock is put back


def test_the_seven_dates_are_the_seven_weekdays_of_one_week():
    days = [date.fromisoformat(day_file(n)["made_on"]) for n in DAYS]
    assert [d.weekday() for d in days] == list(DAYS)
    assert days[-1] - days[0] == timedelta(days=6)


@pytest.mark.parametrize("n", DAYS)
def test_nothing_is_logged_after_the_day(n):
    data = day_file(n)
    logged = [s["date"] for s in data["responses"]["sessions"]]
    assert len(logged) > 40 and max(logged) <= data["made_on"]
    assert max(d["date"] for d in data["responses"]["training_load"]["daily"]) == data["made_on"]
    assert data["responses"]["progression"]["today"] == data["made_on"]


@pytest.mark.parametrize("n", DAYS)
def test_the_active_plan_has_today_on_the_right_weekday(n):
    data = day_file(n)
    plan = data["responses"]["plans"]["current"]
    assert plan["status"] == "active" and plan["today"] == data["made_on"] and plan["current_week"] > 2
    mine = [s for s in plan["sessions"] if s["date"] == data["made_on"]]
    assert mine and all(s["state"] == "today" and s["weekday"].lower() == plans.WEEKDAYS[n] for s in mine)
    past = [s for s in plan["sessions"] if s["date"] < data["made_on"]]
    assert [s["state"] for s in past].count("not_done") == 1
    assert {s["state"] for s in past} == {"done", "not_done"}
    logged = {s["id"]: s for s in data["responses"]["sessions"]}
    assert all(logged[s["session_id"]]["date"] == s["date"] for s in past if s["state"] == "done")


def test_the_load_rules_accept_the_plan():
    responses = day_file(0)["responses"]
    plan = responses["plans"]["current"]
    start = date.fromisoformat(plan["start_date"])
    before = [s for s in responses["sessions"] if s["date"] < plan["start_date"]]
    checks = plans.check_rules(plan, plan["sessions"], before, start)
    assert checks["violations"] == [] and checks["short_start"] is None


@pytest.mark.parametrize("n", DAYS)
def test_a_goal_lies_ahead_and_has_progress(n):
    data = day_file(n)
    race = next(g for g in data["responses"]["goals"] if g["kind"] == "run_pace")
    assert race["status"] == "active" and race["target_date"] > data["made_on"]
    assert 0 < race["progress"]["fraction"] < 1


@pytest.mark.parametrize("n", DAYS)
def test_every_date_is_a_whole_value_under_a_listed_key(n):
    """So the app can move every date by whole weeks, and knows where they are."""
    data = day_file(n)
    dated = {k for k, v in leaves(data["responses"]) if ISO.search(v)}
    assert dated == set(data["date_keys"])
    for _, v in leaves(data["responses"]):
        assert not ISO.search(v) or re.fullmatch(r"\d{4}-\d{2}-\d{2}(T[\d:.]+(\+00:00|Z))?", v), v


@pytest.mark.parametrize("n", DAYS)
def test_no_prose_names_a_day(demo, n):
    assert demo.day_words(day_file(n)["responses"]) == []


def test_day_words_finds_what_a_shift_would_make_wrong(demo):
    text = "On Tuesday and 2026-12-22, today or 3 January, in May; you may march on"
    assert [w for w, _ in demo.day_words({"notes": text})] == ["Tuesday", "2026-12-22", "today", "January", "May"]
    assert demo.day_words({"weekday": "Tuesday", "preferred_days": ["monday"], "date": "2026-12-22"}) == []


@pytest.mark.parametrize("n", DAYS)
def test_a_file_is_small(n):
    assert (DATA / f"day-{n}.json").stat().st_size < 100_000


def test_today_can_use_the_dashboards_load(demo):
    """Today asks for 2 weeks; the file has the Dashboard's 8. Same numbers."""
    with demo.fixed_today(demo.MONDAY):
        store = demo.athlete(FakeStore())
        two, eight = (demo.api.get_training_load(w, None, False, store) for w in (2, 8))
    assert two["weekly"] == eight["weekly"][-2:]
    assert two["daily"] == eight["daily"][-len(two["daily"]):]
    assert {k: v for k, v in two.items() if k not in ("weekly", "daily")} == {
        k: v for k, v in eight.items() if k not in ("weekly", "daily")}


@pytest.mark.parametrize("n", DAYS)
def test_every_rule_source_has_its_paper(n):
    r = day_file(n)["responses"]
    ids = {i for rule in r["research_rules"]["rules"].values() for i in rule["sources"]}
    assert ids and ids <= set(papers())


# --- D9: data only ----------------------------------------------------------------------

@pytest.mark.parametrize("name", [*(f"day-{n}" for n in DAYS), "research", "answers"])
def test_a_file_names_no_style_component_or_class(name):
    text = (DATA / f"{name}.json").read_text(encoding="utf-8")
    data = json.loads(text)
    assert not {"className", "class", "css", "component", "variant", "icon"} & set(keys(data))
    # "style" is the API's own field for how a climb was done.
    assert {v for k, v in leaves(data) if k == "style"} <= {"boulder", "kilter", "rope"}
    assert not re.search(r"var\(--|\.tsx|</?[a-z]+>|\b(bg|text|rounded|flex|grid)-[a-z]+", text)


# --- The four answers ----------------------------------------------------------------------

def test_there_are_four_answers_from_the_apps_own_model():
    found = answers()
    assert list(found) == ["plan", "research", "improving", "pain"]
    api = importlib.import_module("api")
    for a in found.values():
        assert a["question"] and a["model"].startswith("claude-") and ISO.fullmatch(a["recorded_on"])
        for r in a["responses"]:
            # Recorded before the coach could suggest a note; the next recording has the list.
            assert set(r) | {"note_proposals"} == set(api.ChatResponse.model_fields)
            assert r["reply"] and r["history"][0]["role"] == "user"


def test_the_plan_answer_has_one_proposal_that_grows_at_most_10_percent():
    a = answers()["plan"]
    [card] = a["responses"][-1]["proposals"]
    assert card["proposal"] and not card["stored"] and card["accept"]["sessions"]
    start = date.fromisoformat(card["plan"]["start_date"])
    assert start.weekday() == 0
    made_on = json.loads((DATA / "answers.json").read_text(encoding="utf-8"))["made_on"]
    assert start.isoformat() > made_on
    km, base = card["plan"]["weekly_running_km"], card["capacity"]["running_last_7d_km"]
    for week, kind in zip(km, [w["kind"] for w in card["plan"]["week_meta"]]):
        assert week <= base * 1.10 + 0.05
        base = week if kind == "build" else base
    # Accept links it to the athlete's goal, as the fixtures number it.
    goals = {g["id"]: g for g in day_file(0)["responses"]["goals"]}
    assert card["accept"]["goal_id"] == card["plan"]["goal_id"] == card["goal"]["id"]
    assert goals[card["accept"]["goal_id"]]["kind"] == "run_pace"
    assert card["goal"]["target_date"] == goals[card["goal"]["id"]]["target_date"]


def test_accept_stores_the_recorded_plan_for_the_fixtures_athlete(demo):
    [card] = answers()["plan"]["responses"][-1]["proposals"]
    with demo.fixed_today(demo.MONDAY):
        store = demo.athlete(FakeStore(), with_plan=False)
        stored = plans.create_plan(store, card["accept"])
    assert stored["status"] == "active" and len(stored["sessions"]) == len(card["plan"]["sessions"])


def test_improving_answers_from_the_numbers_on_the_dashboard():
    """Fails when the athlete or the trends change: then record "improving" again."""
    blocks = [b for m in answers()["improving"]["responses"][-1]["history"] if isinstance(m["content"], list)
              for b in m["content"]]
    read = [json.loads(b["content"]) for b in blocks if b["type"] == "tool_result"]
    shown = day_file(0)["responses"]["progression"]
    assert read and all(r[sport]["trends"] == shown[sport]["trends"] for r in read for sport in ("running", "climbing"))


def test_the_research_answer_cites_the_library():
    a = answers()["research"]
    cited = a["responses"][-1]["citations"]
    assert cited and all(not c.get("live") for c in cited)
    assert all(f"[[{c['claim_id']}]]" in a["responses"][-1]["reply"] for c in cited)


def test_every_source_an_answer_shows_has_its_paper():
    for a in answers().values():
        for r in a["responses"]:
            ids = {c["claim_id"] for c in r["citations"]}
            ids |= {i for p in r["proposals"] for s in p["rule_sources"].values() for i in s}
            assert ids <= set(papers())


def test_the_pain_answer_makes_no_plan():
    for r in answers()["pain"]["responses"]:
        assert r["proposals"] == [] and r["change_proposals"] == [] and r["drafts"] == []


def test_no_answer_names_a_date(demo):
    """A weekday stays right when the dates move by whole weeks; the rest does not."""
    for a in answers().values():
        found = [w for w, _ in demo.day_words(demo_prose(a))]
        assert [w for w in found if w.lower() not in plans.WEEKDAYS] == [], a["id"]


def demo_prose(a: dict) -> dict:
    return importlib.import_module("demo_record").prose(a["question"], a["responses"])


# --- D10: the recorder ----------------------------------------------------------------------

def test_the_recorder_refuses_a_remote_database(recorder, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", REMOTE)
    monkeypatch.setattr(db, "connect", lambda *a: pytest.fail("connected"))
    with pytest.raises(SystemExit) as e:
        recorder.main(["pain"])
    assert "not a database on this machine" in str(e.value)
    assert "hunter2" not in str(e.value) and "example.com" not in str(e.value)
    with pytest.raises(SystemExit):  # and there is no way round it
        recorder.main(["pain", "--allow-remote"])
    assert "unrecognized arguments" in capsys.readouterr().err


class Users:
    """Stands in for the store and the users of the local database."""

    def __init__(self, recorder, monkeypatch):
        self.made, self.deleted, self.stores = [], [], []
        self.real = inspect.signature(recorder.explore.ExploreStore)
        monkeypatch.setattr(recorder.explore, "ExploreStore", self.store)
        monkeypatch.setattr(recorder.db, "delete_auth_user", lambda conn, user: self.deleted.append(user))

    def store(self, *args):
        self.real.bind(*args)  # the recorder must call the real store the way it is
        _, user = args
        self.made.append(user)
        s = FakeStore()
        s.calls = s.model_calls
        self.stores.append(s)
        return s


def test_the_recorder_deletes_its_user_after_an_error(recorder, monkeypatch):
    users = Users(recorder, monkeypatch)

    class Broken:
        def __getattr__(self, name):
            raise RuntimeError("the network is down")

    for question in ("plan", "pain"):
        with pytest.raises(RuntimeError):
            recorder.record(Broken(), None, question)
    monkeypatch.setattr(recorder.demo_fixture, "athlete", lambda *a, **k: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        recorder.record(Broken(), None, "pain")
    assert len(set(users.made)) == 3 and users.made == users.deleted


def test_a_recording_is_the_chat_response_and_the_user_is_gone(recorder, monkeypatch):
    users = Users(recorder, monkeypatch)
    client = FakeClient(make_message("end_turn", [
        {"type": "thinking", "thinking": "hm", "signature": "abc"}, {"type": "text", "text": "Rest first."}]))
    answer, cost = recorder.record(client, None, "pain")
    [response] = answer["responses"]
    assert response["reply"] == "Rest first." and set(response) == set(recorder.api.ChatResponse.model_fields)
    assert [b["type"] for b in response["history"][-1]["content"]] == ["text"]
    assert f"Today is {recorder.demo_fixture.MONDAY.isoformat()}." in client.systems[0]
    assert cost > 0 and users.made == users.deleted
    assert plans.current_plan(users.stores[0])  # the fixtures' athlete, with the plan


def test_the_plan_question_has_no_active_plan(recorder, monkeypatch):
    users = Users(recorder, monkeypatch)
    recorder.record(FakeClient(make_message("end_turn", [{"type": "text", "text": "ok"}])), None, "plan")
    [store] = users.stores
    assert plans.current_plan(store) is None
    fixture = day_file(0)["responses"]
    assert [s["date"] for s in store.rows] == [s["date"] for s in fixture["sessions"]]
    assert len(store.goals()) == len(fixture["goals"])


def test_ids_in_a_card_become_the_fixtures_ids(recorder):
    ids = {"goal_id": {57: 1}, "template_id": {90: 2}}
    card = {"plan": {"goal_id": 57, "sessions": [{"template_id": 90}, {"template_id": None}]}, "goal": {"id": 57}}
    assert recorder.with_fixture_ids(card, ids) == {
        "plan": {"goal_id": 1, "sessions": [{"template_id": 2}, {"template_id": None}]}, "goal": {"id": 1}}


def test_a_date_in_the_prose_fails_the_command_unless_accepted(recorder, monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("DATABASE_URL", LOCAL)
    monkeypatch.setattr(recorder, "ANSWERS", tmp_path / "answers.json")
    monkeypatch.setattr(recorder.anthropic, "Anthropic", lambda: None)
    monkeypatch.setattr(recorder.db, "connect", lambda: type("Conn", (), {"close": lambda self: None})())
    reply = {"reply": "Start on Tuesday.", "history": []}
    monkeypatch.setattr(recorder, "record", lambda client, conn, q: (
        {"id": q, "question": "?", "responses": [reply]}, 0.01))
    assert recorder.main(["pain"]) == 1
    assert "Tuesday" in capsys.readouterr().out
    assert recorder.main(["pain", "plan", "--accept", "pain", "plan"]) == 0
    saved = json.loads((tmp_path / "answers.json").read_text(encoding="utf-8"))
    assert [a["id"] for a in saved["answers"]] == ["plan", "pain"]  # the page's order


def test_the_recorder_stops_at_its_budget(recorder, monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("DATABASE_URL", LOCAL)
    monkeypatch.setattr(recorder, "ANSWERS", tmp_path / "answers.json")
    monkeypatch.setattr(recorder.anthropic, "Anthropic", lambda: None)
    monkeypatch.setattr(recorder.db, "connect", lambda: type("Conn", (), {"close": lambda self: None})())
    played = []
    monkeypatch.setattr(recorder, "record", lambda client, conn, q: played.append(q) or (
        {"id": q, "question": "?", "responses": []}, 0.03))
    assert recorder.main(["--budget", "0.04"]) == 1
    assert played == ["plan"] and "budget" in capsys.readouterr().out
