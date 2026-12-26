"""Integration tests against a real Supabase Postgres with the migrations applied.

Skipped unless TEST_DATABASE_URL is set, so the default test run stays offline.
Rows are written under random user ids and deleted afterwards.
"""

import os
import uuid

import psycopg
import pytest

import db
import gyms

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


@pytest.fixture
def conn():
    conn = db.connect(URL)
    user_ids = []
    yield conn, user_ids
    # Clean up as the connection's own role, which RLS doesn't restrict.
    # Deleting the users cascades to all their rows.
    for user_id in user_ids:
        db.delete_auth_user(conn, user_id)
    conn.close()


def make_store(conn_and_ids):
    conn, user_ids = conn_and_ids
    user_ids.append(str(uuid.uuid4()))
    db.ensure_auth_user(conn, user_ids[-1])
    return db.PostgresStore(conn, user_ids[-1])


ROW = {"sport": "running", "date": "2026-11-10", "duration_min": 30, "effort": 5,
       "notes": None, "distance_km": 6.0}


def test_insert_and_read_back(conn):
    store = make_store(conn)
    session_id = store.insert_session(ROW)
    [row] = store.sessions_since("2026-11-01")
    assert row["id"] == session_id
    assert row["date"] == "2026-11-10" and row["distance_km"] == 6.0


def test_first_session_date(conn):
    store = make_store(conn)
    assert store.first_session_date() is None
    store.insert_session(ROW)
    store.insert_session({**ROW, "date": "2026-09-01"})
    assert store.first_session_date() == "2026-09-01"
    assert make_store(conn).first_session_date() is None  # another user's rows are hidden
    # One sport only (#46): ROW is a run.
    assert store.first_session_date(ROW["sport"]) == "2026-09-01"
    other = "climbing" if ROW["sport"] == "running" else "running"
    assert store.first_session_date(other) is None


def test_chat_requests_are_limited_per_user(conn):
    """#129: None means recorded; a refusal returns the oldest request in the window."""
    from datetime import datetime, timedelta, timezone
    hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    alice, bob = make_store(conn), make_store(conn)
    assert alice.claim_chat_request(2, hour_ago) is None and alice.claim_chat_request(2, hour_ago) is None
    assert alice.claim_chat_request(2, hour_ago) is not None
    assert bob.claim_chat_request(2, hour_ago) is None  # alice's requests don't count for bob
    # A window that starts after them has room again.
    assert alice.claim_chat_request(2, datetime.now(timezone.utc) + timedelta(seconds=1)) is None


def test_usage_counts_for_the_limits(conn):
    """tokens_since is per user; global_usage sums every user's calls by model."""
    from datetime import datetime, timedelta, timezone
    alice, bob = make_store(conn), make_store(conn)
    call = {"conversation_id": "00000000-0000-0000-0000-0000000000aa", "model": "claude-haiku-5-5",
            "input_tokens": 1000, "output_tokens": 200, "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0, "latency_ms": 5, "stop_reason": "end_turn"}
    alice.log_model_call(call)
    bob.log_model_call(call)
    since = datetime.now(timezone.utc) - timedelta(minutes=5)
    assert alice.tokens_since(since) == 1200
    [row] = [r for r in alice.global_usage(since, since) if r["model"] == "claude-haiku-5-5"]
    assert row["month"]["input_tokens"] >= 2000 and row["day"]["output_tokens"] >= 400


def test_beta_invites_are_backend_only(conn):
    store = make_store(conn)
    assert store.is_invited("nobody-listed@example.invalid") is False
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with store._as_user() as c:  # the app's users can't read the list
            c.execute("select * from public.beta_invites").fetchall()


def test_rows_need_a_real_auth_user(conn):
    ghost = db.PostgresStore(conn[0], str(uuid.uuid4()))  # not in auth.users
    with pytest.raises(ValueError):
        ghost.insert_session(ROW)


def test_users_only_see_their_own_rows(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.insert_session(ROW)
    assert bob.sessions_since("2000-01-01") == []
    assert len(alice.sessions_since("2000-01-01")) == 1


def test_constraint_violation_becomes_value_error(conn):
    with pytest.raises(ValueError):
        make_store(conn).insert_session({**ROW, "effort": 11})


def test_model_calls_are_private_too(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.log_model_call({"conversation_id": str(uuid.uuid4()), "model": "claude-haiku-5-5",
                          "input_tokens": 100, "output_tokens": 20, "latency_ms": 900,
                          "stop_reason": "end_turn"})
    with bob._as_user() as c:
        assert c.execute("select count(*) as n from public.model_calls").fetchone()["n"] == 0
    with alice._as_user() as c:
        assert c.execute("select count(*) as n from public.model_calls").fetchone()["n"] == 1


CLIMBING = {"sport": "climbing", "date": "2026-11-10", "duration_min": 90, "effort": 7}


def climbs_at_my_gym(store) -> list[dict]:
    """Two climb rows at a new "My gym" of `store`'s user (needs the gym migrations)."""
    gym = gyms.default_gym(store, store.gyms(), create=True)
    by_name = {g["name"]: g for g in gym["grades"]}

    def row(name, **rest):
        g = by_name[name]
        return {"grade": name, "grade_ordinal": g["position"], "grade_system": "gym",
                "gym_id": gym["id"], "gym_grade_id": g["id"], **rest}
    return [row("blue", attempts=2, sent=True, style="boulder"),
            row("red", attempts=None, sent=False, style="kilter", notes="crimpy")]


def test_session_with_climbs_round_trip(conn):
    store = make_store(conn)
    session_id = store.insert_session(CLIMBING, climbs_at_my_gym(store))
    climbs = store.climbs_since("2026-11-10")
    assert [c["session_id"] for c in climbs] == [session_id, session_id]
    assert [(c["grade"], c["grade_ordinal"], c["sent"]) for c in climbs] == [
        ("blue", 3, True), ("red", 5, False)]
    assert store.climbs_since("2026-11-11") == []


def test_users_only_see_their_own_climbs(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.insert_session(CLIMBING, climbs_at_my_gym(alice))
    assert bob.climbs_since("2000-01-01") == []
    with bob._as_user() as c:  # not even through a direct query
        assert c.execute("select count(*) as n from public.climbs").fetchone()["n"] == 0


def test_cannot_add_climbs_to_another_users_session(conn):
    alice, bob = make_store(conn), make_store(conn)
    session_id = alice.insert_session(CLIMBING)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with bob._as_user() as c:
            bob._insert(c, "climbs", {"grade": "V3", "grade_system": "v", "sent": True,
                                      "style": "boulder", "session_id": session_id})
    assert alice.climbs_since("2000-01-01") == []


def test_a_gym_colour_climb_needs_its_colour(conn):
    store = make_store(conn)
    [blue, _] = climbs_at_my_gym(store)
    with pytest.raises(ValueError):
        store.insert_session(CLIMBING, [{**blue, "gym_grade_id": None}])
    # The session and its climbs are one transaction: nothing was stored.
    assert store.sessions_since("2000-01-01") == []


def count_ui_events(conn, user_id: str) -> int:
    # As the connection's own role: the app itself can't read ui_events.
    return conn.execute("select count(*) as n from public.ui_events where user_id = %s",
                        (user_id,)).fetchone()["n"]


def test_ui_events_are_recorded_for_the_caller(conn):
    alice = make_store(conn)
    with alice._as_user() as c:
        c.execute("insert into public.ui_events (event) values ('weekly_review_opened')")
    assert count_ui_events(conn[0], alice.user_id) == 1


def test_ui_events_cannot_be_read_or_forged(conn):
    alice, bob = make_store(conn), make_store(conn)
    with alice._as_user() as c:
        c.execute("insert into public.ui_events (event) values ('discreet_mode_on')")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with bob._as_user() as c:  # no select grant, not even on your own rows
            c.execute("select count(*) from public.ui_events")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with bob._as_user() as c:  # user_id is not insertable, so it can't be someone else's
            c.execute("insert into public.ui_events (user_id, event) values (%s, 'x')",
                      (alice.user_id,))
    assert count_ui_events(conn[0], bob.user_id) == 0


def test_week_reviews_are_private_and_upsert(conn):
    alice, bob = make_store(conn), make_store(conn)
    upsert = ("insert into public.week_reviews (week_start, status, note) values (%s, %s, %s) "
              "on conflict (user_id, week_start) do update set status = excluded.status, "
              "note = excluded.note")
    with alice._as_user() as c:
        c.execute(upsert, ("2026-11-09", "skipped", None))
        c.execute(upsert, ("2026-11-09", "done", "rest fingers"))
        rows = c.execute("select status, note from public.week_reviews").fetchall()
    assert rows == [{"status": "done", "note": "rest fingers"}]
    with bob._as_user() as c:
        assert c.execute("select count(*) as n from public.week_reviews").fetchone()["n"] == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with bob._as_user() as c:  # user_id always comes from auth.uid()
            c.execute("insert into public.week_reviews (user_id, week_start, status) "
                      "values (%s, '2026-11-02', 'done')", (alice.user_id,))


def test_week_reviews_start_on_a_monday(conn):
    alice = make_store(conn)
    with pytest.raises(psycopg.errors.CheckViolation):
        with alice._as_user() as c:
            c.execute("insert into public.week_reviews (week_start, status) "
                      "values ('2026-11-10', 'done')")


def test_ui_event_names_are_short_slugs(conn):
    alice = make_store(conn)
    for bad in ("Has spaces", "x" * 65, "", "1starts_with_digit"):
        with pytest.raises(psycopg.errors.CheckViolation):
            with alice._as_user() as c:
                c.execute("insert into public.ui_events (event) values (%s)", (bad,))
    assert count_ui_events(conn[0], alice.user_id) == 0


# --- Pauses (N5; needs migration 20261115120000_create_pauses.sql) ---------------------

PAUSE = {"start_date": "2026-11-10", "planned_end": None, "reason": "injury",
         "body_part": "knee", "pain": 5, "note": "sore"}


def test_pauses_are_private_and_one_at_a_time(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.start_pause(PAUSE)
    assert alice.active_pause()["body_part"] == "knee"
    assert bob.active_pause() is None and bob.pauses_since("2000-01-01") == []
    with pytest.raises(ValueError, match="already on"):
        alice.start_pause({**PAUSE, "reason": "travel", "body_part": None, "pain": None})
    ended = alice.end_pause("2026-11-14", "fresh")
    assert ended["resume_choice"] == "fresh" and alice.active_pause() is None
    assert bob.end_pause("2026-11-14", "continue") is None


def test_a_pause_that_is_on_can_be_edited_by_its_owner_only(conn):
    # Needs migration 20261115150000_edit_pauses.sql (#82).
    alice, bob = make_store(conn), make_store(conn)
    alice.start_pause(PAUSE)
    changes = {"reason": "illness", "body_part": None, "pain": None, "note": "flu",
               "planned_end": "2026-11-20"}
    edited = alice.update_pause(changes)
    assert edited["reason"] == "illness" and edited["start_date"] == "2026-11-10"
    assert edited["planned_end"] == "2026-11-20" and edited["pain"] is None
    assert bob.update_pause(changes) is None
    with pytest.raises(ValueError):  # the table still checks the planned end
        alice.update_pause({**changes, "planned_end": "2026-11-01"})
    alice.end_pause("2026-11-14", "continue")
    assert alice.update_pause(changes) is None  # only the pause that is on


def test_injury_details_belong_to_an_injury(conn):
    with pytest.raises(ValueError):
        make_store(conn).start_pause({**PAUSE, "reason": "illness"})


# --- Goals (N2; needs migration 20261115130000_create_goals.sql) -----------------------

# A V-scale goal: since #98 a climb goal needs a grade system, and a gym colour
# also needs a gym (those are tested in test_db_gyms.py).
GOAL = {"kind": "climb_grade", "grade": "V4", "climb_mode": "send", "grade_system": "v",
        "band": None, "target_pace": None, "target_date": None, "created_on": "2026-11-15"}


def test_goals_are_private_and_changeable(conn):
    alice, bob = make_store(conn), make_store(conn)
    goal = alice.insert_goal(GOAL)
    assert goal["status"] == "active" and alice.goals()[0]["grade"] == "V4"
    assert bob.goals() == [] and bob.update_goal(goal["id"], {"status": "paused"}) is None
    assert alice.update_goal(goal["id"], {"target_date": "2027-03-01"})["target_date"] == "2027-03-01"
    assert bob.delete_goal(goal["id"]) is False and alice.delete_goal(goal["id"]) is True


def test_a_goal_has_only_its_kinds_fields(conn):
    with pytest.raises(ValueError):
        make_store(conn).insert_goal({**GOAL, "band": "7_to_15km"})
    with pytest.raises(ValueError):
        make_store(conn).insert_goal({**GOAL, "kind": "run_pace"})


# --- Context tags (N6; needs migration 20261115140000_add_session_tags.sql) -------------

def test_tags_round_trip_and_only_known_tags(conn):
    store = make_store(conn)
    session_id = store.insert_session({**ROW, "tags": ["slept_badly", "hot"]})
    assert store.get_session(session_id)["tags"] == ["slept_badly", "hot"]
    store.update_session(session_id, {**ROW, "tags": []}, None)
    assert store.get_session(session_id)["tags"] == []
    with pytest.raises(ValueError):
        store.insert_session({**ROW, "tags": ["windy"]})


def transaction_and_role(store) -> tuple:
    with store._as_user() as c:
        return tuple(c.execute("select pg_current_xact_id()::text as x, current_user as u").fetchone().values())


def test_one_transaction_is_shared_and_ends(conn):
    store = make_store(conn)
    assert transaction_and_role(store) != transaction_and_role(store)
    with store.one_transaction():
        first = transaction_and_role(store)
        assert first[1] == "authenticated" and transaction_and_role(store) == first
        store.insert_session(ROW)
    # Committed, and the connection has its own role again.
    assert conn[0].info.transaction_status == psycopg.pq.TransactionStatus.IDLE
    assert conn[0].execute("select current_user as u").fetchone()["u"] != "authenticated"
    assert len(store.sessions_since("2000-01-01")) == 1


def test_one_transaction_goes_on_after_a_handled_error(conn):
    store = make_store(conn)
    with store.one_transaction():
        store.sessions_since("2000-01-01")
        with pytest.raises(psycopg.errors.UndefinedTable), store._as_user() as c:
            c.execute("select 1 from public.no_such_table")
        assert store.sessions_since("2000-01-01") == []  # still this user's, in a new transaction
        assert transaction_and_role(store)[1] == "authenticated"


def test_one_transaction_undoes_a_write_when_a_later_call_fails(conn):
    """GET /goals marks a reached goal as achieved. The next load does it again."""
    store = make_store(conn)
    with store.one_transaction():
        store.insert_session(ROW)
        with pytest.raises(psycopg.errors.UndefinedTable), store._as_user() as c:
            c.execute("select 1 from public.no_such_table")
    assert store.sessions_since("2000-01-01") == []


def test_one_transaction_keeps_users_apart(conn):
    alice, bob = make_store(conn), make_store(conn)
    alice.insert_session(ROW)
    with bob.one_transaction():
        assert bob.sessions_since("2000-01-01") == [] and bob.plans() == []
    with alice.one_transaction():
        assert len(alice.sessions_since("2000-01-01")) == 1
