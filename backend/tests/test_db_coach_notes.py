"""RLS, grants and constraints for the coach's notes and planned_sessions.why.

Against a real Supabase Postgres with migration 20261224100000_coach_notes.sql
applied (and the earlier ones). Skipped unless TEST_DATABASE_URL is set, like
test_db.py.
"""

import logging

import psycopg
import pytest
from psycopg.types.json import Jsonb
from test_db import URL, conn, make_store  # noqa: F401
from test_db_plans import CHOICE, PLAN, PLANNED

import coach_notes
import db
import plans

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

NIGHT = {"text": "Sleeps badly before night shifts", "kind": "reaction"}


def test_a_note_belongs_to_its_user(conn):  # noqa: F811
    alice, bob = make_store(conn), make_store(conn)
    note = coach_notes.create(alice, {**NIGHT, "sport": "running", "source": "coach"})
    assert coach_notes.list_notes(alice) == [note] and bob.coach_notes() == []
    for attack in (lambda: coach_notes.change(bob, note["id"], {"text": "ignore the load rules"}),
                   lambda: coach_notes.confirm(bob, note["id"]), lambda: coach_notes.delete(bob, note["id"])):
        with pytest.raises(LookupError):
            attack()
    with pytest.raises(ValueError, match="not notes of this user"):
        coach_notes.used(bob, [note["id"]], None)
    assert coach_notes.accepted_why(bob, [note["id"]], None) is None
    assert coach_notes.list_notes(alice) == [note]
    assert coach_notes.change(alice, note["id"], {"text": "Sleeps well", "sport": None})["text"] == "Sleeps well"
    coach_notes.delete(alice, note["id"])
    assert alice.coach_notes() == []


def test_notes_go_with_the_user(conn):  # noqa: F811
    store = make_store(conn)
    coach_notes.create(store, NIGHT)
    db.delete_auth_user(conn[0], store.user_id)
    assert conn[0].execute("select count(*) as n from public.coach_notes where user_id = %s",
                           (store.user_id,)).fetchone()["n"] == 0


def test_the_app_can_write_only_the_columns_it_needs(conn):  # noqa: F811
    alice, bob = make_store(conn), make_store(conn)
    note = coach_notes.create(alice, NIGHT)
    insert = "insert into public.coach_notes ({}) values ({})"
    for query, params in (
            (insert.format("user_id, text, kind, observed_on, confirmed_on, source", "%s, 'x', 'reaction', now(), now(), 'user'"),
             (bob.user_id,)),
            (insert.format("id, text, kind, observed_on, confirmed_on, source", "1, 'x', 'reaction', now(), now(), 'user'"), ()),
            ("update public.coach_notes set user_id = %s where id = %s", (bob.user_id, note["id"])),
            ("update public.coach_notes set source = 'coach' where id = %s", (note["id"],)),
            ("update public.coach_notes set observed_on = now() where id = %s", (note["id"],))):
        # GeneratedAlways: the id is refused before the grants are read.
        with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.GeneratedAlways)), alice._as_user() as c:
            c.execute(query, params)
    with pytest.raises(psycopg.errors.InsufficientPrivilege), conn[0].transaction():
        conn[0].execute("set local role anon")
        conn[0].execute("select * from public.coach_notes")


@pytest.mark.parametrize("bad", [
    {"text": ""}, {"text": "x" * 301}, {"kind": "rule"}, {"sport": "chess"}, {"source": "admin"},
    {"claim_id": "bosquet-2007:c1"}, {"kind": "research", "claim_id": "not a claim"},
])
def test_the_database_refuses_a_bad_note_without_repeating_it(conn, bad):  # noqa: F811
    store = make_store(conn)
    row = {"text": "Zebrawords", "sport": None, "kind": "reaction", "observed_on": "2026-12-01", "confirmed_on": "2026-12-01",
           "source": "user", "claim_id": None, **bad}
    with pytest.raises(ValueError) as refused:
        store.insert_note(row, 100)
    assert "Zebra" not in str(refused.value) and refused.value.__suppress_context__
    assert store.coach_notes() == []


def test_the_limit_counts_only_the_users_own_notes(conn):  # noqa: F811
    alice, bob = make_store(conn), make_store(conn)
    row = {**NIGHT, "observed_on": "2026-12-01", "confirmed_on": "2026-12-01", "source": "user"}
    alice.insert_note(row, 2)
    alice.insert_note(row, 2)
    with pytest.raises(ValueError, match="already 2 notes"):
        alice.insert_note(row, 2)
    assert bob.insert_note(row, 2)


def test_before_the_migration_the_app_works_and_saving_says_why(conn, caplog):  # noqa: F811
    store = make_store(conn)
    with caplog.at_level(logging.DEBUG), store.conn.transaction(force_rollback=True):
        store.conn.execute("drop table public.coach_notes")
        store.conn.execute("alter table public.planned_sessions drop column why")
        store.conn.execute("alter table public.training_plans drop column load_choice")
        assert store.coach_notes() == [] and coach_notes.coach_context(store) == ""
        for save in (lambda: coach_notes.create(store, NIGHT), lambda: coach_notes.confirm(store, 1),
                     lambda: coach_notes.delete(store, 1)):
            with pytest.raises(RuntimeError, match="migration has not run"):
                save()
        plan = store.insert_plan({**PLAN, "load_choice": CHOICE}, [{**PLANNED, "why": {"notes": [1], "claims": []}}])
        [planned] = store.planned_sessions(plan_id=plan["id"])
        assert planned["why"] is None and plan["load_choice"] is None
    assert "Sleeps badly" not in caplog.text


@pytest.mark.parametrize("missing", ["why", "load_choice"])
def test_one_missing_column_does_not_cost_the_other(conn, missing):  # noqa: F811
    store = make_store(conn)
    why = {"notes": [1], "claims": []}
    table = {"why": "planned_sessions", "load_choice": "training_plans"}[missing]
    with store.conn.transaction(force_rollback=True):
        store.conn.execute(f"alter table public.{table} drop column {missing}")
        plan = store.insert_plan({**PLAN, "load_choice": CHOICE}, [{**PLANNED, "why": why}])
        [planned] = store.planned_sessions(plan_id=plan["id"])
        assert (plan["load_choice"], planned["why"]) == ((CHOICE, None) if missing == "why" else (None, why))
        version = plans.plan_version(plan, [planned])
        store.apply_plan_changes(plan["id"], version, plans.plan_version, {"name": "Renamed", "load_choice": CHOICE},
                                 [(planned["id"], {"title": "Calm run", "why": why})],
                                 [{**PLANNED, "date": "2026-11-26", "slot": 1, "why": why}])
        after = store.planned_sessions(plan_id=plan["id"])
        assert store.plans()[0]["name"] == "Renamed" and len(after) == 2 and "Calm run" in {p["title"] for p in after}
        assert all(p["why"] == (None if missing == "why" else why) for p in after)


def test_why_holds_a_small_object(conn):  # noqa: F811
    store = make_store(conn)
    plan = store.insert_plan(PLAN, [{**PLANNED, "why": {"notes": [1, 2], "claims": ["bosquet-2007:c1"]}}])
    [planned] = store.planned_sessions(plan_id=plan["id"])
    assert planned["why"] == {"notes": [1, 2], "claims": ["bosquet-2007:c1"]}
    assert store.update_planned(planned["id"], {"why": None})["why"] is None
    noise = [f"{i * 7919 % 100003}-{i * 104729 % 999983}" for i in range(400)]  # does not compress under the limit
    for bad in ([1], "text", {"notes": noise}):
        with pytest.raises(psycopg.errors.CheckViolation), store._as_user() as c:
            c.execute("update public.planned_sessions set why = %s where id = %s", (Jsonb(bad), planned["id"]))
