"""The claim on a chat message (api._only_run) through Supabase's pooler: no turn
keeps a database connection while Claude answers.

Skipped unless TEST_DATABASE_URL and TEST_POOLER_URL are set. TEST_POOLER_URL is
Supabase's pooler in transaction mode, as in production, in front of the same
database, with a pool that is smaller than TURNS (supabase/config.toml of a
throwaway project: [db.pooler] enabled = true, pool_mode = "transaction",
default_pool_size = 2). CI has no pooler, so the name does not start with
test_db: the database job allows no skipped test in those files."""

import os
import subprocess
import sys
import time
import uuid

import pytest

import api
import db
from conftest import FakeClient
from test_db import URL, conn, make_store  # noqa: F401
from test_overlapping_runs import Request, SlowClient, log_run, say

POOLER = os.environ.get("TEST_POOLER_URL")
pytestmark = pytest.mark.skipif(not (URL and POOLER), reason="TEST_DATABASE_URL or TEST_POOLER_URL not set")
TURNS = 8


@pytest.fixture
def pooled(conn):
    """pooled(user id) -> a store as a request gets one in production."""
    made = []

    def make(user_id: str):
        made.append(db.connect(POOLER))
        return db.PostgresStore(made[-1], user_id)
    yield make
    for c in made:
        c.close()


def held(conn, base: set[int]) -> list[dict]:
    """The server connections that work or have an open transaction, but not `base` and this one."""
    return [r for r in conn[0].execute(
        "select pid, state, xact_start is not null as in_transaction, left(query, 60) as query from pg_stat_activity"
        " where backend_type = 'client backend' and datname = current_database() and pid <> pg_backend_pid()"
        " and (state <> 'idle' or xact_start is not null)").fetchall() if r["pid"] not in base]


def test_slow_turns_keep_no_database_connection(conn, pooled):
    users = [make_store(conn).user_id for _ in range(TURNS)]
    base = {r["pid"] for r in held(conn, set())}
    clients = [SlowClient(log_run(), say("Logged.")) for _ in users]
    begun = time.perf_counter()
    turns = [Request(pooled(u), str(uuid.uuid4()), c) for u, c in zip(users, clients)]
    waiting = sum(c.saved.wait(max(begun + 20 - time.perf_counter(), 0)) for c in clients)
    kept = []
    for _ in range(20):  # for two seconds
        time.sleep(0.1)
        kept += held(conn, base)
    print(f"{waiting} of {TURNS} turns reached the slow model call; server connections kept in 20 looks: {len(kept)}")
    for c in clients:
        c.go.set()
    for t in turns:
        t.join(max(begun + 40 - time.perf_counter(), 0))
    done = [t for t in turns if t.result and t.result.reply == "Logged." and t.result.saved]
    print(f"{len(done)} of {TURNS} turns finished and were stored, after {time.perf_counter() - begun:.1f} s")
    assert (waiting, kept, len(done)) == (TURNS, [], TURNS)


def test_the_claim_of_a_killed_process_ends_by_itself(conn, pooled):
    user_id, mid = make_store(conn).user_id, str(uuid.uuid4())
    code = ("import sys, time, uuid, db; s = db.PostgresStore(db.connect(sys.argv[1]), sys.argv[2]);"
            " print(s.claim_message(sys.argv[3], str(uuid.uuid4()), 3), flush=True); time.sleep(60)")
    begun = time.perf_counter()
    process = subprocess.Popen([sys.executable, "-c", code, POOLER, user_id, mid], stdout=subprocess.PIPE, text=True,
                               cwd=os.path.dirname(db.__file__))
    try:
        assert process.stdout.readline().strip() == "True"
    finally:
        process.kill()
        process.wait()
    claimed = time.perf_counter()
    store = pooled(user_id)
    assert not store.claim_message(mid, str(uuid.uuid4()), 60)
    while not store.claim_message(mid, str(uuid.uuid4()), 60):
        assert time.perf_counter() - claimed < 10
        time.sleep(0.05)
    assert time.perf_counter() - begun >= 3


def test_a_resend_through_the_pooler_gets_the_first_answer(conn, pooled, monkeypatch):
    monkeypatch.setattr(api, "ANSWER_POLL_S", 0.05)
    user_id, mid = make_store(conn).user_id, str(uuid.uuid4())
    slow, client = SlowClient(log_run(), say("From the first.")), FakeClient(log_run(), say("From the second."))
    first = Request(pooled(user_id), mid, slow)
    assert slow.saved.wait(20)
    second = Request(pooled(user_id), mid, client)
    time.sleep(0.4)
    slow.go.set()
    assert first.answer().reply == second.answer().reply == "From the first." and client.calls == []
    assert len(pooled(user_id).sessions_since("2026-01-01")) == 1
