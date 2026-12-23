"""One chat message sent twice, while the first run is still going: the app
offers "Send again" 60 s after a reload. Only one run asks the coach. Real
threads, on the fake store and, with TEST_DATABASE_URL, on real Postgres."""

import os
import subprocess
import sys
import threading
import time
import uuid
from datetime import date

import psycopg
import pytest
from fastapi import HTTPException

import api
import chat
import db
import plans
import tools
from conftest import FakeClient, FakeStore, make_message

URL = os.environ.get("TEST_DATABASE_URL")
RUN = {"sport": "running", "date": date.today().isoformat(), "duration_min": 50, "effort": 6, "distance_km": 10.0}


def say(text: str):
    return make_message("end_turn", [{"type": "text", "text": text}])


def log_run():
    return make_message("tool_use", [{"type": "tool_use", "id": f"toolu_{uuid.uuid4().hex[:8]}",
                                      "name": "log_session", "input": RUN}])


@pytest.fixture(params=["fake", "postgres"])
def user(request, monkeypatch):
    """user() -> a store for the same user, as a new request gets one."""
    monkeypatch.setattr(api, "ANSWER_POLL_S", 0.05, raising=False)
    if request.param == "fake":
        store = FakeStore()
        yield lambda: store
        return
    if not URL:
        pytest.skip("TEST_DATABASE_URL not set")
    admin, user_id, conns = db.connect(URL), str(uuid.uuid4()), []
    db.ensure_auth_user(admin, user_id)

    def store():
        conns.append(db.connect(URL))
        return db.PostgresStore(conns[-1], user_id)
    yield store
    for c in conns:
        c.close()
    db.delete_auth_user(admin, user_id)
    admin.close()


class Request(threading.Thread):
    """POST /chat in its own thread."""

    def __init__(self, store, message_id: str, client, auto_save: bool = True):
        super().__init__(daemon=True)
        self.args = (api.ChatRequest(message="Ran 10 km", message_id=message_id, auto_save=auto_save),
                     time.perf_counter(), client, store)
        self.result = self.error = None
        self.start()

    def run(self):
        try:
            self.result = api.post_chat(*self.args)
        except BaseException as e:
            self.error = e

    def answer(self):
        self.join(20)
        assert not self.is_alive() and self.error is None, self.error
        return self.result


class SlowClient(FakeClient):
    """Its second model call, after the save, waits for `go`."""

    def __init__(self, *responses, then: BaseException | None = None):
        super().__init__(*responses)
        self.saved, self.go, self.then = threading.Event(), threading.Event(), then

    def create(self, **kwargs):
        if len(self.calls) == 1:
            self.saved.set()
            assert self.go.wait(20)
            if self.then:
                raise self.then
        return super().create(**kwargs)


def overlap(user, second_client, auto_save: bool = True):
    message_id = str(uuid.uuid4())
    slow = SlowClient(log_run(), say("From the first."))
    first = Request(user(), message_id, slow)
    assert slow.saved.wait(20)
    second = Request(user(), message_id, second_client, auto_save)
    time.sleep(0.4)  # the second is in the middle of whatever it does
    slow.go.set()
    return first.answer(), second.answer()


def sessions(store) -> list[dict]:
    return tools.get_history(store, 7)


SECOND = {  # what a second run would do
    "it logs too": lambda: FakeClient(log_run(), say("From the second.")),
    "it logs nothing": lambda: FakeClient(say("That run is already in your log.")),
}


@pytest.mark.parametrize("second", SECOND)
def test_the_second_run_gets_the_first_ones_answer(user, second):
    client = SECOND[second]()
    first, resent = overlap(user, client, auto_save=second == "it logs too")
    assert len(sessions(user())) == 1  # never lost, never twice
    assert first.reply == resent.reply == "From the first." and client.calls == []
    assert [s["id"] for s in sessions(user())] == [first.logged_sessions[0]["id"]]
    assert resent.logged_sessions[0]["id"] == first.logged_sessions[0]["id"] and resent.saved


def test_a_planned_session_stays_done(user):
    planned = plans.add_planned(user(), {"date": RUN["date"], "sport": "running", "title": "Easy run",
                                         "target": {"duration_min": 50, "effort": 6}})
    overlap(user, SECOND["it logs too"]())
    [session] = sessions(user())
    [row] = [p for p in user().planned_sessions() if p["id"] == planned["id"]]
    assert row["session_id"] == session["id"]


def test_a_crashed_first_run_frees_the_message(user):
    """The function dies with its connections: no answer, so the second run answers."""
    message_id = str(uuid.uuid4())
    slow = SlowClient(log_run(), then=SystemExit())
    first = Request(user(), message_id, slow)
    assert slow.saved.wait(20)
    second = Request(user(), message_id, FakeClient(say("Your run is in the log.")))
    time.sleep(0.3)
    assert second.is_alive()  # it waits
    slow.go.set()
    first.join(20)
    assert second.answer().reply == "Your run is in the log." and len(sessions(user())) == 1


def test_a_frozen_first_run_holds_the_message_until_its_time_is_up(user, monkeypatch):
    """Vercel can freeze a function instead of ending it: then nothing closes the connection."""
    monkeypatch.setattr(chat, "KILLED_AT_S", 1.5)
    message_id, begun = str(uuid.uuid4()), time.perf_counter()
    slow = SlowClient(log_run())
    Request(user(), message_id, slow)
    assert slow.saved.wait(20)
    second = Request(user(), message_id, FakeClient(say("Your run is in the log.")))
    assert second.answer().reply == "Your run is in the log."
    assert 1.4 < time.perf_counter() - begun < 5


def test_a_wait_that_takes_too_long_is_no_answer_yet(user, monkeypatch):
    """The app shows "Send again" for a status from 500, and then looks for the stored turn."""
    monkeypatch.setattr(chat, "ANSWER_UNTIL_S", 0.5)
    message_id = str(uuid.uuid4())
    slow = SlowClient(log_run(), say("From the first."))
    first = Request(user(), message_id, slow)
    assert slow.saved.wait(20)
    client = FakeClient(log_run(), say("From the second."))
    second = Request(user(), message_id, client)
    second.join(20)
    assert isinstance(second.error, HTTPException) and second.error.status_code == 503 and client.calls == []
    slow.go.set()
    assert first.answer().reply == "From the first." and len(sessions(user())) == 1
    again = Request(user(), message_id, FakeClient())
    assert again.answer().reply == "From the first."


def test_a_run_with_little_time_left_does_not_start(user, monkeypatch):
    """After a long wait for a run that died, a new send gets the whole time."""
    monkeypatch.setattr(api, "RUN_FROM_S", -1)
    client = FakeClient(say("Hi."))
    late = Request(user(), str(uuid.uuid4()), client)
    late.join(20)
    assert isinstance(late.error, HTTPException) and late.error.status_code == 503 and client.calls == []


def test_two_messages_do_not_wait_for_each_other(user):
    slow = SlowClient(log_run(), say("From the first."))
    first = Request(user(), str(uuid.uuid4()), slow)
    assert slow.saved.wait(20)
    assert Request(user(), str(uuid.uuid4()), FakeClient(say("Hi."))).answer().reply == "Hi."
    slow.go.set()
    first.answer()


# --- The lock itself, on Postgres ----------------------------------------------------------

@pytest.fixture
def lock():
    if not URL:
        pytest.skip("TEST_DATABASE_URL not set")
    conn, made = db.connect(URL), []

    def make(message_id: str, user_id: str = "a"):
        made.append(db.PostgresStore(conn, user_id).message_lock(message_id))
        return made[-1]
    yield make
    for m in made:
        m.close()
    conn.close()


def test_a_lock_is_per_user_and_message_and_free_after_close(lock):
    mid = str(uuid.uuid4())
    held = lock(mid)
    assert held.take(60) and not lock(mid).take(60)
    assert lock(mid, "b").take(60) and lock(str(uuid.uuid4())).take(60)
    held.close()
    assert lock(mid).take(60)


def test_a_lock_ends_by_itself(lock):
    """Also when the holder does nothing any more, and its later close is no error."""
    mid = str(uuid.uuid4())
    held, other = lock(mid), lock(mid)
    assert held.take(0.5) and not other.take(60)
    time.sleep(1)
    assert other.take(60)
    held.close()


def test_a_killed_process_frees_its_lock(lock):
    mid = str(uuid.uuid4())
    code = ("import sys, time, db; c = db.connect(sys.argv[1]); l = db.PostgresStore(c, 'a').message_lock(sys.argv[2]);"
            " print(l.take(60), flush=True); time.sleep(60)")
    process = subprocess.Popen([sys.executable, "-c", code, URL, mid], stdout=subprocess.PIPE, text=True,
                               cwd=os.path.dirname(db.__file__))
    try:
        assert process.stdout.readline().strip() == "True" and not lock(mid).take(60)
    finally:
        process.kill()
        process.wait()
    until = time.perf_counter() + 5
    while not lock(mid).take(60):
        assert time.perf_counter() < until
        time.sleep(0.05)


def test_a_lock_that_cannot_be_asked_for_does_not_stop_the_chat(store, monkeypatch):
    """Two sessions the user can see and remove are better than no coach."""
    def broken(message_id):
        raise psycopg.OperationalError("too many connections")
    monkeypatch.setattr(store, "message_lock", broken, raising=False)
    assert Request(store, str(uuid.uuid4()), FakeClient(say("Hi."))).answer().reply == "Hi."
