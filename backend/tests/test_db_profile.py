"""RLS and constraint tests for the training profile (#137).

Against a real Supabase Postgres with migration
20261119120000_create_training_profiles.sql applied. Skipped unless
TEST_DATABASE_URL is set, like test_db.py.
"""

import psycopg
import pytest

import clock
import training_profile as tp
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


def test_save_and_read_back_and_update_only_the_given_fields(conn):
    store = make_store(conn)
    assert store.get_profile() is None
    store.save_profile(tp.validate_changes({"sessions_per_week": 3, "preferred_days": ["tue", "sat"],
                                            "injuries": [{"body_part": "calf", "pain": 3}]}))
    store.save_profile({"onboarding": "done"})
    p = store.get_profile()
    assert p["sessions_per_week"] == 3 and p["preferred_days"] == ["tuesday", "saturday"]
    assert p["injuries"] == [{"body_part": "calf", "pain": 3, "note": None}] and p["onboarding"] == "done"


def test_users_only_see_and_change_their_own_profile(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.save_profile({"goals_note": "alice's"})
    assert bob.get_profile() is None
    bob.save_profile({"goals_note": "bob's"})  # bob's own row, not alice's
    assert alice.get_profile()["goals_note"] == "alice's"
    with bob._as_user() as c:
        assert c.execute("select count(*) as n from public.training_profiles").fetchone()["n"] == 1


def test_constraints(conn):
    store = make_store(conn)
    for bad in ({"sessions_per_week": 20}, {"preferred_days": ["someday"]}, {"onboarding": "maybe"},
                {"longest_run_km": 0}, {"session_max_min": 5}, {"equipment": "x" * 301}, {"limits_note": "x" * 301},
                {"years_training": ["running"]}):
        with pytest.raises(ValueError):
            store.save_profile(bad)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):  # user_id can't be changed
        with store._as_user() as c:
            c.execute("update public.training_profiles set user_id = gen_random_uuid()")


NEW = {"years_training": {"running": 4.0, "climbing": 1.5}, "equipment": "hangboard", "session_max_min": 45,
       "limits_note": "no training before 9"}


def test_the_newer_fields_are_stored_and_cleared(conn):
    store = make_store(conn)
    saved = store.save_profile(tp.validate_changes(NEW))
    assert {k: saved[k] for k in NEW} == NEW == {k: store.get_profile()[k] for k in NEW}
    store.save_profile(tp.validate_changes(dict.fromkeys(NEW)))
    assert {k: store.get_profile()[k] for k in NEW} == dict.fromkeys(NEW)
    with store._as_user() as c:  # a real null, not a json null
        assert c.execute("select years_training is null as empty from public.training_profiles").fetchone()["empty"]


def test_the_longest_run_keeps_its_day(conn):
    store = make_store(conn)
    assert store.save_profile({"equipment": "treadmill"})["longest_run_on"] is None
    today = store.save_profile({"longest_run_km": 18.0})["longest_run_on"]
    assert today == clock.today().isoformat()
    with store._as_user() as c:
        c.execute("update public.training_profiles set longest_run_on = '2026-03-01'")
    assert store.save_profile({"equipment": "hangboard"})["longest_run_on"] == "2026-03-01"
    assert store.save_profile({"longest_run_km": 18.0})["longest_run_on"] == today  # said again
    assert store.save_profile({"longest_run_km": None})["longest_run_on"] is None


def test_before_the_migration_the_rest_of_the_profile_works(conn):
    store = make_store(conn)
    with store.conn.transaction(force_rollback=True):
        for column in (*NEW, "longest_run_on"):
            store.conn.execute(f"alter table public.training_profiles drop column {column}")
        # The form sends every field, the new ones empty.
        saved = store.save_profile(tp.validate_changes({"sessions_per_week": 3, "longest_run_km": 12, **dict.fromkeys(NEW)}))
        assert saved["sessions_per_week"] == 3 and saved["equipment"] is None
        for key, value in NEW.items():
            with pytest.raises(RuntimeError, match="can't be saved yet"):
                store.save_profile({"sessions_per_week": 5, key: value})
        assert store.get_profile()["sessions_per_week"] == 3  # all or nothing
