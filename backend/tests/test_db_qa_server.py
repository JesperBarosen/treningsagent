"""The qa server (tests/qa_server.py): it refuses a remote database, and its
scripted coach goes through the real API. In a process of its own, because it
changes api.app and the store for as long as it runs."""

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import jwt
import pytest

import db
from tests import qa_server

BACKEND = Path(__file__).resolve().parent.parent
URL = os.environ.get("TEST_DATABASE_URL")


@pytest.mark.parametrize("url", ["postgresql://u:hunter2@db.example.com/postgres", ""])
def test_it_refuses_a_database_that_is_not_local(url):
    done = subprocess.run([sys.executable, "-m", "tests.qa_server"], cwd=BACKEND, stdin=subprocess.DEVNULL,
                          env={**os.environ, "DATABASE_URL": url}, capture_output=True, text=True, timeout=60)
    assert done.returncode == 2 and "refusing to run" in done.stderr
    assert "hunter2" not in done.stderr and "example.com" not in done.stderr


def token(n: str) -> str:
    return jwt.encode({"sub": f"00000000-0000-4000-8000-0000000e2e{n}", "aud": "authenticated",
                       "role": "authenticated", "email": f"qa-{n}@example.test", "exp": time.time() + 600},
                      qa_server.SECRET, algorithm="HS256")


def call(method: str, path: str, body=None, user: str = "f1"):
    req = urllib.request.Request(f"http://{qa_server.HOST}:{qa_server.PORT}{path}", method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": "application/json",
                                          "authorization": f"Bearer {token(user)}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            text = res.read()
            return res.status, json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


@pytest.fixture(scope="module")
def server():
    with db.connect(URL) as conn:
        had_library = conn.execute("select exists (select 1 from public.research_papers) as n").fetchone()["n"]
    proc = subprocess.Popen([sys.executable, "-m", "tests.qa_server"], cwd=BACKEND, stdin=subprocess.DEVNULL,
                            env={**os.environ, "DATABASE_URL": URL})
    try:
        for _ in range(150):
            assert proc.poll() is None, "the qa server stopped"
            try:
                call("GET", "/health")
                break
            except urllib.error.URLError:
                time.sleep(0.2)
        else:
            pytest.fail("the qa server did not start")
        yield
        call("POST", "/qa/reset")
    finally:
        proc.kill()
        proc.wait()
        if not had_library:  # the server loaded it; other database tests start without one
            with db.connect(URL) as conn:
                conn.execute("delete from public.research_papers")


@pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
def test_db_the_scripts_go_through_the_real_api(server):
    status, body = call("POST", "/chat", {"message": "Hello"})
    assert status == 200 and body["reply"] == "Reply 1: Hello" and body["saved"] is True
    chat = {"conversation_id": body["conversation_id"]}
    _, body = call("POST", "/chat", {"message": "Make a draft", **chat})
    assert body["drafts"][0]["distance_km"] == 10.0
    _, body = call("POST", "/chat", {"message": "What does research say?", **chat})
    assert body["citations"] and body["citations"][0]["evidence"]
    assert f"[[{body['citations'][0]['claim_id']}]]" in body["reply"]
    assert "declined" in call("POST", "/chat", {"message": "refuse", **chat})[1]["reply"]
    assert call("POST", "/chat", {"message": "error", **chat})[0] == 502
    assert len(call("GET", "/conversations/latest")[1]["items"]) == 6
    assert call("GET", "/conversations/latest", user="f2") == (200, None)
    assert call("GET", f"/conversations/{body['conversation_id']}", user="f2")[0] == 404


@pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
def test_db_a_saved_note_reaches_a_new_chat_and_a_deleted_one_does_not(server):
    _, body = call("POST", "/chat", {"message": "Please remember this"}, user="f3")
    [card] = body["note_proposals"]
    assert call("GET", "/notes", user="f3") == (200, [])
    status, note = call("POST", "/notes", {**card["note"], "source": "coach"}, user="f3")
    assert status == 201 and note["source"] == "coach" and note["old"] is False
    assert note["text"] in call("POST", "/chat", {"message": "recall"}, user="f3")[1]["reply"]
    # Another user sees nothing of it and can't touch it.
    assert call("POST", "/chat", {"message": "recall"}, user="f4")[1]["reply"] == "No notes."
    assert call("GET", "/notes", user="f4") == (200, [])
    for method, path, sent in (("PATCH", "", {"text": "x"}), ("POST", "/confirm", None), ("DELETE", "", None)):
        assert call(method, f"/notes/{note['id']}{path}", sent, user="f4")[0] == 404
    assert call("DELETE", f"/notes/{note['id']}", user="f3")[0] == 204
    assert call("POST", "/chat", {"message": "recall"}, user="f3")[1]["reply"] == "No notes."


@pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
def test_db_a_saved_profile_reaches_a_new_chat(server):
    call("POST", "/qa/reset")
    ask = lambda: call("POST", "/chat", {"message": "profile"}, user="f5")[1]["reply"]  # noqa: E731
    assert ask() == "No profile."
    assert call("PATCH", "/profile", {"session_max_min": 45, "equipment": "hangboard"}, user="f5")[0] == 200
    assert "at most 45 minutes for one session" in ask() and "hangboard" in ask()


@pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
def test_db_the_switch_breaks_and_repairs_saving(server):
    call("POST", "/qa/reset")
    call("POST", "/qa/storage", {"broken": "all"})
    _, one = call("POST", "/chat", {"message": "One"})
    assert (one["reply"], one["saved"]) == ("Reply 1: One", False)
    assert call("GET", "/conversations/latest")[0] == 503
    call("POST", "/qa/storage", {"broken": None})
    _, two = call("POST", "/chat", {"message": "Two", "history": one["history"], "stored": one["stored"],
                                    "conversation_id": one["conversation_id"]})
    assert (two["reply"], two["saved"]) == ("Reply 2: Two", True)
    assert len(call("GET", "/conversations/latest")[1]["items"]) == 4


@pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
def test_db_a_pasted_plan_is_read_and_not_saved(server):
    call("POST", "/qa/reset")
    status, read = call("POST", "/plans/read", {"text": "Week 1\nTue: easy 5 km\nSleep well"})
    assert status == 200 and read["start"]["date"] is None and read["unused"] == {"3": "missed"}
    assert read["weeks"][0]["sessions"][0]["km"] == 5
    now = call("GET", "/plans")[1]
    assert (now["current"], now["plans"], now["can_import"]) == (None, [], True)
    assert call("POST", "/plans/read", {"text": "Week 1\nTue: error 5 km"})[0] == 502
