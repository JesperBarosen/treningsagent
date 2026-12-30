"""Import my plan in the database: a reading leaves only its token count, and an import can be taken back. Skipped unless TEST_DATABASE_URL is set."""

import json
import threading
import time
from datetime import timedelta
from types import SimpleNamespace

import pytest

import db
import plan_import
import plans
from test_db import URL, conn, make_store  # noqa: F401
from test_user_plans import TODAY, body, run

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

TEXT = "Week 1\nTue: 5 km"
ANSWER = {"count": "up", "start": {"how": "none"}, "weeks_said": 0, "unused": [],
          "weeks": [{"head": [1], "number": 1, "sessions": [{"p": [2], "day": "Tue", "sport": "running", "dist": 5}]}]}


class Reader:
    def __init__(self, wait=None):
        self.beta = self.messages = self
        self.calls, self.wait = 0, wait

    def with_options(self, **_):
        return self

    def create(self, **_):
        self.calls += 1
        if self.wait:
            self.wait.wait(10)
        return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=json.dumps(ANSWER))],
                               usage=SimpleNamespace(input_tokens=6000, output_tokens=2000))


def rows(conn) -> dict:
    """The number of rows of every table of the app."""
    names = [r["tablename"] for r in conn.execute("select tablename from pg_tables where schemaname = 'public'").fetchall()]
    return {n: conn.execute(f'select count(*) as n from public."{n}"').fetchone()["n"] for n in names}


def test_a_reading_leaves_only_its_token_count(conn):
    store = make_store(conn)
    before = rows(conn[0])
    out = plan_import.read(store, Reader(), TEXT, time.perf_counter())
    assert out["weeks"][0]["sessions"][0]["km"] == 5
    after = rows(conn[0])
    assert {n: after[n] - before[n] for n in after if after[n] != before[n]} == {"model_calls": 1}
    [call] = conn[0].execute("select * from public.model_calls where user_id = %s", (store.user_id,)).fetchall()
    assert "5 km" not in str(call) and call["model"] == "claude-sonnet-5-6"
    assert store.tokens_since(TODAY - timedelta(days=1)) == 8000 and store.plan_readings_since(TODAY - timedelta(days=1)) == 1


def test_two_readings_at_once_pay_for_one(conn):
    store, go = make_store(conn), threading.Event()
    slow, out = Reader(go), []

    def one() -> None:
        with db.connect(URL) as own:
            out.append(plan_import.read(db.PostgresStore(own, store.user_id), slow, TEXT, time.perf_counter()))
    first = threading.Thread(target=one)
    first.start()
    try:
        for _ in range(100):
            if slow.calls:
                break
            time.sleep(0.05)
        other = Reader()
        with pytest.raises(plan_import.NoReading) as e:
            plan_import.read(store, other, TEXT, time.perf_counter())
        assert e.value.status == 409 and other.calls == 0
    finally:
        go.set()
        first.join()
    assert len(out) == 1
    plan_import.read(store, Reader(), TEXT, time.perf_counter())  # and free again


@pytest.mark.parametrize("status", ["active", "paused"])
def test_an_import_is_taken_back_and_the_old_plan_is_as_it_was(conn, status):
    store = make_store(conn)
    old = plans.create_plan(store, body(2, [run(1), run(8)], name="Old"), today=TODAY)
    if status == "paused":
        store.update_plan(old["id"], {"status": "paused"})
    new = plans.create_plan(store, body(1, [run(2)], name="New", replaces=old["id"]), today=TODAY)
    other = make_store(conn)
    assert plans.undo_of(other.plans(), TODAY) is None
    with pytest.raises(LookupError):
        plans.undo_import(other, new["id"], TODAY)
    undo = plans.undo_of(store.plans(), TODAY)
    assert undo["plan_id"] == new["id"] and undo["previous"]["name"] == "Old" and undo["previous"]["status"] == status
    back = plans.undo_import(store, new["id"], TODAY)
    assert (back["id"], back["status"], len(back["sessions"])) == (old["id"], status, 2)
    assert {p["id"]: p["status"] for p in store.plans()} == {old["id"]: status, new["id"]: "left"}
    with pytest.raises(RuntimeError):
        plans.undo_import(store, new["id"], TODAY)  # a second tap changes nothing
    assert (plans.undo_of(store.plans(), TODAY) or {}).get("plan_id") != new["id"]


def test_a_first_import_is_taken_back_to_no_plan(conn):
    store = make_store(conn)
    new = plans.create_plan(store, body(1, [run(2)]), today=TODAY)
    assert plans.undo_import(store, new["id"], TODAY) is None
    assert [p["status"] for p in store.plans()] == ["left"]
