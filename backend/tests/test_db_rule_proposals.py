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
