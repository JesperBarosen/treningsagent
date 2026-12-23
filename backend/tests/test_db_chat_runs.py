"""The claim on a chat message (api._only_run) on real Postgres: who can reach
it, a missing table, and that no turn keeps a database connection while Claude
answers. Migration 20261223200000_chat_runs.sql.

Skipped unless TEST_DATABASE_URL is set. The pooler tests also need
TEST_POOLER_URL: Supabase's pooler in transaction mode, as in production, in
front of the same database, with a pool that is smaller than TURNS
(supabase/config.toml of a throwaway project: [db.pooler] enabled = true,
pool_mode = "transaction", default_pool_size = 2)."""

import os
import random
import subprocess
import sys
import threading
import time
import uuid

import psycopg
import pytest

import api
import db
from conftest import FakeClient
from test_db import URL, conn, make_store  # noqa: F401
from test_overlapping_runs import Request, SlowClient, log_run, say

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")
POOLER = os.environ.get("TEST_POOLER_URL")
pooler = pytest.mark.skipif(not POOLER, reason="TEST_POOLER_URL not set")
TURNS = 8


def rows(conn, user_id: str) -> list[dict]:
    return conn[0].execute("select * from public.chat_runs where user_id = %s", (user_id,)).fetchall()


def test_another_user_cannot_see_block_or_delete_a_claim(conn):
    a, b, mid = make_store(conn), make_store(conn), str(uuid.uuid4())
    run_a, run_b = str(uuid.uuid4()), str(uuid.uuid4())
    assert a.claim_message(mid, run_a, 60)
    assert b.claim_message(mid, run_b, 60)  # not blocked by A's claim on the same id
    with b._as_user() as c:
        assert [str(r["run_id"]) for r in c.execute("select run_id from public.chat_runs").fetchall()] == [run_b]
        assert c.execute("update public.chat_runs set expires_at = now()").rowcount == 1
        assert c.execute("delete from public.chat_runs").rowcount == 1
    b.release_message(mid, run_a)
    [row] = rows(conn, a.user_id)
    assert str(row["run_id"]) == run_a and not a.claim_message(mid, run_b, 60)


def test_a_claim_cannot_be_made_or_moved_to_another_user(conn):
    a, b, mid = make_store(conn), make_store(conn), str(uuid.uuid4())
    assert b.claim_message(mid, str(uuid.uuid4()), 60)
    for statement in ("insert into public.chat_runs (user_id, message_id, run_id, expires_at)"
                      " values (%s, gen_random_uuid(), gen_random_uuid(), now())",
                      "update public.chat_runs set user_id = %s"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege), b._as_user() as c:
            c.execute(statement, (a.user_id,))
    assert rows(conn, a.user_id) == []


def test_claims_go_with_the_user(conn):
    a = make_store(conn)
    assert a.claim_message(str(uuid.uuid4()), str(uuid.uuid4()), 60)
    db.delete_auth_user(conn[0], a.user_id)
    assert rows(conn, a.user_id) == []


def test_a_claim_never_waits_for_the_users_other_ended_claims(conn):
    """Two messages sent again at once, both first runs killed: when each claim
    waited to remove the other's row, Postgres stopped one, which ran unclaimed."""
    store, m1, m2 = make_store(conn), str(uuid.uuid4()), str(uuid.uuid4())
    for mid in (m1, m2):
        assert store.claim_message(mid, str(uuid.uuid4()), 60)
    conn[0].execute("update public.chat_runs set expires_at = now() - interval '1 s' where user_id = %s", (store.user_id,))
    with db.connect(URL) as other, db.connect(URL) as mine:
        mine.execute("set lock_timeout = '2s'")  # fail, do not hang
        with other.transaction():
            other.execute("select 1 from public.chat_runs where message_id = %s for update", (m2,))
            assert db.PostgresStore(mine, store.user_id).claim_message(m1, str(uuid.uuid4()), 60)
        assert {str(r["message_id"]) for r in rows(conn, store.user_id)} == {m1, m2}
        assert store.claim_message(str(uuid.uuid4()), str(uuid.uuid4()), 60)  # m2 is free now, so it goes
        assert m2 not in {str(r["message_id"]) for r in rows(conn, store.user_id)}


def test_claims_at_the_same_moment_never_fail(conn):
    """Random takeovers from several connections: no deadlock, and one winner for each message."""
    user_id, workers, rounds = make_store(conn).user_id, 6, 40
    pick, start, won, errors = random.Random(1), threading.Barrier(workers), [], []
    plan = [[pick.randrange(4) for _ in range(workers)] for _ in range(rounds)]
    mids = [str(uuid.uuid4()) for _ in range(4)]

    def reset():
        conn[0].execute("delete from public.chat_runs where user_id = %s", (user_id,))
        for mid in pick.sample(mids, 4):
            conn[0].execute("insert into public.chat_runs (user_id, message_id, run_id, expires_at)"
                            " values (%s, %s, gen_random_uuid(), now() - interval '1 s')", (user_id, mid))

    def work(i: int):
        with db.connect(URL) as c:
            store = db.PostgresStore(c, user_id)
            for n in range(rounds):
                if start.wait(20) == 0:
                    reset()
                start.wait(20)
                try:
                    if store.claim_message(mids[plan[n][i]], str(uuid.uuid4()), 60):
                        won.append((n, plan[n][i]))
                except psycopg.Error as e:
                    errors.append(type(e).__name__)
                start.wait(20)

    threads = [threading.Thread(target=work, args=(i,), daemon=True) for i in range(workers)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(100)
    assert errors == []
    assert sorted(won) == sorted({(n, m) for n in range(rounds) for m in plan[n]})


def test_before_the_migration_the_chat_goes_on(conn):
    a = make_store(conn)
    conn[0].execute("alter table public.chat_runs rename to chat_runs_hidden")
    try:
        body = Request(a, str(uuid.uuid4()), FakeClient(log_run(), say("Logged."))).answer()
    finally:
        conn[0].execute("alter table public.chat_runs_hidden rename to chat_runs")
    assert body.reply == "Logged." and body.saved and len(body.logged_sessions) == 1


# --- Through the transaction pooler ------------------------------------------------------------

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


@pooler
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


@pooler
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


@pooler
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
