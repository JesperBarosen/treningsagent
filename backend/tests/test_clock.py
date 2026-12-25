"""The app's day is the day in Oslo, wherever the server is (Vercel runs in UTC)."""

import re
from datetime import date, datetime, timezone
from pathlib import Path

import chat
import clock
import tools

BACKEND = Path(__file__).resolve().parent.parent
# Every module behind the API, and the evals' runner, which must agree with the coach.
SERVED = ("api", "chat", "conversations", "db", "europepmc", "goals", "gyms", "limits", "log_facts", "pauses", "plans",
          "progression", "research", "rule_proposals", "tools", "training_profile", "evals/run")


def test_new_year_starts_at_midnight_in_oslo():
    assert clock.today(datetime(2026, 12, 31, 22, 59, tzinfo=timezone.utc)) == date(2026, 12, 31)
    assert clock.today(datetime(2026, 12, 31, 23, 30, tzinfo=timezone.utc)) == date(2027, 1, 1)
    # Summer time: two hours ahead.
    assert clock.today(datetime(2027, 7, 1, 22, 30, tzinfo=timezone.utc)) == date(2027, 7, 2)


def test_no_served_module_reads_the_servers_date():
    found = [name for name in SERVED
             if re.search(r"\bdate\.today\(\)|datetime\.now\(\)", (BACKEND / f"{name}.py").read_text(encoding="utf-8"))]
    assert found == []


def test_the_coach_and_its_tools_use_the_same_day(store, monkeypatch):
    monkeypatch.setattr(clock, "today", lambda now=None: date(2027, 1, 1))
    assert "Today is 2027-01-01." in chat.turn_context(store, False)
    tools.log_session(store, "running", "2027-01-01", 30, 4, distance_km=5)
    assert [s["date"] for s in tools.get_history(store, 1)] == ["2027-01-01"]
    assert tools.get_training_load(store, 1)["daily"][-1]["date"] == "2027-01-01"
    assert tools.calculate_progression(store, 1)["today"] == "2027-01-01"
