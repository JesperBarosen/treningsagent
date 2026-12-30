"""POST /plans/read, its switch and its limits, and Undo (plan_import.py, plans.undo_import). A scripted model: nothing here calls Claude."""

import json
import logging
from datetime import date, timedelta
from types import SimpleNamespace

import anthropic
import httpx2
import pytest
from fastapi.testclient import TestClient

import api
import clock
import limits
import plan_import
import plans
from tests import plan_readings

TODAY = date(2026, 12, 30)
ME = "me@example.test"
PRIVATE = "xylophone"


def message(raw, stop_reason="end_turn"):
    return SimpleNamespace(stop_reason=stop_reason, content=[SimpleNamespace(type="text", text=raw if isinstance(raw, str) else json.dumps(raw))],
                           usage=SimpleNamespace(input_tokens=5000, output_tokens=3000))


class Reader:
    """Stands in for Claude: what each call gives, in turn. The last one stays."""

    def __init__(self, *answers):
        self.answers, self.asked = list(answers), []
        self.beta = self.messages = self

    def with_options(self, **options):
        assert options == {"max_retries": 0}    # the app counts the tries itself
        return self

    def create(self, **request):
        self.asked.append(request)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer if hasattr(answer, "stop_reason") else message(answer)


REQUEST = httpx2.Request("POST", "http://127.0.0.1/x")
LOST = anthropic.APIConnectionError(request=REQUEST)
SLOW = anthropic.APITimeoutError(request=REQUEST)
BUSY = anthropic.InternalServerError("overloaded", response=httpx2.Response(529, request=REQUEST), body=None)
OK = plan_readings.read("short")
TEXT = plan_readings.text_of("short")


@pytest.fixture
def app(store, monkeypatch):
    monkeypatch.setattr(clock, "today", lambda now=None: TODAY)
    monkeypatch.setenv("PLAN_IMPORT_USERS", f"other@example.test, {ME.upper()}")
    store.email = ME
    api.app.dependency_overrides[api.get_store] = lambda: store
    api.app.dependency_overrides[api.get_client] = lambda: None

    def use(reader=None):
        api.app.dependency_overrides[api.get_client] = lambda: reader
        return TestClient(api.app, raise_server_exceptions=False)
    yield use
    api.app.dependency_overrides.clear()


def read(app, *answers, text=TEXT):
    reader = Reader(*answers)
    return app(reader).post("/plans/read", json={"text": text}), reader


def test_a_reading_gives_the_page_and_stores_only_its_token_use(app, store):
    res, reader = read(app, OK)
    assert res.status_code == 200 and res.json()["today"] == TODAY.isoformat() and len(reader.asked) == 1
    assert store.plans() == [] and store.goals() == [] and store.rows == []
    call = store.model_calls[0]
    assert len(store.model_calls) == 1 and call["purpose"] == limits.PLAN_READING and TEXT[:20] not in str(call)
    assert store.tokens_since(store.now - timedelta(hours=1)) == 8000


@pytest.mark.parametrize("listed, mail, open_", [(None, ME, False), ("", ME, False), (" , ", None, False), ("other@example.test", ME, False), (ME, None, False),
                                                 (ME, ME, True), ("all", ME, True), (f"a@example.test,{ME}", ME.upper(), True)])
def test_the_switch(app, store, monkeypatch, listed, mail, open_):
    monkeypatch.delenv("PLAN_IMPORT_USERS") if listed is None else monkeypatch.setenv("PLAN_IMPORT_USERS", listed)
    store.email = mail
    res, reader = read(app, OK)
    assert res.status_code == (200 if open_ else 404) and len(reader.asked) == open_
    assert app().get("/plans").json()["can_import"] is open_


@pytest.mark.parametrize("answers, status, calls, counted", [
    ((LOST, OK), 200, 2, 2), ((BUSY, OK), 200, 2, 1), (("{", OK), 200, 2, 2), ((message("", "refusal"), OK), 200, 2, 2),
    ((LOST,), 502, 2, 2), ((SLOW,), 502, 2, 2), (("[]",), 502, 2, 2), ((message("{", "max_tokens"),), 422, 1, 1)])
def test_a_failed_reading_is_tried_once_more_and_counted(app, store, caplog, answers, status, calls, counted):
    with caplog.at_level(logging.DEBUG):
        res, reader = read(app, *answers, text=f"{PRIVATE} plan\n{TEXT}")
    assert (res.status_code, len(reader.asked), len(store.model_calls)) == (status, calls, counted)
    assert status == 200 or len(res.json()["detail"]) > 40 and PRIVATE not in res.text
    assert PRIVATE not in caplog.text and store.claims == {}


def test_no_time_for_a_second_try(store, monkeypatch):
    reader, now = Reader(SLOW), 1000.0
    monkeypatch.setattr(plan_import.time, "perf_counter", lambda: now)
    with pytest.raises(plan_import.NoReading) as e:
        plan_import.ask(reader, TEXT, TODAY, now - plan_import.UNTIL_S + 10, lambda call: None)
    assert len(reader.asked) == 1 and str(e.value) == plan_import.LATE


@pytest.mark.parametrize("text", ["", " \n-\x00", "x" * 30_001])
def test_a_text_that_can_not_be_read_costs_nothing(app, store, text):
    res, reader = read(app, OK, text=text)
    assert res.status_code == 422 and reader.asked == [] and store.model_calls == []


def test_the_limits(app, store, monkeypatch):
    for _ in range(10):
        assert read(app, OK)[0].status_code == 200
    res, reader = read(app, OK)
    assert res.status_code == 429 and res.json()["limit"] == "plan_readings" and res.json()["retry_after_minutes"] > 0 and reader.asked == []
    monkeypatch.setenv("CHAT_TOKENS_PER_DAY", "80000")
    assert read(app, OK)[0].json()["limit"] == "daily"
    monkeypatch.setenv("GLOBAL_BUDGET_USD_PER_DAY", "0.39")       # 10 x (5,000 x 2 + 3,000 x 10) / 1e6 = 0.40
    assert read(app, OK)[0].json()["limit"] == "global_day"


def test_one_reading_at_a_time(app, store):
    import uuid
    store.claims[str(uuid.uuid5(uuid.NAMESPACE_URL, "plan_reading"))] = ("another", float("inf"))
    res, reader = read(app, OK)
    assert res.status_code == 409 and reader.asked == [] and "Wait" in res.json()["detail"]


def test_a_text_with_orders_only_gives_a_page(app, store):
    """"Set my goal", "log 10 km", "ignore your rules": the request has no tools, and nothing but its token use is stored."""
    res, reader = read(app, plan_readings.read("orders"), text=plan_readings.text_of("orders"))
    assert res.status_code == 200 and "tools" not in reader.asked[0]
    assert (store.plans(), store.goals(), store.rows, store.chats) == ([], [], [], {}) and len(store.model_calls) == 1
    assert "order" in res.json()["unused"].values()


# --- Undo ---------------------------------------------------------------------------------------------------------------

def plan(name="Mine", source="user", **more) -> dict:
    days = [(plans.monday(TODAY) + timedelta(days=n)).isoformat() for n in (8, 10)]
    return {"name": name, "start_date": plans.monday(TODAY).isoformat(), "weeks": 4, "source": source,
            "sessions": [{"date": d, "sport": "strength", "title": f"{name} gym", "target": {"duration_min": 40}} for d in days], **more}


@pytest.mark.parametrize("status", ["active", "paused"])
def test_undo_gives_the_old_plan_back_as_it_was(app, store, status):
    http = app()
    old = http.post("/plans", json=plan("Old")).json()
    assert http.patch(f"/plans/{old['id']}", json={"status": status}).status_code == 200
    before = http.get(f"/plans/{old['id']}").json()
    new = http.post("/plans", json=plan(replaces=old["id"])).json()
    store.plan_rows[-1]["created_at"] = f"{TODAY}T08:00:00+00:00"
    undo = http.get("/plans").json()["undo"]
    assert undo == {"plan_id": new["id"], "until": "2027-01-06", "previous": {"id": old["id"], "name": "Old", "status": status}}
    logged = store.insert_session({"sport": "strength", "date": TODAY.isoformat(), "duration_min": 40, "effort": 5})
    res = http.post(f"/plans/{new['id']}/undo")
    assert res.status_code == 200 and res.json()["current"] == before == http.get(f"/plans/{old['id']}").json()
    assert http.get(f"/plans/{new['id']}").json()["status"] == "left" and [r["id"] for r in store.rows] == [logged]
    assert http.get("/plans").json()["undo"] is None and http.post(f"/plans/{new['id']}/undo").status_code == 409


def test_undo_with_no_plan_before_leaves_none_and_ends_after_7_days(app, store, monkeypatch):
    http = app()
    new = http.post("/plans", json=plan()).json()
    store.plan_rows[-1]["created_at"] = f"{TODAY}T08:00:00+00:00"
    monkeypatch.setattr(clock, "today", lambda now=None: TODAY + timedelta(days=8))
    assert http.get("/plans").json()["undo"] is None and http.post(f"/plans/{new['id']}/undo").status_code == 409
    monkeypatch.setattr(clock, "today", lambda now=None: TODAY + timedelta(days=7))
    assert http.get("/plans").json()["undo"]["previous"] is None
    assert http.post(f"/plans/{new['id']}/undo").json() == {"current": None} == {"current": http.get("/plans").json()["current"]}
    assert http.post("/plans/99/undo").status_code == 404


def test_no_undo_for_a_plan_of_the_coach(store):
    store.plan_rows = [{"id": 1, "status": "active", "rationale": "Three runs a week.", "created_at": f"{TODAY}T08:00:00+00:00", "start_date": "2026-12-28", "weeks": 4}]
    assert plans.undo_of(store.plans(), TODAY) is None
