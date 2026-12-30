import json
import uuid
import os
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest
from anthropic.types import Message

import chat

# The tests say date.today() for the app's day, which is the day in Oslo (clock.py).
# CI runs in UTC, where the two differ for an hour or two each night. Windows has
# no tzset, and the PC's own zone is used there.
if hasattr(time, "tzset"):
    os.environ["TZ"] = "Europe/Oslo"
    time.tzset()


@pytest.fixture(autouse=True)
def no_voyage_key(monkeypatch):
    """No test calls Voyage by accident (a loaded .env would give search a key);
    a test that wants the key sets it itself, or passes a fake client."""
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)


@pytest.fixture(autouse=True)
def no_sentry_key(monkeypatch):
    """No test tells the maintainer of a fault it made up; tests/test_alerts.py has a Sentry of its own."""
    monkeypatch.delenv("SENTRY_DSN", raising=False)


@pytest.fixture(autouse=True)
def no_second_look(monkeypatch):
    """The fake client has one response per call, so a test asks for the second look
    at an answer about research itself (tests/test_no_overstating.py)."""
    import chat
    monkeypatch.setattr(chat, "CHECK_ANSWERS", False)


class FakeStore:
    """In-memory stand-in for db.PostgresStore, so tests need no database."""

    @contextmanager
    def one_transaction(self):
        yield self

    def __init__(self):
        self.email: str | None = None
        self.rows: list[dict] = []
        self.climbs: list[dict] = []
        self.model_calls: list[dict] = []
        # Usage limits (#129, #130): request times, everyone else's calls, the
        # invite list, and the clock the fake stamps rows with.
        self.chat_requests: list = []
        self.profile: dict | None = None  # the training profile (#137)
        self.other_users_calls: list[dict] = []
        self.invited: set[str] = {"me@example.com"}
        self.now = datetime.now(timezone.utc)
        self.pauses: list[dict] = []
        self.goal_rows: list[dict] = []
        self.gym_rows: list[dict] = []
        self.gym_grades: list[dict] = []
        self.template_rows: list[dict] = []
        self.exercise_rows: list[dict] = []
        self.rule_rows: list[dict] = []
        self.note_rows: list[dict] = []  # what the coach remembers (coach_notes.py)
        self.feedback_rows: list[dict] = []
        self.plan_rows: list[dict] = []
        self.planned_rows: list[dict] = []
        self.fail_next_change = False
        # Stored chats (#220): conversation id -> its events, and what the next
        # loads and saves raise (an exception), to stand in for a broken database.
        self.chats: dict[str, list[dict]] = {}
        self.load_error: Exception | None = None
        self.save_error: Exception | None = None
        # chat_runs: message id -> (run id, when its claim ends).
        self.claims: dict[str, tuple[str, float]] = {}
        self.claim_error: Exception | None = None

    def claim_message(self, message_id: str, run_id: str, seconds: float) -> bool:
        if self.claim_error:
            raise self.claim_error
        now = time.perf_counter()
        self.claims = {m: c for m, c in self.claims.items() if c[1] > now}
        if message_id in self.claims:
            return False
        self.claims[message_id] = (run_id, now + seconds)
        return True

    def release_message(self, message_id: str, run_id: str) -> None:
        if self.claims.get(message_id, (None,))[0] == run_id:
            del self.claims[message_id]

    def insert_session(self, row: dict, climbs: list[dict] = ()) -> int:
        session_id = len(self.rows) + 1
        self.rows.append({"id": session_id, **row})
        for climb in climbs:
            self.climbs.append({"id": len(self.climbs) + 1, "session_id": session_id, **climb})
        return session_id

    def sessions_since(self, since: str) -> list[dict]:
        rows = [r for r in self.rows if r["date"] >= since]  # ISO dates sort as strings
        return sorted(rows, key=lambda r: (r["date"], r["id"]))

    def first_session_date(self, sport: str | None = None) -> str | None:
        return min((r["date"] for r in self.rows if sport is None or r["sport"] == sport), default=None)

    def climbs_since(self, since: str) -> list[dict]:
        ids = {r["id"] for r in self.sessions_since(since)}
        return [c for c in self.climbs if c["session_id"] in ids]

    def get_session(self, session_id: int) -> dict | None:
        return next((dict(r) for r in self.rows if r["id"] == session_id), None)

    def update_session(self, session_id: int, row: dict, climbs: list[dict] | None) -> bool:
        current = next((r for r in self.rows if r["id"] == session_id), None)
        if current is None:
            return False
        current.update(row)
        if climbs is not None:
            self.climbs = [c for c in self.climbs if c["session_id"] != session_id]
            for climb in climbs:
                self.climbs.append({"id": len(self.climbs) + 1, "session_id": session_id,
                                    **climb})
        return True

    def delete_session(self, session_id: int) -> bool:
        before = len(self.rows)
        self.rows = [r for r in self.rows if r["id"] != session_id]
        self.climbs = [c for c in self.climbs if c["session_id"] != session_id]
        for p in self.planned_rows:  # planned_sessions.session_id: on delete set null
            if p.get("session_id") == session_id:
                p["session_id"] = None
        return len(self.rows) < before

    def pauses_since(self, since: str) -> list[dict]:
        return [dict(p) for p in self.pauses if not p["ended_on"] or p["ended_on"] >= since]

    def active_pause(self) -> dict | None:
        return next((dict(p) for p in self.pauses if not p["ended_on"]), None)

    def start_pause(self, row: dict) -> dict:
        if self.active_pause():
            raise ValueError("a pause is already on")
        pause = {"id": len(self.pauses) + 1, **row, "ended_on": None, "resume_choice": None}
        self.pauses.append(pause)
        return dict(pause)

    def update_pause(self, changes: dict) -> dict | None:
        for p in self.pauses:
            if not p["ended_on"]:
                p.update(changes)
                return dict(p)
        return None

    def end_pause(self, ended_on: str, resume_choice: str) -> dict | None:
        for p in self.pauses:
            if not p["ended_on"]:
                p.update(ended_on=ended_on, resume_choice=resume_choice)
                return dict(p)
        return None

    def goals(self) -> list[dict]:
        return [dict(g) for g in self.goal_rows]

    def insert_goal(self, row: dict) -> dict:
        goal = {"id": len(self.goal_rows) + 1, "status": "active", "achieved_on": None,
                "start_pace": None, **row}
        self.goal_rows.append(goal)
        return dict(goal)

    def update_goal(self, goal_id: int, changes: dict) -> dict | None:
        goal = next((g for g in self.goal_rows if g["id"] == goal_id), None)
        if goal is None:
            return None
        goal.update(changes)
        return dict(goal)

    def delete_goal(self, goal_id: int) -> bool:
        before = len(self.goal_rows)
        self.goal_rows = [g for g in self.goal_rows if g["id"] != goal_id]
        return len(self.goal_rows) < before

    # --- Gyms (#98) ---
    def gyms(self) -> list[dict]:
        return [{**g, "grades": [dict(x) for x in self.gym_grades if x["gym_id"] == g["id"]]}
                for g in self.gym_rows]

    def _gym(self, gym_id: int) -> dict | None:
        return next((g for g in self.gyms() if g["id"] == gym_id), None)

    def _write_colours(self, gym_id: int, colours: list[dict]) -> None:
        keep = {c["id"] for c in colours if c.get("id")}
        for x in [x for x in self.gym_grades if x["gym_id"] == gym_id and x["id"] not in keep]:
            if any(c.get("gym_grade_id") == x["id"] for c in self.climbs) or any(
                    g.get("gym_grade_id") == x["id"] for g in self.goal_rows):
                raise ValueError("a colour that climbs or goals use can't be deleted; archive it")
            self.gym_grades.remove(x)
        for c in colours:
            row = {k: c[k] for k in ("position", "name", "colour", "range_low", "range_high")}
            existing = next((x for x in self.gym_grades if x["id"] == c.get("id")), None)
            if c.get("id") and (existing is None or existing["gym_id"] != gym_id):
                raise ValueError(f"colour {c['id']} is not part of this gym")
            archived_at = (existing or {}).get("archived_at") or "2026-11-16T00:00:00Z" \
                if c.get("archived") else None
            if existing:
                existing.update(row, archived_at=archived_at)
            else:
                self.gym_grades.append({"id": len(self.gym_grades) + 1000, "gym_id": gym_id,
                                        **row, "archived_at": archived_at})

    def insert_gym(self, row: dict, colours: list[dict]) -> dict:
        gym_id = len(self.gym_rows) + 1
        self.gym_rows.append({"id": gym_id, **row, "archived_at": None})
        self._write_colours(gym_id, colours)
        return self._gym(gym_id)

    def update_gym(self, gym_id: int, row: dict, colours: list[dict] | None) -> dict | None:
        gym = next((g for g in self.gym_rows if g["id"] == gym_id), None)
        if gym is None:
            return None
        row = dict(row)
        if "archived" in row:
            row["archived_at"] = "2026-11-16T00:00:00Z" if row.pop("archived") else None
        gym.update(row)
        if colours is not None:
            self._write_colours(gym_id, colours)
        return self._gym(gym_id)

    def delete_gym(self, gym_id: int) -> bool:
        if any(c.get("gym_id") == gym_id for c in self.climbs) or any(
                g.get("gym_id") == gym_id for g in self.goal_rows):
            raise ValueError("a gym that climbs or goals use can't be deleted; archive it")
        before = len(self.gym_rows)
        self.gym_rows = [g for g in self.gym_rows if g["id"] != gym_id]
        self.gym_grades = [x for x in self.gym_grades if x["gym_id"] != gym_id]
        return len(self.gym_rows) < before

    def last_gym_id(self) -> int | None:
        dated = [(next(r["date"] for r in self.rows if r["id"] == c["session_id"]), c["id"], c["gym_id"])
                 for c in self.climbs if c.get("gym_id") is not None]
        return max(dated)[2] if dated else None

    # --- Session templates (#100) ---
    def templates(self) -> list[dict]:
        return [json.loads(json.dumps(t)) for t in self.template_rows]

    def insert_template(self, row: dict) -> dict:
        t = {"id": len(self.template_rows) + 1, "archived_at": None, "position": 0, **row}
        self.template_rows.append(t)
        return json.loads(json.dumps(t))

    def update_template(self, template_id: int, row: dict) -> dict | None:
        t = next((t for t in self.template_rows if t["id"] == template_id), None)
        if t is None:
            return None
        row = dict(row)
        if "archived" in row:
            t["archived_at"] = (t["archived_at"] or "2026-11-16T00:00:00Z") if row.pop("archived") else None
        t.update(row)
        return json.loads(json.dumps(t))

    def delete_template(self, template_id: int) -> bool:
        if any(r.get("template_id") == template_id for r in self.rows + self.planned_rows):
            raise ValueError("a template that sessions or plans use can't be deleted; archive it")
        before = len(self.template_rows)
        self.template_rows = [t for t in self.template_rows if t["id"] != template_id]
        return len(self.template_rows) < before

    def template_value_keys(self, template_id: int) -> set[str]:
        return {k for r in self.rows if r.get("template_id") == template_id
                for k in (r.get("custom_values") or {})}

    # --- Rule proposals (rule_proposals.py) ---
    def rule_proposals(self) -> list[dict]:
        return sorted((dict(r) for r in self.rule_rows), key=lambda r: -r["id"])

    def insert_rule_proposal(self, row: dict) -> dict:
        r = {**row, "id": len(self.rule_rows) + 1, "status": "pending", "created_at": self.now,
             "decided_at": None}
        self.rule_rows.append(r)
        return dict(r)

    def decide_rule_proposal(self, proposal_id: int, status: str, when, replaced: list[int],
                             was: str) -> dict:
        """As db.PostgresStore: one transaction, the row only from `was`, and
        the unique index (one approved row per rule) as a ValueError."""
        before = [dict(r) for r in self.rule_rows]
        for r in self.rule_rows:
            if r["id"] in replaced and r["status"] == "approved":
                r.update(status="replaced", decided_at=when)
        r = next((r for r in self.rule_rows if r["id"] == proposal_id and r["status"] == was), None)
        if r is not None:
            r.update(status=status, decided_at=when)
        if r is None or sum(x["status"] == "approved" and x["rule"] == r["rule"] for x in self.rule_rows) > 1:
            self.rule_rows[:] = before  # rolled back
            raise ValueError("this proposal was decided meanwhile" if r is None
                             else "another source for this rule was approved at the same moment")
        return dict(r)

    # --- What the coach remembers (coach_notes.py) ---
    def coach_notes(self) -> list[dict]:
        return [dict(n) for n in self.note_rows]

    def insert_feedback(self, row: dict, limit: int, since) -> str | None:
        if len(self.feedback_rows) >= limit:
            return None
        self.feedback_rows.append({"id": str(uuid.uuid4()), **row})
        return self.feedback_rows[-1]["id"]

    def insert_note(self, row: dict, limit: int) -> dict:
        if len(self.note_rows) >= limit:
            raise ValueError(f"there are already {limit} notes, the most the app keeps: delete one first")
        note = {"id": max((n["id"] for n in self.note_rows), default=0) + 1, **row}
        self.note_rows.append(note)
        return dict(note)

    def update_note(self, note_id: int, changes: dict) -> dict | None:
        note = next((n for n in self.note_rows if n["id"] == note_id), None)
        if note is not None:
            note.update(changes)
        return dict(note) if note is not None else None

    def delete_note(self, note_id: int) -> bool:
        before = len(self.note_rows)
        self.note_rows = [n for n in self.note_rows if n["id"] != note_id]
        return len(self.note_rows) < before

    # --- Exercise library ---
    def exercises(self) -> list[dict]:
        return sorted((dict(e) for e in self.exercise_rows), key=lambda e: (e["name"].lower(), e["id"]))

    def _name_taken(self, name: str, but: int | None = None) -> bool:
        return any(e["name"].lower() == name.lower() and not e["archived_at"] and e["id"] != but
                   for e in self.exercise_rows)

    def insert_exercise(self, name: str) -> dict:
        if self._name_taken(name):
            raise ValueError(f"you already have an exercise called {name!r}")
        e = {"id": len(self.exercise_rows) + 1, "name": name, "archived_at": None}
        self.exercise_rows.append(e)
        return dict(e)

    def update_exercise(self, exercise_id: int, changes: dict) -> dict | None:
        e = next((e for e in self.exercise_rows if e["id"] == exercise_id), None)
        if e is None:
            return None
        changes = dict(changes)
        archived = e["archived_at"]
        if "archived" in changes:
            archived = (archived or "2026-12-05T00:00:00Z") if changes.pop("archived") else None
        name = changes.get("name", e["name"])
        if not archived and self._name_taken(name, but=exercise_id):
            raise ValueError(f"you already have an exercise called {name!r}")
        e.update(name=name, archived_at=archived)
        return dict(e)

    # --- Training plans (#116) ---
    # Mirrors the database: one active or paused plan per user, at most one
    # planned session per logged session, rows copied in and out.
    def plans(self) -> list[dict]:
        return sorted((json.loads(json.dumps(p)) for p in self.plan_rows),
                      key=lambda p: (p["start_date"], p["id"]), reverse=True)

    def _one_current(self, plan_id: int | None, status: str) -> None:
        if status in ("active", "paused") and any(
                p["status"] in ("active", "paused") and p["id"] != plan_id for p in self.plan_rows):
            raise RuntimeError("there is already an active plan; leave or finish it first")

    def _all_or_nothing(self, write):
        saved = json.loads(json.dumps((self.plan_rows, self.planned_rows)))
        try:
            out = write()
            if self.fail_next_change:  # tests: a write fails halfway
                self.fail_next_change = False
                raise ValueError("a write failed")
            return out
        except Exception:
            self.plan_rows, self.planned_rows = saved
            raise

    def _end_plan(self, ends: dict | None) -> None:
        if ends:
            if not any(p["id"] == ends["id"] and p["status"] in ("active", "paused") for p in self.plan_rows):
                raise RuntimeError("the current plan has changed since this card; reload and try again")
            self.update_plan(ends["id"], {k: v for k, v in ends.items() if k != "id"})

    def restore_plan(self, plan_id: int, ends: dict | None, status: str = "active") -> dict:
        return self._all_or_nothing(lambda: (self._end_plan(ends), self.update_plan(plan_id, {"status": status, "ended_on": None}))[1])

    def insert_plan(self, row: dict, sessions: list[dict], ends: dict | None = None) -> dict:
        return self._all_or_nothing(lambda: (self._end_plan(ends), self._insert_plan(row, sessions))[1])

    def _insert_plan(self, row: dict, sessions: list[dict]) -> dict:
        plan = {"id": len(self.plan_rows) + 1, "status": "active", "ended_on": None, "load_choice": None,
                "created_at": "2026-11-18T00:00:00+00:00", **json.loads(json.dumps(row))}
        self._one_current(None, plan["status"])
        self.plan_rows.append(plan)
        for s in sessions:
            self.insert_planned({**s, "plan_id": plan["id"]})
        return json.loads(json.dumps(plan))

    def update_plan(self, plan_id: int, changes: dict) -> dict | None:
        plan = next((p for p in self.plan_rows if p["id"] == plan_id), None)
        if plan is None:
            return None
        self._one_current(plan_id, changes.get("status", plan["status"]))
        plan.update(json.loads(json.dumps(changes)))
        return json.loads(json.dumps(plan))

    def apply_plan_changes(self, plan_id: int, version: str, fingerprint, plan_changes: dict,
                           updates: list, inserts: list[dict]) -> dict:
        """An accepted change proposal (#131), all or nothing, like the database's
        transaction: refused if the plan's fingerprint no longer matches."""
        plan = next((p for p in self.plan_rows if p["id"] == plan_id), None)
        if plan is None:
            raise LookupError(f"plan {plan_id} not found")
        if fingerprint(json.loads(json.dumps(plan)), self.planned_sessions(plan_id=plan_id)) != version:
            raise RuntimeError("the plan has changed since this proposal; ask the coach again")
        saved = json.loads(json.dumps((self.plan_rows, self.planned_rows)))
        try:
            if self.fail_next_change:  # tests: a write fails halfway
                self.fail_next_change = False
                for planned_id, changes in updates[:1]:
                    self.update_planned(planned_id, changes)
                raise ValueError("a write failed")
            for planned_id, changes in updates:
                self.update_planned(planned_id, changes)
            for row in inserts:
                self.insert_planned({**row, "plan_id": plan_id})
            return self.update_plan(plan_id, plan_changes)
        except Exception:
            self.plan_rows, self.planned_rows = saved
            raise

    def planned_sessions(self, plan_id: int | None = None, since: str | None = None,
                         until: str | None = None) -> list[dict]:
        rows = [p for p in self.planned_rows if (plan_id is None or p["plan_id"] == plan_id)
                and (since is None or p["date"] >= since) and (until is None or p["date"] <= until)]
        return [json.loads(json.dumps(p)) for p in sorted(rows, key=lambda p: (p["date"], p["slot"], p["id"]))]

    def get_planned(self, planned_id: int) -> dict | None:
        p = next((p for p in self.planned_rows if p["id"] == planned_id), None)
        return json.loads(json.dumps(p)) if p else None

    def insert_planned(self, row: dict) -> dict:
        p = {"id": len(self.planned_rows) + 1, "plan_id": None, "slot": 0, "status": "planned",
             "skip_reason": None, "session_id": None, "target": {}, **json.loads(json.dumps(row))}
        ended = {x["id"] for x in self.plan_rows if x["status"] not in ("active", "paused")}
        if p["plan_id"] not in ended and any(x["date"] == p["date"] and x["slot"] == p["slot"] and x["plan_id"] not in ended
                                             for x in self.planned_rows):
            raise AssertionError("two planned sessions in one slot")  # plans.slots must prevent it
        self.planned_rows.append(p)
        return json.loads(json.dumps(p))

    def update_planned(self, planned_id: int, changes: dict) -> dict | None:
        p = next((p for p in self.planned_rows if p["id"] == planned_id), None)
        if p is None:
            return None
        linked = changes.get("session_id")
        if linked is not None and any(x["session_id"] == linked and x["id"] != planned_id for x in self.planned_rows):
            raise AssertionError("session_id is unique")  # plans.link_planned must prevent it
        p.update(json.loads(json.dumps(changes)))
        return json.loads(json.dumps(p))

    def delete_planned(self, planned_id: int) -> bool:
        before = len(self.planned_rows)
        self.planned_rows = [p for p in self.planned_rows if p["id"] != planned_id]
        return len(self.planned_rows) < before

    # --- Training profile (#137) ---
    def get_profile(self) -> dict | None:
        return json.loads(json.dumps(self.profile)) if self.profile is not None else None

    def save_profile(self, changes: dict) -> dict:
        import training_profile
        given = {"longest_run_on": self.now.date().isoformat()} if changes.get("longest_run_km") else {}
        self.profile = {**training_profile.EMPTY, **(self.profile or {}), **json.loads(json.dumps(changes)), **given,
                        "updated_at": self.now.isoformat()}
        return self.get_profile()

    # --- Usage limits (#129, #130) ---
    # Counted like the database does: requests and calls carry a time (`now`,
    # which tests move forward), and `other_users_calls` stands in for
    # everyone else's model calls in the global budget.
    def is_invited(self, email: str) -> bool:
        return email in self.invited

    def _calls_since(self, calls: list[dict], since):
        return [c for c in calls if c.get("created_at", self.now) >= since]

    def global_usage(self, month_start, day_start) -> list[dict]:
        cols = ("input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")
        everyone = self.model_calls + self.other_users_calls
        out = []
        for model in sorted({c["model"] for c in everyone}):
            mine = [c for c in everyone if c["model"] == model]
            out.append({"model": model,
                        "month": {k: sum(c.get(k, 0) for c in self._calls_since(mine, month_start)) for k in cols},
                        "day": {k: sum(c.get(k, 0) for c in self._calls_since(mine, day_start)) for k in cols}})
        return out

    def tokens_since(self, since) -> int:
        import limits
        return round(sum(limits.quota_tokens(c) for c in self._calls_since(self.model_calls, since)))

    def plan_readings_since(self, since) -> int:
        import limits
        return sum(c.get("purpose") == limits.PLAN_READING for c in self._calls_since(self.model_calls, since))

    def claim_chat_request(self, limit: int, since):
        recent = sorted(t for t in self.chat_requests if t > since)
        if len(recent) >= limit:
            return recent[0]
        self.chat_requests.append(self.now)
        return None

    def log_model_call(self, call: dict) -> None:
        self.model_calls.append({"created_at": self.now, **call})

    # --- Stored chats (#220), with the same errors as db.PostgresStore ---
    def _chat_time(self) -> str:
        self.now += timedelta(seconds=1)
        return self.now.isoformat()

    def load_conversation(self, conversation_id: str) -> list[dict] | None:
        if self.load_error:
            raise self.load_error
        events = self.chats.get(str(conversation_id))
        return json.loads(json.dumps(events)) if events else None

    def find_chat_message(self, message_id: str) -> str | None:
        if self.load_error:
            raise self.load_error
        return next((cid for cid, events in self.chats.items() for e in events
                     if (e["ui"] or {}).get("message_id") == str(message_id)), None)

    def append_events(self, conversation_id: str, base: int, events: list[dict], create: bool) -> str:
        import conversations
        if self.save_error:
            raise self.save_error
        cid = str(conversation_id)
        if not create and cid not in self.chats:
            raise conversations.Gone
        stored = self.chats.get(cid, [])
        ids = {(e["ui"] or {}).get("message_id") for es in self.chats.values() for e in es} - {None}
        if (create and stored) or base < len(stored) or any((e["ui"] or {}).get("message_id") in ids for e in events):
            raise conversations.Conflict
        when = self._chat_time()
        self.chats[cid] = stored + [{"seq": base + i, "created_at": when, **json.loads(json.dumps(e))}
                                    for i, e in enumerate(events)]
        return when

    def latest_conversation_id(self) -> str | None:
        if self.load_error:
            raise self.load_error
        times = [(e["created_at"], cid) for cid, events in self.chats.items() for e in events
                 if (e["ui"] or {}).get("kind") == "user"]
        return max(times)[1] if times else None

    def conversation_list(self, limit: int) -> list[dict]:
        if self.load_error:
            raise self.load_error
        mine = [(cid, [e for e in events if (e["ui"] or {}).get("kind") == "user"])
                for cid, events in self.chats.items()]
        rows = [{"id": cid, "updated_at": max(e["created_at"] for e in own), "text": own[0]["content"]}
                for cid, own in mine if own]
        return sorted(rows, key=lambda r: r["updated_at"], reverse=True)[:limit]

    def delete_conversation(self, conversation_id: str) -> bool:
        return self.chats.pop(str(conversation_id), None) is not None

    def delete_conversations(self) -> None:
        self.chats.clear()

    # The research library (#170): empty unless a test sets `library`.
    library = None

    def search_research(self, query, embedding, sports, categories, k) -> list[dict]:
        return self.library.search_research(query, embedding, sports, categories, k) if self.library else []

    def research_claims(self, ids: list[str]) -> list[dict]:
        return self.library.research_claims(ids) if self.library else []

    def research_paper(self, claim_id: str) -> dict | None:
        return self.library.research_paper(claim_id) if self.library else None


@pytest.fixture
def store():
    return FakeStore()


def make_message(stop_reason: str, content: list[dict]) -> Message:
    return Message.model_validate({
        "id": "msg_test", "type": "message", "role": "assistant", "model": chat.MODEL,
        "content": content, "stop_reason": stop_reason, "stop_sequence": None,
        "usage": {"input_tokens": 100, "output_tokens": 20},
    })


class FakeClient:
    """Returns canned responses in order and records each request."""

    def __init__(self, *responses: Message):
        self.responses = list(responses)
        self.requests: list[dict] = []
        self.systems: list[str] = []
        self.tools: list[list[str]] = []
        # Every request's arguments, snapshotted (system blocks, tools with
        # their cache_control, the top-level cache_control): prompt caching #142.
        self.calls: list[dict] = []
        self.messages = self  # so client.messages.create(...) works
        self.beta = self  # and client.beta.messages.create(...)

    def with_options(self, **_):
        return self

    def create(self, **kwargs):
        kwargs.pop("timeout", None)  # not JSON; tests/test_turn_limits.py tests it
        self.requests.append(json.loads(json.dumps(kwargs["messages"])))  # snapshot
        system = kwargs["system"]
        # The prompt as text, whether it is a string or a list of blocks.
        self.systems.append(system if isinstance(system, str) else "".join(b["text"] for b in system))
        self.tools.append([t["name"] for t in kwargs["tools"]])
        self.calls.append(json.loads(json.dumps({k: v for k, v in kwargs.items() if k != "messages"})))
        return self.responses.pop(0)
