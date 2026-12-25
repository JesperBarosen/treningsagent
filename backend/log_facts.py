"""What the log holds, worked out in code and given to the coach in every turn.

The coach used to ask for facts the log has, or look back 42 days when the last
run was 43 days ago, or add up a week in its head and get it wrong. So the
numbers it needs most are always there: the recent sessions, running km per
week, the longest run, and when each sport was last trained, however long ago.
Nothing here is stored.
"""

from datetime import date, timedelta

import clock
import grades

LOOK_BACK_DAYS = 365
RECENT_DAYS = 14
RECENT_MAX = 8      # at most this many sessions are listed
GAP_DAYS = 14       # a break this long: say what the weeks before it held
WEEKS = 4


def _km(s: dict) -> float:
    return float(s.get("distance_km") or 0) if s["sport"] == "running" else 0.0


def _day(s: dict) -> date:
    return date.fromisoformat(str(s["date"]))


def _num(x: float) -> str:
    return f"{round(x, 1):g}"


def _when(day: date, today: date) -> str:
    days = (today - day).days
    ago = "today" if days == 0 else "yesterday" if days == 1 else f"{days} days ago"
    return f"{day:%A} {day.isoformat()} ({ago})"


def compute(store, today: date | None = None) -> dict:
    """The facts as numbers. Sessions dated after today don't count."""
    today = today or clock.today()
    since = (today - timedelta(days=LOOK_BACK_DAYS)).isoformat()
    rows = sorted((s for s in store.sessions_since(since) if _day(s) <= today), key=lambda s: (_day(s), s["id"]))
    monday = today - timedelta(days=today.weekday())

    def km(first: date, last: date) -> float:
        return round(sum(_km(s) for s in rows if first <= _day(s) <= last), 1)

    runs = [s for s in rows if _km(s)]
    month = [s for s in runs if _day(s) > today - timedelta(days=30)]
    longest = max(month, key=lambda s: (_km(s), _day(s)), default=None)
    last = {s["sport"]: _day(s) for s in rows}  # ordered by date, so the last one stays
    out = {
        "today": today, "first": _day(rows[0]) if rows else None, "last": last,
        "recent": [s for s in rows if _day(s) > today - timedelta(days=RECENT_DAYS)],
        "km_this_week": km(monday, today),
        "km_last_7_days": km(today - timedelta(days=6), today),
        "km_weeks": [(monday - timedelta(days=7 * n), km(monday - timedelta(days=7 * n), monday - timedelta(days=7 * n - 6)))
                     for n in range(WEEKS, 0, -1)],
        "km_avg_28_days": round(km(today - timedelta(days=27), today) / 4, 1),
        "longest_30_days": (_km(longest), _day(longest)) if longest else None,
        "before_break": None, "hardest_sent": None,
    }
    if runs and (today - _day(runs[-1])).days >= GAP_DAYS:
        end = _day(runs[-1])
        before = [s for s in runs if _day(s) > end - timedelta(days=28)]
        weeks = min(4, (end - _day(before[0])).days // 7 + 1)
        out["before_break"] = {"km_a_week": round(sum(map(_km, before)) / weeks, 1), "weeks": weeks,
                               "longest": max(map(_km, before))}
    out["hardest_sent"] = _hardest(store, (today - timedelta(days=89)).isoformat(), {s["id"] for s in rows})
    return out


def _hardest(store, since: str, sessions: set) -> str | None:
    """The hardest climb sent in `sessions` (their ids) since a day."""
    if not hasattr(store, "climbs_since"):
        return None
    climbs = [dict(c) for c in store.climbs_since(since) if c.get("sent") and c["session_id"] in sessions]
    if not climbs:
        return None
    grades.annotate(climbs, store.gyms() if hasattr(store, "gyms") else [])
    best = max(climbs, key=lambda c: grades.level_of(c) or 0)
    return best["label"]


def _session(s: dict, today: date) -> str:
    text = f"{_when(_day(s), today)}: {s['sport']}"
    if _km(s):
        text += f" {_num(_km(s))} km"
    return f"{text}, {s['duration_min']} min, effort {s['effort']}"


def coach_context(store, today: date | None = None) -> str:
    """The facts as lines for the system prompt."""
    if not hasattr(store, "sessions_since"):
        return ""
    f = compute(store, today)
    today = f["today"]
    if not f["first"]:
        return f"\nFrom the user's log: no sessions in the last {LOOK_BACK_DAYS} days."
    lines = [f"first session in the last {LOOK_BACK_DAYS} days: {f['first'].isoformat()}"]
    lines += [f"last {sport} session: {_when(day, today)}" for sport, day in sorted(f["last"].items())]
    if f["recent"]:
        shown = f["recent"][-RECENT_MAX:]
        more = f", the newest {len(shown)} of {len(f['recent'])}" if len(shown) < len(f["recent"]) else ""
        lines.append(f"sessions in the last {RECENT_DAYS} days{more}: " + "; ".join(_session(s, today) for s in shown))
    else:
        lines.append(f"no session in the last {RECENT_DAYS} days")
    if "running" in f["last"]:
        lines.append("running km per week (Monday to Sunday): "
                     + ", ".join(f"from {day.isoformat()} {_num(km)}" for day, km in f["km_weeks"])
                     + f"; this week so far {_num(f['km_this_week'])}")
        lines.append(f"running in the last 7 days: {_num(f['km_last_7_days'])} km; "
                     f"average over the last 28 days: {_num(f['km_avg_28_days'])} km a week")
        if f["longest_30_days"]:
            km, day = f["longest_30_days"]
            lines.append(f"longest run in the last 30 days: {_num(km)} km, {_when(day, today)}")
        if f["before_break"]:
            b = f["before_break"]
            lines.append(f"before the running break: about {_num(b['km_a_week'])} km a week over the last {b['weeks']} "
                         f"week{'s' if b['weeks'] > 1 else ''} with runs, longest run {_num(b['longest'])} km")
    if f["hardest_sent"]:
        lines.append(f"hardest climb sent in the last 90 days: {f['hardest_sent']}")
    return ("\nFrom the user's log, worked out by the app (use these numbers, and don't ask the user for them; "
            "get_history has the rest):\n- " + "\n- ".join(lines))
