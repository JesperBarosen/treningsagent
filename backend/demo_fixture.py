"""Make the public demo's data in frontend/lib/demo/data: day-0.json (Monday) to
day-6.json (Sunday), what the API answers for a made-up athlete on each weekday,
and research.json, the papers behind every source chip.

    cd backend && uv run python -m demo_fixture

Run it again when a tool, a rule or the API's shapes change: a test compares the
files with what this makes. Then `python -m demo_record` if the coach changed.

The athlete runs and climbs, and is in week 6 of a 12-week half marathon plan.
All seven files show the same week, so the app moves every date by whole weeks
and every number, weekday and trend stays right. The answers come from the
functions behind the API's routes, on the in-memory test store: no database, no
key, no real person.

    {"made_on": "2026-12-22", "date_keys": [...], "responses": {"sessions": ..., ...}}

`date_keys` are the keys whose text is a date (or a time that starts with one).
In these files no other text holds a date. research.json is GET
/research/claims/{id} for the whole library, by claim id; its dates never move.
"""

import json
import random
import re
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import api
import clock
import plans
import research_library
import research_load
import tools
import training_profile

BACKEND = Path(__file__).resolve().parent
DATA = BACKEND.parent / "frontend" / "lib" / "demo" / "data"
MONDAY = date(2026, 12, 21)  # the week every file and every recorded answer is made in
SEED = "demo athlete"
HISTORY_WEEKS = 5  # logged weeks before the plan
PLAN_WEEK = 6      # the plan's week that MONDAY starts
PLAN_START = MONDAY - timedelta(weeks=PLAN_WEEK - 1)
DATE_KEYS = ["created_at", "created_on", "date", "end_date", "last_session", "start_date", "target_date", "today",
             "updated_at", "week_start"]


# --- The clock --------------------------------------------------------------------------

@contextmanager
def fixed_today(day: date) -> Iterator[None]:
    """The backend's modules see `day` as today. Each reads `date.today()` from
    its own `date`, so this swaps that name in all of them, and back. The ones
    behind the API ask clock.today() instead."""
    class Instances(type):
        def __instancecheck__(cls, value):  # a plain date is still a date
            return isinstance(value, date)

    class FixedDate(date, metaclass=Instances):
        @classmethod
        def today(cls) -> date:
            return day

    swapped = [m for name, m in list(sys.modules.items())
               if name != __name__ and isinstance(getattr(m, "date", None), type) and issubclass(m.date, date)
               and getattr(m, "__file__", None) and Path(m.__file__).resolve().parent == BACKEND]
    before = [m.date for m in swapped]
    for m in swapped:
        m.date = FixedDate
    real_today, clock.today = clock.today, lambda now=None: day
    try:
        yield
    finally:
        clock.today = real_today
        for m, was in zip(swapped, before):
            m.date = was


# --- The athlete ------------------------------------------------------------------------

# km on Tuesday, Thursday and Sunday, per week. The plan's weeks keep to the load
# rules (propose_program checks them); its last Sunday is the race itself.
HISTORY_KM = [(6, 6, 12), (6, 6, 13), (6, 6, 14), (6, 6, 15.5), (6, 6, 15.5)]
PLAN_KM = [(6, 8, 16), (7, 8, 17), (8, 9, 18), (6, 7, 12), (8, 10, 18), (9, 10, 19), (10, 11, 20), (7, 8, 14),
           (11, 12, 20), (12, 12, 21), (7, 8, 13), (5, 4, 0)]
DELOAD, TAPER = (4, 8), (11, 12)
NOT_DONE = (3, "climbing", 2)  # the one planned session that was not done: week, sport, weekday
QUALITY = [("tempo", "Tempo run", "20 min at half marathon pace in the middle, the rest easy"),
           ("intervals", "Intervals", "5 x 800 m at 10 km pace, 90 s jog rest"),
           ("strides", "Easy run with strides", "Easy, then 6 x 20 s fast with full recovery")]
STRENGTH = [("Squat", 5, 60), ("Pull-up", 6, None)]


def _pace(weeks_in: float) -> float:
    """Easy pace in min/km: from 6:17 to about 5:45 over the 10 weeks."""
    return 6.28 - 0.055 * weeks_in


def _run(kind: str, km: float, week: int) -> dict:
    faster = {"easy": 0, "long": -0.1, "strides": 0.1, "tempo": 0.15, "intervals": 0.15}[kind]
    return {"distance_km": km, "duration_min": round(km * (_pace(week) - faster)),
            "effort": {"easy": 4, "long": 6, "strides": 5, "tempo": 7, "intervals": 8}[kind]}


def _strength_values(template: dict, week: int) -> dict:
    field = next(f for f in template["fields"] if f["type"] == "exercises")
    value = {o["label"]: o["value"] for o in field["options"]}
    return {field["key"]: [
        {"exercise": value[name], "sets": [{"reps": reps, **({"load": kg + 2.5 * (week // 2)} if kg else {})}] * 3}
        for name, reps, kg in STRENGTH]}


def plan_sessions(templates: dict[str, dict]) -> list[dict]:
    """The plan's sessions, as propose_program takes them."""
    out = []
    for i, (tue, thu, sun) in enumerate(PLAN_KM):
        week, light = i + 1, i + 1 in DELOAD + TAPER
        kind, title, workout = QUALITY[2] if light else QUALITY[i % 3]
        n = HISTORY_WEEKS + i

        def add(weekday, sport, title, target, template=None):
            out.append({"date": (PLAN_START + timedelta(weeks=i, days=weekday)).isoformat(), "sport": sport,
                        "title": title, "target": target,
                        **({"template_id": templates[template]["id"]} if template else {})})

        add(0, "other", "Mobility", {"duration_min": 15, "effort": 2, "values": {
            "routine": "Hips, ankles and shoulders, slow and easy"}}, "Mobility")
        add(1, "running", title, {**_run(kind, tue, n), "session_type": kind, "workout": workout})
        add(2, "climbing", "Bouldering", {"duration_min": 60 if light else 90, "effort": 5 if light else 7,
                                          "grades": [{"grade": "blue", "count": 4},
                                                     {"grade": "purple", "count": 1 if light else 3}]})
        add(3, "running", "Easy run", {**_run("easy", thu, n), "session_type": "easy"})
        if week != len(PLAN_KM):  # the last weekend is for the race
            add(4, "strength", "Strength", {"duration_min": 30 if light else 40, "effort": 4 if light else 6,
                                            "values": _strength_values(templates["Strength"], n)}, "Strength")
            add(5, "climbing", "Easy bouldering", {"duration_min": 60 if light else 75, "effort": 5,
                                                   "workout": "Many easy problems, good footwork, no limit tries"})
            add(6, "running", "Long run", {**_run("long", sun, n), "session_type": "long"})
    return out


def _climbs(rng: random.Random, week: int, hard: bool) -> list[dict]:
    """Greens and blues go; purples more and more often; one go at a red, not yet sent."""
    def climb(grade, sent, tries):
        return {"grade": grade, "style": "boulder", "sent": sent, "attempts": tries}
    out = [climb("green", True, 1), climb("green", True, 1)]
    out += [climb("blue", True, 1 if rng.random() < 0.4 + 0.03 * week else 2) for _ in range(3)]
    purples = 3 if hard else 1
    sends = round(purples * (0.25 + 0.05 * week) + rng.uniform(-0.4, 0.4))
    for i in range(purples):
        out.append(climb("purple", i < sends, rng.randint(1, 3) if i < sends else rng.randint(3, 5)))
    if hard and week % 2:
        out.append(climb("red", False, 1))
    return out


NOTES = {"easy": ["Easy, could talk the whole way", None, "Loop by the river"],
         "long": ["Long and steady", "Felt good at the end", None],
         "tempo": ["The tempo part felt controlled"], "intervals": ["Even splits"], "strides": [None],
         "climbing": ["Worked on footwork", None, "Tried the new set", "Good session on the steep wall"]}


def _done(rng: random.Random, sport: str, target: dict, week: int, hard: bool = True) -> dict:
    """What was logged for a session: near its target, never exactly it."""
    kind = target.get("session_type")
    out = {"effort": max(1, min(10, target["effort"] + rng.choice([-1, 0, 0, 0, 1])))}
    if sport == "running":
        out |= {"distance_km": target["distance_km"],
                "duration_min": round(target["duration_min"] * rng.uniform(0.985, 1.015)),
                "elevation_m": rng.choice([20, 35, 50, 80])}
    else:
        out["duration_min"] = target["duration_min"] + rng.choice([-5, 0, 0, 5])
    if sport == "climbing":
        out["climbs"] = _climbs(rng, week, hard)
    if target.get("values"):
        out["values"] = target["values"]
    note = rng.choice(NOTES.get(kind or sport, [None]))
    tag = rng.choice([None] * 6 + ["felt_strong", "tired"])
    return out | ({"notes": note} if note else {}) | ({"tags": [tag]} if tag else {})


def _history() -> Iterator[tuple[date, str, dict, int, bool]]:
    """(day, sport, target, week, hard) for the weeks before the plan."""
    for week, km in enumerate(HISTORY_KM):
        monday = PLAN_START - timedelta(weeks=HISTORY_WEEKS - week)
        for weekday, kind, distance in ((1, "strides" if week % 2 else "easy", km[0]), (3, "easy", km[1]),
                                        (6, "long", km[2])):
            yield monday + timedelta(days=weekday), "running", {
                **_run(kind, distance, week), "session_type": kind}, week, True
        yield monday + timedelta(days=2), "climbing", {"duration_min": 90, "effort": 7}, week, True
        if week % 3:
            yield monday + timedelta(days=5), "climbing", {"duration_min": 75, "effort": 5}, week, False


def athlete(store, today: date = MONDAY, *, with_plan: bool = True):
    """Fill an empty store with the athlete as of `today`, through the app's own
    tools. The same sessions with and without the plan, so an answer recorded
    without it (the app proposes no plan while one is active) fits the fixtures."""
    templates = {t["name"]: t for t in tools.add_starters(store, ["Strength", "Mobility"])}
    store.save_profile(training_profile.validate_changes({
        "climbing_level": "V3", "goals_note": "First half marathon, and a first red boulder",
        "onboarding": "done"}))

    def log(day: date, sport: str, target: dict, week: int, hard: bool, template_id=None) -> dict:
        rng = random.Random(f"{SEED} {day - MONDAY} {sport}")  # the same in every file
        made = _done(rng, sport, target, week, hard)
        return tools.log_session(store, sport, day.isoformat(),
                                 **({"template_id": template_id} if template_id else {}), **made)

    for day, sport, target, week, hard in sorted(_history(), key=lambda h: h[0]):
        log(day, sport, target, week, hard)
    race = tools.set_goal(store, "run_pace", band="over_15km", target_pace=5.5, today=PLAN_START,
                          target_date=(PLAN_START + timedelta(weeks=len(PLAN_KM), days=-1)).isoformat())
    tools.set_goal(store, "climb_grade", grade="red", climb_mode="send", today=PLAN_START)

    sessions = plan_sessions(templates)
    planned: dict[tuple[str, str], int] = {}
    if with_plan:
        # Through the coach's tool, so the plan passes every rule a real one must.
        proposal = plans.propose_program(
            store, PLAN_START, name="Half marathon and a red", start_date=PLAN_START.isoformat(), goal_id=race["id"],
            week_meta=[{"index": w, "kind": "deload"} for w in DELOAD] + [{"index": w, "kind": "taper"} for w in TAPER],
            rationale="Running starts at your recent 28 km a week and grows at most 10% a week (L1b, P29). Every "
                      "4th week is lighter (L2, P27), and the last two weeks taper before the race (L3, P34).",
            sessions=sessions, sessions_per_week=7, available_days=list(plans.WEEKDAYS), injury_or_pain="none")
        plan = plans.create_plan(store, proposal["accept"], today=PLAN_START)
        planned = {(p["date"], p["sport"]): p["id"] for p in plan["sessions"]}
    for s in sessions:
        day = date.fromisoformat(s["date"])
        week = (day - PLAN_START).days // 7
        if day >= today or (week + 1, s["sport"], day.weekday()) == NOT_DONE:
            continue
        logged = log(day, s["sport"], s["target"], HISTORY_WEEKS + week, s["title"] == "Bouldering", s.get("template_id"))
        if with_plan:
            plans.link_after_logging(store, logged, planned[s["date"], s["sport"]])
    return store


# --- What the API answers ------------------------------------------------------------------

class PaperFiles:
    """The research library from its files, for GET /research/claims/{id}."""

    def __init__(self):
        self.rows = {}
        for path in sorted(research_library.PAPERS_DIR.glob("*.yaml")):
            paper, claims, _ = research_load.paper_rows(research_library.read_paper(path))
            for c in claims:
                self.rows[c["id"]] = {
                    "claim_id": c["id"], "claim": c["text"], "context": c["context"], "claim_evidence": c["evidence"],
                    "paper_key": paper["key"],
                    **{k: paper[k] for k in ("title", "authors", "year", "journal", "doi", "pmid", "url", "study_type",
                                             "sample_size", "population", "evidence", "evidence_reason", "summary",
                                             "limits")}}

    def research_paper(self, claim_id: str) -> dict | None:
        row = self.rows.get(claim_id)
        return dict(row) if row else None


def papers() -> dict[str, dict]:
    """GET /research/claims/{id} for every claim: the sheet behind a source chip."""
    files = PaperFiles()
    return {i: api.get_research_claim(i, files) for i in sorted(files.rows)}


def responses(store) -> dict:
    """Every GET the demo's screens make, from the routes' own functions."""
    return {
        "sessions": api.get_sessions(366, store),
        "training_load": api.get_training_load(8, None, True, store),
        "progression": api.get_progression(8, store),
        "plans": api.get_plans(store),
        "pause": api.get_pause(store),
        "goals": api.get_goals(store),
        "profile": api.get_profile(store),
        "gyms": api.get_gyms(store),
        "templates": api.get_templates(store),
        "exercises": api.get_exercises(store),
        "rule_proposals": api.get_rule_proposals(store),
        "research_rules": api.get_research_rules(store),
    }


def build(weekday: int) -> dict:
    """The file for a weekday, 0 = Monday."""
    if str(BACKEND / "tests") not in sys.path:
        sys.path.insert(0, str(BACKEND / "tests"))
    from conftest import FakeStore

    today = MONDAY + timedelta(days=weekday)
    with fixed_today(today):
        store = FakeStore()
        store.now = datetime(today.year, today.month, today.day, 7, tzinfo=timezone.utc)
        athlete(store, today)
        for plan in store.plan_rows:  # the fake's own fixed time says another day
            plan["created_at"] = f"{PLAN_START.isoformat()}T07:00:00+00:00"
        return {"made_on": today.isoformat(), "date_keys": DATE_KEYS, "responses": responses(store)}


def text(data: dict, nested: str = "responses") -> str:
    """JSON with one line per response (or item of `nested`), so the file is small and a diff still readable."""
    def dump(value) -> str:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    def lines(values: dict | list) -> str:
        if isinstance(values, list):
            return "[\n" + ",\n".join(map(dump, values)) + "\n]"
        return "{\n" + ",\n".join(f"{dump(k)}:{lines(v) if k == nested else dump(v)}" for k, v in values.items()) + "\n}"
    return lines(data) + "\n"


# --- Prose that a moved date would make wrong ---------------------------------------------------

_MONTHS = ("January February March April May June July August September October November December "
           "Jan Feb Mar Apr Jun Jul Aug Sept Sep Oct Nov Dec").split()
_DAY_WORD = re.compile(rf"\d{{4}}-\d{{2}}-\d{{2}}|\b(?:{'|'.join(_MONTHS)})\b"
                       rf"|(?i:\b(?:{'|'.join(plans.WEEKDAYS)}|today|tonight|tomorrow|yesterday)\b)")
# Data and fixed explanations, not prose: a weekday field stays right, and the
# trend rule's "today" is whatever day it is read.
_NOT_PROSE = {"weekday", "state", "preferred_days", "available_days", "trend_rule", *DATE_KEYS}


def day_words(value, key: str | None = None) -> list[tuple[str, str]]:
    """(word, the text it is in) for each date, month or weekday named in prose."""
    if isinstance(value, dict):
        return [w for k, v in value.items() for w in day_words(v, k)]
    if isinstance(value, list):
        return [w for v in value for w in day_words(v, key)]
    if isinstance(value, str) and key not in _NOT_PROSE:
        return [(m.group(), value) for m in _DAY_WORD.finditer(value)]
    return []


def main() -> int:
    DATA.mkdir(parents=True, exist_ok=True)
    files = {f"day-{n}": build(n) for n in range(7)} | {"research": papers()}
    for name, data in files.items():
        path = DATA / f"{name}.json"
        path.write_text(text(data), encoding="utf-8", newline="\n")
        print(f"{path.name}: {path.stat().st_size / 1000:.0f} kB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
