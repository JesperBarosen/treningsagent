"""Postgres (Supabase) storage for training sessions.

Every query runs as the `authenticated` role with the user's id in the JWT
claims, the same way Supabase's own API does it. That makes the Row Level
Security policies apply: the connection's own role (postgres) would bypass them.
"""

import json
import os
import time
from contextlib import contextmanager
from datetime import datetime, timezone

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Json, Jsonb

import alerts
import clock
import conversations

# Fixed user for tests and dev scripts (seed.py, agent.py). The API takes the
# user id from the verified Supabase JWT instead (auth.py).
TEST_USER_ID = "00000000-0000-0000-0000-000000000001"

SESSION_COLUMNS = ("id", "sport", "date", "duration_min", "effort", "notes", "distance_km",
                   "elevation_m", "climbing_style", "hardest_grade", "routes_count",
                   "template_id", "custom_values")
TEMPLATE_COLUMNS = ("id", "name", "sport", "core_fields", "fields", "position", "archived_at")
EXERCISE_COLUMNS = ("id", "name", "archived_at")
# jsonb columns: psycopg needs their Python values wrapped (text[] lists such as tags are not).
JSON_COLUMNS = {"custom_values", "fields", "week_meta", "target", "injuries", "load_choice", "why", "years_training"}
PROFILE_COLUMNS = ("longest_run_km", "weekly_run_km", "climbing_level", "injuries", "sessions_per_week",
                   "preferred_days", "other_sports", "goals_note", "years_training", "equipment", "session_max_min",
                   "limits_note", "longest_run_on", "onboarding", "updated_at")
LATE_PROFILE = ("years_training", "equipment", "session_max_min", "limits_note")
PLAN_COLUMNS = ("id", "name", "goal_id", "start_date", "weeks", "week_meta", "status", "ended_on",
                "rationale", "source", "created_at", "load_choice")
# Columns whose migration may not have run yet: read through to_jsonb, which gives
# null for a missing column instead of an error.
LATE_COLUMNS = {"load_choice": "to_jsonb(training_plans) -> 'load_choice' as load_choice",
                "why": "to_jsonb(planned_sessions) -> 'why' as why",
                "years_training": "to_jsonb(training_profiles) -> 'years_training' as years_training",
                "equipment": "to_jsonb(training_profiles) -> 'equipment' as equipment",
                "session_max_min": "to_jsonb(training_profiles) -> 'session_max_min' as session_max_min",
                "limits_note": "to_jsonb(training_profiles) -> 'limits_note' as limits_note",
                "longest_run_on": "to_jsonb(training_profiles) -> 'longest_run_on' as longest_run_on"}
NOTE_COLUMNS = ("id", "text", "sport", "kind", "observed_on", "confirmed_on", "source", "claim_id")
PLANNED_COLUMNS = ("id", "plan_id", "date", "slot", "sport", "template_id", "title", "target",
                   "status", "skip_reason", "session_id", "why")
PAUSE_COLUMNS = ("id", "start_date", "planned_end", "ended_on", "reason", "body_part", "pain",
                 "note", "resume_choice")
GOAL_COLUMNS = ("id", "kind", "grade", "climb_mode", "band", "target_pace", "start_pace",
                "target_date", "status", "achieved_on", "created_on",
                "grade_system", "gym_id", "gym_grade_id")
CLIMB_COLUMNS = ("id", "session_id", "grade", "grade_ordinal", "attempts", "sent", "style",
                 "notes", "grade_system", "gym_id", "gym_grade_id")
GYM_COLUMNS = ("id", "name", "range_system", "archived_at")
GYM_GRADE_COLUMNS = ("id", "gym_id", "position", "name", "colour", "range_low", "range_high",
                     "archived_at")


def connect(url: str | None = None) -> psycopg.Connection:
    """Open a connection to DATABASE_URL (or `url`)."""
    url = url or os.environ.get("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set; see .env.example")
    # autocommit: each `with conn.transaction()` is one real transaction.
    # prepare_threshold=None: Supabase's transaction pooler can't use prepared statements.
    return psycopg.connect(url, autocommit=True, prepare_threshold=None, row_factory=dict_row)


def ensure_auth_user(conn: psycopg.Connection, user_id: str) -> None:
    """Make sure `user_id` exists in auth.users, so rows can reference it.

    For dev scripts and integration tests only (the test user, throwaway eval
    users). It adds a bare row with no email or password, which can't sign in.
    Runs as the connection's own role; real users come from Supabase Auth."""
    conn.execute("insert into auth.users (id, aud, role) values (%s, 'authenticated', "
                 "'authenticated') on conflict (id) do nothing", (user_id,))


def delete_auth_user(conn: psycopg.Connection, user_id: str) -> None:
    """Delete a user made by ensure_auth_user and, by cascade, all their rows."""
    if user_id == TEST_USER_ID:
        raise RuntimeError("refusing to delete the test user")
    conn.execute("delete from auth.users where id = %s and email is null", (user_id,))


def _utc(when: datetime) -> str:
    """One fixed format, so the app can compare two times as text."""
    return when.astimezone(timezone.utc).isoformat(timespec="microseconds")


class PostgresStore:
    """Session storage for one user. All reads and writes are limited by RLS."""

    def __init__(self, conn: psycopg.Connection, user_id: str):
        self.conn = conn
        self.user_id = user_id
        self.email: str | None = None  # api.get_store sets it, for plan_import.is_open
        self._sharing = False  # inside one_transaction()
        self._shared = None  # its transaction, once a call has opened it

    def _begin(self):
        """Open a transaction in which RLS sees this store's user as the caller."""
        claims = json.dumps({"sub": self.user_id, "role": "authenticated"})
        transaction = self.conn.transaction()
        transaction.__enter__()
        try:
            # The same as `set local role`, in one trip to the database with the claims.
            self.conn.execute("select set_config('role', 'authenticated', true),"
                              " set_config('request.jwt.claims', %s, true)", (claims,))
        except BaseException as e:
            transaction.__exit__(type(e), e, e.__traceback__)
            raise
        return transaction

    @contextmanager
    def _as_user(self):
        """A transaction in which RLS sees this store's user as the caller: its
        own one, or inside one_transaction() the one they all share."""
        shared = self._sharing
        transaction = self._shared if shared else None
        if transaction is None:
            transaction = self._begin()
            if shared:
                self._shared = transaction
        try:
            yield self.conn
        except BaseException as e:
            # A row that our own validation let through. The caller turns it into a ValueError, which looks like the
            # user's mistake. A duplicate or a row that is in use can be the user's own.
            if isinstance(e, (psycopg.errors.CheckViolation, psycopg.errors.NotNullViolation)):
                alerts.note(e, "Save refused")
            # Postgres refuses the rest of a failed transaction. The next call
            # opens a new one, so a caller that handles the error can go on.
            self._shared = None
            transaction.__exit__(type(e), e, e.__traceback__)
            raise
        if not shared:
            transaction.__exit__(None, None, None)

    @contextmanager
    def one_transaction(self):
        """Every call in this block shares one transaction, opened by the first.
        A screen reads many small things, and a transaction for each of them
        costs three more trips to the database. For requests that read (GET): an
        error rolls back what the block wrote before it. GET /goals writes (a goal
        that was reached), and its next load does that again. Never around a call to
        Claude: the pooler lends out its connection for as long as this is open."""
        self._sharing = True
        try:
            yield self
        finally:
            self._sharing = False
            transaction, self._shared = self._shared, None
            if transaction is not None:
                transaction.__exit__(None, None, None)

    # One run at a time per chat message. Needs migration 20261223200000_chat_runs.sql;
    # until it runs these raise, and api._only_run goes on without a claim.

    def claim_message(self, message_id: str, run_id: str, seconds: float) -> bool:
        """Claim the message for this run, for `seconds` on the database's clock.
        False when another run's claim has not ended. One short transaction, so
        nothing is held while Claude answers. The user's other ended claims go
        too, but never by waiting for a row that another request has: two claims
        that wait for each other are a deadlock, and one would run unclaimed."""
        values = {"message": message_id, "run": run_id, "seconds": seconds}
        with self._as_user() as conn:
            claimed = conn.execute(
                "insert into public.chat_runs (message_id, run_id, expires_at)"
                " values (%(message)s, %(run)s, now() + make_interval(secs => %(seconds)s))"
                " on conflict (user_id, message_id) do update"
                " set run_id = excluded.run_id, expires_at = excluded.expires_at"
                " where chat_runs.expires_at <= now() returning run_id", values).fetchone() is not None
            if claimed:
                conn.execute(
                    "delete from public.chat_runs where message_id in (select message_id from public.chat_runs"
                    " where expires_at <= now() and message_id <> %(message)s for update skip locked)", values)
            return claimed

    def release_message(self, message_id: str, run_id: str) -> None:
        """End this run's claim. A claim that another run took over stays."""
        with self._as_user() as conn:
            conn.execute("delete from public.chat_runs where message_id = %s and run_id = %s", (message_id, run_id))

    # Context tags (N6) need migration 20261115140000_add_session_tags.sql. Until it
    # runs, reads leave tags out and writes drop them, so nothing breaks. "Present"
    # is cached for good; "missing" is checked again after a minute, so a running
    # server sees the column soon after the migration.
    _tags_present = False
    _tags_checked_at = float("-inf")

    def _has_tags(self) -> bool:
        cls = PostgresStore
        if not cls._tags_present and time.monotonic() - cls._tags_checked_at > 60:
            cls._tags_present = bool(self.conn.execute(
                "select exists (select 1 from information_schema.columns where table_schema ="
                " 'public' and table_name = 'sessions' and column_name = 'tags') as present"
            ).fetchone()["present"])
            cls._tags_checked_at = time.monotonic()
        return cls._tags_present

    def _session_columns(self) -> tuple[str, ...]:
        return SESSION_COLUMNS + (("tags",) if self._has_tags() else ())

    def _without_missing_columns(self, row: dict) -> dict:
        return row if self._has_tags() else {k: v for k, v in row.items() if k != "tags"}

    @staticmethod
    def _params(row: dict) -> tuple:
        # load_choice and why are cleared with a real null; their checks refuse a json null.
        return tuple(Jsonb(v) if k in JSON_COLUMNS and not (k in LATE_COLUMNS and v is None) else v
                     for k, v in row.items())

    @staticmethod
    def _insert(conn: psycopg.Connection, table: str, row: dict) -> int:
        query = sql.SQL("insert into public.{} ({}) values ({}) returning id").format(
            sql.Identifier(table),
            sql.SQL(", ").join(map(sql.Identifier, row)),
            sql.SQL(", ").join(sql.Placeholder() * len(row)),
        )
        return conn.execute(query, PostgresStore._params(row)).fetchone()["id"]

    def insert_session(self, row: dict, climbs: list[dict] = ()) -> int:
        """Insert a session and its climbs in one transaction: all or nothing."""
        row = self._without_missing_columns(row)
        try:
            with self._as_user() as conn:
                session_id = self._insert(conn, "sessions", row)
                for climb in climbs:
                    self._insert(conn, "climbs", {**climb, "session_id": session_id})
                return session_id
        except psycopg.errors.IntegrityError as e:
            # A check constraint the tool's own validation missed: report it to Claude.
            raise ValueError(e.diag.message_primary) from None

    def sessions_since(self, since: str) -> list[dict]:
        query = sql.SQL(
            "select {} from public.sessions where date >= %s order by date, id"
        ).format(sql.SQL(", ").join(map(sql.Identifier, self._session_columns())))
        with self._as_user() as conn:
            rows = conn.execute(query, (since,)).fetchall()
        return [{**r, "date": r["date"].isoformat()} for r in rows]

    def first_session_date(self, sport: str | None = None) -> str | None:
        """The date of the first session, of `sport` only when given."""
        with self._as_user() as conn:
            row = conn.execute("select min(date) as first from public.sessions"
                               " where %(sport)s::text is null or sport = %(sport)s",
                               {"sport": sport}).fetchone()
        return row["first"].isoformat() if row["first"] else None

    def climbs_since(self, since: str) -> list[dict]:
        """Climbs in sessions dated on or after `since`, in insertion order."""
        query = sql.SQL(
            "select {} from public.climbs c join public.sessions s on s.id = c.session_id"
            " where s.date >= %s order by c.id"
        ).format(sql.SQL(", ").join(sql.Identifier("c", col) for col in CLIMB_COLUMNS))
        with self._as_user() as conn:
            return conn.execute(query, (since,)).fetchall()

    def get_session(self, session_id: int) -> dict | None:
        query = sql.SQL("select {} from public.sessions where id = %s").format(
            sql.SQL(", ").join(map(sql.Identifier, self._session_columns())))
        with self._as_user() as conn:
            row = conn.execute(query, (session_id,)).fetchone()
        return {**row, "date": row["date"].isoformat()} if row else None

    def update_session(self, session_id: int, row: dict, climbs: list[dict] | None) -> bool:
        """Overwrite a session's columns and, unless `climbs` is None, replace its
        climbs, in one transaction. False if RLS hides the session or it's gone."""
        row = self._without_missing_columns(row)
        query = sql.SQL("update public.sessions set {} where id = %s returning id").format(
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(c)) for c in row))
        try:
            with self._as_user() as conn:
                if conn.execute(query, (*self._params(row), session_id)).fetchone() is None:
                    return False
                if climbs is not None:
                    conn.execute("delete from public.climbs where session_id = %s",
                                 (session_id,))
                    for climb in climbs:
                        self._insert(conn, "climbs", {**climb, "session_id": session_id})
                return True
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def delete_session(self, session_id: int) -> bool:
        """Delete a session (its climbs go by cascade). False if not found."""
        with self._as_user() as conn:
            cur = conn.execute("delete from public.sessions where id = %s returning id",
                               (session_id,))
            return cur.fetchone() is not None

    # --- Pauses (N5) -------------------------------------------------------------

    @staticmethod
    def _pause(row: dict) -> dict:
        return {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()
                if k in PAUSE_COLUMNS}

    def pauses_since(self, since: str) -> list[dict]:
        """Pauses still on, or that ended on or after `since`, oldest first."""
        query = sql.SQL("select {} from public.pauses where ended_on is null or ended_on >= %s"
                        " order by start_date, id").format(
            sql.SQL(", ").join(map(sql.Identifier, PAUSE_COLUMNS)))
        try:
            with self._as_user() as conn:
                return [self._pause(r) for r in conn.execute(query, (since,)).fetchall()]
        except psycopg.errors.UndefinedTable:  # migration not applied yet: no pauses
            return []

    def active_pause(self) -> dict | None:
        query = sql.SQL("select {} from public.pauses where ended_on is null").format(
            sql.SQL(", ").join(map(sql.Identifier, PAUSE_COLUMNS)))
        try:
            with self._as_user() as conn:
                row = conn.execute(query).fetchone()
        except psycopg.errors.UndefinedTable:  # migration not applied yet: no pause
            return None
        return self._pause(row) if row else None

    def start_pause(self, row: dict) -> dict:
        """Insert a pause (pauses.validate_pause's row). ValueError if one is on."""
        try:
            with self._as_user() as conn:
                pause_id = self._insert(conn, "pauses", row)
        except psycopg.errors.UniqueViolation:
            raise ValueError("a pause is already on") from None
        except psycopg.errors.IntegrityError as e:  # a check the validation missed
            raise ValueError(e.diag.message_primary) from None
        return {"id": pause_id, **row, "ended_on": None, "resume_choice": None}

    def update_pause(self, changes: dict) -> dict | None:
        """Change the details of the pause that is on (pauses.validate_edit's
        dict). None if there is none. Needs migration 20261115150000_edit_pauses.sql
        (the column grants); without it, RuntimeError."""
        query = sql.SQL("update public.pauses set {} where ended_on is null returning {}").format(
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in changes),
            sql.SQL(", ").join(map(sql.Identifier, PAUSE_COLUMNS)))
        try:
            with self._as_user() as conn:
                row = conn.execute(query, list(changes.values())).fetchone()
        except psycopg.errors.InsufficientPrivilege:
            raise RuntimeError("editing breaks needs migration 20261115150000_edit_pauses.sql") from None
        except psycopg.errors.IntegrityError as e:  # a check the validation missed
            raise ValueError(e.diag.message_primary) from None
        return self._pause(row) if row else None

    def end_pause(self, ended_on: str, resume_choice: str) -> dict | None:
        """End the pause that is on. None if there is none."""
        query = sql.SQL("update public.pauses set ended_on = %s, resume_choice = %s"
                        " where ended_on is null returning {}").format(
            sql.SQL(", ").join(map(sql.Identifier, PAUSE_COLUMNS)))
        with self._as_user() as conn:
            row = conn.execute(query, (ended_on, resume_choice)).fetchone()
        return self._pause(row) if row else None

    # --- Goals (N2) --------------------------------------------------------------

    def _goal_select(self, where: str = "") -> sql.Composed:
        return sql.SQL("select {} from public.goals " + where + " order by created_on, id").format(
            sql.SQL(", ").join(map(sql.Identifier, GOAL_COLUMNS)))

    @staticmethod
    def _goal(row: dict) -> dict:
        out = {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()}
        for k in ("target_pace", "start_pace"):  # numeric -> float for JSON
            if out.get(k) is not None:
                out[k] = float(out[k])
        return out

    def goals(self) -> list[dict]:
        try:
            with self._as_user() as conn:
                return [self._goal(r) for r in conn.execute(self._goal_select()).fetchall()]
        except psycopg.errors.UndefinedTable:  # migration not applied yet: no goals
            return []

    def insert_goal(self, row: dict) -> dict:
        try:
            with self._as_user() as conn:
                goal_id = self._insert(conn, "goals", row)
                return self._goal(conn.execute(
                    self._goal_select("where id = %s"), (goal_id,)).fetchone())
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def update_goal(self, goal_id: int, changes: dict) -> dict | None:
        """Change a goal's target_date, status or achieved_on. None if not found."""
        query = sql.SQL("update public.goals set {} where id = %s returning {}").format(
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in changes),
            sql.SQL(", ").join(map(sql.Identifier, GOAL_COLUMNS)))
        try:
            with self._as_user() as conn:
                row = conn.execute(query, (*changes.values(), goal_id)).fetchone()
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None
        return self._goal(row) if row else None

    def delete_goal(self, goal_id: int) -> bool:
        with self._as_user() as conn:
            return conn.execute("delete from public.goals where id = %s returning id",
                                (goal_id,)).fetchone() is not None

    # --- Gyms (#98) -----------------------------------------------------------------
    # Need migrations 20261116120000_create_gyms.sql and ..._climb_grade_systems.sql.

    @staticmethod
    def _gym_grade(row: dict) -> dict:
        out = dict(row)
        for k in ("range_low", "range_high"):  # numeric -> float for JSON
            if out.get(k) is not None:
                out[k] = float(out[k])
        if out.get("archived_at") is not None:
            out["archived_at"] = out["archived_at"].isoformat()
        return out

    def _gyms(self, conn, gym_id: int | None = None) -> list[dict]:
        where = sql.SQL("where id = %s") if gym_id is not None else sql.SQL("")
        gyms = conn.execute(sql.SQL("select {} from public.gyms {} order by id").format(
            sql.SQL(", ").join(map(sql.Identifier, GYM_COLUMNS)), where),
            (gym_id,) if gym_id is not None else ()).fetchall()
        colours = conn.execute(sql.SQL(
            "select {} from public.gym_grades order by gym_id, position, id").format(
            sql.SQL(", ").join(map(sql.Identifier, GYM_GRADE_COLUMNS)))).fetchall()
        out = []
        for g in gyms:
            gym = {**g, "archived_at": g["archived_at"] and g["archived_at"].isoformat()}
            gym["grades"] = [self._gym_grade(c) for c in colours if c["gym_id"] == g["id"]]
            out.append(gym)
        return out

    def gyms(self) -> list[dict]:
        with self._as_user() as conn:
            return self._gyms(conn)

    def _write_colours(self, conn, gym_id: int, colours: list[dict]) -> None:
        """Make the gym's colours match `colours` (gyms.validate_gym's rows):
        update those with an id, add the rest, delete the ones left out."""
        current = {r["id"]: r for r in conn.execute(
            "select id, archived_at from public.gym_grades where gym_id = %s", (gym_id,))}
        keep = {c["id"] for c in colours if c.get("id")}
        unknown = keep - set(current)
        if unknown:
            raise ValueError(f"colours {sorted(unknown)} are not part of this gym")
        for gone in set(current) - keep:
            conn.execute("delete from public.gym_grades where id = %s", (gone,))
        # Move positions out of the way first: the unique index on (gym_id,
        # position) would otherwise trip halfway through a reorder.
        conn.execute("update public.gym_grades set position = position + 1000 where gym_id = %s",
                     (gym_id,))
        for c in colours:
            values = {k: c[k] for k in ("position", "name", "colour", "range_low", "range_high")}
            if c.get("id"):
                was = current[c["id"]]["archived_at"]
                values["archived_at"] = (was or datetime.now(timezone.utc)) if c["archived"] else None
                conn.execute(sql.SQL("update public.gym_grades set {} where id = %s").format(
                    sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in values)),
                    (*values.values(), c["id"]))
            else:
                if c["archived"]:
                    values["archived_at"] = datetime.now(timezone.utc)
                self._insert(conn, "gym_grades", {**values, "gym_id": gym_id})

    def insert_gym(self, row: dict, colours: list[dict]) -> dict:
        try:
            with self._as_user() as conn:
                gym_id = self._insert(conn, "gyms", row)
                self._write_colours(conn, gym_id, colours)
                return self._gyms(conn, gym_id)[0]
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def update_gym(self, gym_id: int, row: dict, colours: list[dict] | None) -> dict | None:
        """Change a gym (name, range_system, archived) and, unless `colours` is
        None, its colours. None if not found. ValueError if a used colour would
        be deleted (archive it instead)."""
        values = dict(row)
        if "archived" in values:
            values["archived_at"] = datetime.now(timezone.utc) if values.pop("archived") else None
        try:
            with self._as_user() as conn:
                if values:
                    found = conn.execute(sql.SQL(
                        "update public.gyms set {} where id = %s returning id").format(
                        sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in values)),
                        (*values.values(), gym_id)).fetchone()
                else:
                    found = conn.execute("select id from public.gyms where id = %s",
                                         (gym_id,)).fetchone()
                if found is None:
                    return None
                if colours is not None:
                    self._write_colours(conn, gym_id, colours)
                return self._gyms(conn, gym_id)[0]
        except psycopg.errors.ForeignKeyViolation:
            raise ValueError("a colour that climbs or goals use can't be deleted; archive it") from None
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def delete_gym(self, gym_id: int) -> bool:
        """Delete an unused gym. ValueError if climbs or goals use it."""
        try:
            with self._as_user() as conn:
                return conn.execute("delete from public.gyms where id = %s returning id",
                                    (gym_id,)).fetchone() is not None
        except psycopg.errors.ForeignKeyViolation:
            raise ValueError("a gym that climbs or goals use can't be deleted; archive it") from None

    # --- Session templates (#100) -------------------------------------------------
    # Need migrations 20261116130000_create_session_templates.sql and
    # 20261116130100_session_templates_on_sessions.sql.

    def _template_select(self, where: str = "") -> sql.Composed:
        return sql.SQL("select {} from public.session_templates " + where + " order by position, id").format(
            sql.SQL(", ").join(map(sql.Identifier, TEMPLATE_COLUMNS)))

    @staticmethod
    def _template(row: dict) -> dict:
        return {**row, "archived_at": row["archived_at"] and row["archived_at"].isoformat()}

    def templates(self) -> list[dict]:
        with self._as_user() as conn:
            return [self._template(r) for r in conn.execute(self._template_select()).fetchall()]

    def insert_template(self, row: dict) -> dict:
        try:
            with self._as_user() as conn:
                template_id = self._insert(conn, "session_templates", row)
                return self._template(conn.execute(self._template_select("where id = %s"),
                                                   (template_id,)).fetchone())
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def update_template(self, template_id: int, row: dict) -> dict | None:
        values = {**row, "updated_at": datetime.now(timezone.utc)}
        if "archived" in values:
            archived = values.pop("archived")
            values["archived_at"] = (sql.SQL("coalesce(archived_at, now())") if archived else None)
        sets = sql.SQL(", ").join(
            sql.SQL("{} = {}").format(sql.Identifier(k), v if isinstance(v, sql.Composable) else sql.Placeholder())
            for k, v in values.items())
        params = [Jsonb(v) if k in JSON_COLUMNS else v for k, v in values.items()
                  if not isinstance(v, sql.Composable)]
        query = sql.SQL("update public.session_templates set {} where id = %s returning {}").format(
            sets, sql.SQL(", ").join(map(sql.Identifier, TEMPLATE_COLUMNS)))
        try:
            with self._as_user() as conn:
                row = conn.execute(query, (*params, template_id)).fetchone()
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None
        return self._template(row) if row else None

    def delete_template(self, template_id: int) -> bool:
        """Delete an unused template. ValueError if sessions or plans use it."""
        try:
            with self._as_user() as conn:
                return conn.execute("delete from public.session_templates where id = %s returning id",
                                    (template_id,)).fetchone() is not None
        except psycopg.errors.ForeignKeyViolation:
            raise ValueError("a template that sessions or plans use can't be deleted; archive it") from None

    def template_value_keys(self, template_id: int) -> set[str]:
        """The field keys that this template's sessions have values for."""
        with self._as_user() as conn:
            rows = conn.execute("select distinct jsonb_object_keys(custom_values) as key"
                                " from public.sessions where template_id = %s", (template_id,)).fetchall()
        return {r["key"] for r in rows}

    # --- Exercise library -------------------------------------------------------------
    # Needs migration 20261205120000_create_exercises.sql. Before it runs, the
    # library is empty and adding to it fails with a clear message.

    @staticmethod
    def _exercise(row: dict) -> dict:
        return {**row, "archived_at": row["archived_at"] and row["archived_at"].isoformat()}

    def exercises(self) -> list[dict]:
        query = sql.SQL("select {} from public.exercises order by lower(name), id").format(
            sql.SQL(", ").join(map(sql.Identifier, EXERCISE_COLUMNS)))
        try:
            with self._as_user() as conn:
                return [self._exercise(r) for r in conn.execute(query).fetchall()]
        except psycopg.errors.UndefinedTable:  # migration not applied yet: no library
            return []

    def insert_exercise(self, name: str) -> dict:
        query = sql.SQL("insert into public.exercises (name) values (%s) returning {}").format(
            sql.SQL(", ").join(map(sql.Identifier, EXERCISE_COLUMNS)))
        try:
            with self._as_user() as conn:
                return self._exercise(conn.execute(query, (name,)).fetchone())
        except psycopg.errors.UndefinedTable:
            raise ValueError("the exercise library isn't set up yet (run the exercises migration)") from None
        except psycopg.errors.UniqueViolation:
            raise ValueError(f"you already have an exercise called {name!r}") from None
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    def update_exercise(self, exercise_id: int, changes: dict) -> dict | None:
        """Rename (`name`) or archive/restore (`archived`: bool) an exercise."""
        values = dict(changes)
        if "archived" in values:
            values["archived_at"] = (sql.SQL("coalesce(archived_at, now())") if values.pop("archived")
                                     else None)
        sets = sql.SQL(", ").join(
            sql.SQL("{} = {}").format(sql.Identifier(k), v if isinstance(v, sql.Composable) else sql.Placeholder())
            for k, v in values.items())
        params = [v for v in values.values() if not isinstance(v, sql.Composable)]
        query = sql.SQL("update public.exercises set {} where id = %s returning {}").format(
            sets, sql.SQL(", ").join(map(sql.Identifier, EXERCISE_COLUMNS)))
        try:
            with self._as_user() as conn:
                row = conn.execute(query, (*params, exercise_id)).fetchone()
        except psycopg.errors.UniqueViolation:
            raise ValueError(f"you already have an exercise called {changes.get('name')!r}") from None
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None
        return self._exercise(row) if row else None

    # --- Training plans (#116) -------------------------------------------------------
    # Need migrations 20261118120000_create_training_plans.sql and
    # 20261118120100_create_planned_sessions.sql. Before they run, reads return
    # nothing, like goals. The load choice needs 20261223120000_plan_load_choice.sql, and
    # a session's why 20261224100000_coach_notes.sql: before they run, plans read and
    # save without them.

    @staticmethod
    def _columns(columns: tuple[str, ...]) -> sql.Composed:
        return sql.SQL(", ").join(sql.SQL(LATE_COLUMNS[c]) if c in LATE_COLUMNS else sql.Identifier(c) for c in columns)

    @staticmethod
    def _without_late(write, *rows):
        """`write(*rows)`, and again without `why`, then without load_choice, then
        without both, while a column is missing. Each try is its own transaction."""
        def strip(rows, gone):
            return [{k: v for k, v in r.items() if k not in gone} for r in rows]
        for gone in ((), ("why",), ("load_choice",)):
            try:
                return write(*(strip(r, gone) if isinstance(r, list) else strip([r], gone)[0] for r in rows))
            except psycopg.errors.UndefinedColumn:
                pass
        return write(*(strip(r, LATE_COLUMNS) if isinstance(r, list) else strip([r], LATE_COLUMNS)[0] for r in rows))

    @staticmethod
    def _refused(e: psycopg.errors.IntegrityError) -> ValueError:
        """What the database would not save, in words. A plan of the user's own that is larger than a coach plan needs
        20261227090000_user_plans.sql: before that has run, these checks refuse it."""
        if e.diag.constraint_name in ("training_plans_weeks_check", "training_plans_week_meta_check", "planned_sessions_slot_check"):
            return ValueError("this plan needs an update of the app's database first: it is shorter or longer than 4 to 12 weeks, "
                              "or has three sessions on one day")
        return ValueError(e.diag.message_primary)

    @staticmethod
    def _iso(row: dict) -> dict:
        return {k: (v.isoformat() if hasattr(v, "isoformat") else v) for k, v in row.items()}

    def _select(self, table: str, columns: tuple[str, ...], where: sql.Composable, order: str) -> sql.Composed:
        return sql.SQL("select {} from public.{} {} order by " + order).format(
            self._columns(columns), sql.Identifier(table), where)

    def _update(self, conn, table: str, columns: tuple[str, ...], row_id: int, changes: dict) -> dict | None:
        values = {**changes, "updated_at": datetime.now(timezone.utc)}
        query = sql.SQL("update public.{} set {} where id = %s returning {}").format(
            sql.Identifier(table),
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in values),
            self._columns(columns))
        row = conn.execute(query, (*self._params(values), row_id)).fetchone()
        return self._iso(row) if row else None

    def plans(self) -> list[dict]:
        """Every plan, newest first."""
        try:
            with self._as_user() as conn:
                return [self._iso(r) for r in conn.execute(self._select(
                    "training_plans", PLAN_COLUMNS, sql.SQL(""), "start_date desc, id desc")).fetchall()]
        except psycopg.errors.UndefinedTable:
            return []

    def insert_plan(self, row: dict, sessions: list[dict], ends: dict | None = None) -> dict:
        """A plan and its planned sessions in one transaction: all or nothing. `ends`: {"id", "status", "ended_on"} of
        the current plan, which ends in the same transaction. RuntimeError when it is not current any more."""
        return self._without_late(lambda r, s: self._insert_plan(r, s, ends), row, list(sessions))

    def _end_plan(self, conn, ends: dict) -> None:
        if conn.execute("update public.training_plans set status = %s, ended_on = %s, updated_at = now()"
                        " where id = %s and status in ('active', 'paused') returning id",
                        (ends["status"], ends["ended_on"], ends["id"])).fetchone() is None:
            raise RuntimeError("the current plan has changed since this card; reload and try again")

    def restore_plan(self, plan_id: int, ends: dict | None, status: str = "active") -> dict:
        """An ended plan is active (or paused) again, and the plan that is current now ends (`ends`, as in insert_plan). One
        transaction: both or neither."""
        try:
            with self._as_user() as conn:
                if ends:
                    self._end_plan(conn, ends)
                plan = self._update(conn, "training_plans", PLAN_COLUMNS, plan_id, {"status": status, "ended_on": None})
                if plan is None:
                    raise RuntimeError("the plan is not there any more")
                return plan
        except psycopg.errors.UniqueViolation:
            raise RuntimeError("there is already an active plan; reload and try again") from None
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def _insert_plan(self, row: dict, sessions: list[dict], ends: dict | None) -> dict:
        try:
            with self._as_user() as conn:
                if ends:
                    self._end_plan(conn, ends)
                plan_id = self._insert(conn, "training_plans", row)
                for s in sessions:
                    self._insert(conn, "planned_sessions", {**s, "plan_id": plan_id})
                return self._iso(conn.execute(self._select(
                    "training_plans", PLAN_COLUMNS, sql.SQL("where id = %s"), "id"), (plan_id,)).fetchone())
        except psycopg.errors.UniqueViolation:
            raise RuntimeError("there is already an active plan; leave or finish it first") from None
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def update_plan(self, plan_id: int, changes: dict) -> dict | None:
        try:
            with self._as_user() as conn:
                return self._update(conn, "training_plans", PLAN_COLUMNS, plan_id, changes)
        except psycopg.errors.UniqueViolation:
            raise RuntimeError("there is already an active plan; leave or finish it first") from None
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def apply_plan_changes(self, plan_id: int, version: str, fingerprint, plan_changes: dict,
                           updates: list[tuple[int, dict]], inserts: list[dict]) -> dict:
        """An accepted change proposal (#131) in one transaction: all or nothing.
        The plan row is locked and its fingerprint (`fingerprint(plan,
        sessions)`) checked again inside the transaction, so a change made in
        between (the Plan view, a link) refuses it (RuntimeError) instead of
        being overwritten."""
        return self._without_late(
            lambda changes, fields, added: self._apply_plan_changes(
                plan_id, version, fingerprint, changes, list(zip([i for i, _ in updates], fields)), added),
            plan_changes, [fields for _, fields in updates], list(inserts))

    def _apply_plan_changes(self, plan_id: int, version: str, fingerprint, plan_changes: dict,
                            updates: list[tuple[int, dict]], inserts: list[dict]) -> dict:
        try:
            with self._as_user() as conn:
                row = conn.execute(self._select("training_plans", PLAN_COLUMNS, sql.SQL("where id = %s"),
                                                "id for update"), (plan_id,)).fetchone()
                if row is None:
                    raise LookupError(f"plan {plan_id} not found")
                planned = [self._iso(r) for r in conn.execute(self._select(
                    "planned_sessions", PLANNED_COLUMNS, sql.SQL("where plan_id = %s"), "date, slot, id"),
                    (plan_id,)).fetchall()]
                if fingerprint(self._iso(row), planned) != version:
                    raise RuntimeError("the plan has changed since this proposal; ask the coach again")
                for planned_id, changes in updates:
                    if self._update(conn, "planned_sessions", PLANNED_COLUMNS, planned_id, changes) is None:
                        raise RuntimeError("the plan has changed since this proposal; ask the coach again")
                for s in inserts:
                    self._insert(conn, "planned_sessions", {**s, "plan_id": plan_id})
                return self._update(conn, "training_plans", PLAN_COLUMNS, plan_id, plan_changes)
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def planned_sessions(self, plan_id: int | None = None, since: str | None = None,
                         until: str | None = None) -> list[dict]:
        """Planned sessions of one plan, or between two dates (plans and one-offs)."""
        conds, params = [], []
        for cond, value in (("plan_id = %s", plan_id), ("date >= %s", since), ("date <= %s", until)):
            if value is not None:
                conds.append(cond)
                params.append(value)
        where = sql.SQL("where " + " and ".join(conds)) if conds else sql.SQL("")
        try:
            with self._as_user() as conn:
                return [self._iso(r) for r in conn.execute(self._select(
                    "planned_sessions", PLANNED_COLUMNS, where, "date, slot, id"), params).fetchall()]
        except psycopg.errors.UndefinedTable:
            return []

    def get_planned(self, planned_id: int) -> dict | None:
        with self._as_user() as conn:
            row = conn.execute(self._select("planned_sessions", PLANNED_COLUMNS,
                                            sql.SQL("where id = %s"), "id"), (planned_id,)).fetchone()
        return self._iso(row) if row else None

    def insert_planned(self, row: dict) -> dict:
        try:
            with self._as_user() as conn:
                planned_id = self._insert(conn, "planned_sessions", row)
                return self._iso(conn.execute(self._select(
                    "planned_sessions", PLANNED_COLUMNS, sql.SQL("where id = %s"), "id"),
                    (planned_id,)).fetchone())
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def update_planned(self, planned_id: int, changes: dict) -> dict | None:
        try:
            with self._as_user() as conn:
                return self._update(conn, "planned_sessions", PLANNED_COLUMNS, planned_id, changes)
        except psycopg.errors.IntegrityError as e:
            raise self._refused(e) from None

    def delete_planned(self, planned_id: int) -> bool:
        with self._as_user() as conn:
            return conn.execute("delete from public.planned_sessions where id = %s returning id",
                                (planned_id,)).fetchone() is not None

    def last_gym_id(self) -> int | None:
        """The gym of the most recent climbing session with a gym."""
        with self._as_user() as conn:
            row = conn.execute(
                "select c.gym_id from public.climbs c join public.sessions s on s.id = c.session_id"
                " where c.gym_id is not null order by s.date desc, c.id desc limit 1").fetchone()
        return row["gym_id"] if row else None

    # --- Training profile (#137) ---------------------------------------------------------
    # Needs migration 20261119120000_create_training_profiles.sql.

    @staticmethod
    def _profile(row: dict) -> dict:
        out = dict(row)
        for k in ("longest_run_km", "weekly_run_km"):  # numeric -> float for JSON
            if out.get(k) is not None:
                out[k] = float(out[k])
        if out.get("updated_at") is not None:  # when the user last said it (#147)
            out["updated_at"] = out["updated_at"].isoformat()
        return out

    def get_profile(self) -> dict | None:
        """The user's profile row, or None before they have one."""
        try:
            with self._as_user() as conn:
                row = conn.execute(sql.SQL("select {} from public.training_profiles").format(
                    self._columns(PROFILE_COLUMNS))).fetchone()
        except psycopg.errors.UndefinedTable:  # migration not applied yet: no profile
            return None
        return self._profile(row) if row else None

    def save_profile(self, changes: dict) -> dict:
        """Insert or update the user's profile with `changes` (validated by
        training_profile.validate_changes); returns the whole row. RuntimeError
        when it holds a field whose migration has not run (20261224180000)."""
        try:
            return self._write_profile(changes)
        except psycopg.errors.UndefinedColumn:
            if any(changes.get(k) is not None for k in LATE_PROFILE):
                raise RuntimeError("Years of training, equipment, session length and limits can't be saved yet: the "
                                   "database has to be updated first. Leave them empty to save the rest.") from None
            return self._write_profile({k: v for k, v in changes.items() if k not in LATE_PROFILE}, dated=False)

    def _write_profile(self, changes: dict, *, dated: bool = True) -> dict:
        """`dated`: a save that names the longest run also sets the day it was given."""
        if dated and "longest_run_km" in changes:
            changes = {**changes, "longest_run_on": clock.today() if changes["longest_run_km"] is not None else None}
        cols = list(changes)
        values = self._params(changes)
        updates = [sql.SQL("{} = excluded.{}").format(sql.Identifier(c), sql.Identifier(c)) for c in cols]
        updates.append(sql.SQL("updated_at = now()"))
        query = sql.SQL("insert into public.training_profiles ({}) values ({}) on conflict (user_id) "
                        "do update set {} returning {}").format(
            sql.SQL(", ").join(map(sql.Identifier, cols)) if cols else sql.SQL("onboarding"),
            sql.SQL(", ").join(sql.Placeholder() * len(cols)) if cols else sql.SQL("null"),
            sql.SQL(", ").join(updates),
            self._columns(PROFILE_COLUMNS))
        try:
            with self._as_user() as conn:
                return self._profile(conn.execute(query, values).fetchone())
        except psycopg.errors.IntegrityError as e:
            raise ValueError(e.diag.message_primary) from None

    # --- What the coach remembers (coach_notes.py) ---------------------------------------
    # Needs migration 20261224100000_coach_notes.sql. Before it runs there are no notes,
    # and saving one fails with a clear message (RuntimeError, a 503).

    @contextmanager
    def _notes(self):
        """A transaction whose errors never carry a note's text: a database error's
        details can hold the whole row, and an unhandled one ends in the log."""
        try:
            with self._as_user() as conn:
                yield conn
        except psycopg.errors.UndefinedTable:
            raise RuntimeError("Notes can't be saved yet: the app's database needs an update first") from None
        except psycopg.errors.IntegrityError as e:  # a check the validation missed
            raise ValueError(e.diag.message_primary) from None
        except psycopg.Error as e:
            raise RuntimeError(f"the notes are not available ({type(e).__name__})") from None

    _NOTE_SQL = sql.SQL(", ").join(map(sql.Identifier, NOTE_COLUMNS))

    def coach_notes(self) -> list[dict]:
        """The user's notes, in the order they were made."""
        try:
            with self._as_user() as conn:
                return [self._iso(r) for r in conn.execute(sql.SQL(
                    "select {} from public.coach_notes order by id").format(self._NOTE_SQL)).fetchall()]
        except psycopg.errors.UndefinedTable:
            return []

    def insert_note(self, row: dict, limit: int) -> dict:
        """Store a note (coach_notes.create's row). ValueError when the user has `limit`."""
        with self._notes() as conn:
            # One at a time for each user, so two at once can't both pass the count.
            conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"{self.user_id}:notes",))
            if conn.execute("select count(*) as n from public.coach_notes").fetchone()["n"] >= limit:
                raise ValueError(f"there are already {limit} notes, the most the app keeps: delete one first")
            note_id = self._insert(conn, "coach_notes", row)
            return self._iso(conn.execute(sql.SQL("select {} from public.coach_notes where id = %s").format(
                self._NOTE_SQL), (note_id,)).fetchone())

    def update_note(self, note_id: int, changes: dict) -> dict | None:
        """None when RLS hides the note or it is gone."""
        query = sql.SQL("update public.coach_notes set {} where id = %s returning {}").format(
            sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(k)) for k in changes), self._NOTE_SQL)
        with self._notes() as conn:
            row = conn.execute(query, (*changes.values(), note_id)).fetchone()
        return self._iso(row) if row else None

    def delete_note(self, note_id: int) -> bool:
        with self._notes() as conn:
            return conn.execute("delete from public.coach_notes where id = %s returning id",
                                (note_id,)).fetchone() is not None

    # --- Feedback (feedback.py) -----------------------------------------------------------
    # Needs migration 20261228090000_feedback.sql.

    def insert_feedback(self, row: dict, limit: int, since: datetime) -> str | None:
        """The new row's id, or None when the user has sent `limit` since `since`. No error has the text: a database error's
        details can hold the whole row."""
        try:
            with self._as_user() as conn:
                # One at a time for each user, so two at once can't both pass the count.
                conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"{self.user_id}:feedback",))
                if conn.execute("select count(*) as n from public.feedback where created_at >= %s", (since,)).fetchone()["n"] >= limit:
                    return None
                return str(conn.execute("insert into public.feedback (kind, text) values (%s, %s) returning id",
                                        (row["kind"], row["text"])).fetchone()["id"])
        except psycopg.errors.UndefinedTable:
            raise RuntimeError("Feedback can't be saved yet: the app's database needs an update first.") from None
        except psycopg.Error as e:
            alerts.note(e, "Feedback not saved")
            raise RuntimeError("Your feedback was not saved. Try again.") from None

    # --- Usage limits (#129, #130; limits.py) ------------------------------------------
    # Need migration 20261118130000_beta_invites_and_usage_indexes.sql.

    def is_invited(self, email: str) -> bool:
        """Whether `email` (lower-case) is on the closed-beta list. Read with the
        connection's own role: beta_invites has no client access at all."""
        with self.conn.transaction():
            return self.conn.execute("select exists (select 1 from public.beta_invites"
                                     " where email = %s) as invited", (email,)).fetchone()["invited"]

    def global_usage(self, month_start: datetime, day_start: datetime) -> list[dict]:
        """Every user's token sums per model since the start of the month and of
        the day: the global budget. One indexed query (model_calls_created_at_idx),
        with the connection's own role, since RLS would limit it to this user."""
        cols = ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
        query = ("select model, "
                 + ", ".join(f"coalesce(sum({c}), 0) as month_{c}" for c in cols) + ", "
                 + ", ".join(f"coalesce(sum({c}) filter (where created_at >= %(day)s), 0) as day_{c}"
                             for c in cols)
                 + " from public.model_calls where created_at >= %(month)s group by model")
        with self.conn.transaction():
            rows = self.conn.execute(query, {"month": month_start, "day": day_start}).fetchall()
        return [{"model": r["model"], "month": {c: int(r[f"month_{c}"]) for c in cols},
                 "day": {c: int(r[f"day_{c}"]) for c in cols}} for r in rows]

    def tokens_since(self, since: datetime) -> int:
        """This user's tokens since `since` for the daily quota
        (model_calls_user_id_created_at_idx): input + output, plus cache writes
        and reads weighted like their price (limits.CACHE_WRITE, limits.CACHE_READ),
        so a cached turn uses less of the quota (#142). Reading a pasted plan
        counts too (plan_import.py)."""
        import limits  # the weights live with the budget's prices
        with self._as_user() as conn:
            return int(round(float(conn.execute(
                "select coalesce(sum(input_tokens + output_tokens"
                " + %s * cache_creation_input_tokens + %s * cache_read_input_tokens), 0) as n"
                " from public.model_calls where created_at >= %s",
                (limits.CACHE_WRITE, limits.CACHE_READ, since)).fetchone()["n"])))

    def plan_readings_since(self, since: datetime) -> int:
        """This user's readings of a pasted plan (limits.PLAN_READING), also the failed ones. `purpose` needs 20261227090000_user_plans.sql."""
        import limits
        with self._as_user() as conn:
            return conn.execute("select count(*) as n from public.model_calls where created_at >= %s and to_jsonb(model_calls) ->> 'purpose' = %s",
                                (since, limits.PLAN_READING)).fetchone()["n"]

    def claim_chat_request(self, limit: int, since: datetime) -> datetime | None:
        """Record one /chat request unless the user already made `limit` since
        `since`. None if it was recorded (the request may go ahead); otherwise
        the oldest request in the window, so the caller can say when a slot frees."""
        with self._as_user() as conn:
            # Serialise one user's concurrent requests so two can't both pass the count.
            conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (self.user_id,))
            row = conn.execute(
                "select count(*) as n, min(created_at) as oldest from public.chat_requests"
                " where created_at > %s", (since,)).fetchone()
            if row["n"] >= limit:
                return row["oldest"]
            conn.execute("insert into public.chat_requests default values")
            return None

    def log_model_call(self, call: dict) -> None:
        # citation_errors needs migration 20261129120000_search_research_claims.sql, and purpose
        # 20261227090000_user_plans.sql. Until they run, the call is logged without them, so chat never breaks.
        late = [k for k in ("purpose", "citation_errors") if call.get(k)]
        call = {k: v for k, v in call.items() if k not in ("purpose", "citation_errors") or k in late}
        for gone in ([], ["purpose"], ["citation_errors"], late):
            try:
                with self._as_user() as conn:
                    self._insert(conn, "model_calls", {k: v for k, v in call.items() if k not in gone})
                return
            except psycopg.errors.UndefinedColumn:
                if gone == late:
                    raise

    # The research library (#170): read-only, shared by every user.
    RESEARCH_TIMEOUT = "15s"

    def search_research(self, query: str, embedding: list[float] | None, sports: list[str] | None,
                        categories: list[str] | None, k: int) -> list[dict]:
        """The best `k` claims for `query` from search_research_claims (hybrid
        when `embedding` is given, full text otherwise)."""
        vector = None if embedding is None else "[" + ",".join(map(str, embedding)) + "]"
        with self._as_user() as conn:
            conn.execute(f"set local statement_timeout = '{self.RESEARCH_TIMEOUT}'")
            return conn.execute(
                "select s.claim_id as id, s.paper_key, s.cite, s.evidence, s.study_type, s.population,"
                " s.claim_context as context, s.claim_text as text, s.score, p.limits"
                " from public.search_research_claims(%s, %s::extensions.vector, %s, %s, %s) with ordinality as s"
                " join public.research_papers p on p.key = s.paper_key order by s.ordinality",
                (query, vector, sports, categories, k)).fetchall()

    def research_claims(self, ids: list[str]) -> list[dict]:
        """The claims with these ids, shaped like search results (for rule sources)."""
        if not ids:
            return []
        with self._as_user() as conn:
            conn.execute(f"set local statement_timeout = '{self.RESEARCH_TIMEOUT}'")
            return conn.execute(
                "select c.id, c.paper_key, regexp_replace(p.authors[1], '\\s+\\S+$', '') || ' ' || p.year"
                " as cite, c.evidence, p.study_type, p.population, c.context, c.text"
                " from public.research_claims c join public.research_papers p on p.key = c.paper_key"
                " where c.id = any(%s)", (list(ids),)).fetchall()

    def claim_live_search(self, limit: int, since: datetime) -> bool:
        """Record one live Europe PMC search (#173) unless the user already made
        `limit` since `since`. False when the cap is reached, or before
        migration 20261206120000_research_live_search.sql has run."""
        try:
            with self._as_user() as conn:
                conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (f"{self.user_id}:live",))
                n = conn.execute("select count(*) as n from public.research_live_searches"
                                 " where created_at > %s", (since,)).fetchone()["n"]
                if n >= limit:
                    return False
                conn.execute("insert into public.research_live_searches default values")
                return True
        except psycopg.errors.UndefinedTable:
            return False

    # --- Stored chats (#220, conversations.py) -----------------------------------
    # Need migration 20261222100000_conversations.sql. Every call is its own
    # transaction, so a failed one leaves the connection usable and never undoes
    # what the turn's tools wrote. The caller decides what a missing table means.

    def load_conversation(self, conversation_id: str) -> list[dict] | None:
        """The conversation's events in order, or None if this user has no such one."""
        with self._as_user() as conn:
            rows = conn.execute("select seq, role, content, ui, created_at from public.conversation_events"
                                " where conversation_id = %s order by seq", (conversation_id,)).fetchall()
        return [{**r, "created_at": _utc(r["created_at"])} for r in rows] or None

    def latest_conversation_id(self) -> str | None:
        """The conversation the user wrote in last."""
        with self._as_user() as conn:
            row = conn.execute("select conversation_id from public.conversation_events"
                               " where user_id = %s and ui ->> 'kind' = 'user'"
                               " order by created_at desc limit 1", (self.user_id,)).fetchone()
        return str(row["conversation_id"]) if row else None

    def conversation_list(self, limit: int) -> list[dict]:
        """The chats the user wrote in last, newest first: {id, updated_at,
        text}, the user's first message. The text is read as json, since a
        character Postgres has no text for would fail the whole list."""
        with self._as_user() as conn:
            rows = conn.execute(
                "with chats as (select conversation_id, max(created_at) as updated_at, min(seq) as seq"
                " from public.conversation_events where user_id = %s and ui ->> 'kind' = 'user'"
                " group by conversation_id order by updated_at desc, conversation_id limit %s)"
                " select c.conversation_id, c.updated_at, e.content from chats c"
                " join public.conversation_events e using (conversation_id, seq)"
                " order by c.updated_at desc, c.conversation_id", (self.user_id, limit)).fetchall()
        return [{"id": str(r["conversation_id"]), "updated_at": _utc(r["updated_at"]), "text": r["content"]}
                for r in rows]

    def find_chat_message(self, message_id: str) -> str | None:
        """The conversation that holds the message the app sent with this id."""
        with self._as_user() as conn:
            row = conn.execute("select conversation_id from public.conversation_events"
                               " where user_id = %s and ui ->> 'message_id' = %s",
                               (self.user_id, message_id)).fetchone()
        return str(row["conversation_id"]) if row else None

    def append_events(self, conversation_id: str, base: int, events: list[dict], create: bool) -> str:
        """Write `events` ({role, content, ui}) at seq `base` and on, all or
        nothing, and the conversation first when `create`. Returns the time they
        got. Conflict when a seq, the conversation or a message id is already
        there; Gone when the conversation isn't."""
        values = sql.SQL(", ").join([sql.SQL("(%s, %s, %s, %s, %s)")] * len(events))
        params = [p for i, e in enumerate(events) for p in (
            conversation_id, base + i, e["role"], Json(e["content"]), None if e["ui"] is None else Jsonb(e["ui"]))]
        try:
            with self._as_user() as conn:
                if create:
                    conn.execute("insert into public.conversations (id) values (%s)", (conversation_id,))
                row = conn.execute(sql.SQL("insert into public.conversation_events"
                                           " (conversation_id, seq, role, content, ui) values {}"
                                           " returning created_at").format(values), params).fetchone()
        except psycopg.errors.UniqueViolation:
            raise conversations.Conflict from None
        except psycopg.errors.ForeignKeyViolation:
            raise conversations.Gone from None
        return _utc(row["created_at"])

    def delete_conversation(self, conversation_id: str) -> bool:
        """Delete a chat (its events go by cascade). False if there is none."""
        try:
            with self._as_user() as conn:
                return conn.execute("delete from public.conversations where id = %s returning id",
                                    (conversation_id,)).fetchone() is not None
        except psycopg.errors.UndefinedTable:  # nothing is stored yet
            return False

    def delete_conversations(self) -> None:
        """Delete every chat this user has."""
        try:
            with self._as_user() as conn:
                conn.execute("delete from public.conversations where user_id = %s", (self.user_id,))
        except psycopg.errors.UndefinedTable:
            pass

    # --- Rule proposals (rule_proposals.py) -------------------------------------
    # Need migration 20261221100000_rule_proposals.sql. Before it runs there are
    # none, plans use the default rules, and proposing fails with a clear message.
    # value_text needs 20261222140000_rule_proposal_value_text.sql. Before it runs,
    # reads give null (through to_jsonb, which has no error for a missing column),
    # and a proposal with a value_text fails with a message.

    RULE_PROPOSAL_COLUMNS = ("id", "rule", "value", "pmid", "cite", "title", "journal", "year", "grade",
                             "quote", "reason", "status", "created_at", "decided_at")

    def _rule_columns(self):
        return sql.SQL(", ").join([*map(sql.Identifier, self.RULE_PROPOSAL_COLUMNS), sql.SQL(
            "to_jsonb(rule_proposals) ->> 'value_text' as value_text")])

    def rule_proposals(self) -> list[dict]:
        """The user's rule proposals, newest first."""
        query = sql.SQL("select {} from public.rule_proposals order by created_at desc, id desc").format(
            self._rule_columns())
        try:
            with self._as_user() as conn:
                return conn.execute(query).fetchall()
        except psycopg.errors.UndefinedTable:
            return []

    def insert_rule_proposal(self, row: dict) -> dict:
        """A new proposal; the database makes it pending (user_id and status
        come from the defaults, and the client may not set them)."""
        keys = list(row)
        query = sql.SQL("insert into public.rule_proposals ({}) values ({}) returning {}").format(
            sql.SQL(", ").join(map(sql.Identifier, keys)), sql.SQL(", ").join(sql.Placeholder() * len(keys)),
            self._rule_columns())
        try:
            with self._as_user() as conn:
                return conn.execute(query, [row[k] for k in keys]).fetchone()
        except psycopg.errors.UndefinedTable:
            raise ValueError("rule proposals aren't set up yet (run the rule proposals migration)") from None
        except psycopg.errors.UndefinedColumn:
            if "value_text" not in row:
                raise
            raise ValueError("value_text can't be stored yet (its migration has not run): send the same "
                             "proposal again without value_text") from None
        except psycopg.errors.CheckViolation as e:
            raise ValueError(e.diag.message_primary) from None

    def decide_rule_proposal(self, proposal_id: int, status: str, when: datetime,
                             replaced: list[int], was: str) -> dict:
        """Set one proposal's status, only if it is still `was`, and first
        mark `replaced` ones in the same transaction, so there is never more
        than one approved per rule. ValueError (a 409) when the status
        changed meanwhile, or when another approval for the rule won the race
        (the unique index)."""
        try:
            with self._as_user() as conn:
                if replaced:
                    conn.execute("update public.rule_proposals set status = 'replaced', decided_at = %s"
                                 " where id = any(%s) and status = 'approved'", (when, replaced))
                row = conn.execute(sql.SQL("update public.rule_proposals set status = %s, decided_at = %s"
                                           " where id = %s and status = %s returning {}").format(
                                               self._rule_columns()),
                                   (status, when, proposal_id, was)).fetchone()
                if row is None:  # gone, or decided by another request: change nothing
                    raise ValueError("this proposal was decided meanwhile; reload and try again")
        except psycopg.errors.UniqueViolation:
            raise ValueError("another source for this rule was approved at the same moment; "
                             "reload and try again") from None
        return row

    def suggest_paper(self, pmid: str, title: str) -> None:
        """A live result the user wants in the library: it waits for review (#173)."""
        with self._as_user() as conn:
            conn.execute("insert into public.research_suggestions (pmid, title) values (%s, %s)"
                         " on conflict (user_id, pmid) do nothing", (pmid, title))

    QUEUE_TIMEOUT = "1s"  # a slow or locked table must not hold up a reply for long

    def queue_research_intake(self, pmids: list[str], scores: list[float], topic: str) -> None:
        """Queue good live papers for the library draft script (research_intake.py),
        in one call. Runs as the connection's own role, NOT as the signed-in user:
        the function is in the `private` schema and no app role can execute it, so
        no client can call it. It validates its arguments and skips library papers;
        it keeps no user id. Needs migration 20261221120000_research_intake.sql."""
        with self.conn.transaction():
            self.conn.execute(f"set local statement_timeout = '{self.QUEUE_TIMEOUT}'")
            self.conn.execute("select private.queue_research_intake(%s::text[], %s::double precision[], %s)",
                              (list(pmids), list(scores), topic))

    def research_paper(self, claim_id: str) -> dict | None:
        """One claim with its paper, for the paper sheet (#171): the claim, the
        paper's summary, evidence grade and reason, limits and its links."""
        with self._as_user() as conn:
            conn.execute(f"set local statement_timeout = '{self.RESEARCH_TIMEOUT}'")
            return conn.execute(
                "select c.id as claim_id, c.text as claim, c.context, c.evidence as claim_evidence,"
                " p.key as paper_key, p.title, p.authors, p.year, p.journal, p.doi, p.pmid, p.url,"
                " p.study_type, p.sample_size, p.population, p.evidence, p.evidence_reason,"
                " p.summary, p.limits"
                " from public.research_claims c join public.research_papers p on p.key = c.paper_key"
                " where c.id = %s", (claim_id,)).fetchone()
