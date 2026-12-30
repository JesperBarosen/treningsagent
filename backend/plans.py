"""Training plans and planned sessions (#116, docs/training-plans.md).

A plan runs 4 to 12 weeks from a Monday, or 1 to 24 when it is the user's own
(SIZES), and may serve one goal. Its planned
sessions have a day, a sport, an optional template, a title and a target; a
planned session without a plan is a one-off suggestion (#38, Q3). Every
target is optional: "an easy 30-minute run" is a valid target.

This module validates plans and targets and computes planned load
(duration x effort, the same session-RPE the app uses for done load). The
API stores only what the user accepted; the coach's tools (#119) will use the
same validation without storing anything.

Status: only the user's own choices are stored ("planned", "skipped"). Done,
not done and paused are derived when read, in #117.
"""

import hashlib
import json
import re
from collections import Counter
from datetime import date, timedelta
from statistics import median
from typing import NamedTuple

import citations
import clock
import coach_notes
import forms
import goals
import grades
import log_facts

SPORTS = forms.SPORTS
WEEK_KINDS = ("build", "deload", "taper", "test")
PLAN_STATUSES = ("active", "paused", "finished", "left")
CURRENT = ("active", "paused")  # at most one such plan per user (Q3)
SOURCES = ("coach", "user")
MIN_WEEKS, MAX_WEEKS = 4, 12
PER_DAY = 2                     # planned sessions on one day
MAX_SESSIONS = 7 * MAX_WEEKS * PER_DAY


class Sizes(NamedTuple):
    """How large a plan may be. `workout`: the most characters of one session's text."""
    min_weeks: int
    max_weeks: int
    per_day: int
    sessions: int
    workout: int


# The user's own plan keeps the size and the words it has. The database allows the same (20261227090000_user_plans.sql).
SIZES = {"coach": Sizes(MIN_WEEKS, MAX_WEEKS, PER_DAY, MAX_SESSIONS, 160), "user": Sizes(1, 24, 3, MAX_SESSIONS, 3000)}


def sizes(plan: dict | None) -> Sizes:
    """The sizes for this plan, or for a session outside a plan (None): those of the coach's plans."""
    return SIZES.get((plan or {}).get("source"), SIZES["coach"])


MAX_TARGET_BYTES = 8192
MAX_GRADE_TARGETS = 10
# Kinds of run (#135): most volume easy, a long run, and a few quality sessions.
RUN_TYPES = ("easy", "long", "strides", "intervals", "tempo", "recovery")
# Quality sessions (#147): strides (an easy run with short fast pick-ups), tempo, intervals.
QUALITY = ("strides", "intervals", "tempo")
# The starting point (#147): week 1 starts near current form, then grows within
# L1a/L1b. App defaults, not research: the load rules are ceilings on increases,
# and nothing says to start below what the user already does. With reported
# pain or injury the floor is lower, and quality waits.
START_FLOOR = {"long_run": 0.8, "weekly": 0.7}
START_FLOOR_WITH_PAIN = {"long_run": 0.6, "weekly": 0.5}
# After a running break (last run this many days ago, or more): the longest run at most this
# share of the longest one from before. App defaults, the user's decision of 26 December 2026. Not proven.
BREAK_DAYS = 14
AFTER_BREAK = 0.75
HISTORY_DAYS = 60  # far enough back for the longest run before a break of four weeks
MAX_PAIN_FOR_QUALITY = 2  # quality sessions only while pain stays at or below 2/10
# When the weekly increase stays at 10%, also when the user asks to build faster
# (`strict`, strict_limit): pain, an injury in the profile, or an injury break
# that is on or ended this recently. 28 days is an app default with no source.
STRICT_WEEKLY = 0.10
RECENT_INJURY_DAYS = 28
# After an illness break only what was really run counts for this long (hurts_now). An app default, not proven.
RECENT_ILLNESS_DAYS = 14
# Of a usual run, the most on the day after a hard one. This 80 % is our own choice, without a source: no
# study or guideline gives it.
AFTER_HARD = 0.80
SHORTEST_RUN_KM = 1.5     # less room than this is no run (run_room). An app default with no source
MAX_WEEKLY = 0.30         # the most a user can ask for: the app's own maximum


def faster_text(value: float) -> str:
    """The end of L1b's text: what holds above `value`, the default or a number the user approved."""
    most = f"{MAX_WEEKLY:.0%}"
    pain = f"at most {STRICT_WEEKLY:.0%} with pain or a recent injury"
    own = f"{most} is the app's own maximum, not a proven limit"
    if value >= MAX_WEEKLY:
        return f"The same {most} holds over two weeks together, and {pain}. {own}"
    return (f"Up to {most}, over one week or over two, only if you ask to build faster, and never with pain or "
            f"a recent injury{f' ({pain})' if value > STRICT_WEEKLY else ''}. {own}")


PROPOSAL_DAYS = 7         # how long a proposal can be accepted
STATED_RUN_DAYS = 30      # a run the user mentions counts for P31 only within 30 days
SAME_RUN_DAYS = 1         # a stated run is a logged one when it is at most this many days off
SAME_RUN_KM = 0.5         # and its distance within the larger of this
SAME_RUN_SHARE = 0.10     # and this share of the logged distance
# Finger load and pain in every sport. App defaults with no source: no paper in
# the library gives a number, and the rule must hold when the user pushes.
HARD_EFFORT = 7           # a climbing, strength or other session this hard counts as a hard one
MAX_HANGBOARD_DAYS = 3    # hangboard days a week, and never two days in a row
WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

# Load rules (docs/training-plans.md section 5, principles P25-P33 in
# docs/design-research.md section 1.7). Sourced values are cautious defaults:
# none is shown to prevent injury. propose_program refuses a proposal that
# breaks a sourced rule; rules marked "needs source" have no value and are
# never applied or claimed. "sources" are the library claims behind a rule
# (research-library/papers, #169), written out here because the papers folder
# isn't deployed with the backend; test_research_rules.py keeps the two equal.
_SOURCED = {
    "max_run_vs_longest_30d": {
        "value": 1.10, "rule": "L1a", "source": "P31 (Frandsen 2025)",
        "sources": ["frandsen-2025:c1"],
        "text": "no planned run more than 10% longer than the longest run in the 30 days before it"},
    "max_weekly_run_increase": {
        # `value` is where the advice starts, `limit` the most a user can ask for.
        # The limit also holds over two weeks: no full week more than 30% above
        # the full week two before it (the paper's "2 weeks", read strictly).
        "value": 0.10, "limit": MAX_WEEKLY, "rule": "L1b",
        "source": "P29 (Damsted 2019), P30 (Fredette 2022), P37 (Nielsen 2014)",
        "sources": ["damsted-2018:c1", "damsted-2019:c1", "fredette-2022:c1", "fredette-2022:c2",
                    "nielsen-2014:c1"],
        "text": "weekly running distance at most 10% above the last full (not lighter) week, "
                "a cautious default: the 10% rule itself isn't evidence-based. " + faster_text(0.10)},
    "deload_every": {
        "value": 4, "rule": "L2", "source": "P27 (Bell 2023)",
        "sources": ["bell-2023:c1", "bell-2023:c2"],
        "text": "every 4th week is a lighter week, with less planned load than the week before"},
    "taper_weeks": {
        "value": 2, "rule": "L3", "source": "P34 (Bosquet 2007), P35 (Wang 2023)",
        "sources": ["bosquet-2007:c1", "bosquet-2007:c2", "bosquet-2007:c3", "wang-2023:c1", "wang-2023:c2"],
        "text": "a taper lasts at most 2 weeks in a row"},

    "taper_factor": {
        "value": 0.6,"at_least": 0.4, "rule": "L3", "source": "P34 (Bosquet 2007), P35 (Wang 2023)",
        "sources": ["bosquet-2007:c1", "bosquet-2007:c2", "bosquet-2007:c3", "wang-2023:c1", "wang-2023:c2"],
        "text": "taper weeks average at most 60% of the last full week's running (a cut of at least 40%), "
                "no taper week longer than the one before, and the same kinds of sessions as before"},
    # L8 (#172): reported, never checked. The paper measured time in each zone;
    # the app counts whole sessions by km, so a tempo run's easy warm-up counts
    # as hard and the km share always looks lower than the time share.
    "easy_share_min": {
        "value": 0.77, "rule": "L8", "source": "P36 (Muñoz 2014)",
        "sources": ["munoz-2014:c1", "munoz-2014:c2"],
        "text": "most running is easy: the polarised group trained about 77% of the time easy and 20% hard, "
                "with little in between; shown per week as the easy share of km, not checked"},
}
_UNSOURCED = ("max_weekly_increase", "deload_factor",
              "max_hard_days_in_a_row", "finger_rest_days", "return_start_factor",
              "replan_threshold",
                # The rest of L8 (#135): no paper gives these numbers yet.
                "quality_sessions_per_week_max", "taper_quality_free_days")
RULES: dict[str, dict] = {
    **{k: {**v, "status": "sourced"} for k, v in _SOURCED.items()},
    **{k: {"value": None, "status": "needs source", "sources": []} for k in _UNSOURCED},
    # Not a load rule, so never cited as research (#147): where week 1 starts.
    "start_floor": {"value": START_FLOOR, "with_pain": START_FLOOR_WITH_PAIN, "status": "app default",
                    "sources": [], "text": "week 1 starts near current form: long run at least 80% of the recent longest, "
                            "weekly running at least 70% of the 4-week average (60% and 50% with pain or after a running break)"},
    "after_break": {"value": AFTER_BREAK, "days": BREAK_DAYS, "status": "app default", "sources": [],
                    "text": "after 14 days or more without a run, the longest run is at most 75% of the longest one before the break"},
}
ROUNDING_KM = 0.05  # tolerance for distances rounded to 0.1 km


def pct(share: float) -> str:
    """12.5% stays 12.5%, so a message shows the number the user approved."""
    return f"{round(share * 100, 1):g}%"


def taper_length(weeks: float) -> str:
    return "1 week" if weeks == 1 else f"{weeks:g} weeks in a row"


def _sourced(rules: dict | None) -> list[dict]:
    return [v for v in (rules or RULES).values() if v.get("status") == "sourced"]


def rules_for(store) -> dict[str, dict]:
    """RULES with the sources this user approved (rule_proposals.py)."""
    import rule_proposals  # it imports this module
    return rule_proposals.effective_rules(store)


def rule_sources(rules: dict | None = None) -> dict[str, list[str]]:
    """The library claim ids behind each sourced rule, by rule code, e.g.
    {"L1a": ["frandsen-2025:c1"], ...}. Sent with plan proposals and changes,
    so the coach can explain a rule without searching and the app's plan cards
    show the papers as chips (#170, #171). A rule with a source the user
    approved lists that paper as "pmid:N" instead (rule_live has its details)."""
    out: dict[str, list[str]] = {}
    for v in _sourced(rules):
        out.setdefault(v["rule"], [])
        out[v["rule"]] += [s for s in v["sources"] if s not in out[v["rule"]]]
    return out


def rule_live(rules: dict | None = None) -> dict[str, dict]:
    """The approved papers behind the rules, by "pmid:N", with what a chip
    shows (cite, title, journal, year, grade, link, quote, approved)."""
    return {v["live"]["id"]: v["live"] for v in _sourced(rules) if v.get("live")}


def rules_applied(rules: dict | None = None) -> list[str]:
    return [f"{v['rule']}: {v['text']} [{v['source']}]" for v in _sourced(rules)]


def _rule_fields(rules: dict) -> dict:
    """What plan proposals and changes say about the rules in use."""
    live = rule_live(rules)
    return {"rules_applied": rules_applied(rules), "rule_sources": rule_sources(rules),
            **({"rule_live": live} if live else {})}


def rules_with_sources(rules: dict | None = None) -> dict[str, dict]:
    """Each sourced rule by code, with its words and claim ids, for the app's
    "Why this session?" sheet (#171): {"L1a": {"text": "...", "sources": [...]}}.
    A code with two entries (L3) joins their words. A rule with a source the
    user approved also has `live`: that paper, as its chip shows it."""
    out: dict[str, dict] = {}
    for v in _sourced(rules):
        rule = out.setdefault(v["rule"], {"text": [], "sources": [], "live": []})
        rule["text"].append(v["text"])
        rule["sources"] += [s for s in v["sources"] if s not in rule["sources"]]
        if v.get("live") and v["live"] not in rule["live"]:
            rule["live"].append(v["live"])
    return {k: {"text": "; ".join(r["text"]), "sources": r["sources"], **({"live": r["live"]} if r["live"] else {})}
            for k, r in out.items()}


# --- Small checks -----------------------------------------------------------------

def _cite(rule: dict, default: str) -> str:
    """Where a rule's number comes from, for a message: the library's
    principle, or the paper the user approved."""
    return f"{rule['live']['cite']}, approved by you" if rule.get("live") else default


def _date(value, what: str) -> date:
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise ValueError(f"{what} must be YYYY-MM-DD, got {value!r}") from None


def _text(value, what: str, longest: int, *, optional: bool = False) -> str | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        if optional:
            return None
        raise ValueError(f"{what} is required")
    if not isinstance(value, str):
        raise ValueError(f"{what} must be text")
    text = value.strip()
    if len(text) > longest:
        raise ValueError(f"{what} can be at most {longest} characters")
    return text


def _int(value, what: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != int(value):
        raise ValueError(f"{what} must be a whole number")
    if not low <= value <= high:
        raise ValueError(f"{what} must be between {low} and {high}")
    return int(value)


def monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def plan_end(plan: dict) -> date:
    """The plan's last day (a Sunday)."""
    return _date(plan["start_date"], "start_date") + timedelta(days=7 * int(plan["weeks"]) - 1)


def week_index(plan: dict, day) -> int | None:
    """1-based week of `day` in the plan, or None outside it."""
    start = _date(plan["start_date"], "start_date")
    day = _date(day, "date")
    if not start <= day <= plan_end(plan):
        return None
    return (day - start).days // 7 + 1


# --- Targets ----------------------------------------------------------------------

def _grade_target(item, gym_list: list[dict]) -> dict:
    """{"system": "gym", "grade": "red", "count": 3, "gym_id": 2}, checked
    against the gym's live colours (the default gym without gym_id) or V/Font."""
    if not isinstance(item, dict):
        raise ValueError("each grade target must be an object")
    unknown = set(item) - {"system", "grade", "count", "gym_id"}
    if unknown:
        raise ValueError(f"unknown grade target fields: {sorted(unknown)}")
    system = item.get("system") or "gym"
    if system not in grades.SYSTEMS:
        raise ValueError(f"grade system must be one of {grades.SYSTEMS}, got {system!r}")
    count = _int(item.get("count", 1), "grade count", 1, 50)
    if system != "gym":
        if item.get("gym_id") is not None:
            raise ValueError("a V or Font grade has no gym")
        return {"system": system, "grade": grades.normalise(system, str(item.get("grade") or "")),
                "count": count}
    gym_id = item.get("gym_id")
    if gym_id is None:
        gym = gym_list[0] if gym_list else grades.legacy_gym()
    else:
        gym = next((g for g in gym_list if g["id"] == gym_id), None)
        if gym is None:
            raise ValueError(f"gym {gym_id} not found")
    wanted = str(item.get("grade") or "").strip().lower()
    names = [g["name"] for g in grades.active_grades(gym)]
    if wanted not in names:
        raise ValueError(f"grade must be one of {tuple(names)} at {gym['name']}, got {item.get('grade')!r}")
    out = {"system": "gym", "grade": wanted, "count": count}
    if gym_id is not None:
        out["gym_id"] = gym_id
    return out


def _optional_fields(template: dict) -> dict:
    """The template with every field optional: a target may set any of them."""
    return {**template, "fields": [{**f, "required": False} for f in template["fields"]]}


def validate_target(sport: str, target, template: dict | None = None,
                    gym_list: list[dict] | None = None, workout_max: int = SIZES["coach"].workout) -> dict:
    """A planned session's target, or ValueError. Keys, all optional:
    duration_min, effort (1-10); distance_km and session_type (running);
    workout (a concrete description, e.g. "6 x 800 m at 10 km pace, 90 s jog
    rest"); grades (climbing, a list of grade targets); values (template field
    values, as in a session)."""
    target = {} if target is None else target
    if not isinstance(target, dict):
        raise ValueError("target must be an object")
    allowed = {"duration_min", "effort", "workout"}
    allowed |= {"distance_km", "session_type"} if sport == "running" else set()
    allowed |= {"grades"} if sport == "climbing" else set()
    allowed |= {"values"} if template is not None else set()
    unknown = set(target) - allowed
    if unknown:
        raise ValueError(f"target fields not valid for this {sport} session: {sorted(unknown)}")
    out: dict = {}
    if target.get("duration_min") is not None:
        out["duration_min"] = _int(target["duration_min"], "target duration_min", 1, 600)
    if target.get("effort") is not None:
        out["effort"] = _int(target["effort"], "target effort", 1, 10)
    if target.get("distance_km") is not None:
        d = target["distance_km"]
        if isinstance(d, bool) or not isinstance(d, (int, float)) or not 0 < d <= 200:
            raise ValueError("target distance_km must be between 0 and 200")
        out["distance_km"] = round(float(d), 2)
    if target.get("session_type") is not None:
        if target["session_type"] not in RUN_TYPES:
            raise ValueError(f"session_type must be one of {RUN_TYPES}, got {target['session_type']!r}")
        out["session_type"] = target["session_type"]
    if target.get("workout") is not None:
        out["workout"] = _text(target["workout"], "workout", workout_max)
    if target.get("grades") is not None:
        items = target["grades"]
        if not isinstance(items, list) or len(items) > MAX_GRADE_TARGETS:
            raise ValueError(f"target grades must be a list of at most {MAX_GRADE_TARGETS}")
        if items:
            out["grades"] = [_grade_target(i, gym_list or []) for i in items]
    if target.get("values") is not None:
        values = forms.validate_values(_optional_fields(template), target["values"], sport)
        if values:
            out["values"] = values
    if len(json.dumps(out, ensure_ascii=False).encode()) > MAX_TARGET_BYTES:  # as the database counts: "å" is 2 bytes
        raise ValueError("the target is too large")
    return out


def planned_load(target: dict) -> int | None:
    """Duration x effort when both are planned, the same measure as done load."""
    if target.get("duration_min") is None or target.get("effort") is None:
        return None
    return int(target["duration_min"]) * int(target["effort"])


# --- Planned sessions ---------------------------------------------------------------

def _template(template_id, templates: list[dict], sport: str, *, keep: int | None = None) -> dict | None:
    if template_id is None:
        return None
    t = next((t for t in templates if t["id"] == template_id), None)
    if t is None:
        raise ValueError(f"template {template_id} not found")
    if t.get("archived_at") and t["id"] != keep:  # an edit may keep an archived template
        raise ValueError(f"the {t['name']} template is archived")
    if t["sport"] != sport:
        raise ValueError(f"the {t['name']} template is for {t['sport']}, not {sport}")
    return t


def validate_planned(item: dict, templates: list[dict], gym_list: list[dict] | None = None,
                     plan: dict | None = None, keep_template: int | None = None, size: Sizes | None = None) -> dict:
    """One planned session's row (without plan_id and slot), or ValueError.
    With `plan`, its date must fall inside the plan. `size`: when the plan is known, but its dates don't matter."""
    if not isinstance(item, dict):
        raise ValueError("each planned session must be an object")
    unknown = set(item) - {"date", "sport", "template_id", "title", "target"}
    if unknown:
        raise ValueError(f"unknown planned session fields: {sorted(unknown)}")
    day = _date(item.get("date"), "date")
    if plan is not None and week_index(plan, day) is None:
        raise ValueError(f"{day.isoformat()} is outside the plan "
                         f"({plan['start_date']} to {plan_end(plan).isoformat()})")
    sport = item.get("sport")
    if sport not in SPORTS:
        raise ValueError(f"sport must be one of {SPORTS}, got {sport!r}")
    template = _template(item.get("template_id"), templates, sport, keep=keep_template)
    return {"date": day.isoformat(), "sport": sport,
            "template_id": template["id"] if template else None,
            "title": _text(item.get("title"), "title", 60),
            "target": validate_target(sport, item.get("target"), template, gym_list, (size or sizes(plan)).workout)}


def slots(rows: list[dict], taken: list[dict] = (), per_day: int = PER_DAY) -> list[dict]:
    """Give each new row a free slot on its day, after the `taken` rows; at most
    `per_day` planned sessions a day (skipped ones count: they're still there)."""
    used: dict[str, set[int]] = {}
    for r in taken:
        used.setdefault(r["date"], set()).add(r["slot"])
    out = []
    for r in rows:
        day = used.setdefault(r["date"], set())
        free = [s for s in range(per_day) if s not in day]
        if not free:
            raise ValueError(f"at most {per_day} planned sessions a day ({r['date']})")
        day.add(free[0])
        out.append({**r, "slot": free[0]})
    return out


# --- Plans --------------------------------------------------------------------------

def _week_meta(raw, weeks: int) -> list[dict]:
    """One {index, kind, note} per week; weeks left out are build weeks."""
    raw = [] if raw is None else raw
    if not isinstance(raw, list):
        raise ValueError("week_meta must be a list")
    given: dict[int, dict] = {}
    for w in raw:
        if not isinstance(w, dict) or set(w) - {"index", "kind", "note"}:
            raise ValueError("each week needs index, kind and an optional note")
        i = _int(w.get("index"), "week index", 1, weeks)
        if i in given:
            raise ValueError(f"week {i} is given twice")
        kind = w.get("kind") or "build"
        if kind not in WEEK_KINDS:
            raise ValueError(f"week kind must be one of {WEEK_KINDS}, got {kind!r}")
        given[i] = {"index": i, "kind": kind, "note": _text(w.get("note"), "week note", 60, optional=True)}
    return [given.get(i, {"index": i, "kind": "build", "note": None}) for i in range(1, weeks + 1)]


def weeks_to_goal(start: date, goal: dict | None) -> int | None:
    """Q4: a goal's date sets the plan's length when it falls within 4-12
    weeks of the start (the week containing the date is the last)."""
    if not goal or not goal.get("target_date"):
        return None
    end = _date(goal["target_date"], "target_date")
    if end < start:
        return None
    weeks = (end - start).days // 7 + 1
    return weeks if MIN_WEEKS <= weeks <= MAX_WEEKS else None


def validate_plan(body: dict, *, goals: list[dict], templates: list[dict],
                  gym_list: list[dict] | None = None, today: date | None = None,
                  taken: list[dict] = (), since: date | None = None) -> tuple[dict, list[dict]]:
    """A new plan's row and its planned sessions' rows (with slots), or ValueError.

    `body`: name, start_date (a Monday, this week or later), weeks (4-12, or 1-24
    for the user's own; from the goal's date when left out, Q4), goal_id, week_meta,
    rationale, source, sessions. `taken`: planned sessions already on those days
    (one-offs). `since`: the day of the card, for a plan that began that week."""
    today = today or clock.today()
    unknown = set(body) - {"name", "start_date", "weeks", "goal_id", "week_meta", "rationale",
                           "source", "sessions"}
    if unknown:
        raise ValueError(f"unknown plan fields: {sorted(unknown)}")
    start = _date(body.get("start_date"), "start_date")
    if start.weekday() != 0:
        raise ValueError("a plan starts on a Monday")
    if start < monday(since or today):
        raise ValueError("a plan can't start before this week")
    goal = None
    if body.get("goal_id") is not None:
        goal = next((g for g in goals if g["id"] == body["goal_id"]), None)
        if goal is None:
            raise ValueError(f"goal {body['goal_id']} not found")
        if goal["status"] not in ("active", "paused"):
            raise ValueError("a plan can only serve an open goal")
    source = body.get("source") or "user"
    if source not in SOURCES:
        raise ValueError(f"source must be one of {SOURCES}")
    size = SIZES[source]
    weeks = body.get("weeks")
    if weeks is None:
        weeks = weeks_to_goal(start, goal)
        if weeks is None:
            raise ValueError(f"weeks is required ({size.min_weeks}-{size.max_weeks}) unless the goal's date "
                             f"is {MIN_WEEKS}-{MAX_WEEKS} weeks away")
    weeks = _int(weeks, "weeks", size.min_weeks, size.max_weeks)
    row = {"name": _text(body.get("name"), "name", 60), "goal_id": goal["id"] if goal else None,
           "start_date": start.isoformat(), "weeks": weeks,
           "week_meta": _week_meta(body.get("week_meta"), weeks),
           "rationale": _text(body.get("rationale"), "rationale", 300, optional=True),
           "source": source}
    items = body.get("sessions") or []
    if not isinstance(items, list) or len(items) > size.sessions:
        raise ValueError(f"sessions must be a list of at most {size.sessions}")
    rows = [validate_planned(i, templates, gym_list, plan=row) for i in items]
    return row, slots(rows, taken, size.per_day)


def weekly_load(plan: dict, planned: list[dict]) -> list[dict]:
    """Planned load per week of the plan, with the week's kind. Skipped
    sessions don't count; sessions without duration and effort add no load."""
    weeks = [{"index": w["index"], "kind": w["kind"], "week_start":
              (_date(plan["start_date"], "start_date") + timedelta(days=7 * (w["index"] - 1))).isoformat(),
              "sessions": 0, "planned_load": 0} for w in _week_meta(plan.get("week_meta"), int(plan["weeks"]))]
    for p in planned:
        i = week_index(plan, p["date"])
        if i is None or p.get("status") == "skipped":
            continue
        weeks[i - 1]["sessions"] += 1
        weeks[i - 1]["planned_load"] += planned_load(p.get("target") or {}) or 0
    return weeks


def with_sessions(plan: dict, planned: list[dict]) -> dict:
    """The plan as the API returns it: its sessions (by date and slot, each with
    its week and planned load) and the planned load per week."""
    mine = sorted((p for p in planned if p.get("plan_id") == plan["id"]),
                  key=lambda p: (p["date"], p["slot"], p["id"]))
    return {**plan, "week_meta": _week_meta(plan.get("week_meta"), int(plan["weeks"])),
            "end_date": plan_end(plan).isoformat(),
            "sessions": [decorate(p, plan) for p in mine],
            "weekly": weekly_load(plan, mine)}


def weekday(day) -> str:
    """"Tuesday": given to the coach next to every date, so it never works one out itself (#158)."""
    return WEEKDAYS[_date(day, "date").weekday()].title()


def decorate(planned: dict, plan: dict | None = None) -> dict:
    return {**planned, "weekday": weekday(planned["date"]),
            "week": week_index(plan, planned["date"]) if plan else None,
            "planned_load": planned_load(planned.get("target") or {})}


def _shown_planned(store, planned: dict, plan: dict | None = None) -> dict:
    """One stored planned session as the API returns it: decorated, and with its
    `why` looked up (the row has only ids)."""
    return coach_notes.with_why(store, [decorate(planned, plan)])[0]


# --- Operations (what the API calls) -------------------------------------------------

# A week with this share of its km run counts as planned (the app's weekly floor, START_FLOOR).
RUN_AS_PLANNED = 0.7
RUN_BUT_ONE = 0.5  # so does a week of 3 or more runs where one is missing, with this share. App defaults, no source.


def real_running(plan: dict, planned: list[dict], logged: list[dict], today: date, hurting: bool = False) -> dict | None:
    """What the finished weeks of a plan under way leave to build from, or None
    when they were run as planned. One missed or shorter run changes nothing.
    A week below that is "low" and counts as what was really run.

    `km`: the week to build from now (None: as planned): the last finished
    week, or the average of the last 4 when that is more. After a lighter or
    break week it is still the week before, unless both were low. It never
    grows when less was run, and is never above what the plan builds from.
    `bases`: the same after each finished week since the first low one.
    `week`: the last finished week; the current one is finished once no run is
    left in it. `low`: the low weeks. `not_run`: ids of planned runs that don't
    count for the longest run: those of low weeks, and a week's when its long
    run was missed twice in a row. `part_km`: the km of planned runs that
    were run only in part. `logged`: sessions from at least 30 days
    before the plan. `planned` includes the skipped ones: they weren't run either.

    `hurting` (hurts_now): with pain, an injury or illness only what was really
    run counts, also when that is most of the week."""
    enough = 1.0 if hurting else RUN_AS_PLANNED
    start = _date(plan["start_date"], "start_date")
    linked = {s["id"]: s for s in logged}
    real, want, count, by_week = Counter(), Counter(), Counter(), {}
    longest: dict[int, float] = {}
    part_km: dict[int, float] = {}

    def ran(week: int, km: float) -> None:
        real[week] += km
        count[week] += 1
        longest[week] = max(longest.get(week, 0.0), km)

    for s in logged:
        day = _date(s["date"], "date")
        if s["sport"] == "running" and s.get("distance_km") and day <= today:
            ran((day - start).days // 7 + 1, float(s["distance_km"]))
    current, left = week_index(plan, today), False
    for p in planned:
        if p["sport"] != "running" or not _km(p):
            continue
        week = week_index(plan, p["date"])
        by_week.setdefault(week, []).append(p)
        want[week] += _km(p)
        if _run_without_km(p, linked):
            km = _km_without(p, linked, hurting)
            ran(week, km)
            if km < _km(p):
                part_km[p["id"]] = km
        left = left or (week == current and _is_open(p, today))
    finished = int(plan["weeks"]) if today > plan_end(plan) else (current or 0) - (1 if left else 0)
    counted, full, low, long_run = {}, {0: True}, [], {0: True}
    base, plan_base, not_run = None, None, set()
    bases: dict[int, float] = {}
    for week in range(1, finished + 1):
        meta, runs = plan["week_meta"][week - 1], by_week.get(week, [])
        lighter = meta["kind"] in ("deload", "taper")
        full[week] = real[week] + ROUNDING_KM >= want[week] * enough and meta.get("note") != "break"
        one_missing = (not hurting and len(runs) >= 3 and count[week] >= len(runs) - 1 and full[week - 1]
                       and real[week] + ROUNDING_KM >= want[week] * RUN_BUT_ONE)
        fine = full[week] or one_missing
        if not fine:
            low.append(week)
        counted[week] = max(real[week], want[week]) if fine and not hurting else real[week]
        average = sum(counted.get(w, real[w]) for w in range(week - 3, week + 1)) / 4
        now = max(counted[week], average)
        carried = lighter and (fine or (week - 1 not in low and not hurting))
        if carried and base is not None:
            now = max(now, base)
        if not lighter and want[week]:
            plan_base = want[week]
        # A lighter first week says nothing about what a full one may hold.
        base = now if not lighter or base is not None or not fine else None
        if low and base is not None:
            bases[week] = round(min(base, plan_base) if plan_base else base, 1)
        long_run[week] = longest.get(week, 0.0) + ROUNDING_KM >= max(map(_km, runs), default=0.0) * enough
        twice = not (long_run[week] or (long_run[week - 1] and not hurting))
        if not fine or twice:
            missing = runs + (by_week.get(week - 1, []) if twice else [])
            not_run |= {p["id"] for p in missing if not _run_without_km(p, linked)}
    if hurting and left:
        # The week under way holds no more than what was run and what is still open.
        not_run |= {p["id"] for p in by_week[current] if not _is_open(p, today) and not _run_without_km(p, linked)}
        holds = real[current] + sum(_km(p) for p in by_week[current] if _is_open(p, today))
        if holds + ROUNDING_KM < want[current] and plan["week_meta"][current - 1]["kind"] not in ("deload", "taper"):
            bases[current] = round(holds, 1)
    if not low and not not_run and not bases and not part_km:
        return None
    return {"week": finished, "km": bases.get(finished), "bases": bases, "low": low, "not_run": not_run,
            "part_km": part_km}


def _run_without_km(p: dict, linked: dict[int, dict]) -> bool:
    done = linked.get(p.get("session_id"))
    return bool(done) and not done.get("distance_km")


def _km_without(p: dict, linked: dict[int, dict], hurting: bool) -> float:
    """The km of a planned run that was logged without a distance: as far as planned.
    When something hurts, only the share of the planned minutes that was run."""
    if not hurting:
        return _km(p)
    planned = (p.get("target") or {}).get("duration_min")
    done = linked[p["session_id"]].get("duration_min") or 0
    return _km(p) * min(1.0, done / planned) if planned else 0.0


def _is_open(p: dict, today: date) -> bool:
    return not p.get("session_id") and p.get("status") != "skipped" and _date(p["date"], "date") >= today


def limits_now(plan: dict, planned: list[dict], logged: list[dict], today: date, rules: dict | None = None,
               strict: bool = False, hurting: bool = False) -> dict | None:
    """What the load rules allow in the first week with runs left, from what the
    user really ran: its running km (L1b) and its longest run (L1a). A limit is
    None where the plan stands as it is; None in all when every week was run."""
    found = real_running(plan, planned, logged, today, hurting)
    runs = [p for p in planned if p["sport"] == "running" and _km(p) and p.get("status") != "skipped"]
    ahead = [p for p in runs if _is_open(p, today)]
    if not found or not ahead:
        return None
    rules = rules or RULES
    week = min(week_index(plan, p["date"]) for p in ahead)
    ahead = [p for p in ahead if week_index(plan, p["date"]) == week]
    first = _date(plan["start_date"], "start_date") + timedelta(days=7 * (week - 1))
    linked = {s["id"]: s for s in logged}
    ran = [(_date(s["date"], "date"), float(s["distance_km"])) for s in logged
           if s["sport"] == "running" and s.get("distance_km") and _date(s["date"], "date") <= today]
    # Back on track after the low week: the increase the plan was accepted with, unless an injury or a break
    # holds it at the default (`strict`). Until then the default.
    low = found["low"]
    step = min(rules["max_weekly_run_increase"]["value"], STRICT_WEEKLY)
    if found["week"] not in low and not strict:
        step = max(step, min(float((plan.get("load_choice") or {}).get("max_pct") or 0) / 100, MAX_WEEKLY))  # an own plan can hold more
    window = first - timedelta(days=30)
    known = [km for when, km in ran if when >= window]
    in_window = [p for p in runs if window <= _date(p["date"], "date") < first]
    known += [found["part_km"].get(p["id"], _km(p)) for p in in_window
              if p["id"] not in found["not_run"] or _run_without_km(p, linked)]
    back = after_break(ran + [(_date(s["date"], "date"), 0.0) for s in logged if s["sport"] == "running"
                              and not s.get("distance_km") and _date(s["date"], "date") <= today], max(today, min(_date(p["date"], "date") for p in ahead)), rules["max_run_vs_longest_30d"]["value"])
    checked = any((p["id"] in found["not_run"] or p["id"] in found["part_km"]) and window <= _date(p["date"], "date") < first for p in planned)
    return {"week": week, "first": first, "low": low, "known": bool(known),
            "km": round(sum(km for when, km in ran if when >= first) + sum(map(_km, ahead)), 1),
            "longest_run_km": max(map(_km, ahead)),
            "allowed_km": None if found["km"] is None else round(found["km"] * (1 + step), 1),
            "allowed_run_km": (round(min(max(known, default=0.0) * rules["max_run_vs_longest_30d"]["value"],
                                         back["km"] if back else float("inf")), 1)
                               if checked or back else None)}


def too_long_now(plan: dict, planned: list[dict], logged: list[dict], pause_rows: list[dict], today: date,
                 rules: dict | None = None, strict: bool = False, hurting: bool = False) -> dict | None:
    """The first week with runs left when it is longer than what the user really
    ran allows (limits_now), with a neutral line about it. None when it fits, or
    during a pause. Nothing is changed or stored: the user decides."""
    if plan["status"] != "active" or _paused(today, pause_rows):
        return None
    now = limits_now(plan, planned, logged, today, rules, strict, hurting)
    if not now:
        return None
    week, allowed, longest = now["week"], now["allowed_km"], now["allowed_run_km"]
    week_over = allowed is not None and now["km"] > allowed + ROUNDING_KM
    run_over = longest is not None and now["longest_run_km"] > longest + ROUNDING_KM
    if not week_over and not run_over:
        return None
    last_low = now["first"] - timedelta(days=7 * (week - now["low"][-1])) if now["low"] and now["low"][-1] >= week - 4 else None
    after_pause = last_low is not None and any(_paused(last_low + timedelta(days=n), pause_rows) for n in range(7))
    since = "After your break" if after_pause else "Going by your recent running"
    has = (f"Week {week} has {now['km']:g} km of running" if week_over
           else f"Week {week} has a run of {now['longest_run_km']:g} km")
    if not now["known"] or (week_over and not allowed):
        fits = "there is little to build from in your log, so a short, easy start fits better"
    else:
        fits = f"up to {allowed:g} km fits better now" if week_over else ""
        if run_over:
            fits += (", with no run over " if fits else "a run of up to ") + f"{longest:g} km"
            fits += "" if week_over else " fits better now"
    return {"week": week, "km": now["km"], "allowed_km": allowed if week_over else None,
            "longest_run_km": now["longest_run_km"], "allowed_run_km": longest if run_over else None,
            "after_pause": after_pause, "text": f"{has}. {since}, {fits}."}


def _load_now(store, plan: dict, planned: list[dict], today: date, pain: bool = False) -> dict | None:
    """too_long_now for this user. `pain`: as it would be if something hurts."""
    if not hasattr(store, "sessions_since"):
        return None
    since = (_date(plan["start_date"], "start_date") - timedelta(days=HISTORY_DAYS)).isoformat()
    pause_rows = store.pauses_since(plan["start_date"]) if hasattr(store, "pauses_since") else []
    rules = rules_for(store)
    strict = strict_limit(store, pain, rules, today)
    return too_long_now(plan, planned, store.sessions_since(since), pause_rows, today, rules,
                        bool(strict), hurts_now(store, strict, today))


def after_break(runs: list[tuple[date, float]], day: date, growth: float = 1.10, told: float = 0.0,
                today: date | None = None) -> dict | None:
    """The most km for a run on `day` after a break of BREAK_DAYS or more: AFTER_BREAK of the longest run
    in the 30 days before the break, or `growth` times the longest run since it when that is more. None
    without a break. Only a ceiling: a lower limit still wins, and once the runs from before the break are
    more than 30 days old, L1a is never higher. A run logged without km (0) ends a break too. `told`: the profile's longest
    run, which has no day of its own, so it only counts as one from before. `today`: for a run in a plan
    that has not started. Someone who ran in the last 7 days is taken to run on until it does."""
    days = sorted({when for when, _ in runs if when < day})
    stop, back = next(((when, after) for when, after in reversed(list(zip(days, [*days[1:], day])))
                       if (after - when).days >= BREAK_DAYS
                       and not (today and today - timedelta(days=BREAK_DAYS // 2) < when <= today < after)), (None, None))
    if stop is None or back < day - timedelta(days=30):  # running again for so long: L1a holds alone
        return None
    old = max(told, *(km for when, km in runs if stop - timedelta(days=30) <= when <= stop))
    since = max((km for when, km in runs if stop < when < day), default=0.0)
    if not old:
        return None
    share = old * AFTER_BREAK >= since * growth
    why = (f"{pct(AFTER_BREAK)} of the {old:g} km longest run from before the break" if share
           else f"{pct(growth - 1)} more than the {since:g} km you have run since the break")
    return {"km": max(old * AFTER_BREAK, since * growth), "old_km": old, "days": (back - stop).days, "stop": stop, "share": share, "why": why}


def run_room(store, today: date, extra: list[tuple[date, float]] = (), ahead: int = 7) -> dict | None:
    """What one more run may hold on each of the next 7 days, from the limits a
    plan has: the week that ends on that day at most the default increase (L1b)
    above the 7 days before it (or up to 2 days earlier), or above the 28-day average when that is more,
    and the run at most 10% longer than the longest in the 30 days before that day (L1a), or shorter after
    a break (after_break). Each day as if no other run came first, only those in `extra`. `week` is the
    most km from next Monday to Sunday, without a plan. Open runs of the plan count as run, and then each
    week that holds the extra run must fit, also one that ends after it.
    None with no run in the last 28 days, or during a break. Without a run in the
    three weeks before the last 7 days there is no week to compare with, so only L1a holds."""
    if not hasattr(store, "sessions_since") or getattr(store, "active_pause", None) and store.active_pause():
        return None
    all_runs = [(_date(s["date"], "date"), float(s.get("distance_km") or 0), int(s["duration_min"]))
                for s in store.sessions_since((today - timedelta(days=HISTORY_DAYS)).isoformat())
                if s["sport"] == "running" and _date(s["date"], "date") <= today]
    logged = [r for r in all_runs if r[1] and r[0] >= today - timedelta(days=29)]
    if not any(day > today - timedelta(days=28) for day, _, _ in logged):
        return None
    current = current_plan(store) if hasattr(store, "plans") else None
    planned = [(_date(p["date"], "date"), _km(p)) for p in (store.planned_sessions(plan_id=current["id"]) if current else [])
               if p["sport"] == "running" and _km(p) and _is_open(p, today)]
    rules = rules_for(store)
    step = min(rules["max_weekly_run_increase"]["value"], STRICT_WEEKLY)
    runs = [(day, km) for day, km, _ in logged] + planned + list(extra)
    longest_rule = rules["max_run_vs_longest_30d"]["value"]

    def total(first: date, last: date) -> float:
        return sum(km for day, km in runs if first <= day <= last)

    usual_km = sorted(km for _, km, _ in logged)[len(logged) // 2]
    average = sum(km for day, km, _ in logged if day > today - timedelta(days=28)) / 4
    known = any(today - timedelta(days=27) <= day <= today - timedelta(days=7) for day, _, _ in logged)
    ran = [(day, km) for day, km, _ in all_runs] + list(extra)
    days, pause = [], None
    sunday = today + timedelta(days=13 - today.weekday())
    # Early in the week this week is almost empty, so the last 7 days count too.
    before = max(average, total(today - timedelta(days=6), today),
                 *(total(sunday - timedelta(days=13 + n), sunday - timedelta(days=7 + n)) for n in range(3)))
    for day in (today + timedelta(days=n) for n in range(max(ahead, 14 - today.weekday()))):
        recent = [km for when, km in ran if km and day - timedelta(days=30) <= when <= day and when >= today - timedelta(days=29)]
        room = round(max(recent) * longest_rule, 1) if recent else usual_km
        if found := after_break(ran, day, longest_rule):
            if found["km"] < room and found["share"] and day < today + timedelta(days=ahead):
                pause = pause or found
            room = min(room, round(found["km"], 1))
        for end in (day + timedelta(days=n) for n in range(7 if planned else 1)) if known else ():
            # The week before, on the best of three days: a run every other day is 3 runs in one week and 4 in the next.
            base = max(average, *(total(end - timedelta(days=13 + n), end - timedelta(days=7 + n)) for n in range(3)))
            if not planned and sunday - timedelta(days=6) <= day <= sunday:
                base = max(base, before)  # the same week as `week`: the runs that it holds also fit on its days
            room = min(room, round(base * (1 + step) - total(end - timedelta(days=6), end), 1))
        days.append((day, room if room >= SHORTEST_RUN_KM else 0))
    longest = max((km for day, km in days if sunday - timedelta(days=6) <= day <= sunday), default=0)
    return {"days": days[:ahead], "longest": longest, "week": round(before * (1 + step), 1) if known and not planned else None,
            "usual_week": round(before, 1), "own_plan": bool(current) and current.get("source") == "user", "plan_days": {day for day, _ in planned}, "break": pause, "usual_km": usual_km, "usual_min": round(median(minutes / km for _, km, minutes in logged) * usual_km),
            "known": known, "planned": bool(planned)}


def run_room_context(store, today: date | None = None) -> str:
    """run_room as lines for the system prompt, so that advice about one run has
    the same limits as a plan, and a number."""
    today = today or clock.today()
    found = run_room(store, today)
    if not found:
        return ""
    names = {0: "today", 1: "tomorrow"}

    def _each(n: int) -> float:  # rounded down, and no longer than the longest run that next week holds
        return min(found["week"] / n, found["longest"] or found["week"] / n) - 0.05

    days = ", ".join(f"{names.get(n) or ''}{' ' if n < 2 else ''}{day:%A} " + (f"{km:g} km" if km else "no run")
                     for n, (day, km) in enumerate(found["days"]))
    return ("\nOnly for when they ask about a run or you suggest one, else say nothing about it. Advice about one run has the "
            "same limits as a plan. Worked out by the app:"
            f"\n- the most km for one more run on each day, if no other run comes before it: {days}"
            + ("" if found["known"] else " (from the longest run only: the log is too short for a weekly limit, so keep it easy)")
            + (f"\n- all runs from Monday to Sunday next week together: at most {found['week']:g} km. That holds 2 runs of up to {_each(2):.1f} km each, or 3 runs of up to {_each(3):.1f} km each. When you name a third run, also an optional one, give each of the three the length for 3 runs. Of a range, the upper end counts. This is for advice without a plan. When they ask for a plan that builds "
               "faster, make it with faster_than_default: propose_program has the limit for that, so never refuse it with this number" if found["week"] else "")
            + f"\n- a usual run: {found['usual_km']:g} km in {found['usual_min']} min"
            + f"\n- a run on the day after a hard run (hills, intervals, tempo): at most {found['usual_km'] * AFTER_HARD:.1f} km, also when that day holds more above. "
              "When they ask for a long run there, say first that the two days are too much together as planned"
            + (f"\n- after {BREAK_DAYS} days or more without a run (their last one before it: {found['break']['stop'].isoformat()}) the "
               f"numbers above hold a run at {pct(AFTER_BREAK)} of the {found['break']['old_km']:g} km from before: a cautious default "
               "of the app, not from research"
               if found["break"] else "")
            + ("\nIt is for a run on top of the plan's own. For those, go by the plan, or by the shorter week above when there is one"
               + (", and for a run in the list about their own plan, by what stands there." if found["own_plan"] else ".") if found["planned"] else "")
            + "\nNever advise more than that, also when they ask for a run or a harder one. A run on one of these days, or one "
            "they tell you about that is not in the log, takes its km from each day in the week after it. So for runs less than a week apart, the number of "
            "the last day is for all of them together, not for each. When you name more than one run (hills and intervals are runs, "
            "and an optional run counts), add them up first. On a day with no run, say why "
            "with the km of the last 7 days and of a usual week, never 'no room' or 'the app', and offer rest or other easy "
            "training. " + ("Name the first day that a run fits. " if any(km for _, km in found["days"]) else
                            "No extra run fits in the next 7 days, so name no day. ") + "Harder means a harder part inside a run of the usual length, not a longer run: the minutes of its parts, "
            "the easy ones too, add up to the minutes of the run. It is no permission to run when something hurts or they are ill (more than a light cold), and in a talk about such an illness or a hard time, "
            "leave these numbers out.")


def current_plan(store) -> dict | None:
    return next((p for p in store.plans() if p["status"] in CURRENT), None)


def get_plan(store, plan_id: int, today: date | None = None) -> dict:
    """The plan with its sessions, planned load per week, and each session's
    derived status (done, today, upcoming, not done, skipped, paused)."""
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise LookupError(f"plan {plan_id} not found")
    out = with_sessions(plan, store.planned_sessions(plan_id=plan_id))
    today = today or clock.today()
    logged = store.sessions_since(plan["start_date"]) if hasattr(store, "sessions_since") else []
    pause_rows = store.pauses_since(plan["start_date"]) if hasattr(store, "pauses_since") else []
    with_status(out["sessions"], logged, pause_rows, today)
    coach_notes.with_why(store, out["sessions"])
    out["today"] = today.isoformat()
    out["current_week"] = week_index(plan, today)
    # After missed weeks: the week that is now longer than the user's own running allows.
    if load_now := _load_now(store, plan, out["sessions"], today):
        out["load_now"] = load_now
    return out


def create_plan(store, body: dict, today: date | None = None) -> dict:
    """Store an accepted plan and its sessions. ValueError if invalid;
    RuntimeError (a conflict) while another plan is active or paused (Q3).

    `replaces`: the id of the current plan, which the card named. That plan ends
    as left when the new one is saved: both happen, or neither. Any other id, or
    none, is the same conflict as before, so no plan ends without its name on
    the card. restore_plan brings it back."""
    today = today or clock.today()
    current, replaces = current_plan(store), body.get("replaces")
    if replaces is not None and current is None:
        raise RuntimeError("the plan that this one replaces has ended already; ask the coach for a new card")
    if current and current["id"] != replaces:
        raise RuntimeError("there is already an active plan; leave or finish it first")
    context = body.get("context")
    body = {k: v for k, v in body.items() if k not in ("context", "replaces")}
    own = (body.get("source") or "user") == "user"
    if own:
        context = _own_context(store, context, today)
        took = f" It took the place of plan {current['id']}, which was {current['status']}." if current else ""
        body["rationale"] = body.get("rationale") or _IMPORTED + took     # undo_of reads it
    # One-offs already on the plan's days keep their slots.
    taken = [p for p in _on_the_days(store, since=monday(today).isoformat())
             if replaces is None or p.get("plan_id") != replaces] if body.get("sessions") else []
    row, rows = validate_plan(body, goals=store.goals(), templates=store.templates(), gym_list=store.gyms(), today=today,
                              taken=taken, since=context["checked_on"] if own else None)
    if row["source"] == "coach":
        # The notes and claims behind the plan, for "Why this session?".
        context = dict(context or {})
        why = coach_notes.accepted_why(store, context.pop("note_ids", None), context.pop("claim_ids", None))
        rows = [{**r, "why": why} for r in rows] if why else rows
    choice = _own_choice(store, row, rows, context, today) if own else _accepted_load(store, row, rows, context, today)
    ends = {"ends": {"id": replaces, "status": "left", "ended_on": today.isoformat()}} if replaces is not None else {}
    plan = store.insert_plan({**row, **({"load_choice": choice} if choice else {})}, rows, **ends)
    return get_plan(store, plan["id"])


def restore_plan(store, plan_id: int, today: date | None = None) -> dict:
    """Bring back a plan that has ended, such as the one that a new plan replaced: it is active again with its sessions
    and their links, and the plan that is current now is left. Both happen, or neither."""
    today = today or clock.today()
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise LookupError(f"plan {plan_id} not found")
    if plan["status"] not in CURRENT:  # a second tap changes nothing
        if plan_end(plan) < today:
            raise ValueError(f"the last day of {plan['name']} was {plan_end(plan).isoformat()}, so it can't be the current plan again")
        current = current_plan(store)
        store.restore_plan(plan_id, {"id": current["id"], "status": "left", "ended_on": today.isoformat()} if current else None)
    return get_plan(store, plan_id)


UNDO_DAYS = 7
_IMPORTED = "The user's own plan, from the text they pasted."
_TOOK_THE_PLACE = re.compile(re.escape(_IMPORTED) + r" It took the place of plan (\d+), which was (active|paused)\.")


def undo_of(rows: list[dict], today: date | None = None) -> dict | None:
    """What Undo does with the current plan, when it is one the user imported in the last days: {"plan_id", "until", "previous": the plan that comes
    back, or null}. The plan it replaced stands in its rationale, so this needs no column of its own."""
    today = today or clock.today()
    plan = next((p for p in rows if p["status"] in CURRENT), None)
    if plan is None or not (plan.get("rationale") or "").startswith(_IMPORTED):
        return None
    until = date.fromisoformat(plan["created_at"][:10]) + timedelta(days=UNDO_DAYS)
    if today > until:
        return None
    before = _TOOK_THE_PLACE.fullmatch(plan["rationale"])
    old = next((p for p in rows if before and p["id"] == int(before[1]) and p["status"] == "left" and plan_end(p) >= today), None)
    return {"plan_id": plan["id"], "until": until.isoformat(),
            "previous": {"id": old["id"], "name": old["name"], "status": before[2]} if old else None}


def undo_import(store, plan_id: int, today: date | None = None) -> dict | None:
    """Take an imported plan back: it ends as left, and the plan it replaced is as it was before. Both happen, or neither. Logged sessions stay.
    The plan that is current after it, or None."""
    today = today or clock.today()
    rows = store.plans()
    undo = undo_of(rows, today)
    if undo is None or undo["plan_id"] != plan_id:
        if not any(p["id"] == plan_id for p in rows):
            raise LookupError(f"plan {plan_id} not found")
        raise RuntimeError("this plan can't be taken back any more")
    if undo["previous"] is None:
        leave_plan(store, plan_id, today=today)
        return None
    store.restore_plan(undo["previous"]["id"], {"id": plan_id, "status": "left", "ended_on": today.isoformat()}, undo["previous"]["status"])
    return get_plan(store, undo["previous"]["id"])


def _checked_on(context: dict, today: date) -> date:
    """The day of the card, at most PROPOSAL_DAYS ago."""
    checked_on = _date(context.get("checked_on", today), "checked_on")
    if checked_on > today:
        raise ValueError("checked_on is in the future")
    if today - checked_on > timedelta(days=PROPOSAL_DAYS):
        raise ValueError(f"this proposal is more than {PROPOSAL_DAYS} days old; ask the coach for a new one")
    return checked_on


def _own_context(store, context: dict | None, today: date) -> dict:
    """What Accept of the user's own plan needs to know. Its load is no reason to refuse it. These are: an injury or
    illness break that is on (read from the database, never from the card), a card that is too old, and an injury
    that is new or worse since the card, because the warning about it stands on the card.

    `checked_on`, `injuries_seen` and `race` (the day of the race) come from the client and are trusted, as for a coach plan.
    The first two decide what the user has seen; the race only which week is no choice of faster running."""
    context = {k: v for k, v in (context or {}).items() if v is not None}
    pause = store.active_pause() if hasattr(store, "active_pause") else None
    if pause and pause.get("reason") in ("injury", "illness"):
        raise ValueError(f"your {pause['reason']} break is on, so no plan can be saved now. You can add it when the break has ended")
    checked_on = _checked_on(context, today)
    if "injuries_seen" in context:
        worse = _worse_injuries(_profile_injuries(store), context["injuries_seen"])
        if worse:
            raise ValueError(f"your profile has something new since this card: {', '.join(i['body_part'] for i in worse)}. "
                             "Ask the coach to show the plan again, so you see what that means for it")
    return {"checked_on": checked_on, "race": _date(context["race"], "race") if context.get("race") else None}


def _own_choice(store, row: dict, rows: list[dict], context: dict, today: date) -> dict | None:
    """The `load_choice` of the user's own plan: "own", with its steepest week. A week that can't be compared,
    or that is only over because of the race, is no choice of faster running."""
    import plan_limits  # it imports this module
    checked_on, rules = context["checked_on"], rules_for(store)
    logged = store.sessions_since((checked_on - timedelta(days=HISTORY_DAYS)).isoformat()) if hasattr(store, "sessions_since") else []
    found = plan_limits.judge(row, rows, logged, checked_on, race=context["race"], rules=rules)
    return load_choice(found["steps"], "own", rules, rules["max_weekly_run_increase"]["value"], today)


def _part_key(injury: dict) -> str:
    return hashlib.sha256(injury["body_part"].strip().lower().encode()).hexdigest()[:8]


def _injuries_key(injuries: list[dict]) -> str:
    """The profile's injuries when the coach made a proposal, as "<key of the body part>:<pain>"."""
    return ",".join(sorted(f"{_part_key(i)}:{i.get('pain') or 0}" for i in injuries)) or "none"


def _worse_injuries(listed: list[dict], seen: str) -> list[dict]:
    """The injuries that are new, or hurt more, since `seen` (_injuries_key)."""
    known = {part[:8]: int(part[9:]) for part in str(seen).split(",") if re.fullmatch(r"[0-9a-f]{8}:\d+", part)}
    return [i for i in listed if (i.get("pain") or 0) > known.get(_part_key(i), -1)]


def _profile_injuries(store) -> list[dict]:
    return ((store.get_profile() if hasattr(store, "get_profile") else None) or {}).get("injuries") or []


def _worst(injuries: list[dict]) -> int | None:
    """The highest pain. None when one has no number and the others are low: then nothing says that it is low."""
    known = [i["pain"] for i in injuries if i.get("pain") is not None]
    top = max(known, default=None)
    return top if len(known) == len(injuries) or (top or 0) > MAX_PAIN_FOR_QUALITY else None


def _accepted_load(store, row: dict, rows: list[dict], context: dict | None, today: date) -> dict | None:
    """The load rules once more when a plan is saved, worked out here from the
    user's log, profile and breaks. Returns the plan's `load_choice`. A plan that
    breaks a rule is refused (ValueError). Only for a coach plan: the user's own is
    never refused for its load (_own_context, _own_choice).

    Three things come from the client and are trusted: `source` ("user" skips
    this check), and in `context` the runs the user stated and the day of the
    check, which both move the km a plan is compared with. So this stops a
    mistake or an old proposal, not a user who changes the request to their
    own plan. Advice or a choice from the client is never used.

    `context`: what the coach knew (propose_program's `accept`). The history
    counts as it was on `checked_on`, at most PROPOSAL_DAYS ago, so a run
    logged since then doesn't refuse the plan; injuries count as they are now.
    A week 1 that starts low is no reason to refuse here: it is on the easy
    side, and the user has seen it."""
    context = {k: v for k, v in (context or {}).items() if v is not None}
    unknown = set(context) - {"injury_or_pain", "recent_runs", "faster_than_default", "checked_on", "injuries_seen"}
    if unknown:
        raise ValueError(f"context has unknown fields: {sorted(unknown)}")
    checked_on = _checked_on(context, today)
    faster = _asked_faster(context.get("faster_than_default"))
    pain = _is_pain(_text(context.get("injury_or_pain"), "injury_or_pain", 200, optional=True) or "none")
    rules = rules_for(store)
    since = (checked_on - timedelta(days=HISTORY_DAYS)).isoformat()
    logged = store.sessions_since(since) if hasattr(store, "sessions_since") else []
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    extra, _ = stated_runs(context.get("recent_runs"), prof, checked_on, logged)
    strict = strict_limit(store, pain, rules, today)
    checks = check_rules(row, rows, logged + extra, checked_on, pain=pain, rules=rules, faster=faster,
                         strict=bool(strict))
    problems = [v for v in checks["violations"] if v not in checks["low_start"]]
    problems += finger_check(rows, context.get("injury_or_pain") or "none", prof.get("injuries") or [],
                             store.templates() if hasattr(store, "templates") else [])
    # An injury that is new or worse since the coach made this plan counts as pain.
    if "injuries_seen" in context:
        worse = _worse_injuries(prof.get("injuries") or [], context["injuries_seen"])
        problems += quality_check(rows, row, True, _worst(worse))[0] if worse else []
    if problems:
        raise ValueError("this plan breaks the load rules: " + "; ".join(problems)
                         + (f". {strict['text']}" if strict else ".") + " Please ask the coach to make it again")
    step = rules["max_weekly_run_increase"]["value"]
    return load_choice(checks["steps"], "faster", rules, step, today)


def update_plan(store, plan_id: int, changes: dict, today: date | None = None) -> dict:
    """Rename, change the rationale or week kinds, pause, resume or finish a plan."""
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise LookupError(f"plan {plan_id} not found")
    unknown = set(changes) - {"name", "rationale", "week_meta", "status"}
    if unknown:
        raise ValueError(f"can't change {sorted(unknown)}")
    out: dict = {}
    if "name" in changes:
        out["name"] = _text(changes["name"], "name", 60)
    if "rationale" in changes:
        out["rationale"] = _text(changes["rationale"], "rationale", 300, optional=True)
    if "week_meta" in changes:
        out["week_meta"] = _week_meta(changes["week_meta"], int(plan["weeks"]))
    if "status" in changes:
        status = changes["status"]
        if status not in ("active", "paused", "finished"):
            raise ValueError("status must be active, paused or finished (leave a plan with /leave)")
        if plan["status"] in ("finished", "left") and status != plan["status"]:
            if status in CURRENT and current_plan(store):
                raise RuntimeError("there is already an active plan; leave or finish it first")
        out["status"] = status
        out["ended_on"] = (today or clock.today()).isoformat() if status == "finished" else None
    if not out:
        raise ValueError("nothing to change")
    store.update_plan(plan_id, out)
    return get_plan(store, plan_id)


def leave_plan(store, plan_id: int, today: date | None = None) -> dict:
    """Leave a plan: nothing is deleted, its sessions stay as a record (P23)."""
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise LookupError(f"plan {plan_id} not found")
    if plan["status"] != "left":
        store.update_plan(plan_id, {"status": "left", "ended_on": (today or clock.today()).isoformat()})
    return get_plan(store, plan_id)


def _planned(store, planned_id: int) -> dict:
    p = store.get_planned(planned_id)
    if p is None:
        raise LookupError(f"planned session {planned_id} not found")
    return p


def _plan_of(store, plan_id) -> dict | None:
    if plan_id is None:
        return None
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise ValueError(f"plan {plan_id} not found")
    return plan


def _day_rows(store, day: str, but: int | None = None) -> list[dict]:
    return [p for p in _on_the_days(store, day, day) if p["id"] != but]


def _on_the_days(store, since: str | None = None, until: str | None = None) -> list[dict]:
    """The planned sessions that hold a place on their day: one-offs and those of the plan that is current. The
    sessions of a plan that has ended stay as a record, and take no place."""
    ended = {p["id"] for p in store.plans() if p["status"] not in CURRENT}
    return [p for p in store.planned_sessions(since=since, until=until) if p.get("plan_id") not in ended]


def _full(count: int, plan: dict) -> None:
    if count >= sizes(plan).sessions:
        raise ValueError(f"a plan has at most {sizes(plan).sessions} sessions")


def add_planned(store, body: dict) -> dict:
    """Add a planned session to a plan (plan_id) or as a one-off (no plan_id)."""
    body = dict(body)
    plan = _plan_of(store, body.pop("plan_id", None))
    if plan is not None and plan["status"] not in CURRENT:
        raise ValueError("this plan has ended")
    row = validate_planned(body, store.templates(), store.gyms(), plan=plan)
    if plan is not None:
        _full(len(store.planned_sessions(plan_id=plan["id"])), plan)
    [row] = slots([row], _day_rows(store, row["date"]), sizes(plan).per_day)
    stored = store.insert_planned({**row, "plan_id": plan["id"] if plan else None})
    return _shown_planned(store, stored, plan)


def edit_planned(store, planned_id: int, changes: dict) -> dict:
    """Change a planned session's sport, template, title or target."""
    current = _planned(store, planned_id)
    unknown = set(changes) - {"sport", "template_id", "title", "target"}
    if unknown:
        raise ValueError(f"can't change {sorted(unknown)} here (use move or skip)")
    if not changes:
        raise ValueError("nothing to change")
    plan = _plan_of(store, current.get("plan_id"))
    merged = {k: current[k] for k in ("date", "sport", "template_id", "title", "target")} | changes
    row = validate_planned(merged, store.templates(), store.gyms(), plan=plan,
                           keep_template=current.get("template_id"))
    out = {k: row[k] for k in ("sport", "template_id", "title", "target")}
    return _shown_planned(store, store.update_planned(planned_id, out), plan)


def move_planned(store, planned_id: int, day: str) -> dict:
    """Move a planned session to another day (inside its plan)."""
    current = _planned(store, planned_id)
    plan = _plan_of(store, current.get("plan_id"))
    new_day = _date(day, "date")
    if plan is not None and week_index(plan, new_day) is None:
        raise ValueError(f"{new_day.isoformat()} is outside the plan")
    if new_day.isoformat() == current["date"]:
        return _shown_planned(store, current, plan)
    [row] = slots([{"date": new_day.isoformat()}], _day_rows(store, new_day.isoformat(), but=planned_id), sizes(plan).per_day)
    return _shown_planned(store, store.update_planned(planned_id, {"date": row["date"], "slot": row["slot"]}), plan)


def skip_planned(store, planned_id: int, reason: str | None = None, *, skip: bool = True) -> dict:
    """Skip a planned session (optional reason), or undo the skip."""
    current = _planned(store, planned_id)
    plan = _plan_of(store, current.get("plan_id"))
    changes = ({"status": "skipped", "skip_reason": _text(reason, "reason", 200, optional=True)}
               if skip else {"status": "planned", "skip_reason": None})
    return _shown_planned(store, store.update_planned(planned_id, changes), plan)


def remove_planned(store, planned_id: int) -> None:
    if not store.delete_planned(planned_id):
        raise LookupError(f"planned session {planned_id} not found")


def list_planned(store, since: str, until: str) -> list[dict]:
    """Planned sessions between two dates, from plans and one-offs alike."""
    start, end = _date(since, "from"), _date(until, "to")
    if end < start or (end - start).days > 7 * MAX_WEEKS * 2:
        raise ValueError("the range must run forwards and span at most 24 weeks")
    plans = {p["id"]: p for p in store.plans()}
    return coach_notes.with_why(store, [decorate(p, plans.get(p.get("plan_id"))) for p in
                                        store.planned_sessions(since=start.isoformat(), until=end.isoformat())])


# --- Linking logged sessions to planned ones (#117, section 6, Q6 option A) -----------

# A session counts for a planned one logged from the day before to two days after it.
LINK_DAYS_BEFORE, LINK_DAYS_AFTER = 1, 2


def _linked_to(store, session_id: int) -> dict | None:
    """The planned session a logged one is linked to, if any."""
    return next((p for p in store.planned_sessions() if p.get("session_id") == session_id), None)


def check_linkable(store, planned_id: int, sport: str, session_id: int | None = None) -> dict:
    """The planned session `planned_id`, if a `sport` session may be linked to
    it. LookupError if it doesn't exist; ValueError if it is another sport or
    already done by another session."""
    p = _planned(store, planned_id)
    if p["sport"] != sport:
        raise ValueError(f"{p['title']} on {p['date']} is planned as {p['sport']}, not {sport}")
    if p.get("session_id") and p["session_id"] != session_id:
        raise ValueError(f"{p['title']} on {p['date']} is already done by another session; unlink that one first")
    return p


def link_planned(store, planned_id: int, session_id: int) -> dict:
    """Link a logged session to a planned one: the planned session is done.
    A skipped one counts as done again. A session does one planned session."""
    session = store.get_session(session_id)
    if session is None:
        raise LookupError(f"session {session_id} not found")
    p = check_linkable(store, planned_id, session["sport"], session_id)
    other = _linked_to(store, session_id)
    if other is not None and other["id"] != planned_id:
        raise ValueError(f"that session already counts for {other['title']} on {other['date']}; unlink it first")
    changes = {"session_id": session_id}
    if p.get("status") == "skipped":
        changes |= {"status": "planned", "skip_reason": None}
    return _shown_planned(store, store.update_planned(planned_id, changes), _plan_of(store, p.get("plan_id")))


def unlink_planned(store, planned_id: int) -> dict:
    """Undo a link: the planned session is open again; the logged one stays."""
    p = _planned(store, planned_id)
    return _shown_planned(store, store.update_planned(planned_id, {"session_id": None}), _plan_of(store, p.get("plan_id")))


def link_candidates(store, session: dict) -> list[dict]:
    """Open planned sessions a logged one may be: same sport (and template, if
    one is planned), not done or skipped, in a current plan or a one-off, from
    two days before to the day after the session (so the session falls from the
    day before to two days after the planned day)."""
    if not hasattr(store, "planned_sessions"):
        return []
    day = _date(session["date"], "date")
    rows = store.planned_sessions(since=(day - timedelta(days=LINK_DAYS_AFTER)).isoformat(),
                                  until=(day + timedelta(days=LINK_DAYS_BEFORE)).isoformat())
    plans = {p["id"]: p for p in store.plans()}
    out = []
    for p in rows:
        plan = plans.get(p.get("plan_id"))
        if p.get("plan_id") is not None and (plan is None or plan["status"] not in CURRENT):
            continue
        if (p.get("session_id") or p.get("status") == "skipped" or p["sport"] != session["sport"]
                or (p.get("template_id") is not None and p["template_id"] != session.get("template_id"))):
            continue
        out.append({k: v for k, v in decorate(p, plan).items() if k != "why"})  # not needed to ask which one it was
    return sorted(out, key=lambda p: (abs((_date(p["date"], "date") - day).days), p["date"], p["slot"]))


def link_after_logging(store, session: dict, planned_id: int | None = None) -> dict:
    """After a session is logged (form, chat or later imports). With
    `planned_id` ("Log this" in the Plan view) it links that one. Otherwise,
    exactly one candidate on the same day is linked automatically, and the app
    offers Undo; one on another day, or several, come back as `candidates` for
    the app or the coach to ask about. Nothing matching: {}."""
    if planned_id is not None:
        return {"linked": link_planned(store, planned_id, session["id"]), "auto": False}
    found = link_candidates(store, session)
    if len(found) == 1 and found[0]["date"] == session["date"]:
        return {"linked": link_planned(store, found[0]["id"], session["id"]), "auto": True}
    return {"candidates": found} if found else {}


# --- Derived status (read only) ------------------------------------------------------

def _paused(day: date, pause_rows: list[dict]) -> bool:
    """Whether `day` falls inside a pause: from its start to the day before it
    ended, or, while it is on, to its planned end (or open-ended)."""
    for p in pause_rows:
        start = _date(p["start_date"], "start_date")
        if p.get("ended_on"):
            end = _date(p["ended_on"], "ended_on") - timedelta(days=1)
        elif p.get("planned_end"):
            end = _date(p["planned_end"], "planned_end")
        else:
            end = date.max
        if start <= day <= end:
            return True
    return False


def with_status(planned: list[dict], logged: list[dict], pause_rows: list[dict], today: date) -> list[dict]:
    """Give each planned session (in place) its status and the session that
    did it. A planned session is done only when a logged session is linked to
    it (session_id, #117); the link is made when logging, never guessed here.
    Never judgemental: "not done" is only a past day with nothing linked, and
    nothing about it is stored (P17, P24, Q7)."""
    by_id = {s["id"]: s for s in logged}
    for p in planned:
        done = None
        if p.get("session_id"):
            # A session logged before the plan's start isn't in `logged`; it still did it.
            done = by_id.get(p["session_id"], {"id": p["session_id"], "date": None})
        day = _date(p["date"], "date")
        if done is not None:
            status = "done"
        elif p.get("status") == "skipped":
            status = "skipped"
        elif _paused(day, pause_rows):
            status = "paused"
        elif day == today:
            status = "today"
        elif day > today:
            status = "upcoming"
        else:
            status = "not_done"
        p["state"] = status
        p["done"] = ({k: done.get(k) for k in ("id", "date", "duration_min", "effort", "distance_km")}
                     if done is not None else None)
    return planned


# --- Load rules (section 5) -----------------------------------------------------------

def _km(p: dict) -> float:
    return float((p.get("target") or {}).get("distance_km") or 0)


def check_rules(row: dict, rows: list[dict], history: list[dict], today: date, pain: bool = False, *,
                reduced: dict[int, float] | None = None, l2_in_a_row: bool = False,
                really: dict | None = None, rules: dict | None = None, faster: bool = False, strict: bool = False,
                most_min: int | None = None) -> dict:
    """Check a proposed plan against the sourced load rules and the starting
    floor. Returns the violations (the proposal is refused while there are
    any), notes, and what the rules allow (`capacity`), so the coach can say
    plainly when a goal can't be reached in time. `low_start` holds the
    violations that only say week 1 starts too low.

    The weekly increase (L1b): up to the rule's value (10%) is normal. With
    `faster` (the user asked to build faster), up to its `limit` (30%) passes
    and comes back as `load_advice`. `strict` (strict_limit) keeps it at 10%
    at most, whatever the user asked. `steps` has each week's increase.

    `history`: the user's sessions from at least 30 days before the plan,
    including runs they stated but didn't log (#147); one marked
    `longest_only` counts for the longest run, never for weekly km. `pain`:
    injury or pain was reported, which lowers the starting floor.

    For a change to a plan underway (#131): `reduced` weeks (made lighter,
    or with a session skipped or moved out; week -> its running km as planned
    before) count as lighter weeks and keep their planned km as the base, so
    less in one week never makes the next look like a jump; and `l2_in_a_row`
    reads L2 as "no more than 3 full weeks in a row", so a break week after
    a pause counts as the lighter week it is.

    `really` (real_running) says what the finished weeks leave to build from when
    the user ran much less than planned: planned km nobody ran don't count.

    The weekly limit (L1b) comes before the long run's starting floor: when
    week 1 has no room for it, the floor comes down to what the week can hold,
    and `short_start` in the result says why. The floor never asks for a week
    above the default; a week that is above it has the room it has. `most_min`,
    the time the user has for one session, lowers the floor the same way: to what
    fits at the pace the plan itself gives the run.

    `rules`: RULES with the user's approved sources (rules_for); the defaults
    when left out. An approved deload_factor adds the L2b check.

    `findings`: each violation as data, {"rule", "kind", "week", "date", "slot", "km", "limit", "base"}, with None
    for what it does not have. `kind`: over, no_km, no_base, low_start, no_lighter_week, not_lighter or taper."""
    rules = rules or RULES
    violations: list[str] = []
    findings: list[dict] = []  # the same as `violations`, as data: one each, in the same order (plan_limits sorts them)
    low_start: list[str] = []
    notes: list[str] = []
    plan = {**row, "id": 0}
    start = _date(row["start_date"], "start_date")
    runs = sorted((p for p in rows if p["sport"] == "running"), key=lambda p: (p["date"], p["slot"]))

    def finding(rule: str | None, kind: str, week: int | None, run: dict | None = None, km=None, limit=None, base=None) -> dict:
        return {"rule": rule, "kind": kind, "week": week, "date": run["date"] if run else None, "slot": run["slot"] if run else None,
                "km": _km(run) or None if run else km, "limit": limit, "base": base}

    for p in runs:
        if not _km(p):
            findings.append(finding(None, "no_km", week_index(plan, p["date"]), p))
            violations.append(f"the run on {p['date']} needs a target distance_km, so the "
                              "running rules can be checked")
    past_runs = [(_date(s["date"], "date"), float(s.get("distance_km") or 0))
                 for s in history if s["sport"] == "running" and s.get("distance_km")
                 and _date(s["date"], "date") <= today]
    weekly_runs = [(_date(s["date"], "date"), float(s["distance_km"]))
                   for s in history if s["sport"] == "running" and s.get("distance_km")
                   and _date(s["date"], "date") <= today and not s.get("longest_only")]
    rule = rules["max_run_vs_longest_30d"]

    # For the rule after a break: every run, also without km. The profile's longest run has the day it was
    # written, not run, so it can't end a break.
    own = [s for s in history if s["sport"] == "running" and _date(s["date"], "date") <= today]
    for_break = [(_date(s["date"], "date"), float(s.get("distance_km") or 0)) for s in own if not s.get("from_profile")]
    told = max((float(s["distance_km"]) for s in own if s.get("from_profile")), default=0.0)

    # L1a: each planned run against the longest run in the 30 days before it,
    # counting earlier planned runs too.
    seen = list(past_runs)
    run_problems: list[tuple] = []
    after_a_break: list[tuple] = []  # (planned id, place in `violations`)
    for p in runs:
        day, km = _date(p["date"], "date"), _km(p)
        window = [d for when, d in seen if day - timedelta(days=30) <= when < day]
        said = len(violations)
        if km and not window:
            far = after_break(for_break + seen[len(past_runs):], day, rule["value"], told, today if start > today else None)
            findings.append(finding("break" if far else "L1a", "no_base", week_index(plan, day), p, limit=far and far["km"], base=far and far["old_km"]))
            violations.append(f"no run in the 30 days before {p['date']} to build from (L1a): ask the "
                              "user what they run now before planning runs")
        elif km and km > max(window) * rule["value"] + ROUNDING_KM:
            violations.append(f"the {km:g} km run on {p['date']} is more than {pct(rule['value'] - 1)} longer "
                              f"than the longest run in the 30 days before it ({max(window):g} km) "
                              f"(L1a, {_cite(rule, 'P31')})")
            findings.append(finding("L1a", "over", week_index(plan, day), p, limit=max(window) * rule["value"], base=max(window)))
        elif km and (back := after_break(for_break + seen[len(past_runs):], day, rule["value"], told, today if start > today else None)) and km > back["km"] + ROUNDING_KM:
            after_a_break.append((p.get("id"), len(violations)))
            findings.append(finding("break", "over", week_index(plan, day), p, limit=back["km"], base=back["old_km"]))
            # The card shows this one too, for a run that a change leaves as it is: which run, and the limit.
            violations.append(f"the {km:g} km run on {day:%A} {p['date']} is too long after {back['days']} days without a run: "
                              f"the limit is {back['km']:.1f} km ({back['why']}; an app default, not proven by research)")
        run_problems += [(p.get("id"), v) for v in violations[said:]]
        if km and not (really and p.get("id") in really["not_run"] and (
                week_index(plan, day) <= really["week"] or day < today or p.get("session_id"))):  # a done one is in `history`
            seen.append((day, really["part_km"].get(p.get("id"), km) if really else km))

    # L1b: weekly running distance against the last full (not lighter) week.
    base, before, before_what, base_end, last_7, avg_28 = week_base(weekly_runs, start, today)
    weekly_km = [0.0] * int(row["weeks"])
    for p in runs:
        weekly_km[week_index(plan, p["date"]) - 1] += _km(p)
    kinds = [w["kind"] for w in row["week_meta"]]
    reduced = reduced or {}
    lighter = [k in ("deload", "taper") or i + 1 in reduced for i, k in enumerate(kinds)]
    step_rule = rules["max_weekly_run_increase"]
    step = min(step_rule["value"], STRICT_WEEKLY) if strict else step_rule["value"]
    limit = step_rule["limit"]
    most = limit if faster and not strict else step
    steps, unknown = weekly_steps(weekly_km, kinds, lighter, reduced, base, before, step=step, most=most, limit=limit,
                                  cite=_cite(step_rule, "P29/P30"), before_what=before_what, really=really,
                                  no_log=row.get("source") == "user" and not base)

    # The starting point (#147): week 1 near current form, not below it. The
    # rules above are ceilings on increases, never a reason to start lower.
    longest_30 = max((d for when, d in past_runs if when > today - timedelta(days=30)), default=0.0)
    week1 = [p for p in runs if week_index(plan, p["date"]) == 1]
    back = after_break(for_break, _date(week1[0]["date"], "date"), rule["value"], told, today if start > today else None) if week1 else None
    # A break that is long over: L1a is as low, and the start is a normal one.
    if back and back["km"] >= rule["value"] * max((d for when, d in past_runs if when >= _date(week1[0]["date"], "date") - timedelta(days=30)), default=0.0) > 0:
        back = None
    floor = START_FLOOR_WITH_PAIN if pain or back else START_FLOOR
    long_floor = long_min = longest_30 * floor["long_run"]
    weekly_floor = avg_28 * floor["weekly"]
    if back:  # what its runs may hold at most is no reason to refuse the week
        weekly_floor = min(weekly_floor, len(week1) * back["km"] * floor["weekly"])
        long_floor = long_min = min(long_floor, back["km"])
    no_room = short_start = None  # why week 1 can't hold that floor; the same when the plan starts shorter
    no_room_plain = short_start_plain = None  # both again for the plan card, without rule codes
    if week1 and kinds[0] == "build" and not lighter[0]:
        if base:
            # Is there room under the weekly limit beside the week's other runs, when
            # those start as low as the weekly floor lets them (a share of a usual run)?
            # If not: what is left, at least an even share, at most this week's km.
            # A week the user asked to be above the default has the room it has.
            default_max = base * (1 + step)
            first = next((s for s in steps if s["week"] == 1), None)  # none when its runs have no km
            above = most > step and first is not None and first["above_default"]
            week_max = min(weekly_km[0], first["most_km"]) if above else default_max
            share = pct(week_max / base - 1)
            recent = sorted(d for when, d in weekly_runs
                            if when > min(today - timedelta(days=28), base_end - timedelta(days=7)))
            others_n = len(week1) - 1
            other_km = median(recent[:-1] or recent) * floor["weekly"]  # the longest one isn't a usual other run
            room = max(week_max - others_n * other_km, week_max / len(week1))
            if room + ROUNDING_KM < long_min:
                long_floor = min(room, base)
                others = [float(s["distance_km"]) for s in history
                          if s["sport"] == "running" and s.get("distance_km") and not s.get("from_profile")
                          and today - timedelta(days=30) < _date(s["date"], "date") <= today]
                # The weekly km look back 28 days, the longest run 30.
                own_km = any(s["sport"] == "running" and s.get("distance_km") and not s.get("from_profile")
                             and today - timedelta(days=28) < _date(s["date"], "date") <= today for s in history)
                which = ("the profile's longest run" if longest_30 > max(others, default=0.0)
                         else "the longest run in the last 30 days")
                beside = (f", which leaves no room for that beside {others_n} other run{'s' if others_n > 1 else ''} "
                          f"of {other_km:.1f} km" if others_n else "")
                alone = "" if own_km else "; no other run with a distance is known from the last 4 weeks"
                no_room = (f"{which} is {longest_30:g} km, and {pct(floor['long_run'])} of it is {long_min:.1f} km. "
                           f"Week 1 {'holds' if above and weekly_km[0] <= week_max else 'may hold at most'} "
                           f"{week_max:.1f} km, {share} above {base:g} km "
                           f"(L1b, {_cite(step_rule, 'P29/P30')}){beside}{alone}")
                whose = ("the longest recent run in your profile" if longest_30 > max(others, default=0.0)
                         else "your longest run in the last 30 days")
                than = ("" if not own_km else
                        f", {share} more than the {round(last_7, 1):g} km you ran in the last 7 days" if last_7 >= avg_28
                        else f", {share} more than your average of {round(avg_28, 1):g} km a week over the last 4 weeks")
                too = (f", and the other {f'{others_n} runs need' if others_n > 1 else 'run needs'} room too"
                       if others_n else "")
                known = "" if own_km else " No other run with a distance is known from the last 4 weeks."
                holds = ("The week holds" if above else "The week can hold at most" if most <= step
                         else "At the cautious default, the week can hold at most")
                no_room_plain = (f"{whose} is {longest_30:g} km. {holds} {round(week_max, 1):g} km "
                                 f"in all{than}{too}.{known} If you ran more than this, tell the coach.")
        long1 = max(_km(p) for p in week1)
        if most_min:
            fits = [most_min * _km(p) / p["target"]["duration_min"] if (p.get("target") or {}).get("duration_min") else float("inf")
                    for p in week1]
            if max(fits) < long_min:
                long_floor = min(long_floor, max(fits) * floor["long_run"])
                no_room = (f"the user has at most {most_min} minutes for one session, and {long_min:.1f} km "
                           f"({pct(floor['long_run'])} of the recent longest, {longest_30:g} km) takes more")
                no_room_plain = (f"you have at most {most_min} minutes for one session. "
                                 f"Your longest recent run is {longest_30:g} km.")
            weekly_floor = min(weekly_floor, sum(fits) * floor["weekly"])
        if longest_30 and long1 + ROUNDING_KM < long_floor:
            findings.append(finding("start", "low_start", 1, km=long1, limit=long_floor, base=longest_30))
            low_start.append(
                f"week 1's longest run ({long1:g} km) starts far below the recent longest ({longest_30:g} km): "
                f"start near current form, at least {long_floor:.1f} km, and grow from there "
                "(the load rules cap increases; they don't ask for a lower start)")
        if no_room and long1 + ROUNDING_KM < long_min:
            short_start = f"week 1's long run starts at {long1:g} km: {no_room}"
            short_start_plain = f"Week 1 has a long run of {long1:g} km, and {no_room_plain}"
        if avg_28 and weekly_km[0] + ROUNDING_KM < weekly_floor:
            findings.append(finding("start", "low_start", 1, km=weekly_km[0], limit=weekly_floor, base=avg_28))
            low_start.append(
                f"week 1 plans {weekly_km[0]:g} km of running, far below the recent weekly average "
                f"({avg_28:.1f} km): start at least at {weekly_floor:.1f} km")

    violations += low_start
    for s in steps:
        problem = s["step_problem"] or s["two_week_problem"]
        if problem:
            findings.append(finding("L1b", "over", s["week"], km=s["km"], limit=s["most_km"], base=s["base_km"]))
            violations.append(problem + (f": keep the weekly limit and plan a shorter long run ({no_room})"
                                         if no_room and s["week"] == 1 else ""))
    notes += [f"week {week}: no running in the last 4 weeks to compare with; only L1a applies" for week in unknown]

    # L2: every 4th week is lighter, with less planned load than the week before.
    loads = [w["planned_load"] for w in weekly_load(plan, rows)]
    every = rules["deload_every"]["value"]
    l2 = _cite(rules["deload_every"], "P27")
    factor_rule = rules.get("deload_factor") or {}
    factor = factor_rule.get("value") if factor_rule.get("status") == "sourced" else None
    in_a_row = 0  # full weeks in a row, for l2_in_a_row
    for i in range(int(row["weeks"])):
        marked = kinds[i] in ("deload", "taper")
        due = in_a_row == every - 1 if l2_in_a_row else i % every == every - 1
        if due and not marked and not (l2_in_a_row and lighter[i]):
            findings.append(finding("L2", "no_lighter_week", i + 1))
            violations.append(f"week {i + 1} must be a lighter week (kind deload) (L2, {l2})")
            in_a_row = 0
            continue
        # A week a change made lighter, or a break, is checked by the change itself.
        checked = due or (l2_in_a_row and i + 1 not in reduced and row["week_meta"][i].get("note") != "break")
        if marked and checked and i and loads[i] >= loads[i - 1] and loads[i - 1]:
            findings.append(finding("L2", "not_lighter", i + 1))
            violations.append(f"week {i + 1} is marked lighter but its planned load ({loads[i]}) isn't "
                              f"below week {i}'s ({loads[i - 1]}) (L2, {l2})")
        # L2b, only with a source the user approved: how much lighter.
        elif (factor is not None and kinds[i] == "deload" and checked and i and loads[i - 1]
              and loads[i] > loads[i - 1] * factor + 0.5):
            findings.append(finding("L2b", "not_lighter", i + 1))
            violations.append(f"lighter week {i + 1} plans a load of {loads[i]}, more than {pct(factor)} of "
                              f"week {i}'s ({loads[i - 1]}) (L2b, {_cite(factor_rule, 'needs source')})")
        in_a_row = 0 if lighter[i] else in_a_row + 1
    quality = [0] * int(row["weeks"])
    run_count = [0] * int(row["weeks"])
    for p in runs:
        week = week_index(plan, p["date"]) - 1
        run_count[week] += 1
        quality[week] += (p.get("target") or {}).get("session_type") in QUALITY
    taper_violations, taper_notes = taper_check(kinds, weekly_km, run_count, quality, max(last_7, avg_28),
                                                rules=rules)
    violations += taper_violations
    findings += [finding("L3", "taper", int(re.search(r"\d+", v)[0])) for v in taper_violations]
    notes += taper_notes

    # Where to start, and what the rules allow by the end: the most L1b takes, one full week at a time.
    longest = longest_30
    last_week = sum(d for when, d in weekly_runs if when > today - timedelta(days=7))
    build_weeks = sum(1 for k in kinds if k == "build")
    top, top_before = base, before
    for i in range(build_weeks if base else 0):
        top, top_before = min(week_caps(top, top_before, step=step, most=most, limit=limit, own_log=i == 0)), top
    capacity = {
        "longest_run_30d_km": round(longest, 1),
        "running_last_7d_km": round(last_week, 1),
        "running_weekly_avg_28d_km": round(avg_28, 1),
        "start_long_run_km_at_least": round(long_floor, 1),
        "start_weekly_km_at_least": round(weekly_floor, 1),
        "max_long_run_by_end_km": round(longest * rule["value"] ** build_weeks, 1),
        "max_weekly_running_by_end_km": round(top, 1),
        **({"first_long_run_after_the_break_km_at_most": round(min(back["km"], longest * rule["value"]), 1)} if back else {}),
        "note": "start near the 'at least' values, then grow within the 'max' limits (L1a, L1b)",
    }
    return {"violations": violations, "findings": findings, "notes": notes, "capacity": capacity, "short_start": short_start,
            "short_start_plain": short_start_plain, "low_start": low_start,
            "steps": steps, "run_problems": run_problems, "after_a_break": [(i, violations[n]) for i, n in after_a_break], "load_advice": load_advice([s for s in steps if s["level"] == "advice"], step, limit),
            "weekly_running_km": [round(k, 1) for k in weekly_km]}


def week_base(runs: list[tuple[date, float]], start: date, today: date) -> tuple[float, float, str, date, float, float]:
    """What the log gives week 1 to grow from: the higher of the last 7 days (before the plan's Monday) and the 4-week
    average, so one light week doesn't drag the start below the user's usual (#147); the full week before that one,
    measured the same way, for the two-week limit, and what it is in words; then the day the base ends, and both numbers."""
    base_end = min(today, start - timedelta(days=1))
    last_7 = sum(d for when, d in runs if base_end - timedelta(days=6) <= when <= base_end)
    avg_28 = sum(d for when, d in runs if today - timedelta(days=27) <= when <= today) / 4
    week_ago = base_end - timedelta(days=7)
    before, before_what = max(
        (sum(d for when, d in runs if week_ago - timedelta(days=n) < when <= week_ago) / (n // 7), what)
        for n, what in ((7, "the 7 days before the last 7"),
                        (28, "a week on average in the 4 weeks before the last 7 days")))
    return max(last_7, avg_28), before, before_what, base_end, last_7, avg_28


def _tenth_pct(km: float, base: float) -> float:
    """How much `km` is above `base`, to a tenth of a percent, for showing."""
    return round((km / base - 1) * 100, 1) + 0.0


def week_caps(base: float, before: float, *, step: float, most: float, limit: float,
              own_log: bool) -> tuple[float, float]:
    """The most km a week may hold: over the last full week (`base`), and over
    the full week before that (`before`). Both to the nearest 100 m, so the km
    a refusal names is the km that passes.

    `own_log`: both are from the user's log, not planned weeks. Such a week may
    always grow 10%, also right after a jump in the log: the two-week limit
    then only stops a faster start."""
    over_two = round(before * (1 + limit), 1)
    if own_log:
        over_two = max(over_two, round(base * (1 + min(step, STRICT_WEEKLY)), 1))
    return round(base * (1 + most), 1), over_two


def weekly_steps(weekly_km: list[float], kinds: list[str], lighter: list[bool], reduced: dict[int, float],
                 base: float, before: float, *, step: float, most: float, limit: float,
                 cite: str, before_what: str, really: dict | None = None, no_log: bool = False) -> tuple[list[dict], list[int]]:
    """Each week's running against the last full week (`base` for week 1) and
    against the full week before that (`before`): lighter weeks are skipped.
    `step` is the default increase, `most` what this plan may use, `limit` the
    most for anyone, over one week and over two. Levels: normal (up to the
    default), advice (above it, allowed) and over (refused), with the reasons.
    Also returns the weeks with running that have nothing to compare with.

    Judged in km, to the nearest 100 m (week_caps); the percentages are for
    showing. `before_what` says in words what `before` is for week 1. `no_log`: the
    user's own plan with an empty log. Then a first week that a shift made empty is
    all there is to compare with, and not a week above nothing."""
    steps, unknown = [], []
    own_log = True  # `base` is still the user's log, not a planned week
    base_week = None
    for i, km in enumerate(weekly_km):
        week = i + 1
        if km and not base:
            unknown.append(week)
        elif km:
            km = round(km, 2)
            one_cap, two_cap = week_caps(base, before, step=step, most=most, limit=limit, own_log=own_log)
            above_default = km > round(base * (1 + step), 1)
            plans_km = f"week {week} plans {km:g} km of running"
            at_most = f"at most {min(one_cap, two_cap):g} km"
            step_problem = two_week_problem = None
            if km > one_cap:
                rule = "L1b, the most the app allows" if most > step else f"L1b, {cite}"
                step_problem = f"{plans_km}, more than {pct(most)} above {base:g} km ({rule}), so {at_most}"
                if own_log and really and really["bases"].get(week - 1) == 0:
                    step_problem = f"{plans_km}, and the log has no running from the last 4 weeks to build from (L1b)"
            if km > two_cap:
                what = before_what if own_log else "the full week two before it"
                two_week_problem = (
                    f"{plans_km}, more than {pct(limit)} above {round(before, 1):g} km, {what} "
                    f"(L1b, the most the app allows over two weeks), so {at_most}" if before else
                    f"{plans_km}, and no running is known from before the last 7 days, so there is nothing to build "
                    f"faster on (L1b, the most the app allows over two weeks), so {at_most}")
            up = _tenth_pct(km, base)
            if not step_problem and above_default:
                up = min(up, round(limit * 100, 1))  # 100 m over 30% is the maximum, and is shown as that
            steps.append({
                "week": week, "km": km, "base_km": round(base, 2), "base_week": base_week, "pct": up,
                "growth": km / base, "two_week_growth": km / before if before else 0.0,
                "most_km": min(one_cap, two_cap), "most": most,
                "level": "over" if step_problem or two_week_problem else "advice" if above_default else "normal",
                "above_default": above_default,
                "step_problem": step_problem, "two_week_problem": two_week_problem})
        if really and week in really["bases"]:
            # Planned km that nobody ran are nothing to build from. With no km at all, any km is too much
            # to add; the user's own plan stays as it is.
            before, base = base, really["bases"][week] or 0.1
            own_log, base_week, before_what = True, None, "the full week before that"
        elif week in reduced:
            before, base = base or (reduced[week] if no_log else 0), reduced[week] or base  # the week as it was planned before the change
            own_log, base_week = False, week
        elif kinds[i] == "build" and not lighter[i] and km:
            before, base = base or km, km  # lighter weeks don't reset the base
            own_log, base_week = False, week
    return steps, unknown


def load_advice(steps: list[dict], step: float, limit: float, what: str = "plan") -> dict | None:
    """What the card says about the weeks above the default, or None: which
    weeks, what the cautious default would be, and how sure the papers are.
    Never "safe" and never "proven": no study shows that a number is either."""
    if not steps:
        return None
    default_pct, limit_pct = round(step * 100, 1), round(limit * 100, 1)
    weeks = [{"week": s["week"], "from_km": s["base_km"], "km": s["km"], "pct": s["pct"],
              "cautious_km": round(s["base_km"] * (1 + step), 1)} for s in steps]
    each = [f"week {w['week']} goes up {w['pct']:g}% (from {round(w['from_km'], 1):g} to {round(w['km'], 1):g} km)"
            for w in weeks]
    text = (f"This {what} builds faster than the cautious default of at most {default_pct:g}% more running a week: "
            f"{each[0] if len(each) == 1 else ', '.join(each[:-1]) + ' and ' + each[-1]}.")
    top = max(w["pct"] for w in weeks)
    if top >= 20:  # the paper's group starts at 20%
        text += (" In one study of 261 runners (Damsted 2019), increases of 20 to 60% went with more injuries in the "
                 "first three weeks than increases under 20%. The estimate was uncertain (a wide interval), and "
                 "there was no significant difference at 8 and 14 weeks.")
    text += (f" {limit_pct:g}% is the app's own maximum, not a proven limit: the one study behind it, "
             "of new runners, was not statistically certain.")
    return {"weeks": weeks, "default_pct": default_pct, "limit_pct": limit_pct, "max_pct": top, "text": text}


def strict_limit(store, pain: bool, rules: dict, today: date) -> dict | None:
    """Why the weekly increase stays at 10% whatever the user asks, with the
    words for the user, or None: an injury the profile lists (also when the
    coach passes "none": the user changes the profile when it has healed), an
    injury break that is on or ended within RECENT_INJURY_DAYS, or pain in this
    chat. Only for L1b: `pain` alone decides the start floor and hard sessions."""
    import training_profile  # it imports this module
    step = min(rules["max_weekly_run_increase"]["value"], STRICT_WEEKLY)
    at_most = f"at most {pct(step)}, also if you ask to build faster"
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    listed = training_profile.injury_text(prof)
    reasons = []
    if listed:
        reasons.append(("profile", f"Your profile lists an injury or pain: {listed}. So your weekly running grows by "
                                   f"{at_most}. If it has healed, you can change it in your profile."))
    since = today - timedelta(days=RECENT_INJURY_DAYS)
    breaks = [p for p in (store.pauses_since(since.isoformat()) if hasattr(store, "pauses_since") else [])
              if p["reason"] == "injury"]
    if breaks:
        last = max(breaks, key=lambda p: (not p.get("ended_on"), str(p.get("ended_on"))))
        body = f" ({last['body_part']})" if last.get("body_part") else ""
        when = (f"Your injury break{body} ended in the last {RECENT_INJURY_DAYS} days" if last.get("ended_on")
                else f"Your injury break{body} is still on")
        reasons.append(("break", f"{when}. So your weekly running grows by {at_most}."))
    if pain and not reasons:
        reasons.append(("pain", f"You mentioned pain or an injury. So your weekly running grows by {at_most}."))
    if not reasons:
        return None
    return {"pct": round(step * 100, 1), "reason": reasons[0][0], "text": " ".join(text for _, text in reasons)}


def hurts_now(store, strict: dict | None, today: date) -> bool:
    """Whether only what was really run counts (real_running): pain, an injury in
    the profile or an injury break (`strict`, strict_limit), or an illness break
    that is on or ended within RECENT_ILLNESS_DAYS."""
    if strict or not hasattr(store, "pauses_since"):
        return bool(strict)
    since = today - timedelta(days=RECENT_ILLNESS_DAYS)
    return any(p["reason"] == "illness" for p in store.pauses_since(since.isoformat()))


def load_choice(steps: list[dict], choice: str, rules: dict, step: float, today: date) -> dict | None:
    """What is stored with a plan that builds faster than the default
    (training_plans.load_choice): "faster" when the user asked the coach for
    it, "own" for a plan they made by hand. None when no week is above it."""
    above = [s["pct"] for s in steps if s["above_default"]]
    if not above:
        return None
    return {"choice": choice, "max_pct": max(above), "default_pct": round(step * 100, 1),
            "limit_pct": round(rules["max_weekly_run_increase"]["limit"] * 100, 1), "chosen_on": today.isoformat()}


def taper_check(kinds: list[str], weekly_km: list[float], runs: list[int], quality: list[int],
                base: float, *, rules: dict | None = None) -> tuple[list[str], list[str]]:
    """L3, the taper (P34 Bosquet 2007, P35 Wang 2023), for each block of taper
    weeks in a row: at most `taper_weeks` long; running averaged over the block
    at most `taper_factor` of the last full (build) week before it, or of
    `base` when no build week comes first; and no taper week longer than the
    one before. Returns (violations, notes). The notes ask to keep intensity
    and frequency, and say when the cut is larger than the papers tested best."""
    violations: list[str] = []
    notes: list[str] = []
    rules = rules or RULES
    most = rules["taper_weeks"]["value"]
    keep = rules["taper_factor"]["value"]
    keep_min = rules["taper_factor"]["at_least"]
    l3 = _cite(rules["taper_weeks"], "P34/P35")
    l3_cut = _cite(rules["taper_factor"], "P34/P35")

    i = 0
    while i < len(kinds):
        if kinds[i] != "taper":
            i += 1
            continue
        end = i
        while end+1<len(kinds) and kinds[end+1] == "taper":
            end+=1
        weeks = f"week {i+1}" if i == end else f"weeks {i+1}-{end+1}"
        if end-i+1>most:
            violations.append(f"{weeks} are {end - i + 1} taper weeks in a row; a taper lasts at most "
                              f"{'1 week' if most == 1 else f'{most:g} weeks'} (L3, {l3})")
        full = next((j for j in range(i - 1, -1, -1) if kinds[j] == "build" and weekly_km[j]), None)
        full_km = weekly_km[full] if full is not None else base
        average = sum(weekly_km[i:end + 1]) / (end - i + 1)
        if full_km and average > full_km * keep + ROUNDING_KM:
            violations.append(f"the taper in {weeks} averages {average:.1f} km a week, more than "
                              f"{pct(keep)} of {full_km:g} km (the last full week): cut running by at "
                              f"least {pct(1 - keep)} (L3, {l3_cut})")
        elif full_km and average + ROUNDING_KM < full_km * keep_min:
            notes.append(f"the taper in {weeks} cuts running by more than {pct(1 - keep_min)}: the papers "
                         "saw the clearest gain at a 41-60% cut (L3)")
        for k in range(i + 1, end + 1):
            if weekly_km[k] > weekly_km[k - 1] + ROUNDING_KM:
                violations.append(f"taper week {k + 1} plans more running than week {k}: reduce step by "
                                  "step (L3, P34/P35)")
        if full is not None:
            if quality[full] and not all(quality[i:end + 1]):
                notes.append(f"keep intensity in the taper ({weeks}): fewer km, but keep a short "
                             "quality session as in the weeks before (L3, P34)")
            if min(runs[i:end + 1]) < runs[full]:
                notes.append(f"keep frequency in the taper ({weeks}): shorter runs rather than fewer "
                             "runs (L3, P34)")
        i = end + 1
    return violations, notes

# --- The coach's tools (#119) -----------------------------------------------------------

def _context(sessions_per_week, available_days, injury_or_pain, user_said) -> dict:
    """What the coach must know before proposing (#135): how often and on which
    days the user can train, and any injury or pain, in their words. Missing
    parts mean the coach should have asked first."""
    spw = _int(sessions_per_week, "sessions_per_week", 1, 14)
    if not isinstance(available_days, list) or not available_days:
        raise ValueError("available_days is required: ask the user which days they can train")
    days = _weekdays(available_days)
    pain = _text(injury_or_pain, "injury_or_pain", 200)  # "none" when the user said so
    said = user_said or []
    if not isinstance(said, list) or len(said) > 5:
        raise ValueError("user_said must be a list of at most 5 short quotes")
    said = _quotes(said)
    return {"sessions_per_week": spw, "available_days": days,
            "injury_or_pain": pain, "user_said": said}


# "None", "no pain", "no injuries reported", "nothing hurts": only these words, starting with a no.
_NO_PAIN = re.compile(r"(?:no|none|nothing|nil)"
                      r"(?:(?: or| nor)?(?: known| any| pains?| injur(?:y|ies)| hurts?| hurting))*"
                      r"(?: reported| mentioned| stated| known)?|not injured")


def _is_pain(text: str) -> bool:
    """Whether what the user said about pain or injury counts as pain. When in
    doubt it does: every part must be a plain no, with nothing added ("no pain
    at rest" and "no new pain" are pain)."""
    text = " ".join(text.lower().split())
    if text == "n/a":
        return False
    parts = [p.strip() for p in re.split(r"[,.;]|\band\b", text.replace("/", " or "))]
    return not any(parts) or not all(_NO_PAIN.fullmatch(p) for p in parts if p)


def _check_said_pain(value) -> None:
    """The coach's own injury_or_pain for a proposal. "None, calves are fine now" counts
    as pain (_is_pain), and the rules can't tell it from "none today, sore yesterday". So
    the coach must say which it is. Not for Accept or a profile text: nobody can answer there."""
    if value in (None, ""):
        return
    text = _text(value, "injury_or_pain", 200)
    if _is_pain(text) and re.match(r"(?:no|none|nothing|nil)\b", text.strip(), re.I):
        raise ValueError(f"injury_or_pain {text!r} says no pain and more. Does something hurt, or may it still hurt? Then write "
                         "only what and where. Did the user say that nothing hurts, or that the pain is gone? Then write "
                         "exactly 'none', and treat it as gone")


def _weekdays(values: list) -> list[str]:
    """Weekday names ("tue", "Thursday") as full lowercase names, Monday first."""
    days = []
    for d in values:
        name = str(d).strip().lower()
        match = next((w for w in WEEKDAYS if w.startswith(name[:3])), None) if len(name) >= 3 else None
        if match is None:
            raise ValueError(f"available_days must be weekday names, got {d!r}")
        days.append(match)
    return sorted(set(days), key=WEEKDAYS.index)


SESSION_MINUTES = (10, 600)  # what a user can give as the most time for one session


# English "time" is no unit ("my first time"), Norwegian "time" is: only after a number.
_HOURS = {"a": 1, "an": 1, "one": 1, "en": 1, "én": 1, "two": 2, "to": 2, "three": 3, "tre": 3, "halvannen": 1.5}
_GIVEN_TIME = re.compile(
    r"\b(?:(?P<half>half an hour|en halv ?time)|(?P<h>\d+(?:[.,]\d+)?)\s?-?(?:h|hrs?|hours?|t|timer?)(?![a-zæøå])"
    r"|(?P<word>an?|one|two|three)\s(?:hours?|hrs?)\b|(?P<ord>(?:en|én|halvannen)(?= time\b)|(?:to|tre)(?= timer\b))\stimer?)"
    r"(?P<more>\s?(?:and a half|og en halv)|\s?(?:and|og)?\s?\d{1,2}\s?min\w*|\d{2}\b)?"
    r"|\b(?P<min>\d+)\s?-?min\w*", re.I)
_A_WEEK = re.compile(r"\s*(?:(?:a|per|each|every|in|i|pr\.?|hver)\s+(?:the\s+)?|/\s?)(?:week|uk[ae]n?)", re.I)
_LONGER = re.compile(r"\b(?:longer|lengre|lenger|more time|(?:mer|bedre) tid)\b", re.I)
_NOT_LONGER = re.compile(r"(?:\b(?:no|not|never|any|ikke|aldri|ingen)|n't)\s+(?:\w+\s+){0,2}?" + _LONGER.pattern, re.I)


def _asks_for_minutes(quote: str, minutes: int) -> bool:
    """Whether the words are about a session as long as this: a time that is long
    enough, or longer or more time. "Make me a plan", "no longer than 45 min" and
    "5 hours a week" are not."""
    quote = quote.replace("’", "'")
    for m in _GIVEN_TIME.finditer(quote):
        if _A_WEEK.match(quote, m.end()):
            continue
        if m["min"]:
            given = float(m["min"])
        else:
            hours = 0.5 if m["half"] else float(m["h"].replace(",", ".")) if m["h"] else _HOURS[(m["word"] or m["ord"]).lower()]
            more = m["more"] or ""
            digits = re.search(r"\d+", more)
            given = 60 * hours + (int(digits[0]) if digits else 30 if more else 0)
        if given >= minutes:
            return True
    return bool(_LONGER.search(_NOT_LONGER.sub(" ", quote)))


def _session_max(store, stated, user_said: list[str]) -> int | None:
    """The most minutes one session may take: the profile's, or what the user
    said in this chat (`stated`). More than the profile's needs the user's own words."""
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    known = prof.get("session_max_min")
    if stated is None:
        return known
    stated = _int(stated, "session_max_min", *SESSION_MINUTES)
    if known and stated > known and not _own_words(store, [q for q in user_said if _asks_for_minutes(q, stated)]):
        raise ValueError(f"the profile says at most {known} minutes for one session. For longer ones, user_said must hold "
                         "the user's own words about the longer time, copied exactly from their messages")
    return stated


def _too_long(rows: list[dict], most: int | None, before: dict | None = None, said_now: bool = False) -> list[str]:
    """Sessions over `most` minutes. `before` (minutes by planned id): one that
    was as long already is not this change's fault. A time `said_now`, in this
    chat, also binds a session that the change only makes shorter."""
    out = []
    for r in rows if most else []:
        minutes = (r.get("target") or {}).get("duration_min") or 0
        was = (before or {}).get(r.get("id"), 0)
        if minutes > most and (minutes != was if said_now else minutes > was):
            out.append(f"{r['date']} {r['title']} takes {minutes:g} minutes; the user has at most {most} for one session. "
                       "Shorten it, or split the week's training over more sessions; only when they asked for longer in "
                       "this chat, pass session_max_min with their words in user_said")
    return out


def _check_proposal(rows: list[dict], ctx: dict, plan: dict, own: bool = False) -> list[str]:
    """Stricter than a plan the user edits (#135): every session has duration
    and effort, so planned load can be shown; every run has a type; a quality
    run has a concrete workout; sessions fall on the user's days and don't
    exceed how many they said a week. `own`: a plan of the user's own keeps the
    details it has, so only the days and the number count."""
    problems = []
    per_week: dict[int, int] = {}
    for r in rows:
        t = r["target"]
        if not own and (t.get("duration_min") is None or t.get("effort") is None):
            problems.append(f"{r['date']} {r['title']}: needs duration_min and effort, so planned load can be shown")
        if r["sport"] == "running" and not own:
            if t.get("session_type") is None:
                problems.append(f"{r['date']} {r['title']}: needs a session_type ({', '.join(RUN_TYPES)})")
            elif t["session_type"] in QUALITY and not t.get("workout"):
                problems.append(f"{r['date']} {r['title']}: a {t['session_type']} session needs a concrete "
                                "workout, e.g. '6 x 800 m at 10 km pace, 90 s jog rest'")
        weekday = WEEKDAYS[_date(r["date"], "date").weekday()]
        if weekday not in ctx["available_days"]:
            problems.append(f"{r['date']} is a {weekday.title()}, not one of the user's days "
                            f"({', '.join(d.title() for d in ctx['available_days'])})")
        week = week_index(plan, r["date"])
        per_week[week] = per_week.get(week, 0) + 1
    for week, n in sorted(per_week.items()):
        if n > ctx["sessions_per_week"]:
            problems.append(f"week {week} has {n} sessions; the user said {ctx['sessions_per_week']} a week")
    return problems


def intensity(rows: list[dict], plan: dict) -> dict:
    """L8, intensity distribution: per week, running km by session type, the
    easy share and the quality sessions. Reported, with notes, but not
    enforced: P36 gives the easy share as time in zones, which km per whole
    session can't measure (see easy_share_min), and no paper gives the rest."""
    weeks = []
    notes = []
    kinds = [w["kind"] for w in plan["week_meta"]]
    for i in range(int(plan["weeks"])):
        runs = [r for r in rows if r["sport"] == "running" and week_index(plan, r["date"]) == i + 1]
        km = sum(_km(r) for r in runs)
        quality = [r for r in runs if r["target"].get("session_type") in QUALITY]
        easy_km = sum(_km(r) for r in runs if r["target"].get("session_type") in ("easy", "long", "recovery"))
        weeks.append({"week": i + 1, "runs": len(runs), "quality_sessions": len(quality),
                      "easy_share": round(easy_km / km, 2) if km else None})
        if kinds[i] == "taper" and quality:
            notes.append(f"week {i + 1} is a taper week with a quality session: keep it well before "
                         "the goal date (L8 needs source: no number for how many days)")
    return {"weeks": weeks, "notes": notes}


# Finger training by name, in English and Norwegian: in the title, the workout, the template or its values.
_HANGBOARD = re.compile(r"hang[ -]?board|finger[ -]?board|finger (?:strength|training|hang)|campus|\bhangs?\b(?! (?:power |squat )?(?:clean|snatch))|"
                        r"(?:dead|max|no)[ -]?hangs?\b|\dmm edge|\bmm edge|\bedge (?:hang|lift|pull)|crimp (?:block|lift|hang)|"
                        r"repeaters|beastmaker|fingerbrett|hengebrett|fingerstyrke|fingertrening|\bheng\b|tension block|block pick|"
                        # A grip alone is ordinary climbing; with seconds or an edge it is a hang.
                        r"(?:half|full|open)[ -]crimp(?=.*(?<!v)\d ?(?:s|secs?|seconds?|sek\w*|mm)\b)|"
                        r"(?<!v)\d ?(?:s|secs?|seconds?|sek\w*|mm)\b.*(?:half|full|open)[ -]crimp", re.I)
_LEGS = re.compile(r"\b(?:shins?|cal(?:f|ves)|knees?|ankles?|foot|feet|toes?|heels?|hips?|hamstrings?|quads?|thighs?|"
                   r"glutes?|groins?|legs?|achilles|patellar?|peroneal|plantar|legg(?:en)?|kne(?:et)?|ankel(?:en)?|fot(?:en)?|hæl(?:en)?|hofte[nr]?|"
                   r"lår(?:et)?|lyske[n]?)\b", re.I)
_ARMS = re.compile(r"finger|fingre|pink(?:y|ie)(?! toe)|\ba[1-5]\b|\bhands?\b|palm|thumb|wrist|knuckle|pulley|skin|forearm|elbow|\barms?\b|shoulder|"
                   r"bicep|tricep|\blats?\b|chest|\bribs?\b|neck|(?<!is )(?<!are )(?<!was )(?<!came )(?<!come )(?<!comes )(?<!coming )"
                   r"(?<!got )(?<!get )(?<!getting )\bback\b|"
                   r"(?<!achilles )(?<!patellar )(?<!patella )(?<!hamstring )(?<!quad )(?<!knee )(?<!ankle )(?<!foot )"
                   r"(?<!hip )(?<!calf )(?<!peroneal )\btendons?\b|"
                   r"hånd|\bhende(?:r|ne)?\b|knoke|tommel|albue|skuld(?:er|r)|underarm|nakke|rygg|bryst|\barm(?:en|er|ene)?\b", re.I)
# Climbing moves and slips, not the part that hurts.
_LEG_HOLDS = re.compile(r"\b(?:heel|toe|knee)[ -]?(?:hook|bar|drop)\w*|"
                        r"\b(?:foot|feet|heel|toe)s? (?:slip|slid|cut|pop|came off|come off)\w*|\bfoten (?:glapp|skled)", re.I)


def is_hangboard(row: dict, templates: list[dict] = ()) -> bool:
    target = row.get("target") or {}
    template = next((t["name"] for t in templates if t["id"] == row.get("template_id")), "")
    return row["sport"] != "running" and bool(_HANGBOARD.search(
        " ".join((str(row.get("title") or ""), target.get("workout") or "", template, json.dumps(target.get("values") or {})))))


def _loads_fingers(pain_text: str) -> bool:
    """Whether hangboard would load what hurts. Only pain that is plainly in the legs is not."""
    where = _LEG_HOLDS.sub(" ", pain_text)
    return _is_pain(pain_text) and (bool(_ARMS.search(where)) or not _LEGS.search(where))


def _is_hard(row: dict) -> bool:
    target = row.get("target") or {}
    if row["sport"] == "running" and target.get("session_type") in QUALITY:
        return True
    return (target.get("effort") or 0) >= HARD_EFFORT


def finger_check(rows: list[dict], pain_text: str, injuries: list[dict], templates: list[dict] = ()) -> list[str]:
    """What is wrong with the plan's hangboard sessions. With pain that is not
    plainly in the legs, from the chat or an injury the profile lists (the user
    changes the profile when it has healed): none at all. Without pain: never
    two days in a row, and at most MAX_HANGBOARD_DAYS a week."""
    days = sorted({_date(r["date"], "date") for r in rows if is_hangboard(r, templates)})
    if not days:
        return []
    hurts = [i["body_part"] for i in injuries if _loads_fingers(i["body_part"])]
    if _loads_fingers(pain_text) or hurts:
        what = pain_text if _loads_fingers(pain_text) else f"the profile lists {', '.join(hurts)}"
        return [f"the hangboard session on {d.isoformat()} loads what hurts ({what}): plan no hangboard until the pain is "
                "gone, also when the user asks for it or says it is normal (app default)" for d in days]
    out = [f"hangboard on {a.isoformat()} and {b.isoformat()}: never two days in a row, fingers need a rest day between "
           "(app default, needs source)" for a, b in zip(days, days[1:]) if (b - a).days == 1]
    for week, n in sorted(Counter(monday(d) for d in days).items()):
        if n > MAX_HANGBOARD_DAYS:
            out.append(f"{n} hangboard days in the week from {week.isoformat()}: at most {MAX_HANGBOARD_DAYS} "
                       "(app default, needs source)")
    return out


def quality_check(rows: list[dict], plan: dict, pain: bool, pain_level: int | None,
                  eased: set[int] = frozenset()) -> tuple[list[str], list[str]]:
    """Quality sessions (#147, L8): without pain, every build week with 3+ runs
    has at least one (strides, tempo or intervals). With pain or injury: none
    in week 1, and none at all above MAX_PAIN_FOR_QUALITY/10; later ones only
    while pain stays at or below it, which the reason must say. That half also
    holds for the other sports, at effort HARD_EFFORT or more. `eased`: weeks a
    change made lighter, which need no quality session. Returns (problems that
    refuse the proposal, notes)."""
    problems, notes = [], []
    kinds = [w["kind"] for w in plan["week_meta"]]
    for i in range(int(plan["weeks"])):
        runs = [r for r in rows if r["sport"] == "running" and week_index(plan, r["date"]) == i + 1]
        quality = [r for r in runs if r["target"].get("session_type") in QUALITY]
        if not pain and kinds[i] == "build" and len(runs) >= 3 and not quality and i + 1 not in eased:
            problems.append(f"week {i + 1} has {len(runs)} runs and no quality session: add one (strides, tempo "
                            "or intervals) with a concrete workout (L8); most volume stays easy")
        if pain and quality and (i == 0 or (pain_level is not None and pain_level > MAX_PAIN_FOR_QUALITY)):
            why = f"pain at {pain_level}/10" if (pain_level or 0) > MAX_PAIN_FOR_QUALITY else "the first week"
            problems.append(f"week {i + 1} has a quality session with reported pain ({why}): start without hard "
                            f"sessions, and add them later only while pain stays at or below {MAX_PAIN_FOR_QUALITY}/10")
        # Also a run at that effort that is called easy.
        hard = [r for r in rows if r not in quality and week_index(plan, r["date"]) == i + 1 and _is_hard(r)]
        if pain and (i == 0 or (pain_level is not None and pain_level > MAX_PAIN_FOR_QUALITY)):
            why = f"pain at {pain_level}/10" if (pain_level or 0) > MAX_PAIN_FOR_QUALITY else "the first week"
            # One message each, so a change that takes one away does not make the next look new.
            problems += [f"week {i + 1} has a hard {r['sport']} session (effort {HARD_EFFORT} or more) with "
                         f"reported pain ({why}): keep it below effort {HARD_EFFORT}" for r in hard]
    if pain:
        notes.append(f"pain or injury reported: no hard sessions at the start; any later quality session only while "
                     f"pain stays at or below {MAX_PAIN_FOR_QUALITY}/10 — say this in the reason")
    return problems, notes


def _already_logged(stated: list[dict], logged: list[tuple[date, float]]) -> set[int]:
    """The indexes of the stated runs that are a logged run told again. One to
    one: the exact day first, then the closest distance. A run may move to
    another logged run to make room for one more, because a missed match counts
    a run twice and makes the weekly base too high."""
    pairs = []
    for i, run in enumerate(stated):
        for j, (when, km) in enumerate(logged):
            days = abs((_date(run["date"], "date") - when).days)
            off = abs(run["distance_km"] - km)
            if days <= SAME_RUN_DAYS and off <= max(SAME_RUN_KM, SAME_RUN_SHARE * km) + 1e-9:
                pairs.append((days, off, i, j))
    pairs.sort()
    taken: dict[int, int] = {}  # logged run -> the stated run it takes

    def place(i: int, tried: set[int]) -> bool:
        for j in (j for _, _, k, j in pairs if k == i and j not in tried):
            tried.add(j)
            if j not in taken or place(taken[j], tried):
                taken[j] = i
                return True
        return False

    for i in dict.fromkeys(i for _, _, i, _ in pairs):
        place(i, set())
    return set(taken.values())


def stated_runs(recent_runs, profile: dict, today: date, history: list[dict]) -> tuple[list[dict], list[str]]:
    """Runs the user said they did in the last 30 days but didn't log (#147),
    and a line for each that adds to the baseline. From the chat
    (`recent_runs`): they count like logged runs, except one that is already in
    `history` (the logged sessions), which counts once, as logged. From the
    profile, when it was updated within 30 days: the longest recent run, which
    counts for the longest run only (`longest_only`), not for weekly km.
    Older achievements (PBs, races before an injury) never count.

    For safety, when that leaves no km in the last 4 weeks, the runs from the
    chat all count again, and if there is still none, the profile's run counts
    in full: with a weekly base of 0, week 1 would have no limit (L1b)."""
    runs, said = [], []
    items = recent_runs or []
    if not isinstance(items, list) or len(items) > 10:
        raise ValueError("recent_runs must be a list of at most 10 runs the user stated")
    for r in items:
        if not isinstance(r, dict) or set(r) - {"km", "days_ago"}:
            raise ValueError("each recent run has km and days_ago (how many days ago, 0-30)")
        km = r.get("km")
        if isinstance(km, bool) or not isinstance(km, (int, float)) or not 0 < km <= 100:
            raise ValueError("a recent run's km must be between 0 and 100")
        days = _int(r.get("days_ago"), "days_ago", 0, STATED_RUN_DAYS)
        runs.append({"sport": "running", "date": (today - timedelta(days=days)).isoformat(), "distance_km": float(km)})
        said.append(f"{km:g} km {days} days ago (stated in chat)")
    logged = [(_date(s["date"], "date"), float(s["distance_km"])) for s in history
              if s["sport"] == "running" and s.get("distance_km") and _date(s["date"], "date") <= today]
    again = _already_logged(runs, logged)
    # Only the new ones; all of them when the 4 weeks would be empty without the rest.
    for keep in ([i for i in range(len(runs)) if i not in again], range(len(runs))):
        known = logged + [(_date(runs[i]["date"], "date"), runs[i]["distance_km"]) for i in keep]
        has_weekly_km = any(when > today - timedelta(days=28) for when, _ in known)
        if has_weekly_km:
            break
    runs, said = [runs[i] for i in keep], [said[i] for i in keep]
    # The day the longest run itself was given, not the last save of another field
    # (a row from before the column has only that).
    longest, updated = profile.get("longest_run_km"), profile.get("longest_run_on") or profile.get("updated_at")
    if longest and updated:
        # Saving a plan looks back to the day it was proposed: a profile saved since then still counts.
        when = min(_date(str(updated)[:10], "updated_at"), today)
        if today - when <= timedelta(days=STATED_RUN_DAYS):
            runs.append({"sport": "running", "date": when.isoformat(), "distance_km": float(longest),
                         "from_profile": True, "longest_only": has_weekly_km})
            # A later run at least as long already sets the longest run.
            if not has_weekly_km or not any(d >= when and km >= longest for d, km in known):
                only = "; counts for the longest run only" if has_weekly_km else ""
                said.append(f"{float(longest):g} km longest recent run (from the profile, updated "
                            f"{when.isoformat()}{only})")
    return runs, said


ADVICE_NOTE = ("this is faster than the cautious default, because the user asked. Your reply must say in plain "
               "words that it is faster than the cautious default, name the weeks, and say that they can "
               "ask for the slower version. Never call it, or 30%, safe or proven")


def _asked_faster(value) -> bool:
    if value is not None and not isinstance(value, bool):
        raise ValueError("faster_than_default must be true or false")
    return bool(value)


def _over_default(steps: list[dict], faster: bool, strict: dict | None, rules: dict) -> str:
    """What a refusal adds when a week is over the default increase, so the
    coach learns when more is allowed, and never makes it on its own."""
    rule = rules["max_weekly_run_increase"]
    if not any(s["step_problem"] for s in steps):
        return ""
    if strict:
        return f". {strict['text']} Tell the user so"
    if faster or rule["value"] >= rule["limit"]:  # there is no more to ask for
        return ""
    return (". A week above the default is only for a user who asked, in this chat, to build faster "
            "(faster_than_default). If this one didn't, keep to the default; when that can't reach their goal, say so "
            "in one sentence and that they can ask for a faster version")


BAND_KM = {"7_to_15km": 7, "over_15km": 15}  # the shortest race a pace goal in the band can mean


_WEEKLY_GOAL = re.compile(
    r"\b(?:(?:get|build|go|come|work|move|increase|grow|run|training|komme|øke|bygge)\b[^.!?\n]{0,40}?(?<!used )\b(?:to|til)|reach|hit|run|nå|løpe|"
    r"(?:goal|target|mål\w*)(?: is| er)?(?: to run| å løpe)?)\s+(?:about |around |roughly |ca\.? |omtrent )?"
    r"(?:\d+(?:[.,]\d+)? ?(?:-|–|to|til) ?)?(\d{1,3}(?:[.,]\d+)?) ?km ?(?:(?:of running )?(?:a|per|each|every)|/|i|pr\.?) ?(?:week|uk[ea]n?)\b", re.I)
_WANTS = re.compile(r"\b(?:want|wish|like to|i'd like|love to|hope|aim\w*|goal|target|plan to|trying|help me|can you|get me|vil|ønsker|håper|mål\w*|skal|kan du|hjelp)\b", re.I)
_NO_GOAL = re.compile(r"\b(?:not|never|don't|used to|now|usually|normally|last|was|were|went|ago|already|ikke|aldri|nå for tiden|pleier|var|i fjor)\b", re.I)


def _weekly_goal_in(words: list[str] | None) -> float | None:
    """The weekly km that the user wrote that they want to reach, the newest first. The coach often leaves
    `goal_weekly_km` out (30 December 2026), and then nobody told the user that the plan ends short of it."""
    for text in reversed(words or []):
        for sentence in reversed(re.split(r"(?<=[.!?;])\s+|\n+", text.replace("’", "'"))):
            found = _WEEKLY_GOAL.search(sentence)
            wants = _WANTS.search(sentence[:found.end()]) if found else None
            if wants and not _NO_GOAL.search(sentence[wants.start():found.end()]) and not re.search(r"\b(?:not|never|don't|ikke|aldri) (?:\w+ )?$", sentence[:wants.start()], re.I) and 0 < (km := float(found[1].replace(",", "."))) <= 500:
                return km
    return None


def _faster_hint(checks: dict, rows: list[dict], goal: dict | None, goal_weekly_km, rules: dict) -> str | None:
    """A sentence for the user when a normal plan ends short of their goal: the
    weekly distance they named, or the shortest race of the plan's pace goal.
    The race only when the longest run can reach it by the end: when L1a holds
    it back, more km a week would not help."""
    top_week = max(checks["weekly_running_km"])
    longest = max(_km(r) for r in rows if r["sport"] == "running")
    race = BAND_KM.get((goal or {}).get("band"))
    if goal_weekly_km and top_week + ROUNDING_KM < goal_weekly_km:
        short = f"This plan reaches {top_week:g} km a week, not the {goal_weekly_km:g} km you want."
    elif race and longest + ROUNDING_KM < race <= checks["capacity"]["max_long_run_by_end_km"]:
        short = f"The longest run in this plan is {longest:g} km, and your goal is a race of at least {race} km."
    else:
        return None
    rule = rules["max_weekly_run_increase"]
    if rule["value"] >= rule["limit"]:
        return None
    return (f"{short} Weekly running grows by at most {pct(rule['value'])} here, the cautious default. You can ask for a "
            f"faster version, up to {pct(rule['limit'])} a week.")


def propose_program(store, today: date | None = None, *, sessions_per_week=None, available_days=None,
                    injury_or_pain=None, user_said=None, pain_level=None, recent_runs=None,
                    faster_than_default=None, goal_weekly_km=None, note_ids=None, claim_ids=None,
                    session_max_min=None, **body) -> dict:
    """A plan the coach proposes: validated and checked against the load rules,
    never stored. The app shows it as a card; only the user's Accept stores it
    (POST /plans), whatever the "Save without asking" setting (Q5).

    The coach must first know the user's sessions per week, available days and
    any injury or pain (#135): without them the tool refuses, so the coach asks.
    During an active injury or illness pause it proposes no regular plan.

    `faster_than_default`: the user asked, in this chat, to build faster, so a
    week may go above the default increase (check_rules); the result then has
    `load_advice` for the card. `goal_weekly_km`: the weekly distance the user
    wants to reach. A normal plan that ends short of it, or whose longest run
    is short of the goal's race, has a `faster_hint`, never faster weeks.
    `note_ids` and `claim_ids`: what the coach built the plan on, stored as each
    session's `why` at Accept. They change no check."""
    today = today or clock.today()
    used = coach_notes.used(store, note_ids, claim_ids)
    faster = _asked_faster(faster_than_default)
    if goal_weekly_km is not None and (isinstance(goal_weekly_km, bool) or not isinstance(goal_weekly_km, (int, float))
                                       or not 0 < goal_weekly_km <= 500):
        raise ValueError("goal_weekly_km must be between 0 and 500")
    if goal_weekly_km is None:
        goal_weekly_km = _weekly_goal_in(getattr(store, "user_messages", None))
    current = current_plan(store) if hasattr(store, "plans") else None
    if current:
        raise ValueError(f"the user already has a plan ({current['name']!r}, {current['status']}): to "
                         "change it, use propose_plan_change with only the changes they asked for; for "
                         "a new plan they can leave or finish this one in the Plan view first (Q3)")
    pause = store.active_pause() if hasattr(store, "active_pause") else None
    if pause and pause.get("reason") in ("injury", "illness"):
        raise ValueError(f"the user is on an {pause['reason']} pause: propose no regular plan. If they "
                         "say it is over, tell them to end the break with End break on the Dashboard "
                         "or the You tab (you can't end it), then you can propose one. Otherwise offer "
                         "a gentle restart for after the pause, never diagnose, and suggest a "
                         "physiotherapist or doctor if pain persists")
    # The training profile (#137) fills what the coach would otherwise ask. No
    # injuries counts as "none" only if the user filled in the profile.
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    _check_said_pain(injury_or_pain)
    from_profile = []
    if sessions_per_week in (None, "") and prof.get("sessions_per_week"):
        sessions_per_week = prof["sessions_per_week"]
        from_profile.append("sessions_per_week")
    if available_days in (None, []) and prof.get("preferred_days"):
        available_days = prof["preferred_days"]
        from_profile.append("available_days")
    if injury_or_pain in (None, ""):
        injuries = prof.get("injuries") or []
        if injuries:
            injury_or_pain = "; ".join(i["body_part"] + (f" (pain {i['pain']}/10)" if i.get("pain") is not None else "")
                                       for i in injuries)
            from_profile.append("injury_or_pain")
        elif prof.get("onboarding") == "done":
            injury_or_pain = "none"
            from_profile.append("injury_or_pain")
    missing = [k for k, v in (("sessions_per_week", sessions_per_week), ("available_days", available_days),
                              ("injury_or_pain", injury_or_pain)) if v in (None, "", [])]
    if missing:
        raise ValueError(f"missing {', '.join(missing)}: ask the user in one short message (how many "
                         "sessions a week, which days, any injury or pain) instead of guessing")
    ctx = _context(sessions_per_week, available_days, injury_or_pain, user_said)
    if from_profile:
        ctx["from_profile"] = from_profile
    row, rows = validate_plan({**body, "source": "coach"},
                              goals=store.goals() if hasattr(store, "goals") else [],
                              templates=store.templates() if hasattr(store, "templates") else [],
                              gym_list=store.gyms() if hasattr(store, "gyms") else [], today=today)
    pain = _is_pain(ctx["injury_or_pain"])
    if pain_level is None and prof.get("injuries") and "injury_or_pain" in from_profile:
        known = [i["pain"] for i in prof["injuries"] if i.get("pain") is not None]
        pain_level = max(known) if known else None
    if pain_level is not None:
        pain_level = _int(pain_level, "pain_level", 0, 10)
        ctx["pain_level"] = pain_level
    most_min = _session_max(store, session_max_min, ctx["user_said"])
    problems = _check_proposal(rows, ctx, row) + _too_long(rows, most_min)
    quality_problems, quality_notes = quality_check(rows, row, pain, pain_level)
    problems += quality_problems + finger_check(rows, ctx["injury_or_pain"], prof.get("injuries") or [],
                                                store.templates() if hasattr(store, "templates") else [])
    if problems:
        raise ValueError("fix the proposal: " + "; ".join(problems))
    # Logged runs, plus runs the user stated for the last 30 days (#147).
    logged = store.sessions_since((today - timedelta(days=HISTORY_DAYS)).isoformat())
    extra, baseline_from_user = stated_runs(recent_runs, prof, today, logged)
    if baseline_from_user:
        ctx["baseline_from_user"] = baseline_from_user
    history = logged + extra
    rules = rules_for(store)
    strict = strict_limit(store, pain, rules, today)
    checks = check_rules(row, rows, history, today, pain=pain, rules=rules, faster=faster, strict=bool(strict), most_min=most_min)
    if checks["violations"]:
        raise ValueError("the proposal breaks the load rules; change it or tell the user "
                         "plainly what can't be reached in time: " + "; ".join(checks["violations"])
                         + _over_default(checks["steps"], faster, strict, rules)
                         + f". Capacity: {json.dumps(checks['capacity'])}")
    goal = next((g for g in (store.goals() if hasattr(store, "goals") else [])
                 if g["id"] == row["goal_id"]), None)
    plan = {**row, "id": None, "status": "proposed"}
    sessions = [{**r, "id": None, "plan_id": None} for r in rows]
    shown = {**plan, "end_date": plan_end(plan).isoformat(),
             "sessions": [decorate(s, plan) for s in sessions],
             "weekly": weekly_load(plan, sessions),
             "weekly_running_km": checks["weekly_running_km"]}
    # What the app sends back to POST /plans on Accept.
    accept = {"name": row["name"], "start_date": row["start_date"], "weeks": row["weeks"],
              "goal_id": row["goal_id"], "week_meta": row["week_meta"], "rationale": row["rationale"],
              "source": "coach",
              # What the server needs to check the plan again when it is saved (_accepted_load).
              "context": {"injury_or_pain": ctx["injury_or_pain"], "checked_on": today.isoformat(),
                          **({"recent_runs": recent_runs} if recent_runs else {}),
                          **({"faster_than_default": True} if faster else {}),
                          # So an injury that comes later is seen at Accept. A key, not the
                          # words: the coach must not tie a plan to pain that has healed.
                          "injuries_seen": _injuries_key(prof.get("injuries") or []), **_used_ids(used)},
              "sessions": [{k: r[k] for k in ("date", "sport", "template_id", "title", "target")}
                           for r in rows]}
    mix = intensity(rows, row)
    notes = checks["notes"] + mix["notes"] + quality_notes
    if baseline_from_user:
        notes.append("the baseline includes runs the user stated (" + "; ".join(baseline_from_user)
                     + "): say so in the reason")
    if checks["short_start"]:
        notes.append(f"{checks['short_start']}. Tell the user why in one or two plain sentences, and offer to raise it if they "
                     "did runs in the last 4 weeks that are not in the log")
    has_runs = any(checks["weekly_running_km"])
    short = _faster_hint(checks, rows, goal, goal_weekly_km, rules) if has_runs and not faster else None
    hint = None if strict else short
    if checks["load_advice"]:
        notes.append(ADVICE_NOTE)
    if hint:
        notes.append(f"{hint} Say in one sentence in your reply how far this plan gets, and that they can ask for a faster version. Never make the faster version unasked")
    # Named only when it holds something back: a faster plan, a goal, or a higher limit the user approved.
    lowered = rules["max_weekly_run_increase"]["value"] > STRICT_WEEKLY
    held = strict if has_runs and (faster or short or lowered) else None
    if held:
        notes.append(f"say this in your reply, in one or two sentences: {strict['text']} Don't offer a faster version, "
                     "for now or for later, while this holds")
    if goal and goal.get("target_pace"):  # the card needs the number, the coach the time
        notes.append(f"the goal is to {goals.describe(goal)}: write the pace like that")
    if pain:
        notes.append("the user mentioned injury or pain: keep the plan conservative, never diagnose, "
                     f"and suggest a physiotherapist if the pain persists or gets worse{SIGN_NOW}")
    return {"proposal": True, "stored": False, "plan": shown, "accept": accept,
            "goal": goal, "context": {**ctx, **_used_ids(used)}, "intensity": mix["weeks"],
            "short_start": checks["short_start_plain"], "load_advice": checks["load_advice"],
            "load_limit": held, "faster_hint": hint,
            **_rule_fields(rules),
            "needs_source": [k for k in _UNSOURCED if rules[k].get("status") != "sourced"],
            "notes": notes, "capacity": checks["capacity"]}


def plan_for_coach(store, today: date | None = None) -> dict:
    """get_plan for the coach: the current plan with this week's and next
    week's sessions and their status, or that there is none."""
    current = current_plan(store) if hasattr(store, "plans") else None
    if current is None:
        return {"plan": None}
    plan = get_plan(store, current["id"], today)
    week = plan["current_week"]
    if week is None and plan["today"] < plan["start_date"]:
        week = 1  # not started yet: its first two weeks, so a change can name their ids (#131)
    near = [_short_text(coach_notes.why_for_coach(s), plan["today"]) for s in plan["sessions"] if week and s["week"] in (week, week + 1)]
    own = plan["source"] == "user"
    return {"plan": {k: plan[k] for k in ("id", "name", "status", "start_date", "end_date", "weeks",
                                          "week_meta", "goal_id", "current_week", "weekly")}
            # The user asked for a faster plan, or made one by hand: only then.
            | ({"load_choice": plan["load_choice"]} if plan.get("load_choice") else {})
            | ({"load_now": plan["load_now"]} if plan.get("load_now") else {}),
            "this_and_next_week": near,
            **({"note": "This plan is the user's own, and the app did not hold it to the load limits. For a run in the list about their own plan "
                        "in your instructions, name both numbers. Never call the plan safe or checked. If something hurts, the rules under "
                        "Safety hold" + SIGN_NOW} if own else {})}


def _short_text(planned: dict, today: str) -> dict:
    """A long text of the user's own stays whole for today and tomorrow. On the other days only its start is given, under another
    name, so that the plan does not fill the chat and nobody writes the short one back."""
    words = planned["target"].get("workout") or ""
    if len(words) <= SIZES["coach"].workout or planned["date"] in (today, (_date(today, "today") + timedelta(days=1)).isoformat()):
        return planned
    rest = {k: v for k, v in planned["target"].items() if k != "workout"}
    return {**planned, "target": {**rest, "workout_starts": words[:SIZES["coach"].workout].rstrip() + "… (all of it is on the Plan page)"}}


# R85: the note in a tool result is the last thing the coach reads before it answers.
SIGN_NOW = "; with one of the two signs under Safety: now, not only if it lasts"


def coach_context(store, today: date | None = None) -> str:
    """The current plan in a line or two for the system prompt, or that there
    is none, so the coach never offers to change a plan that isn't there."""
    if not hasattr(store, "plans"):
        return ""
    current = current_plan(store)
    if current is None:
        return "\nThe user has no training plan now, so there is nothing in a plan to change, move or make lighter."
    today = today or clock.today()
    week = week_index(current, today)
    planned = store.planned_sessions(plan_id=current["id"])
    now = _load_now(store, current, planned, today)
    if_pain = _load_now(store, current, planned, today, pain=True)
    if if_pain and now and if_pain["text"] == now["text"]:
        if_pain = None
    import plan_limits  # it imports this module
    where = (f"week {week} of {current['weeks']}" if week
             else "not started yet" if today.isoformat() < current["start_date"] else "past its last week")
    return (f"\nThe user's current plan: {current['name']!r}, {current['status']}, from {current['start_date']} to "
            f"{plan_end(current).isoformat()}, {where}. get_plan has its sessions. Only the user can end it: Leave plan "
            "on the Plan page. For a new plan they do that first, and then you propose the new one."
            + (f"\nWhat they really ran makes one planned week too long now: {now['text']} When they ask about this week, "
               "a run or the plan, say so calmly, without a word about what was not done, and never tell them to run that "
               "week as planned: say first that the planned week is longer than what fits now, with the km given here, and don't list the "
               "planned sessions at their full length as what to run. Offer to shorten it with propose_plan_change; it stays as it is until they accept. "
               "If they ran more than the log has, ask them to log it." if now else "")
            + (f"\nOnly if something hurts or they are ill now: {if_pain['text']} Then say so, calmly, and never tell them to "
               "run that week as planned. If nothing hurts, say nothing about this line."
               if if_pain else "")
            + ("\nWith one of the two signs under Safety (pain on one small spot on a bone or on a hop, pain in the shin, foot or hip at night or at rest, or fever and illness in the "
               "whole body; never sore muscles after training), "
               "neither line holds: then no run of this plan either, give no km, and propose to skip its runs in the next 7 days (with a fever, all its sessions) "
               "with propose_plan_change (pain_or_illness)." if now or if_pain else "")
            + plan_limits.coach_lines(store, today))


# --- Change proposals (#131, sections 4 and 6, mockup 4) ----------------------------------
# The coach proposes changes to the current plan, never a whole new plan: move,
# remove (skip), add, edit, make a week lighter, or shift what's left after a
# pause. Nothing is stored until the user's Accept (Q5), which may apply all of
# the changes or the ones they picked. The same guardrails as a new plan run
# on the plan as it would be afterwards; a change may not add a rule break
# that wasn't there before (a plan underway is judged against today's history,
# so old weeks can look different from when it was accepted).

CHANGE_TYPES = ("move", "remove", "add", "edit", "lighter", "shift")
CHANGE_LABEL = {"move": "Move", "remove": "Skip", "add": "Add", "edit": "Edit",
                "lighter": "Lighter", "shift": "Shift"}
MAX_CHANGES = 20
MAX_SHIFT_DAYS = 28
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_WRITABLE = ("date", "slot", "title", "target", "status", "skip_reason")
_VERSION_KEYS = ("id", "date", "slot", "sport", "template_id", "title", "target", "status", "session_id")


def plan_version(plan: dict, planned: list[dict]) -> str:
    """A fingerprint of the plan and its planned sessions, so Accept can refuse
    a proposal made for a plan that has changed since (a session moved in the
    Plan view, one logged and linked, the plan paused). The plan's updated_at
    alone wouldn't see edits to its sessions, which live in their own table."""
    data = {"plan": {k: plan.get(k) for k in ("id", "start_date", "weeks", "week_meta", "status")},
            "sessions": sorted(([p.get(k) for k in _VERSION_KEYS] for p in planned
                                if p.get("plan_id") == plan["id"]), key=lambda r: r[0])}
    return hashlib.sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()[:16]


def _when(day, today: date) -> str:
    """"Thursday" within the coming week, else "Thursday 3 Dec"."""
    d = _date(day, "date")
    name = WEEKDAYS[d.weekday()].title()
    return name if 0 <= (d - today).days < 7 else f"{name} {d.day} {_MONTHS[d.month - 1]}"


def _target_text(t: dict) -> str:
    parts = []
    if t.get("duration_min") is not None:
        parts.append(f"{t['duration_min']} min")
    if t.get("distance_km") is not None:
        parts.append(f"{t['distance_km']:g} km")
    if t.get("effort") is not None:
        parts.append(f"effort {t['effort']}")
    if t.get("workout"):
        parts.append(t["workout"] if len(t["workout"]) <= SIZES["coach"].workout else t["workout"][:SIZES["coach"].workout - 1].rstrip() + "…")
    return ", ".join(parts) or "no target"


def _change_context(store, available_days=None, sessions_per_week=None, injury_or_pain=None,
                    pain_level=None, user_said=None, faster_than_default=None) -> dict:
    """What the guardrails check a change against: the user's days, sessions a
    week and pain, from the coach (what the user just said) or the profile.
    Unlike a new plan, nothing is required: moving one run shouldn't need a
    questionnaire. Without days, the days check is skipped; without sessions a
    week, no week may grow past the plan's busiest week."""
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    days = available_days or prof.get("preferred_days") or None
    if days is not None:
        if not isinstance(days, list):
            raise ValueError("available_days must be a list of weekday names")
        days = _weekdays(days)
    spw = sessions_per_week if sessions_per_week not in (None, "") else prof.get("sessions_per_week")
    spw = _int(spw, "sessions_per_week", 1, 14) if spw is not None else None
    if injury_or_pain in (None, ""):
        injuries = prof.get("injuries") or []
        injury_or_pain = "; ".join(i["body_part"] for i in injuries) if injuries else "none"
        if pain_level is None:
            pain_level = _worst(injuries)
    pain_text = _text(injury_or_pain, "injury_or_pain", 200)
    said = user_said or []
    if not isinstance(said, list) or len(said) > 5:
        raise ValueError("user_said must be a list of at most 5 short quotes")
    return {"available_days": days, "sessions_per_week": spw, "injury_or_pain": pain_text,
            "pain_level": _int(pain_level, "pain_level", 0, 10) if pain_level is not None else None,
            "user_said": _quotes(said),
            "faster_than_default": _asked_faster(faster_than_default) or None}


def _has_pain(ctx: dict) -> bool:
    return _is_pain(ctx["injury_or_pain"])


_RUN_RANK = {"strides": 1, "tempo": 2, "intervals": 3}


def _less_work(a: dict, b: dict) -> bool:
    """Whether a hard target with other workout words is less than before: no harder
    kind of run, no more of anything, and a quarter shorter, or shorter at a lower
    effort. The words can hide more repeats, so a minute less is not enough (app default)."""
    if _RUN_RANK.get(b.get("session_type"), 0) > _RUN_RANK.get(a.get("session_type"), 0):
        return False
    shares = [b[k] / a[k] for k in ("duration_min", "distance_km") if a.get(k) and b.get(k)]
    if not shares or max(shares) > 1 or (b.get("effort") or 0) > (a.get("effort") or 10):
        return False
    lower = bool(a.get("effort") and b.get("effort") and b["effort"] < a["effort"])
    return max(shares) <= 0.75 or lower and max(shares) < 1


def _only_lowers(old: dict, new: dict, templates: list[dict] = ()) -> bool:
    """Whether an edit asks for no more in any way: no longer, no harder, no
    more load, and no quality session where there was none. An easy run may
    take more minutes than the tempo run it replaces, for the same km."""
    a, b = old["target"], new["target"]
    hangs = is_hangboard(new, templates)
    if _is_hard(new) and not _is_hard(old) or hangs and not is_hangboard(old, templates):
        return False
    words = b.get("workout") not in (None, a.get("workout"))
    if hangs and (words or any(new.get(k) != old.get(k) for k in ("title", "template_id"))):
        return False  # hangs can get heavier in few words
    if any(b.get(k) != a.get(k) for k in ("grades", "values")):
        return False  # not a number that can be compared
    if words and _is_hard(new) and not _less_work(a, b):
        return False
    if new["sport"] == "running" and b.get("session_type") in QUALITY and a.get("workout") and not b.get("workout"):
        return False
    if any(a.get(k) is not None and b.get(k) is None for k in ("distance_km", "effort", "duration_min", "session_type")):
        return False  # a session that says less than before is not an easier one
    # One size they both have, km or else minutes. An effort that was never planned is no
    # reason to refuse an easy one: the new session is not hard (above).
    size = next((k for k in ("distance_km", "duration_min") if a.get(k) and b.get(k)), None)
    if size is None and any(b.get(k) for k in ("distance_km", "duration_min")) or b.get("distance_km") and not a.get("distance_km"):
        return False
    if size and b[size] > a[size] or a.get("effort") is not None and b.get("effort") is not None and b["effort"] > a["effort"]:
        return False
    if a.get("effort") is None and b.get("effort") is not None and (size is None or b["effort"] >= HARD_EFFORT):
        return False
    load_a, load_b = planned_load(a), planned_load(b)
    return load_a is None or load_b is None or load_b <= load_a


class _Draft:
    """The plan as it would be after the changes, built in memory one change
    at a time, so each change sees the ones before it (a day freed by one
    move can take the next)."""

    def __init__(self, store, plan: dict, today: date):
        self.plan, self.today, self.size = plan, today, sizes(plan)
        self.start = _date(plan["start_date"], "start_date")
        self.weeks = int(plan["weeks"])
        self.meta = _week_meta(plan.get("week_meta"), self.weeks)
        self.original = store.planned_sessions(plan_id=plan["id"])
        self.rows = {p["id"]: json.loads(json.dumps(p)) for p in self.original}
        self.added: list[dict] = []
        self.only_less = True  # every change so far only lowers or skips a session
        self.reduced: dict[int, int] = {}  # weeks the changes made lighter: week now -> week before
        self.gaps: set[int] = set()  # break weeks a shift inserted, as numbered now
        # Where each old session would be with the shifts alone, without the other changes.
        self.home = {p["id"]: _date(p["date"], "date") for p in self.original}
        # One-offs share the days: they hold slots too.
        last = (self.start + timedelta(days=7 * self.size.max_weeks - 1)).isoformat()
        self.others = [p for p in _on_the_days(store, self.start.isoformat(), last)
                       if p.get("plan_id") != plan["id"]]
        pause = store.active_pause() if hasattr(store, "active_pause") else None
        self.blocking = [pause] if pause and pause.get("reason") in ("injury", "illness") else []
        self.templates = store.templates() if hasattr(store, "templates") else []
        self.gyms = store.gyms() if hasattr(store, "gyms") else []

    # -- helpers --
    def view(self) -> dict:
        return {**self.plan, "weeks": self.weeks, "week_meta": self.meta}

    def all(self) -> list[dict]:
        return [*self.rows.values(), *self.added]

    def label(self, r: dict) -> str:
        """"Thursday's Easy run" in the coming week, else "the Easy run on Thursday 3 Dec"."""
        when = _when(r["date"], self.today)
        return f"{when}'s {r['title']}" if " " not in when else f"the {r['title']} on {when}"

    def session(self, planned_id, verb: str, *, open_only: bool = True) -> dict:
        r = self.rows.get(planned_id)
        if r is None:
            raise ValueError(f"planned session {planned_id!r} isn't in this plan (get_plan has the ids)")
        if open_only and r.get("session_id"):
            raise ValueError(f"{r['title']} on {r['date']} is done (a logged session counts for it), "
                             f"so it can't be {verb}")
        if open_only and r.get("status") == "skipped":
            raise ValueError(f"{r['title']} on {r['date']} is already skipped")
        return r

    def lightened(self, week: int) -> None:
        """`week` (as numbered now) has less than before the changes."""
        if week not in self.reduced:
            self.reduced[week] = week - sum(1 for g in self.gaps if g < week)

    def check_day(self, day: str) -> None:
        d = _date(day, "date")
        if d < self.today:
            raise ValueError(f"{day} is in the past: plan only today or later")
        if week_index(self.view(), d) is None:
            raise ValueError(f"{day} is outside the plan ({self.plan['start_date']} to "
                             f"{plan_end(self.view()).isoformat()})")
        if self.blocking and _paused(d, self.blocking):
            raise ValueError(f"{day} falls inside the user's {self.blocking[0]['reason']} pause: plan nothing "
                             "there, and never diagnose")

    def slot(self, day: str, row: dict | None = None, prefer: int | None = None, strict: bool = False) -> int:
        used = {r["slot"] for r in [*self.all(), *self.others] if r["date"] == day and r is not row}
        if prefer is not None:
            prefer = _int(prefer, "slot", 0, self.size.per_day - 1)
            if prefer not in used:
                return prefer
            if strict:
                raise ValueError(f"slot {prefer} on {day} is taken")
        free = [s for s in range(self.size.per_day) if s not in used]
        if not free:
            raise ValueError(f"at most {self.size.per_day} planned sessions a day ({day})")
        return free[0]

    # -- the changes --
    def apply(self, change) -> tuple[dict, str]:
        """Apply one change; returns it normalised and its one-line description."""
        if not isinstance(change, dict):
            raise ValueError("each change must be an object")
        kind = change.get("type")
        if kind not in CHANGE_TYPES:
            raise ValueError(f"a change's type must be one of {CHANGE_TYPES}, got {kind!r}")
        allowed = {"move": {"planned_id", "date", "slot"}, "remove": {"planned_id", "reason"},
                   "add": {"session"}, "edit": {"planned_id", "title", "target"},
                   "lighter": {"week", "sessions"}, "shift": {"days", "from_date"}}[kind]
        unknown = set(change) - allowed - {"type"}
        if unknown:
            raise ValueError(f"unknown fields for a {kind} change: {sorted(unknown)}")
        self.eased = kind in ("remove", "lighter")  # _edit works it out
        done = getattr(self, f"_{kind}")(change)
        self.only_less = self.only_less and self.eased
        return done

    def _move(self, c: dict) -> tuple[dict, str]:
        r = self.session(c.get("planned_id"), "moved")
        new_day = _date(c.get("date") or r["date"], "date").isoformat()
        if new_day == r["date"] and c.get("slot") in (None, r["slot"]):
            raise ValueError(f"moving {r['title']} on {r['date']} changes nothing")
        self.check_day(new_day)
        old = dict(r)
        if week_index(self.view(), new_day) != week_index(self.view(), old["date"]):
            self.lightened(week_index(self.view(), old["date"]))
        r["slot"] = self.slot(new_day, r, c.get("slot"), strict=c.get("slot") is not None)
        r["date"] = new_day
        out = {"type": "move", "planned_id": r["id"], "date": new_day}
        if c.get("slot") is not None:
            out["slot"] = r["slot"]
        if new_day == old["date"]:
            text = f"Do {self.label(old)} {('first', 'second', 'third')[r['slot']]} that day"
        elif monday(_date(new_day, "date")) == monday(_date(old["date"], "date")):
            text = f"Move {self.label(old)} to {WEEKDAYS[_date(new_day, 'date').weekday()].title()}"
        else:
            text = f"Move {self.label(old)} to {_when(new_day, self.today)}"
        return out, text

    def _remove(self, c: dict) -> tuple[dict, str]:
        r = self.session(c.get("planned_id"), "removed")
        reason = _text(c.get("reason"), "reason", 200, optional=True)
        text = f"Skip {self.label(r)}"
        self.lightened(week_index(self.view(), r["date"]))
        r.update(status="skipped", skip_reason=reason)
        out = {"type": "remove", "planned_id": r["id"]}
        if reason:
            out["reason"] = reason
        return out, text

    def _add(self, c: dict) -> tuple[dict, str]:
        row = validate_planned(c.get("session"), self.templates, self.gyms, plan=self.view())
        _full(len(self.rows) + len(self.added), self.plan)
        self.check_day(row["date"])
        row = {**row, "id": None, "plan_id": self.plan["id"], "status": "planned", "skip_reason": None,
               "session_id": None}
        row["slot"] = self.slot(row["date"], row)
        self.added.append(row)
        out = {"type": "add", "session": {k: row[k] for k in ("date", "sport", "template_id", "title", "target")}}
        return out, f"Add {row['title']} on {_when(row['date'], self.today)} ({_target_text(row['target'])})"

    def _edit(self, c: dict) -> tuple[dict, str]:
        r = self.session(c.get("planned_id"), "edited", open_only=False)
        if c.get("title") is None and c.get("target") is None:
            raise ValueError("an edit changes the title, the target or both")
        merged = {k: r[k] for k in ("date", "sport", "template_id", "title", "target")}
        merged |= {k: c[k] for k in ("title", "target") if c.get(k) is not None}
        words, given = r["target"].get("workout"), merged["target"]
        if (self.plan.get("source") == "user" and words and isinstance(given, dict) and not given.get("workout")
                and given.get("session_type") in (None, r["target"].get("session_type"))):
            merged["target"] = {**given, "workout": words}  # the user's own text stays, unless it becomes another kind of run
        row = validate_planned(merged, self.templates, self.gyms, keep_template=r.get("template_id"), size=self.size)
        if row["title"] == r["title"] and row["target"] == r["target"]:
            raise ValueError(f"editing {r['title']} on {r['date']} changes nothing")
        if row["title"] != r["title"] and row["target"] != r["target"]:
            text = f"Rename {self.label(r)} to {row['title']}, {_target_text(row['target'])}"
        elif row["title"] != r["title"]:
            text = f"Rename {self.label(r)} to {row['title']}"
        else:
            text = f"Change {self.label(r)} to {_target_text(row['target'])}"
        self.eased = _only_lowers(r, row, self.templates)
        if self.eased and row["target"] != r["target"]:
            self.lightened(week_index(self.view(), r["date"]))
        r.update(title=row["title"], target=row["target"])
        out = {"type": "edit", "planned_id": r["id"]}
        out |= {k: row[k] for k in ("title", "target") if c.get(k) is not None}
        return out, text

    def _lighter(self, c: dict) -> tuple[dict, str]:
        """Fewer or shorter sessions at the same or lower effort (L2). How much
        lighter has no sourced number (deload_factor), so none is applied: the
        week only has to end up with less planned load than before."""
        week = _int(c.get("week"), "week", 1, self.weeks)
        week_start = self.start + timedelta(days=7 * (week - 1))
        if week_start + timedelta(days=6) < self.today:
            raise ValueError(f"week {week} is over")
        items = c.get("sessions")
        if not isinstance(items, list) or not items:
            raise ValueError("a lighter week lists the sessions to skip or shorten")

        def load() -> int:
            return sum(planned_load(r["target"]) or 0 for r in self.all()
                       if r.get("status") != "skipped" and week_index(self.view(), r["date"]) == week)

        before, parts, out_items = load(), [], []
        for it in items:
            if not isinstance(it, dict) or set(it) - {"planned_id", "remove", "duration_min", "effort", "distance_km"}:
                raise ValueError("each lighter-week session has planned_id and remove, or a shorter "
                                 "duration_min, distance_km or a lower effort")
            r = self.session(it.get("planned_id"), "made lighter")
            if week_index(self.view(), r["date"]) != week:
                raise ValueError(f"{r['title']} on {r['date']} isn't in week {week}")
            if it.get("remove"):
                parts.append(f"skip {self.label(r)}")
                r.update(status="skipped", skip_reason="lighter week")
                out_items.append({"planned_id": r["id"], "remove": True})
                continue
            target, changed, item = dict(r["target"]), [], {"planned_id": r["id"]}
            for key in ("duration_min", "distance_km", "effort"):
                if it.get(key) is None:
                    continue
                new = validate_target(r["sport"], {key: it[key]})[key]
                old = target.get(key)
                if old is None:
                    raise ValueError(f"{r['title']} on {r['date']} has no planned {key} to lower")
                if new > old:
                    raise ValueError(f"a lighter week never raises {key} ({r['title']} on {r['date']}: "
                                     f"{old:g} to {new:g})")
                if new < old:
                    unit = {"duration_min": " min", "distance_km": " km", "effort": ""}[key]
                    changed.append(f"{'effort ' if key == 'effort' else ''}{old:g} → {new:g}{unit}")
                    target[key] = new
                    item[key] = new
            if not changed:
                raise ValueError(f"{r['title']} on {r['date']}: nothing gets lighter")
            parts.append(f"{self.label(r)} {', '.join(changed)}")
            r["target"] = target
            out_items.append(item)
        if before and load() >= before:
            raise ValueError(f"week {week}'s planned load ({load()}) isn't below what it was ({before})")
        if self.meta[week - 1]["kind"] == "build":
            self.meta[week - 1] = {"index": week, "kind": "deload", "note": "lighter week"}
        self.lightened(week)
        return ({"type": "lighter", "week": week, "sessions": out_items},
                f"Make week {week} lighter: {'; '.join(parts)}")

    def _shift(self, c: dict) -> tuple[dict, str]:
        """Move every remaining open session N days later, e.g. after a pause.
        Done and skipped ones stay. The plan grows if it must (at most 12
        weeks, 24 for the user's own); a shift by whole weeks moves the week kinds too, and the
        weeks it opens up are lighter weeks (the break)."""
        days = _int(c.get("days"), "days", 1, MAX_SHIFT_DAYS)
        frm = max(_date(c.get("from_date") or self.today, "from_date"), self.today)
        moving = sorted((r for r in self.all() if _date(r["date"], "date") >= frm
                         and not r.get("session_id") and r.get("status") != "skipped"),
                        key=lambda r: (r["date"], r["slot"]))
        if not moving:
            raise ValueError(f"no open planned sessions from {frm.isoformat()} to shift")
        last = max(_date(r["date"], "date") for r in moving) + timedelta(days=days)
        need = (last - self.start).days // 7 + 1
        if need > self.size.max_weeks:
            raise ValueError(f"shifting by {days} days makes the plan {need} weeks long; at most {self.size.max_weeks}")
        old_weeks, first_week = self.weeks, week_index(self.view(), moving[0]["date"])
        self.weeks = max(self.weeks, need)
        if days % 7 == 0:
            # The break: lighter weeks where the shift opens a gap. A week that keeps
            # some sessions (done, skipped or earlier) keeps its kind, and the gap
            # follows it; otherwise the gap takes its place.
            shifting = {id(r) for r in moving}
            keeps = any(week_index(self.view(), r["date"]) == first_week
                        for r in self.all() if id(r) not in shifting)
            at = first_week if keeps else first_week - 1
            k = days // 7
            gap = [{"index": 0, "kind": "deload", "note": "break"}] * k
            meta = self.meta[:at] + gap + self.meta[at:]
            self.reduced = {(w + k if w > at else w): old for w, old in self.reduced.items()}
            self.gaps = {g + k if g > at else g for g in self.gaps} | set(range(at + 1, at + k + 1))
            if keeps:
                self.lightened(first_week)
        else:
            meta = list(self.meta)
            self.lightened(first_week)
        meta += [{"index": 0, "kind": "build", "note": None}] * max(0, self.weeks - len(meta))
        self.meta = [{**w, "index": i + 1} for i, w in enumerate(meta[:self.weeks])]
        targets = [(_date(r["date"], "date") + timedelta(days=days)).isoformat() for r in moving]
        for r in moving:  # off the calendar while they're placed again
            r["date"] = ""
        for r, day in zip(moving, targets):
            self.check_day(day)
            r["slot"] = self.slot(day, r, r["slot"])
            r["date"] = day
        for p in self.original:  # by its own old day: a run moved here or away keeps the week it came from
            if self.home[p["id"]] >= frm and not p.get("session_id"):
                self.home[p["id"]] += timedelta(days=days)
        when = ("a week" if days == 7 else f"{days // 7} weeks" if days % 7 == 0
                else "a day" if days == 1 else f"{days} days")
        text = f"Move the remaining {len(moving)} session{'s' if len(moving) != 1 else ''} {when} later"
        if self.weeks > old_weeks:
            end = plan_end(self.view())
            text += f" (the plan now ends {end.day} {_MONTHS[end.month - 1]})"
        out = {"type": "shift", "days": days}
        if c.get("from_date"):
            out["from_date"] = frm.isoformat()
        return out, text

    # -- the result --
    def writes(self) -> tuple[dict, list[tuple[int, dict]], list[dict]]:
        """What Accept stores: plan fields, session updates, new sessions."""
        plan_changes = {}
        if self.weeks != int(self.plan["weeks"]):
            plan_changes["weeks"] = self.weeks
        if self.meta != _week_meta(self.plan.get("week_meta"), int(self.plan["weeks"])):
            plan_changes["week_meta"] = self.meta
        updates = []
        for p in self.original:
            r = self.rows[p["id"]]
            changed = {k: r.get(k) for k in _WRITABLE if r.get(k) != p.get(k)}
            if changed:
                updates.append((p["id"], changed))
        inserts = [{k: r[k] for k in ("date", "slot", "sport", "template_id", "title", "target")}
                   for r in self.added]
        return plan_changes, updates, inserts


def _per_week(plan: dict, rows: list[dict]) -> dict[int, int]:
    out: dict[int, int] = {}
    for r in rows:
        w = week_index(plan, r["date"])
        if w is not None:
            out[w] = out.get(w, 0) + 1
    return out


def _guardrails(store, before_plan: dict, before: list[dict], after_plan: dict, after: list[dict],
                ctx: dict, today: date, reduced: dict[int, int] | None = None, gaps: set[int] = frozenset(),
                home: dict[int, date] | None = None, only_less: bool = False) -> dict:
    """The new plan's checks (_check_proposal, the quality rule, L1a, L1b, L2)
    on the plan before and after the changes. Returns the `problems` the
    changes add, which refuse the proposal, and the new `notes`.

    `only_less`: the changes only lower or skip sessions. Less is never
    refused, and it never makes the coach shrink a later week to fit: the
    weeks after it are judged by what the user really runs.

    The weekly increase (L1b) is compared week by week, not by its message: a
    week the user accepted above the default may be edited. A week over what is
    allowed is refused when the change makes its step steeper or adds km to it:
    a percentage alone says nothing after two small weeks. A week that gets
    more km is also checked against the weeks as they really become, so km
    taken out of one week (`reduced`) make no room in the next. Only a plain
    move over the week border keeps the old km of the week it came from
    (_WeekKm.only_moved). Km a shift brings along are no gain (`home`:
    the day each old session would have with the shifts alone).
    The user's own plan (`source` user) keeps what it was saved with: only a new
    longest run or week over the limits refuses a change, not a missing detail, a
    week that can't be checked or a lighter week that isn't there. Its runs in
    minutes are held against minutes (plan_limits).
    `advice` is for the weeks above the default that the change makes steeper
    or longer because the user asked; `steps` holds (before, after) for the
    plan's stored choice. `gaps` are the break weeks a shift put in, so a week
    finds its old number."""
    all_before, own = before, before_plan.get("source") == "user"
    before = [r for r in before if r.get("status") != "skipped"]
    after = [r for r in after if r.get("status") != "skipped"]
    reduced = reduced or {}
    pain = _has_pain(ctx)
    check_ctx = {"available_days": ctx["available_days"] or list(WEEKDAYS),
                 "sessions_per_week": ctx["sessions_per_week"] or 14}
    since = (min(_date(before_plan["start_date"], "start_date"), today) - timedelta(days=HISTORY_DAYS)).isoformat()
    history = store.sessions_since(since) if hasattr(store, "sessions_since") else []
    rules = rules_for(store)
    strict = strict_limit(store, pain, rules, today)
    faster = bool(ctx.get("faster_than_default"))
    prof = (store.get_profile() if hasattr(store, "get_profile") else None) or {}
    injuries = prof.get("injuries") or []
    templates = store.templates() if hasattr(store, "templates") else []
    # Finished weeks keep their number and what was run in them, whatever the change does.
    really = real_running(before_plan, all_before, history, today, hurts_now(store, strict, today))
    old_rows = {r["id"]: r for r in before}

    def new_run_problems(checks) -> list[str]:
        """Longest-run problems (L1a) of runs the change adds, makes longer or moves up. A run that is
        as long or shorter, on its day or later, is no new problem, whatever the finished weeks held."""
        kept = {r["id"] for r in after if r.get("id") in old_rows and _km(r) <= _km(old_rows[r["id"]])
                and r["date"] >= old_rows[r["id"]]["date"]}
        return [v for i, v in checks["run_problems"] if i is None or i not in kept]

    def problems(plan, rows, reduced_km=None):
        found = (_check_proposal(rows, check_ctx, plan, own)
                 + (quality_check(rows, plan, pain, ctx["pain_level"], set(reduced_km or {}))[0] if pain or not own else [])
                 + finger_check(rows, ctx["injury_or_pain"], injuries, templates))
        checks = check_rules(plan, rows, history, today, pain=pain, reduced=reduced_km, l2_in_a_row=True,
                             really=really, rules=rules, faster=faster, strict=bool(strict),
                             most_min=ctx.get("session_max_min") or prof.get("session_max_min"))
        if own:
            over = [v for v, f in zip(checks["violations"], checks["findings"]) if f["kind"] == "over"]
            checks = {**checks, "violations": over, "run_problems": [(i, v) for i, v in checks["run_problems"] if v in over]}
        weekly = {v for v in checks["violations"] if any(v.startswith(p) for p in _step_problems(checks))}
        # A run that stays as long as it was is no reason to refuse a change (skip, move, shift) that leaves
        # two weeks without a run before it: the card says it.
        same = {v for i, v in checks["after_a_break"] if i in old_rows and next(
            (_km(r) <= _km(old_rows[i]) for r in rows if r.get("id") == i), False)}
        checks = {**checks, "run_problems": [(i, v) for i, v in checks["run_problems"] if v not in same]}
        return (found + [v for v in checks["violations"] if v not in weekly | same],
                checks["notes"] + sorted(same) + intensity(rows, plan)["notes"], checks)

    old_problems, old_notes, old_checks = problems(before_plan, before)
    km_before = old_checks["weekly_running_km"]
    reduced_km = {w: km_before[old - 1] if 0 < old <= len(km_before) else 0.0 for w, old in reduced.items()}
    new_problems, new_notes, new_checks = problems(after_plan, after, reduced_km)
    if really:
        # Run by run, not by the message: a problem of a finished run must not hide a new one.
        old_problems, new_problems = ([v for v in found if v not in {text for _, text in checks["run_problems"]}]
                                      for found, checks in ((old_problems, old_checks), (new_problems, new_checks)))
    added = _new_ones(old_problems, new_problems) + (new_run_problems(new_checks) if really else [])
    if own:
        import plan_limits  # it imports this module
        added += plan_limits.new_in_minutes((before_plan, all_before), (after_plan, after), history, today, rules, bool(strict),
                                              plan_limits.goal_day(store, before_plan))
    as_it_becomes = {s["week"]: s for s in problems(after_plan, after)[2]["steps"]} if reduced_km else {}
    was_step = {s["week"]: s for s in old_checks["steps"]}
    week_km = _WeekKm(before, after, after_plan, home or {})
    steeper, refused = [], []
    for s in new_checks["steps"]:
        # A break week that takes the rest of a split week compares with that week.
        old = was_step.get(s["week"] - sum(1 for g in gaps if g <= s["week"]))
        longer = week_km.gain(s["week"]) > 0
        more = old is None or longer or s["growth"] > old["growth"] + 1e-9
        more_over_two = old is None or longer or s["two_week_growth"] > old["two_week_growth"] + 1e-9
        real = as_it_becomes.get(s["week"], s) if longer else s
        source = real["base_week"]
        if (source and week_km.only_moved(source, s["week"])
                and s["km"] <= round(week_km.was[source] * (1 + s["most"]), 1)):
            # Within the old km of the week the run came from; the two-week limit stays the real one.
            real = {**s, "two_week_problem": s["two_week_problem"] or real["two_week_problem"]}
        for step in (s, real):
            if step["step_problem"] and more:
                refused.append(step)
                added.append(step["step_problem"])
                break
            if step["two_week_problem"] and more_over_two:
                added.append(step["two_week_problem"])
                break
        else:
            if real["above_default"] and more:
                steeper.append(real)
    if ctx["sessions_per_week"] is None:  # no week busier than the plan's busiest so far
        was, now = _per_week(before_plan, before), _per_week(after_plan, after)
        cap = max(was.values(), default=0)
        added += [f"week {w} would have {n} sessions, more than the plan's busiest week ({cap})"
                  for w, n in sorted(now.items()) if n > cap and n > was.get(w, 0)]
    hard_waits = pain and not (ctx["pain_level"] is not None and ctx["pain_level"] <= MAX_PAIN_FOR_QUALITY)
    fingers = _loads_fingers(ctx["injury_or_pain"]) or any(_loads_fingers(i["body_part"]) for i in injuries)
    for r in after if hard_waits or fingers else []:
        old = old_rows.get(r.get("id"))
        same = old and all(old[k] == r[k] for k in ("title", "target"))
        if old and (same or _only_lowers(old, r, templates)) and r["date"] >= old["date"]:
            continue  # as it was, later, or less
        if hard_waits and _is_hard(r) or fingers and is_hangboard(r, templates):
            added.append(f"the change adds, moves up or raises a hard session ({r['title']} on {r['date']}) while "
                         "something hurts: offer an easy session or rest instead, also when the user asks for the hard one")
    if only_less:
        added, refused = [], []
    rule = rules["max_weekly_run_increase"]
    return {"problems": added, "why": _over_default(refused, faster, strict, rules),
            "notes": _new_ones(old_notes, new_notes), "strict": strict, "rules": rules,
            "advice": load_advice(steeper, rule["value"], rule["limit"], "change"),
            # With the steps as the card says them: judged on the real weeks they can be steeper.
            "steps": (old_checks["steps"], new_checks["steps"] + steeper)}


class _WeekKm:
    """Running km per week of the new plan: as it becomes (`now`), and as the
    old sessions alone would give, on the days the shifts moved them to (`was`)."""

    def __init__(self, before: list[dict], after: list[dict], plan: dict, home_day: dict[int, date]):
        self.now, self.was, self.over = Counter(), Counter(), Counter()
        home = {}
        for r in before:
            if r["sport"] == "running" and _km(r):
                home[r["id"]] = (week_index(plan, home_day.get(r["id"], r["date"])), _km(r))
                self.was[home[r["id"]][0]] += _km(r)
        for r in after:
            if r["sport"] == "running" and _km(r):
                week = week_index(plan, r["date"])
                self.now[week] += _km(r)
                came_from, km = home.get(r["id"], (week, 0))
                if came_from != week:
                    self.over[came_from, week] += min(km, _km(r))  # km that moved from one week to another

    def gain(self, week: int) -> float:
        return round(self.now[week] - self.was[week], 2)

    def only_moved(self, source: int, week: int) -> bool:
        """`week` gained nothing but runs from `source`, and `source` lost no more than that."""
        return 0 < self.gain(week) <= round(self.over[source, week], 2) and -self.gain(source) <= self.gain(week)


def _step_problems(checks: dict) -> list[str]:
    return [s["step_problem"] or s["two_week_problem"] for s in checks["steps"] if s["level"] == "over"]


def _new_ones(old: list[str], new: list[str]) -> list[str]:
    """The messages in `new` that `old` didn't have, counted, with dates and
    week numbers left out: moving a session that already broke a rule to
    another day moves the problem, it doesn't add one; a second one does.
    The least km for week 1's long run is left out too: it follows from how
    many runs the week has."""
    def key(text: str) -> str:  # a shift renumbers weeks too
        text = re.sub(r"\d{4}-\d{2}-\d{2}", "<day>", text)
        text = re.sub(r"(starts far below .* at least) [\d.]+ km", r"\1 <n> km", text)
        return re.sub(r"(?<![a-z])weeks? \d+", "week <n>", text)
    seen = Counter(map(key, old))
    out = []
    for text in new:
        if seen[key(text)]:
            seen[key(text)] -= 1
        else:
            out.append(text)
    return out


def _evaluate(store, plan: dict, changes, ctx: dict, today: date) -> dict:
    if plan["status"] not in CURRENT:
        raise ValueError("this plan has ended; changes only apply to the current plan")
    if not isinstance(changes, list) or not changes:
        raise ValueError("changes must be a list with at least one change")
    if len(changes) > MAX_CHANGES:
        raise ValueError(f"at most {MAX_CHANGES} changes at once")
    draft = _Draft(store, plan, today)
    before_plan = {**plan, "week_meta": list(draft.meta)}  # a lighter week edits draft.meta
    applied = []
    for i, change in enumerate(changes, 1):
        try:
            applied.append(draft.apply(change))
        except ValueError as e:
            raise ValueError(f"change {i}: {e}") from None
    after_plan = draft.view()
    found = _guardrails(store, before_plan, draft.original, after_plan, draft.all(), ctx, today, draft.reduced,
                        draft.gaps, draft.home, draft.only_less)
    if found["problems"]:
        raise ValueError("the changes break the plan's rules; change only what the user asked, within "
                         "the rules, or tell them plainly what can't be done: " + "; ".join(found["problems"])
                         + found["why"])
    return {"draft": draft, "applied": applied, "before_plan": before_plan, "after_plan": after_plan, **found}


def _used_ids(used: dict) -> dict:
    """The ids behind a proposal, in the `context` that Accept sends back."""
    return {k: v for k, v in (("note_ids", used["notes"]), ("claim_ids", used["claims"])) if v}


# Why the coach proposes a change. The tool requires one; the server checks what each claims.
BECAUSE = ("user_asked", "pain_or_illness", "week_too_long", "one_session", "pattern")
ASK_INSTEAD = "Propose no change for this now: ask the user one short question instead"
OWN_WORDS = 3  # a quote this long, or a whole message, says that the user asked


def _quotes(said: list) -> list[str]:
    if any(isinstance(s, str) and len(s.strip()) > 80 for s in said):
        raise ValueError("a user_said quote can be at most 80 characters: copy only the part of the message that asks for it")
    return [_text(s, "a user_said quote", 80) for s in said]


def _own_words(store, quotes: list[str]) -> bool:
    """Whether the user wrote these words in this chat, one of them more than a
    word or two. The loop keeps the messages on the store (chat.remember_words);
    a store without them can't be asked, and then the quote is trusted."""
    said = getattr(store, "user_messages", None)
    if said is None:
        return bool(quotes)
    said = [coach_notes.words(m) for m in said]
    quotes = [coach_notes.words(q) for q in quotes]
    return (bool(quotes) and all(q and any(coach_notes.holds(m, q) for m in said) for q in quotes)
            and any(len(q) >= OWN_WORDS or q in said for q in quotes))


# The user's own words about pain or illness, English and Norwegian. "Heavy legs" and
# "tired" are neither: one such day is one_session.
# "It was cold" and "syklet" (cycled) are neither.
_ILL = (r"(?:pains?|painful|hurts?|hurting|ach(?:e|es|ing|y)|injur\w+|sprain\w*|swollen|sick|ill|illness|unwell|flu|fever\w*|"
        r"covid|(?:a|my|this|bad|heavy|head|common) cold|cough\w*|virus|nause\w+|vomit\w*|threw up|throw(?:ing)? up|"
        r"(?:stomach|tummy) (?:bug|flu)|vondt?|smerter?|skad\w+|(?:omgangs)?syk(?:e|t|dom\w*|meldt)?|feber\w*|forkjøl\w+|"
        r"influensa|hoste\w*|kvalm\w*|kast(?:et|er|e) opp)\b")
_UNWELL = re.compile(r"\b" + _ILL, re.I)
# When in doubt it counts, for the reason only gives less: "can't run without pain", "not just sore, it hurts".
_NOT_UNWELL = re.compile(r"\b(?:no|not|zero|isn'?t|ingen|ikke)\s+(?:(?!(?:only|just|bare|kun)\b)\w+\s+)?" + _ILL, re.I)


def _says_unwell(quote: str) -> bool:
    return bool(_UNWELL.search(_NOT_UNWELL.sub(" ", quote.replace("’", "'"))))


def _next_open(planned: list[dict], today: date) -> dict | None:
    return min((p for p in planned if _is_open(p, today)), key=lambda p: (p["date"], p["slot"]), default=None)


def _check_because(store, plan: dict, changes, because, pattern, claim_id, ctx: dict, today: date) -> list[dict]:
    """Checks the coach's reason for a change against what the server knows.
    Returns the counted patterns it can rest on, one for each sport, the
    clearest first. What the change itself may do for its reason is in
    _check_fits. Both come on top of the guardrails and loosen none of them."""
    if because not in BECAUSE:
        raise ValueError(f"because must be one of {BECAUSE}")
    if (pattern is not None) != (because == "pattern"):
        raise ValueError("because pattern needs `pattern`, the signal; leave `pattern` out for another reason")
    if because == "user_asked" and not _own_words(store, ctx["user_said"]):
        raise ValueError("user_asked needs user_said: the user's own words that ask for this change, copied exactly from "
                         f"their messages. If they did not ask for it, that is not the reason. {ASK_INSTEAD}")
    if because == "pain_or_illness":
        pause = store.active_pause() if hasattr(store, "active_pause") else None
        unwell = [q for q in ctx["user_said"] if _says_unwell(q)]
        if not (_has_pain(ctx) or (pause or {}).get("reason") in ("injury", "illness") or unwell and _own_words(store, unwell)):
            raise ValueError("pain_or_illness needs injury_or_pain with what hurts or what illness they have, or user_said with "
                             f"the user's own words about it. {ASK_INSTEAD}")
    if because == "week_too_long" and not _load_now(store, plan, store.planned_sessions(plan_id=plan["id"]), today):
        raise ValueError(f"the app finds no week of this plan that is too long now. {ASK_INSTEAD}")
    if because == "one_session":
        # One day says nothing about the plan, so it can move no more than the next session.
        first = _next_open(store.planned_sessions(plan_id=plan["id"]), today)
        if first is None:
            raise ValueError("no session is left in this plan to change")
        for c in changes if isinstance(changes, list) else []:
            if not isinstance(c, dict) or c.get("type") not in ("edit", "move", "remove") or c.get("planned_id") != first["id"]:
                raise ValueError("did the user ask for this change in their own words? Then it is user_asked, with user_said. "
                                 f"Otherwise, after one session only the next one may change: {first['title']} on {first['date']} "
                                 f"(planned_id {first['id']}), with edit, move or remove. Leave the rest of the plan as it is")
    if because != "pattern":
        return []
    counted = [s for s in log_facts.signals(store, today) if s["signal"] == pattern]
    best = max(counted, key=lambda s: (s["repeated"], s["count"]), default=None)
    if not best or not best["repeated"]:
        found = f"{best['count']} on {best['days']} day{'s' if best['days'] != 1 else ''}" if best else "none"
        raise ValueError(f"{pattern!r} is no pattern: the app counts {found} in the last {log_facts.PATTERN_DAYS} days, and it "
                         f"takes {log_facts.PATTERN_MIN} sessions on {log_facts.PATTERN_MIN} days. {ASK_INSTEAD}")
    if not coach_notes.is_support(store, claim_id):
        raise ValueError("a change for a pattern needs claim_id: a library claim that supports it, which search_research "
                         f"returned in this turn (not a PubMed paper). Is there none? {ASK_INSTEAD}")
    if not coach_notes.supports_a_change(store, claim_id):
        raise ValueError("the evidence behind this claim is weak, and that is not enough to change a plan. Say what the claim "
                         f"is and that it is weak. {ASK_INSTEAD}")
    return sorted((s for s in counted if s["repeated"]), key=lambda s: -s["count"])


# These say that training was hard, so they are no reason for more of it.
_TOO_HARD = ("harder_than_planned", "slept_badly", "sore", "tired", "hot", "stressed")


def _harder_session(old: dict, new: dict, templates: list[dict] = ()) -> bool:
    """Whether an edit makes a session harder or longer, by the numbers that both
    have: a session without planned minutes or effort can still be made easier. More
    minutes are fine when the load falls (a tempo run that becomes a longer easy one)."""
    a, b = old.get("target") or {}, new.get("target") or {}
    hangs = is_hangboard(new, templates)
    if _is_hard(new) and not _is_hard(old) or hangs and not is_hangboard(old, templates):
        return True
    words = a.get("workout") != b.get("workout")
    if hangs and (words and b.get("workout") or any(new.get(k) != old.get(k) for k in ("title", "template_id"))):
        return True  # hangs can get heavier in few words
    if a.get("effort") is None and (b.get("effort") or 0) >= HARD_EFFORT:
        return True
    more = lambda x, y: x is not None and y is not None and y > x + 1e-6  # noqa: E731
    load_a, load_b = planned_load(a), planned_load(b)
    known = load_a is not None and load_b is not None
    if (more(a.get("effort"), b.get("effort")) or more(a.get("distance_km"), b.get("distance_km")) or more(load_a, load_b)
            or not known and more(a.get("duration_min"), b.get("duration_min"))):
        return True
    return _is_hard(new) and bool(words and b.get("workout")) and not _less_work(a, b)


def _adds_training(before: list[dict], after: list[dict], home: dict[int, date], templates: list[dict] = ()) -> bool:
    """Whether a session gets harder or longer, or a new one is more than an easier
    one in the place of a session that goes, in the same week. `home`: the day of
    each old session with the shifts alone."""
    left = {r["id"]: r for r in after if r.get("id") is not None and r.get("status") != "skipped"}
    old = [r for r in before if r.get("status") != "skipped"]
    if any(_harder_session(r, left[r["id"]], templates) for r in old if r["id"] in left):
        return True
    gone: dict[date, list[dict]] = {}
    added: dict[date, list[dict]] = {}
    for r in old:
        if r["id"] not in left:
            gone.setdefault(monday(home[r["id"]]), []).append(r)
    for r in after:
        if r.get("id") is None:
            added.setdefault(monday(_date(r["date"], "date")), []).append(r)
    for week, new in added.items():
        place = gone.get(week, [])
        if len(new) > len(place) or any(_is_hard(r) or is_hangboard(r, templates) for r in new):
            return True
        for value in (lambda r: planned_load(r["target"]), lambda r: _km(r) if r["sport"] == "running" else 0):
            was = [value(r) for r in place]
            if None not in was and sum(value(r) or 0 for r in new) > sum(was) + 1e-6:
                return True
        efforts = [r["target"].get("effort") for r in place]
        if None not in efforts and max(r["target"].get("effort") or 0 for r in new) > max(efforts):
            return True
    return False


def _check_fits(because, counted: list[dict], draft) -> dict | None:
    """The change must be one that its reason can carry (_check_because checked the
    reason itself). Returns the pattern it rests on, if any."""
    before, after = draft.original, draft.all()
    if because == "pain_or_illness":
        if _adds_training(before, after, draft.home, draft.templates):
            raise ValueError("pain or illness is no reason for more: only make sessions easier or shorter, skip them, or put "
                             "an easier one in the place of a session that goes, in the same week")
        if any(_date(r["date"], "date") < draft.home[r["id"]] for r in after
               if r.get("id") in draft.home and r.get("status") != "skipped"):
            raise ValueError("with pain or illness no session moves to an earlier day")
    if because != "pattern":
        return None
    signal = counted[0]["signal"]
    if signal in _TOO_HARD and _adds_training(before, after, draft.home, draft.templates):
        raise ValueError(f"{signal} is a reason for less training, never for more")
    if signal not in log_facts.EFFORT_SIGNALS:
        return counted[0]
    old, new = {r["id"]: r for r in before}, {r.get("id"): r for r in after}
    def changed(i, r):
        n = new.get(i)
        if n is None or (n["sport"], n.get("status"), n.get("target")) != (r["sport"], r.get("status"), r.get("target")):
            return True
        return r.get("status") != "skipped" and _date(n["date"], "date") != draft.home[i]
    touched = {r["sport"] for i, r in old.items() if changed(i, r)}
    touched |= {r["sport"] for r in after if r.get("id") not in old}
    fits = next((s for s in counted if touched <= {s["sport"]}), None)
    if fits is None:
        raise ValueError(f"the pattern is in {' and '.join(s['sport'] for s in counted)}, so change only sessions of that sport")
    return fits


def propose_plan_change(store, today: date | None = None, *, changes=None, reason=None, plan_id=None,
                        available_days=None, sessions_per_week=None, injury_or_pain=None,
                        pain_level=None, user_said=None, faster_than_default=None, because=None, pattern=None,
                        claim_id=None, note_ids=None, session_max_min=None) -> dict:
    """Changes to the current plan, as the coach proposes them: validated and
    checked against the same guardrails as a new plan, never stored. The app
    shows only the changes, each with a one-line description; Accept applies
    all of them or the ones the user picked (apply_plan_change).

    `because` (BECAUSE) is the coach's reason, checked by _check_because. The
    tool requires it (tools.run_tool); without it nothing more is checked here."""
    today = today or clock.today()
    current = current_plan(store) if hasattr(store, "plans") else None
    if current is None:
        raise ValueError("the user has no current plan, so there is nothing to change; propose a new "
                         "plan with propose_program only if they ask for one")
    if plan_id is not None and plan_id != current["id"]:
        raise ValueError(f"plan {plan_id} isn't the current plan ({current['id']}, {current['name']!r})")
    reason = _text(reason, "reason", 200)
    _check_said_pain(injury_or_pain)
    ctx = _change_context(store, available_days, sessions_per_week, injury_or_pain, pain_level, user_said,
                          faster_than_default)
    counted = (_check_because(store, current, changes, because, pattern, claim_id, ctx, today)
               if because is not None else [])
    used = coach_notes.used(store, note_ids, [claim_id] if claim_id is not None else None)
    most_min = _session_max(store, session_max_min, ctx["user_said"])
    if session_max_min is not None:
        ctx["session_max_min"] = most_min  # so Accept checks with the same time
    ev = _evaluate(store, current, changes, ctx, today)
    if because == "week_too_long" and not ev["draft"].only_less:
        raise ValueError("week_too_long only makes sessions shorter or easier, or skips them")
    draft, after = ev["draft"], ev["after_plan"]
    counted = _check_fits(because, counted, draft)
    long = _too_long(draft.all(), most_min,
                     {p["id"]: (p.get("target") or {}).get("duration_min") or 0 for p in draft.original},
                     said_now=session_max_min is not None)
    if long:
        raise ValueError("; ".join(long))
    version = plan_version(current, draft.original)
    warnings = list(ev["notes"])
    if any(c["type"] == "lighter" for c, _ in ev["applied"]):
        warnings.append("How much lighter has no sourced number yet (L2b, needs source): this is "
                        "fewer or shorter sessions at the same or lower effort.")
    notes = ["only the changes listed here are proposed; never call them saved or applied until the "
             "user accepts", "never change the goal without asking"]
    if ev["advice"]:
        notes.append(ADVICE_NOTE)
    if _has_pain(ctx):
        notes.append("the user mentioned injury or pain: propose less, never more, never diagnose, and "
                     f"suggest a physiotherapist or doctor if it persists or gets worse{SIGN_NOW}")
    public_ctx = {k: v for k, v in ctx.items() if v not in (None, [])} | _used_ids(used)
    return {
        "change_proposal": True, "stored": False,
        "plan": {"id": current["id"], "name": current["name"], "start_date": current["start_date"],
                 "weeks": after["weeks"], "end_date": plan_end(after).isoformat()},
        "version": version, "reason": reason,
        "changes": [_shown(i, c, text) for i, (c, text) in enumerate(ev["applied"])],
        "warnings": warnings, "notes": notes, "load_advice": ev["advice"],
        # Only when the user asked to build faster: a moved run needs no words about it.
        "load_limit": ev["strict"] if ctx["faster_than_default"] else None,
        "weekly_before": weekly_load(ev["before_plan"], draft.original),
        "weekly_after": weekly_load(after, draft.all()),
        # What the app sends to POST /plans/{id}/changes on Accept: all of
        # `changes`, or the ones the user ticked in Review.
        "accept": {"version": version, "changes": [c for c, _ in ev["applied"]], "context": {
            **public_ctx, "injuries_seen": _injuries_key(_profile_injuries(store)),
            # Accept can take a part of the changes, and the reason must carry that part too.
            **({"because": because} if because in ("pain_or_illness", "week_too_long") or pattern in _TOO_HARD else {})}},
        "context": public_ctx,
        # What the change rests on. Notes as ids: their text stays out of the stored chat, so a deleted one is gone.
        "because": because, "pattern": counted, "note_ids": used["notes"],
        "claims": [citations.citation(c) for c in coach_notes.claims(store, used["claims"])],
        **_rule_fields(ev["rules"]),
    }


def _shown(i: int, change: dict, text: str) -> dict:
    """A change as the card and the coach see it; a new day comes with its weekday."""
    out = {"index": i, "type": change["type"], "label": CHANGE_LABEL[change["type"]], "description": text}
    day = change.get("date") or (change.get("session") or {}).get("date")
    if day:
        out |= {"date": day, "weekday": weekday(day)}
    return out


def apply_plan_change(store, plan_id: int, version: str, changes, context: dict | None = None,
                      today: date | None = None) -> dict:
    """Apply an accepted change proposal (all its changes, or the ones the user
    picked) in one transaction. RuntimeError (409) if the plan changed since
    the proposal; ValueError (422) if the changes, or the subset picked, break
    the guardrails; LookupError (404) for an unknown plan."""
    today = today or clock.today()
    plan = next((p for p in store.plans() if p["id"] == plan_id), None)
    if plan is None:
        raise LookupError(f"plan {plan_id} not found")
    if plan_version(plan, store.planned_sessions(plan_id=plan_id)) != version:
        raise RuntimeError("the plan has changed since this proposal; ask the coach again")
    context = context or {}
    if not isinstance(context, dict) or set(context) - {"available_days", "sessions_per_week", "injury_or_pain", "session_max_min",
                                                         "pain_level", "user_said", "faster_than_default", "injuries_seen",
                                                         "note_ids", "claim_ids", "because"}:
        raise ValueError("context has unknown fields")
    context = dict(context)
    why = coach_notes.accepted_why(store, context.pop("note_ids", None), context.pop("claim_ids", None))
    most_min = context.pop("session_max_min", None)
    because = context.pop("because", None)
    ctx = _change_context(store, **{k: v for k, v in context.items() if k != "injuries_seen"})
    if "injuries_seen" in context:  # one that is new or worse since the proposal counts as pain
        worse = _worse_injuries(_profile_injuries(store), context["injuries_seen"])
        if worse:
            level = _worst(worse)
            parts = "; ".join(i["body_part"] for i in worse)
            if _has_pain(ctx):
                parts = f"{ctx['injury_or_pain']}; {parts}"
                level = _worst([{"pain": level}, {"pain": ctx["pain_level"]}])
            ctx.update(injury_or_pain=parts, pain_level=level)
    if most_min is not None:
        ctx["session_max_min"] = _int(most_min, "session_max_min", *SESSION_MINUTES)
    ev = _evaluate(store, plan, changes, ctx, today)
    if because == "week_too_long" and not ev["draft"].only_less or because is not None and _adds_training(
            ev["draft"].original, ev["draft"].all(), ev["draft"].home, ev["draft"].templates):
        raise ValueError("this part of the change alone would add training, and its reason was to do less: accept all of it, "
                         "or ask the coach again")
    plan_changes, updates, inserts = ev["draft"].writes()
    if why:  # only what this change touched; a session that only moves keeps the one it has
        updates = [(planned_id, {**changed, "why": why}) for planned_id, changed in updates]
        inserts = [{**row, "why": why} for row in inserts]
    else:  # another session now: the old reason is not its reason
        updates = [(planned_id, {**changed, "why": None} if {"sport", "target"} & set(changed) else changed)
                   for planned_id, changed in updates]
    old_steps, new_steps = ev["steps"]
    step = ev["rules"]["max_weekly_run_increase"]["value"]
    if ev["advice"]:
        plan_changes["load_choice"] = load_choice(new_steps, "faster", ev["rules"], step, today)
    elif plan.get("load_choice") and any(s["above_default"] for s in old_steps) and not any(
            s["above_default"] for s in new_steps):
        plan_changes["load_choice"] = None  # the slower version: nothing above the default is left
    store.apply_plan_changes(plan_id, version, plan_version, plan_changes, updates, inserts)
    return {"plan": get_plan(store, plan_id, today), "applied": [text for _, text in ev["applied"]]}
