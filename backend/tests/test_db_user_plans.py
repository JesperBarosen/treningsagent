"""Own plans in the database (session 10): 20261227090000_user_plans.sql, replacing a plan and getting it back in one
transaction, and the app before that migration has run. Skipped unless TEST_DATABASE_URL is set, like test_db.py."""

import uuid
from datetime import date, datetime, timedelta, timezone

import psycopg
import pytest

import limits
import plans
from test_db import ROW, URL, conn, make_store  # noqa: F401
from test_user_plans import START, TODAY, body, day, run, three

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

CALL = {"model": "claude-haiku-5-5", "input_tokens": 1000, "output_tokens": 100, "latency_ms": 10}


@pytest.mark.parametrize("weeks", [1, 3, 16, 24])
def test_own_plans_are_saved_and_read(conn, weeks):
    store = make_store(conn)
    note = "n" * 60  # the longest note in every week still fits
    meta = [{"index": w + 1, "kind": "build", "note": note} for w in range(weeks)]
    plan = plans.create_plan(store, body(weeks, three(1) + [run(7 * w + 3) for w in range(weeks)], week_meta=meta), today=TODAY)
    read = plans.get_plan(store, plan["id"], TODAY)
    assert read["weeks"] == weeks and [w["note"] for w in read["week_meta"]] == [note] * weeks and read["source"] == "user"
    assert [s["slot"] for s in read["sessions"] if s["date"] == day(1)] == [0, 1, 2]
    assert len(read["sessions"]) == weeks + 3


def test_168_sessions_fit(conn):
    store = make_store(conn)
    plan = plans.create_plan(store, body(24, [run(n) for n in range(168)]), today=TODAY)
    assert len(plan["sessions"]) == 168


def test_a_text_of_3000_norwegian_letters_fits(conn):
    """Two bytes a letter, and the database counts bytes (8192 for a target). One more letter is refused before it gets there."""
    store, words = make_store(conn), "æøå" * 1000
    full = {"distance_km": 10.25, "duration_min": 60, "effort": 5, "session_type": "intervals", "workout": words}
    plan = plans.create_plan(store, body(1, [run(1, target=full)]), today=TODAY)
    assert plans.get_plan(store, plan["id"], TODAY)["sessions"][0]["target"] == full
    with pytest.raises(ValueError, match="at most 3000"):
        plans.edit_planned(store, plan["sessions"][0]["id"], {"target": {**full, "workout": words + "å"}})


def test_the_database_refuses_what_the_backend_refuses(conn):
    store = make_store(conn)
    row = {"name": "x", "start_date": START.isoformat(), "week_meta": [], "source": "user"}
    for bad in ({"weeks": 25}, {"weeks": 0}, {"weeks": 13, "source": "coach"}, {"weeks": 3, "source": "coach"}):
        with pytest.raises(psycopg.errors.CheckViolation), store._as_user() as c:
            store._insert(c, "training_plans", {**row, **bad})
    plan = plans.create_plan(store, body(3, three(1)), today=TODAY)
    fourth = {**run(1), "plan_id": plan["id"], "slot": 3}
    with pytest.raises(psycopg.errors.CheckViolation), store._as_user() as c:
        store._insert(c, "planned_sessions", fourth)
    # The source is fixed when the plan is saved, so a coach's plan can't become longer that way.
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store._as_user() as c:
        c.execute("update public.training_plans set source = 'coach' where id = %s", (plan["id"],))


def state(store) -> list[tuple]:
    return sorted((p["name"], p["status"], len(store.planned_sessions(plan_id=p["id"]))) for p in store.plans())


def test_replacing_is_both_or_neither(conn, monkeypatch):
    store = make_store(conn)
    old = plans.create_plan(store, body(6, three(1), name="Winter base"), today=TODAY)
    for wrong in ({}, {"replaces": old["id"] + 1000}):
        with pytest.raises(RuntimeError):
            plans.create_plan(store, {**body(), **wrong}, today=TODAY)
    insert, calls = store._insert, []

    def fails_in_the_middle(c, table, row):
        calls.append(table)
        return insert(c, table, {**row, "title": ""} if len(calls) == 4 else row)
    monkeypatch.setattr(store, "_insert", fails_in_the_middle)
    with pytest.raises(ValueError):
        plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    monkeypatch.undo()
    assert len(calls) == 4 and state(store) == [("Winter base", "active", 3)]
    plans.create_plan(store, {**body(16, three(1)), "replaces": old["id"]}, today=TODAY)
    assert state(store) == [("Spring half", "active", 3), ("Winter base", "left", 3)]


def test_a_plan_that_ended_in_between_is_not_replaced(conn):
    """Two taps on Accept: the second finds the old plan ended, inside the transaction."""
    store = make_store(conn)
    old = plans.create_plan(store, body(6, name="Winter base"), today=TODAY)
    ends = {"id": old["id"], "status": "left", "ended_on": TODAY.isoformat()}
    row = {"name": "New", "start_date": START.isoformat(), "weeks": 16, "week_meta": [], "source": "user"}
    store.insert_plan(row, [], ends)
    with pytest.raises(RuntimeError):
        store.insert_plan(row, [], ends)
    assert [p[:2] for p in state(store)] == [("New", "active"), ("Winter base", "left")]


def test_the_old_plan_comes_back_with_its_links(conn, monkeypatch):
    store = make_store(conn)
    old = plans.create_plan(store, body(6, name="Winter base"), today=TODAY)
    done = store.insert_session({**ROW, "date": day(1)})
    plans.link_planned(store, old["sessions"][0]["id"], done)
    new = plans.create_plan(store, {**body(), "replaces": old["id"]}, today=TODAY)
    update = store._update

    def fails_at_the_end(c, table, columns, row_id, changes):
        return update(c, table, columns, row_id, {**changes, "name": ""} if row_id == old["id"] else changes)
    monkeypatch.setattr(store, "_update", fails_at_the_end)
    with pytest.raises(ValueError):
        plans.restore_plan(store, old["id"], today=TODAY)
    monkeypatch.undo()
    assert plans.current_plan(store)["id"] == new["id"]
    back = plans.restore_plan(store, old["id"], today=TODAY)
    assert back["status"] == "active" and back["ended_on"] is None and back["sessions"][0]["session_id"] == done
    assert [p[:2] for p in state(store)] == [("Spring half", "left"), ("Winter base", "active")]


def test_another_users_plan_is_never_replaced_or_brought_back(conn):
    alice, bob = make_store(conn), make_store(conn)
    hers = plans.create_plan(alice, body(6, name="Hers"), today=TODAY)
    ends = {"id": hers["id"], "status": "left", "ended_on": TODAY.isoformat()}
    row = {"name": "His", "start_date": START.isoformat(), "weeks": 6, "week_meta": [], "source": "user"}
    with pytest.raises(RuntimeError):
        bob.insert_plan(row, [], ends)
    with pytest.raises(RuntimeError):
        bob.restore_plan(hers["id"], None)
    with pytest.raises(LookupError):
        plans.restore_plan(bob, hers["id"], today=TODAY)
    assert bob.plans() == [] and alice.plans()[0]["status"] == "active"


# --- Before the migration has run --------------------------------------------------------------------------

BEFORE = """
alter table public.training_plans drop constraint training_plans_weeks_check, drop constraint training_plans_week_meta_check;
alter table public.training_plans add constraint training_plans_weeks_check check (weeks between 4 and 12) not valid,
    add constraint training_plans_week_meta_check check (jsonb_typeof(week_meta) = 'array' and jsonb_array_length(week_meta) <= 12
        and pg_column_size(week_meta) <= 4096) not valid;
alter table public.planned_sessions drop constraint planned_sessions_slot_check;
alter table public.planned_sessions add constraint planned_sessions_slot_check check (slot between 0 and 1) not valid;
alter table public.model_calls drop column purpose;
"""


def test_before_the_migration_the_app_works_and_a_large_plan_gets_a_clear_message(conn):
    store = make_store(conn)
    since = datetime.now(timezone.utc) - timedelta(hours=1)
    with store.conn.transaction(force_rollback=True):
        store.conn.execute(BEFORE)
        for large in (body(16), body(3), body(6, three(1))):
            with pytest.raises(ValueError, match="needs an update of the app's database first"):
                plans.create_plan(store, large, today=TODAY)
        plan = plans.create_plan(store, body(12, [run(1), run(81), {**run(1), "title": "Second"}]), today=TODAY)
        with pytest.raises(ValueError, match="needs an update of the app's database first"):
            plans.add_planned(store, {**run(1), "plan_id": plan["id"]})
        with pytest.raises(ValueError, match="needs an update of the app's database first"):
            out = plans.propose_plan_change(store, today=TODAY, changes=[{"type": "shift", "days": 7}], reason="x")
            plans.apply_plan_change(store, plan["id"], out["accept"]["version"], out["accept"]["changes"], {}, today=TODAY)
        store.log_model_call({**CALL, "conversation_id": str(uuid.uuid4()), "purpose": limits.PLAN_READING, "citation_errors": ["x"]})
        assert store.tokens_since(since) == 1100  # it can't tell them apart, so all count


def test_the_purpose_of_a_call(conn):
    store, other = make_store(conn), make_store(conn)
    since = datetime.now(timezone.utc) - timedelta(hours=1)
    chat = str(uuid.uuid4())
    before = sum(r["day"]["input_tokens"] for r in store.global_usage(since, since))
    store.log_model_call({**CALL, "conversation_id": chat})
    store.log_model_call({**CALL, "conversation_id": chat, "purpose": limits.PLAN_READING})
    assert store.tokens_since(since) == 1100 and other.tokens_since(since) == 0
    assert sum(r["day"]["input_tokens"] for r in store.global_usage(since, since)) == before + 2000
    with store._as_user() as c:
        assert [r["purpose"] for r in c.execute("select purpose from public.model_calls order by id").fetchall()] == [
            None, limits.PLAN_READING]
    with pytest.raises(psycopg.errors.CheckViolation):
        store.log_model_call({**CALL, "conversation_id": chat, "purpose": "x" * 41})
