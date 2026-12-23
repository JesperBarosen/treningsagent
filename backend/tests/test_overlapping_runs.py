"""One chat message sent twice, while the first run is still going: the app
offers "Send again" 60 s after a reload. Only one run asks the coach. Real
threads, on the fake store and, with TEST_DATABASE_URL, on real Postgres."""

import os
import threading
import time
import uuid
from datetime import date

import anthropic
import httpx2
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


# --- The claim itself -------------------------------------------------------------------------

def ids() -> tuple[str, str, str]:
    """A message and two runs of it."""
    return str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())


def test_a_claim_is_free_after_its_release(user):
    mid, a, b = ids()
    store = user()
    assert store.claim_message(mid, a, 60) and not user().claim_message(mid, b, 60)
    assert store.claim_message(str(uuid.uuid4()), b, 60)  # another message
    store.release_message(mid, a)
    assert user().claim_message(mid, b, 60)


def test_a_claim_ends_at_its_time_and_not_before(user):
    """A killed run releases nothing."""
    mid, a, b = ids()
    begun = time.perf_counter()
    assert user().claim_message(mid, a, 1.5)
    store = user()
    while not store.claim_message(mid, b, 60):
        time.sleep(0.05)
    assert 1.5 <= time.perf_counter() - begun < 4


def test_a_late_release_does_not_end_the_next_runs_claim(user):
    mid, a, b = ids()
    old, new = user(), user()
    assert old.claim_message(mid, a, 0.2)
    time.sleep(0.4)
    assert new.claim_message(mid, b, 60)
    old.release_message(mid, a)
    assert not old.claim_message(mid, a, 60)


def test_a_claim_removes_the_users_ended_claims(user):
    (gone, a, _), (mid, b, _) = ids(), ids()
    store = user()
    assert store.claim_message(gone, a, 0.2)
    time.sleep(0.4)
    assert store.claim_message(mid, b, 60)
    left = list(store.claims) if isinstance(store, FakeStore) else [
        str(r["message_id"]) for r in store.conn.execute("select message_id from public.chat_runs where user_id = %s",
                                                         (store.user_id,))]
    assert left == [mid]


@pytest.mark.parametrize("error", [psycopg.errors.UndefinedTable("no chat_runs"),
                                   psycopg.errors.InsufficientPrivilege("no grant"),
                                   psycopg.OperationalError("secret-host is down")])
def test_without_the_table_the_chat_goes_on(store, monkeypatch, caplog, error):
    """Code that is live before its migration, or a database that refuses: two
    sessions the user can see and remove are better than no coach."""
    store.claim_error = error
    message_id = str(uuid.uuid4())
    assert Request(store, message_id, FakeClient(log_run(), say("Logged."))).answer().reply == "Logged."
    [line] = [r.getMessage() for r in caplog.records if "claim" in r.getMessage()]
    assert type(error).__name__ in line and message_id not in line and "secret-host" not in line


def test_a_failed_release_is_no_error_for_the_user(store, monkeypatch):
    def broken(message_id, run_id):
        raise psycopg.OperationalError("down")
    monkeypatch.setattr(store, "release_message", broken, raising=False)
    assert Request(store, str(uuid.uuid4()), FakeClient(say("Hi."))).answer().reply == "Hi."


def test_a_failed_turn_releases_the_message(user):
    """A 502 asks the user to send it again: that must not wait."""
    message_id = str(uuid.uuid4())
    error = anthropic.BadRequestError("no", response=httpx2.Response(400, request=httpx2.Request("POST", "https://x")),
                                      body=None)
    client = FakeClient()
    client.create = lambda **_: (_ for _ in ()).throw(error)
    failed = Request(user(), message_id, client)
    failed.join(20)
    assert failed.error.status_code == 502
    assert user().claim_message(message_id, str(uuid.uuid4()), 60)


def test_a_connection_lost_while_waiting_starts_no_second_run(user, monkeypatch):
    message_id = str(uuid.uuid4())
    slow = SlowClient(log_run(), say("From the first."))
    first = Request(user(), message_id, slow)
    assert slow.saved.wait(20)
    store, client = user(), FakeClient(log_run(), say("From the second."))
    real, tries = store.claim_message, []

    def flaky(*args):
        tries.append(1)
        if threading.current_thread() is not first and 1 < len(tries) < 4:
            raise psycopg.OperationalError("lost")
        return real(*args)
    monkeypatch.setattr(store, "claim_message", flaky)
    second = Request(store, message_id, client)
    while len(tries) < 5:
        time.sleep(0.02)
    slow.go.set()
    assert first.answer().reply == second.answer().reply == "From the first." and client.calls == []
