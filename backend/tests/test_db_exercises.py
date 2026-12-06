"""RLS and constraint tests for the exercise library.

Against a real Supabase Postgres with migration
20261205120000_create_exercises.sql applied (and the earlier ones). Skipped
unless TEST_DATABASE_URL is set, like test_db.py.
"""

import pytest

import exercises
import tools
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


def test_users_only_see_and_change_their_own_exercises(conn):
    alice, bob = make_store(conn), make_store(conn)
    made = alice.insert_exercise("Squat")
    assert bob.exercises() == []
    assert bob.update_exercise(made["id"], {"name": "Mine now"}) is None
    assert [e["name"] for e in alice.exercises()] == ["Squat"]


def test_names_are_unique_among_live_exercises_ignoring_case(conn):
    store = make_store(conn)
    first = store.insert_exercise("Bench press")
    with pytest.raises(ValueError, match="already have an exercise"):
        store.insert_exercise("BENCH PRESS")
    assert store.update_exercise(first["id"], {"archived": True})["archived_at"]
    assert store.insert_exercise("Bench press")["id"] != first["id"]
    # Two users can each have a Squat.
    make_store(conn).insert_exercise("Bench press")


def test_a_form_links_library_exercises(conn):
    store = make_store(conn)
    [strength] = tools.add_starters(store, ["Strength"])
    assert all(o["value"].startswith("ex_") for o in strength["fields"][0]["options"])
    squat = next(e for e in exercises.list_library(store) if e["name"] == "Squat")
    assert squat["template_ids"] == [strength["id"]]
