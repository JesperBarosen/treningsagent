"""The qa server (backend/tests/qa_server.py) with one more script for its coach: a message with the
word "plan" proposes a training plan, so that first-day.qa.ts can go through the card and Accept.
Everything else is the qa server's: the real API, a local database and no outside service.

Start it from backend/, with PYTHONPATH=. (first-day.qa.ts says how).
"""

import re
import sys
from datetime import date, timedelta

from tests import qa_server


def plan() -> dict:
    """Four weeks of bouldering, one session a week on today's weekday, so week 1 has one today."""
    today = date.today()
    monday = today - timedelta(days=today.weekday())
    sessions = [{"date": (today + timedelta(weeks=week)).isoformat(), "sport": "climbing", "title": "Easy bouldering",
                 "target": {"duration_min": 40 if week == 3 else 60, "effort": 4}} for week in range(4)]  # week 4 is lighter
    return {"name": "4 weeks of bouldering", "start_date": monday.isoformat(), "weeks": 4,
            "week_meta": [{"index": 4, "kind": "deload"}], "rationale": "One easy session a week to start with.",
            "sessions_per_week": 1, "available_days": [today.strftime("%A").lower()], "injury_or_pain": "none",
            "user_said": [], "sessions": sessions}


class Coach(qa_server.ScriptedCoach):
    def create(self, *, messages, **kwargs):
        said = [m["content"] for m in messages if m["role"] == "user" and isinstance(m["content"], str)]
        if "plan" in re.findall(r"[a-z]+", said[-1].lower()):
            if isinstance(messages[-1]["content"], list):
                return self._message("end_turn", qa_server.say("Here is a plan. Nothing is saved until you tap Accept."))
            return self._call("propose_program", plan())
        return super().create(messages=messages, **kwargs)


qa_server.ScriptedCoach = Coach
sys.exit(qa_server.main())
