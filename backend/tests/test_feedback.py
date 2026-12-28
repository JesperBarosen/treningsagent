"""feedback.py and POST /feedback: what is saved, what is refused, and that no word of it goes anywhere else. The false Sentry
and the real server are those of test_alerts.py."""

import json
import logging
import socket
import time
import uuid

import psycopg
import pytest
from test_alerts import TEXT, address, app, nothing, one, sentry  # noqa: F401 (fixtures)
from test_db import URL, conn, make_store  # noqa: F401 (fixture)

import alerts
import db
import feedback

needs_db = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


def send(app, text=TEXT, kind="wrong", **more):  # noqa: F811
    return app.ask("POST", "/feedback", content=json.dumps({"kind": kind, "text": text, **more}))


def test_it_is_saved_and_the_event_has_only_its_id(app, store, sentry):  # noqa: F811
    answer = send(app, f"  {TEXT}\n")
    assert answer.status_code == 201
    [row] = store.feedback_rows
    assert (row["kind"], row["text"]) == ("wrong", TEXT)
    assert answer.json() == {"id": row["id"]}
    event = one(sentry)
    assert {k: v for k, v in event.items() if k not in ("event_id", "timestamp")} == {
        "platform": "python", "level": "error", "logentry": {"formatted": f"New feedback {row['id']}"},
        "fingerprint": ["feedback", row["id"]],
        "sdk": {"name": "treningsagent.backend", "version": "1", "settings": {"infer_ip": "never"}}}
    for word in (*TEXT.split(" / "), "wrong"):
        assert word.encode() not in sentry.raw[0]


def test_each_one_gives_an_email_of_its_own(app, store, sentry):  # noqa: F811
    for _ in range(2):
        assert send(app).status_code == 201
    end = time.time() + 5
    while len(sentry.raw) < 2 and time.time() < end:
        time.sleep(0.02)
    prints = [e["fingerprint"] for e in sentry.events()]
    assert len(prints) == 2 and prints[0] != prints[1]


@pytest.mark.parametrize("text, says", [("", "Write a few words"), ("  \n\t ", "Write a few words"), (chr(0), "Write a few words"),
                                        ("a" * 2001, "2001 characters. The most is 2000")])
def test_empty_or_too_long_is_refused_and_not_saved(text, says, app, store, sentry):  # noqa: F811
    answer = send(app, text)
    assert answer.status_code == 422
    assert says in answer.json()["detail"]
    assert store.feedback_rows == []
    nothing(sentry)


def test_the_longest_and_odd_characters_are_saved(app, store):  # noqa: F811
    assert send(app, "å" * 2000).status_code == 201
    assert send(app, "a" + chr(0) + "b" + chr(0xD83D) + "c").status_code == 201  # a zero byte and half an emoji
    assert store.feedback_rows[-1]["text"] == "abc"


def test_an_unknown_kind_or_field_is_refused(app, store):  # noqa: F811
    assert send(app, kind="praise").status_code == 422
    assert send(app, user_id=str(uuid.uuid4())).status_code == 422
    assert store.feedback_rows == []


def test_number_11_of_a_day_is_refused_and_not_saved(app, store):  # noqa: F811
    for _ in range(10):
        assert send(app).status_code == 201
    answer = send(app)
    assert answer.status_code == 429
    assert "10 today" in answer.json()["detail"] and "limit" not in answer.json()
    assert len(store.feedback_rows) == 10


def test_it_is_saved_when_sentry_is_down(app, store, monkeypatch):  # noqa: F811
    with socket.socket() as silent:
        silent.bind(("127.0.0.1", 0))
        silent.listen()
        monkeypatch.setenv("SENTRY_DSN", f"http://key@127.0.0.1:{silent.getsockname()[1]}/42")
        monkeypatch.setattr(alerts, "SEND_S", 8.0)  # far more than an answer takes, also on a busy machine
        start = time.perf_counter()
        assert send(app).status_code == 201
        assert time.perf_counter() - start < 4
    monkeypatch.setenv("SENTRY_DSN", "http://key@127.0.0.1:1/42")  # nothing listens
    assert send(app).status_code == 201
    monkeypatch.delenv("SENTRY_DSN")
    assert send(app).status_code == 201
    assert len(store.feedback_rows) == 3


def test_a_save_that_failed_is_told_without_the_words(app, store, sentry, monkeypatch, caplog):  # noqa: F811
    real = db.PostgresStore.__new__(db.PostgresStore)

    def begin():
        raise psycopg.OperationalError(TEXT)
    real._sharing, real._shared, real._begin = False, None, begin
    monkeypatch.setattr(type(store), "insert_feedback", lambda self, *a: real.insert_feedback(*a))
    with caplog.at_level(logging.DEBUG):
        answer = send(app)
    assert (answer.status_code, answer.json()["detail"]) == (503, "Your feedback was not saved. Try again.")
    assert one(sentry)["exception"]["values"][0]["type"] == "Feedback not saved (psycopg.OperationalError)"
    assert "kneecap" not in json.dumps(sentry.events()) + caplog.text


# --- In a real database --------------------------------------------------------------------------------------------------

@needs_db
def test_the_database_counts_the_day_and_keeps_users_apart(conn):  # noqa: F811
    a, b = make_store(conn), make_store(conn)
    for i in range(feedback.PER_DAY):
        assert feedback.send(a, "idea", f"Number {i}")["id"]
    with pytest.raises(feedback.TooMany):
        feedback.send(a, "idea", "One more")
    assert feedback.send(b, "other", "From someone else")["id"]
    with a._as_user() as c:
        assert c.execute("select count(*) as n from public.feedback").fetchone()["n"] == feedback.PER_DAY
    # What was sent yesterday does not count.
    conn[0].execute("update public.feedback set created_at = created_at - interval '1 day' where user_id = %s", (a.user_id,))
    assert feedback.send(a, "idea", "A new day")["id"]


@needs_db
@pytest.mark.parametrize("change", ["update public.feedback set text = 'x'", "delete from public.feedback",
                                    "insert into public.feedback (kind, text, created_at) values ('idea', 'x', now() - interval '9 days')",
                                    "insert into public.feedback (kind, text, user_id) values ('idea', 'x', gen_random_uuid())"])
def test_sent_is_sent(change, conn):  # noqa: F811
    store = make_store(conn)
    feedback.send(store, "idea", "A darker chart")
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store._as_user() as c:
        c.execute(change)


@needs_db
def test_it_goes_with_the_account(conn):  # noqa: F811
    store = make_store(conn)
    feedback.send(store, "wrong", "The chart is empty")
    db.delete_auth_user(conn[0], store.user_id)
    assert conn[0].execute("select count(*) as n from public.feedback where user_id = %s", (store.user_id,)).fetchone()["n"] == 0


@needs_db
def test_before_the_migration_it_says_so(conn):  # noqa: F811
    store = make_store(conn)
    with conn[0].transaction(force_rollback=True):
        conn[0].execute("drop table public.feedback")
        with pytest.raises(RuntimeError, match="needs an update first"):
            feedback.send(store, "idea", "A darker chart")
