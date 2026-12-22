"""RLS and constraint tests for rule proposals.

Against a real Supabase Postgres with migration
20261221100000_rule_proposals.sql applied (and the earlier ones). Skipped
unless TEST_DATABASE_URL is set, like test_db.py.
"""

from datetime import datetime, timezone

import psycopg
import pytest
from test_db import URL, conn, make_store  # noqa: F401

import rule_proposals

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

ROW = {"rule": "taper_factor", "value": 0.5, "pmid": "38000001", "cite": "Lee 2024",
       "title": "Tapering in endurance athletes", "journal": "Sports Med", "year": 2024, "grade": "review",
       "quote": "Performance improved most with a 41-60% cut", "reason": "A pooled review."}


def test_users_only_see_and_decide_their_own_proposals(conn):  # noqa: F811
    alice, bob = make_store(conn), make_store(conn)
    made = alice.insert_rule_proposal(ROW)
    assert made["status"] == "pending" and bob.rule_proposals() == []
    with pytest.raises(ValueError, match="decided meanwhile"):  # RLS: bob's update finds no row
        bob.decide_rule_proposal(made["id"], "approved", datetime.now(timezone.utc), [], "pending")
    assert alice.rule_proposals()[0]["status"] == "pending"
    assert rule_proposals.decide(alice, made["id"], "approve")["status"] == "approved"
    assert rule_proposals.effective_rules(alice)["taper_factor"]["value"] == 0.5
    assert rule_proposals.effective_rules(bob)["taper_factor"]["value"] == 0.6


def test_a_new_row_is_always_pending_and_its_proposal_cant_change(conn):  # noqa: F811
    store = make_store(conn)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        store.insert_rule_proposal({**ROW, "status": "approved"})
    made = store.insert_rule_proposal(ROW)
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store._as_user() as c:
        c.execute("update public.rule_proposals set value = 0.9 where id = %s", (made["id"],))
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store._as_user() as c:
        c.execute("delete from public.rule_proposals where id = %s", (made["id"],))


def test_value_text_is_stored_once_and_old_rows_have_none(conn):  # noqa: F811
    store = make_store(conn)
    old = store.insert_rule_proposal(ROW)
    new = store.insert_rule_proposal({**ROW, "value": 0.59, "value_text": "41-60%"})
    assert old["value_text"] is None and new["value_text"] == "41-60%"
    quote = ROW["quote"]
    marks = {r["id"]: r["quote_match"] for r in rule_proposals.list_for_user(store)["pending"]}
    assert marks[old["id"]] is None  # 50 is not in the quote, as before
    assert quote[marks[new["id"]]["start"]:marks[new["id"]]["end"]] == "41-60%"
    with pytest.raises(psycopg.errors.InsufficientPrivilege), store._as_user() as c:
        c.execute("update public.rule_proposals set value_text = '60%%' where id = %s", (new["id"],))
    for wrong in ("70%", "", "x" * 61):  # not in the quote, empty, too long
        with pytest.raises(ValueError, match="value_text"):
            store.insert_rule_proposal({**ROW, "value_text": wrong})


def test_before_the_value_text_migration_everything_else_works(conn):  # noqa: F811
    store = make_store(conn)
    with store.conn.transaction(force_rollback=True):
        store.conn.execute("alter table public.rule_proposals drop column value_text")
        made = store.insert_rule_proposal(ROW)
        with pytest.raises(ValueError, match="again without value_text"):
            store.insert_rule_proposal({**ROW, "value_text": "41-60%"})
        assert made["value_text"] is None and [r["id"] for r in store.rule_proposals()] == [made["id"]]
        assert rule_proposals.decide(store, made["id"], "approve")["status"] == "approved"
        assert rule_proposals.effective_rules(store)["taper_factor"]["value"] == 0.5


def test_one_approved_source_per_rule(conn):  # noqa: F811
    store = make_store(conn)
    first, second = store.insert_rule_proposal(ROW), store.insert_rule_proposal({**ROW, "value": 0.55})
    rule_proposals.decide(store, first["id"], "approve")
    rule_proposals.decide(store, second["id"], "approve")
    assert {r["id"]: r["status"] for r in store.rule_proposals()} == {first["id"]: "replaced",
                                                                      second["id"]: "approved"}
    with pytest.raises(psycopg.errors.UniqueViolation), store._as_user() as c:
        c.execute("update public.rule_proposals set status = 'approved' where id = %s", (first["id"],))


def test_a_decision_applies_only_from_the_status_it_read(conn):  # noqa: F811
    """Two requests at the same moment (P11): the second finds the status
    changed, or the unique index taken, and gets a ValueError (a 409), never
    a database error; nothing it did is kept."""
    store = make_store(conn)
    now = datetime.now(timezone.utc)
    first, second = store.insert_rule_proposal(ROW), store.insert_rule_proposal({**ROW, "value": 0.55})
    store.decide_rule_proposal(first["id"], "approved", now, [], "pending")
    with pytest.raises(ValueError, match="decided meanwhile"):  # a reject read it as pending
        store.decide_rule_proposal(first["id"], "rejected", now, [], "pending")
    with pytest.raises(ValueError, match="same moment"):  # approved without seeing the first
        store.decide_rule_proposal(second["id"], "approved", now, [], "pending")
    assert {r["id"]: r["status"] for r in store.rule_proposals()} == {first["id"]: "approved",
                                                                      second["id"]: "pending"}
