"""Stored chats (#220) against a real database: who can read, append and delete,
and that a failed save leaves the connection and the turn's own writes intact.

Needs migration 20261222100000_conversations.sql. Skipped unless
TEST_DATABASE_URL is set, like test_db.py.
"""

import json
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient

import api
import conversations
import db
from conftest import FakeClient, make_message
from test_conversations_api import CITED_TURN, RUN, THINKING, say, tool_use
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

REFUSED = psycopg.errors.InsufficientPrivilege


def event(text: str, kind: str = "user", **ui) -> dict:
    return {"role": "user", "content": text, "ui": {"kind": kind, **ui}}


def saved_chat(store, *texts: str) -> str:
    cid = str(uuid.uuid4())
    store.append_events(cid, 0, [event(t) for t in texts], create=True)
    return cid


def count(conn, cid: str) -> int:
    return conn[0].execute("select count(*) as n from public.conversation_events where conversation_id = %s",
                           (cid,)).fetchone()["n"]


@pytest.fixture
def http(conn):
    def make(store, *responses):
        fake = FakeClient(*responses)
        api.app.dependency_overrides[api.get_client] = lambda: fake
        api.app.dependency_overrides[api.get_store] = lambda: store
        return TestClient(api.app), fake
    yield make
    api.app.dependency_overrides.clear()


def test_another_user_cannot_read_append_or_delete(conn):
    a, b = make_store(conn), make_store(conn)
    cid = saved_chat(a, "Hello")
    assert b.load_conversation(cid) is None
    assert b.latest_conversation_id() is None
    with pytest.raises(conversations.Gone):
        b.append_events(cid, 1, [event("Mine now")], create=False)
    with pytest.raises(conversations.Conflict):  # and B can't take over the id
        b.append_events(cid, 0, [event("Mine now")], create=True)
    assert b.delete_conversation(cid) is False
    b.delete_conversations()
    assert [e["content"] for e in a.load_conversation(cid)] == ["Hello"]


def test_b_cannot_name_a_as_the_owner(conn):
    a, b = make_store(conn), make_store(conn)
    cid = saved_chat(a, "Hello")
    with pytest.raises(REFUSED), b._as_user() as c:
        c.execute("insert into public.conversation_events (conversation_id, user_id, seq, role, content)"
                  " values (%s, %s, 1, 'user', '\"Hi\"')", (cid, a.user_id))
    assert count(conn, cid) == 1


@pytest.mark.parametrize("query", [
    "update public.conversation_events set role = 'assistant' where conversation_id = %s",
    "update public.conversations set created_at = now() where id = %s",
    "delete from public.conversation_events where conversation_id = %s",
])
def test_the_owner_cannot_change_or_remove_an_event(conn, query):
    a = make_store(conn)
    cid = saved_chat(a, "Hello")
    with pytest.raises(REFUSED), a._as_user() as c:
        c.execute(query, (cid,))
    assert count(conn, cid) == 1


def test_deleting_a_conversation_leaves_no_event(conn):
    a = make_store(conn)
    first, second = saved_chat(a, "One"), saved_chat(a, "Two")
    assert a.delete_conversation(first) is True
    assert a.delete_conversation(first) is False
    assert (count(conn, first), count(conn, second)) == (0, 1)
    a.delete_conversations()
    assert count(conn, second) == 0 and a.latest_conversation_id() is None


def test_deleting_the_user_leaves_no_event(conn):
    a = make_store(conn)
    cid = saved_chat(a, "Hello")
    db.delete_auth_user(conn[0], a.user_id)
    assert count(conn, cid) == 0


def test_two_writes_at_one_seq_give_one_conflict_and_no_half_save(conn):
    a = make_store(conn)
    cid = saved_chat(a, "Hello")
    a.append_events(cid, 1, [event("First")], create=False)
    with pytest.raises(conversations.Conflict):
        a.append_events(cid, 1, [event("Second"), event("Third")], create=False)
    assert [e["content"] for e in a.load_conversation(cid)] == ["Hello", "First"]


def test_a_message_id_is_stored_once(conn):
    a = make_store(conn)
    mid = str(uuid.uuid4())
    cid = str(uuid.uuid4())
    a.append_events(cid, 0, [event("Hello", message_id=mid)], create=True)
    assert a.find_chat_message(mid) == cid
    with pytest.raises(conversations.Conflict):
        a.append_events(str(uuid.uuid4()), 0, [event("Hello", message_id=mid)], create=True)
    assert make_store(conn).find_chat_message(mid) is None


def test_a_note_does_not_make_an_old_chat_the_latest(conn):
    a = make_store(conn)
    old, new = saved_chat(a, "Old"), saved_chat(a, "New")
    a.append_events(old, 1, [event("[User dismissed the draft: x]", "note")], create=False)
    assert a.latest_conversation_id() == new


def test_the_list_is_the_users_own_newest_first_at_most_fifty(conn, http):
    a, b = make_store(conn), make_store(conn)
    saved_chat(b, "Not yours")
    ids = [saved_chat(a, f"Chat {n}", "Later words") for n in range(52)]
    # A tap on a card moves nothing, and a chat with only a note has no title to show.
    a.append_events(ids[0], 2, [event("[User dismissed the draft: x]", "note")], create=False)
    a.append_events(str(uuid.uuid4()), 0, [event("[User saved the draft as: y]", "note")], create=True)
    # A character that Postgres can't turn into text doesn't break the list.
    odd = saved_chat(a, "Zero " + chr(0) + " here")
    client, _ = http(a)
    chats = client.get("/conversations").json()
    assert [c["conversation_id"] for c in chats] == [odd, *reversed(ids[3:])]
    assert chats[1]["title"] == "Chat 51" and len(chats) == 50
    assert chats[1]["updated_at"] == a.load_conversation(ids[51])[1]["created_at"]
    # A new message in an old chat moves it up.
    a.append_events(ids[1], 2, [event("Back again")], create=False)
    assert client.get("/conversations").json()[0]["title"] == "Chat 1"


def test_content_comes_back_byte_for_byte(conn):
    """Key order, floats and odd characters: the coach's prompt is built from it."""
    a = make_store(conn)
    content = [{"type": "tool_use", "zeta": 10.0, "a": {"longer_key": 1, "b": "\u0000 é \U0001f600"}}]
    cid = str(uuid.uuid4())
    a.append_events(cid, 0, [{"role": "assistant", "content": content, "ui": None}], create=True)
    assert json.dumps(a.load_conversation(cid)[0]["content"]) == json.dumps(content)


def test_the_request_from_the_log_is_the_request_from_the_same_history(conn, http):
    """D3 on the real table, with thinking, a tool call and a search result."""
    a, b = make_store(conn), make_store(conn)
    client, _ = http(a, *CITED_TURN())
    first = client.post("/chat", json={"message": "Why a lighter week?"}).json()
    assert first["saved"] is True

    client, from_log = http(a, say("Again"))
    client.post("/chat", json={"message": "More", "conversation_id": first["conversation_id"]})
    client, from_history = http(b, say("Again"))
    client.post("/chat", json={"message": "More", "history": first["history"]})
    assert json.dumps(from_log.requests) == json.dumps(from_history.requests)
    assert from_log.calls == from_history.calls


def test_without_the_migration_chat_answers_and_keeps_the_logged_session(conn, http):
    """D12: the tables are really gone (inside a transaction that is rolled back)."""
    a = make_store(conn)
    c = conn[0]
    with c.transaction(force_rollback=True):
        c.execute("drop table public.conversation_events, public.conversations")
        client, _ = http(a, make_message("tool_use", [tool_use("t1", "log_session", RUN)]), say("Logged."))
        res = client.post("/chat", json={"message": "Ran 10 km", "auto_save": True})
        assert res.status_code == 200
        body = res.json()
        assert (body["reply"], body["saved"], body["stored"]) == ("Logged.", False, False)
        assert len(body["history"]) == 4
        assert len(a.sessions_since("2026-11-01")) == 1  # and the connection still works

        client, fake = http(a, say("Second"))
        body = client.post("/chat", json={"message": "Again", "conversation_id": body["conversation_id"],
                                          "history": body["history"], "stored": False}).json()
        assert body["saved"] is False and len(fake.requests[0]) == 5
        assert client.get("/conversations/latest").status_code == 503
        assert client.get("/conversations").status_code == 503
        assert client.delete("/conversations").status_code == 204

    # The tables are back: the next message stores the whole chat, once.
    client, _ = http(a, say("Third"))
    body = client.post("/chat", json={"message": "Third", "conversation_id": body["conversation_id"],
                                      "history": body["history"], "stored": False}).json()
    assert body["saved"] is True
    chat = client.get(f"/conversations/{body['conversation_id']}").json()
    assert chat["history"] == body["history"] and len(chat["history"]) == 8
    assert [i["kind"] for i in chat["items"]] == ["user", "agent"] * 3


def test_a_failed_save_keeps_the_session_the_turn_logged(conn, http, monkeypatch):
    """The save fails in the database, after the tool's own transaction."""
    a = make_store(conn)
    real = db.PostgresStore.append_events

    def broken(self, *args, **kwargs):
        with self._as_user() as c:
            c.execute("select 1 from public.no_such_table")
    monkeypatch.setattr(db.PostgresStore, "append_events", broken)
    client, _ = http(a, make_message("tool_use", [tool_use("t1", "log_session", RUN)]), say("Logged."))
    body = client.post("/chat", json={"message": "Ran 10 km", "auto_save": True}).json()
    assert body["saved"] is False and body["logged_sessions"][0]["distance_km"] == 10.0
    assert len(a.sessions_since("2026-11-01")) == 1
    monkeypatch.setattr(db.PostgresStore, "append_events", real)
    client, _ = http(a, say("Fine."))
    body = client.post("/chat", json={"message": "And now?", "history": body["history"],
                                      "conversation_id": body["conversation_id"], "stored": False}).json()
    assert body["saved"] is True
    assert len(a.load_conversation(body["conversation_id"])) == 6


def test_a_chat_deleted_during_the_turn_stays_deleted(conn, http):
    a = make_store(conn)
    cid = saved_chat(a, "Hello")
    client, fake = http(a, say("Hi"))
    answer = fake.create

    def delete_first(**kwargs):
        a.delete_conversation(cid)
        return answer(**kwargs)
    fake.create = delete_first
    body = client.post("/chat", json={"message": "Again", "conversation_id": cid}).json()
    assert (body["reply"], body["saved"], body["stored"]) == ("Hi", False, True)
    assert a.load_conversation(cid) is None
    res = client.post("/chat", json={"message": "Again", "conversation_id": cid, "history": body["history"],
                                     "stored": body["stored"]})
    assert res.status_code == 404 and a.load_conversation(cid) is None


def test_thinking_is_kept_in_the_log(conn, http):
    a = make_store(conn)
    client, _ = http(a, make_message("end_turn", [THINKING, {"type": "text", "text": "Hi"}]))
    body = client.post("/chat", json={"message": "Hello"}).json()
    assert a.load_conversation(body["conversation_id"])[1]["content"][0] == THINKING
