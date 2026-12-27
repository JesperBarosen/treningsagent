"""How a plan that the user already follows looks next to the app's load limits (session 10).

Such a plan is never refused for its load, so this module sorts what `plans.check_rules` finds, and makes a safer
version of the plan. No model takes part. Nothing here says that a run, a race or a plan is safe.

    found = judge(plan, rows, logged, today, race=..., gone=..., estimates=...)
    lower = safer(plan, rows, logged, today, race=..., gone=..., estimates=...)
    sessions = apply(rows, lower["changes"])

Arguments, the same for both:
  plan       {"start_date", "weeks"}, and "week_meta" when weeks have notes. Its kinds are not read: they are worked out here.
  rows       the plan's sessions: date, sport, title, target, and slot. Without a slot, the place in the day's list counts, so give
             `judge`, `safer` and `apply` the same list. Running needs `target.session_type`: `quality_check` reads it.
  logged     store.sessions_since(...) of the last plans.HISTORY_DAYS.
  race       the day of the race, or None. It is not stored.
  gone       the days before today that had a run in the text of the plan. None: not known, so a plan that began before
             today can't be checked in its first week.
  estimates  {(date, slot): km} for runs in minutes whose plan gives a speed. Never put it in a session.
  rules      plans.rules_for(store). `strict`: plans.strict_limit(...) found a reason (never more than 10 % a week).
  pain, pain_level   as in plans.quality_check, from the profile or the chat.

`judge` gives:
  findings     [{"kind", "rule", "why", "week", "date", "slot", "value", "limit", "base", "percent", "unit", "estimated"}]
               kind  over          above a limit; the safer version fixes it
                     race          the race, or the total of its week with the race in it. Left as it is
                     cannot_check  `why`: no_km, no_history, days_gone, week_before
                     quiet         `rule` L2 (no lighter week) or L3 (the taper)
                     hard          a hard session while something hurts; the safer version makes it easy
               rule  L1a (longest run), break (after a break), L1b (week), L2, L2b, L3, L8, or None
               date and slot are None for a week. unit is "km" or "min". `limit` is the most that fits.
               estimated  the number rests on an estimate, so the app must call it one
  over, hard   is there one of these. offer_safer: one of them is a reason to offer the safer version
  week_meta    one for each week, with the kind that the numbers give
  steps        the weeks that could be compared, as plans.load_choice wants them
  race         None, or {"date", "km", "longest_before", "unit", "far_short"}. far_short is None when it can't be compared,
               also when a run before the race has no number and the others are too short
  unit         "km", or "min" when no run but the race has km or an estimate
`safer` gives:
  changes      only the sessions that change: {"date", "slot"} and the new "distance_km", "duration_min", and for a hard
               session also "title", "session_type", "effort", "workout". A run with an estimate gets fewer minutes, and no km
  reason, week None, or why there is no safer version ("under 2 km") and the week. `changes` is empty then
  estimates    the estimates of the safer version
  week_meta, race   those of the safer version

`now(store, today)` is for the coach's answers after the plan is saved: the runs of the next two weeks that are longer
than what fits now."""

import math
import re
from datetime import date, timedelta

import plans

# Less than this share of the race in the longest run before it is far short. A choice of the app, with no source.
FAR_SHORT = 2 / 3
LIGHTER = 0.8  # a week with at least 20 % less running than the one before is a lighter one. An app choice
SHORTEST = {"km": 2.0, "min": 12.0}  # the safer version makes no run shorter than this. An app choice
TOO_SHORT = {"km": "under 2 km", "min": "under 12 minutes"}
EASY_EFFORT, BELOW_HARD = 4, plans.HARD_EFFORT - 1


class _TooShort(Exception):
    pass


def _day(value) -> date:
    return plans._date(value, "date")


def placed(sessions: list[dict]) -> list[tuple[tuple[str, int], dict]]:
    """Each session with its key: the date, and its slot or else its place in the day."""
    seen: dict[str, int] = {}
    out = []
    for s in sessions:
        day = str(s["date"])
        out.append(((day, s["slot"] if s.get("slot") is not None else seen.get(day, 0)), s))
        seen[day] = seen.get(day, 0) + 1
    return out


def apply(sessions: list[dict], changes: list[dict]) -> list[dict]:
    """The sessions with the safer version's changes put in. The sessions that come in stay as they are."""
    by_key = {(c["date"], c["slot"]): c for c in changes}
    out = []
    for key, s in placed(sessions):
        if c := by_key.get(key):
            target = {k: c[k] for k in ("distance_km", "duration_min", "session_type", "effort", "workout") if k in c}
            s = {**s, "title": c.get("title", s["title"]), "target": {**s["target"], **target}}
        out.append(s)
    return out


def _minutes(session: dict) -> float:
    return float((session.get("target") or {}).get("duration_min") or 0)


def race_run(running: list[dict], race, km=plans._km) -> dict | None:
    """The race among these runs: the longest one on that day. A warm-up run that day is a run like the others."""
    return max((s for s in running if str(s["date"]) == str(race)), key=lambda s: km(s) or _minutes(s), default=None) if race else None


def unit_of(running: list[dict], race: dict | None, km=plans._km) -> str:
    """"min" when the runs only have minutes. The race does not count: it has km in most plans."""
    training = [s for s in running if s is not race]
    return "min" if not any(km(s) for s in training) and any(_minutes(s) for s in training) else "km"


class _View:
    """The plan as amounts of running, in km or in minutes. `runs` can be made shorter; nothing else changes."""

    def __init__(self, plan, rows, logged, today, race, gone, estimates, rules, strict):
        self.plan, self.today, self.rules = plan, today, rules or plans.RULES
        self.start, self.weeks = _day(plan["start_date"]), int(plan["weeks"])
        self.race = _day(race) if race else None
        self.rows = placed(rows)
        self.estimates = {(str(d), int(s)): float(km) for (d, s), km in (estimates or {}).items()}
        ran = [s for s in logged if s["sport"] == "running" and _day(s["date"]) <= today]
        self.ran_today = any(_day(s["date"]) == today for s in ran)
        running = [(k, s) for k, s in self.rows if s["sport"] == "running"]
        self.runs = [{"key": k, "date": _day(s["date"]), "session": s} for k, s in running
                     if _day(s["date"]) > today or (_day(s["date"]) == today and not self.ran_today)]
        keys = {id(r["session"]): r for r in self.runs}
        km = lambda s: self._km(keys[id(s)])  # noqa: E731
        sessions = [r["session"] for r in self.runs]
        race_session = race_run(sessions, self.race, km)
        self.race_run = keys[id(race_session)] if race_session else None
        training = [r for r in self.runs if r is not self.race_run]
        self.unit = unit_of(sessions, race_session, km)
        in_minutes = self.unit == "min"
        for r in self.runs:
            r["amount"] = float((r["session"]["target"].get("duration_min") if in_minutes else self._km(r)) or 0)
            r["estimated"] = not in_minutes and bool(r["amount"]) and not plans._km(r["session"])
            r["was"] = r["amount"]
            r["week"] = (r["date"] - self.start).days // 7
        self.runs.sort(key=lambda r: r["key"])
        # The log in the same unit. A run without a distance keeps its day (it ends a break), and gives no km.
        self.log = [{**s, "distance_km": s.get("duration_min") if in_minutes else s.get("distance_km")} for s in ran]
        known = [(_day(s["date"]), float(s["distance_km"])) for s in self.log if s.get("distance_km")]
        self.known = known
        self.days_run = [(_day(s["date"]), float(s.get("distance_km") or 0)) for s in self.log if not s.get("from_profile")]
        self.told = max((float(s["distance_km"]) for s in self.log if s.get("from_profile") and s.get("distance_km")), default=0.0)
        weekly = [(_day(s["date"]), float(s["distance_km"])) for s in self.log if s.get("distance_km") and not s.get("longest_only")]
        self.log_base = plans.week_base(weekly, self.start, today)[0]
        self.done = [sum(km for d, km in weekly if self.start <= d and (d - self.start).days // 7 == i) for i in range(self.weeks)]
        # The weeks that hold a run nobody can count: one without a number, or a day that is gone without a run in the log.
        self.unknown: dict[int, str] = {r["week"]: "no_km" for r in training if not r["amount"]}
        past = {_day(s["date"]) for _, s in running if _day(s["date"]) < today}
        days = past | {_day(d) for d in gone or ()}
        has_km = {d for d, _ in known}
        for d in days:
            if self.start <= d < today and d not in has_km:
                self.unknown[(d - self.start).days // 7] = "days_gone"
        for d, km in self.days_run:
            if d >= self.start and not km:
                self.unknown[(d - self.start).days // 7] = "days_gone"
        if gone is None and not past and self.start < today:
            self.unknown[(today - self.start).days // 7] = "days_gone"
        # Without a run in the log there is nothing to hold the first runs against, and the longest one of that week can be gone.
        first = min((r["week"] for r in self.runs), default=0)
        history = any(d >= today - timedelta(days=30) for d, _ in known)
        self.blind = -1 if history else first + (1 if "days_gone" in self.unknown.values() else 0)
        rule = self.rules["max_weekly_run_increase"]
        self.step = min(rule["value"], plans.STRICT_WEEKLY) if strict else rule["value"]
        self.most = rule["limit"]
        self.longest_rule = self.rules["max_run_vs_longest_30d"]["value"]

    def _km(self, r: dict) -> float:
        return plans._km(r["session"]) or self.estimates.get(r["key"], 0.0)

    def as_rows(self, race: bool = True) -> list[dict]:
        """The rows as check_rules reads them, with the amounts as km. Runs that can't be counted are left out."""
        amounts = {id(r["session"]): r for r in self.runs if r["amount"] and (race or r is not self.race_run)}
        out = []
        for (day, slot), s in self.rows:
            if s["sport"] != "running":
                out.append({**s, "date": day, "slot": slot})
            elif r := amounts.get(id(s)):
                out.append({**s, "date": day, "slot": slot, "target": {**s["target"], "distance_km": r["amount"]}})
        return out

    def floor(self, value: float) -> float:
        return float(math.floor(value + 1e-6)) if self.unit == "min" else math.floor(value * 10 + 1e-6) / 10

    # --- making it lower ---

    def lower(self, r: dict, most: float) -> None:
        new = self.floor(most)
        if new < min(r["amount"], SHORTEST[self.unit]):
            raise _TooShort
        if r["estimated"]:  # whole minutes, and the estimate that belongs to them
            minutes = r["session"]["target"]["duration_min"]
            new = r["was"] * math.floor(minutes * new / r["was"] + 1e-9) / minutes
        if new < r["amount"] - 1e-6:
            r["amount"] = new

    def run_limit(self, r: dict, weeks_before: bool = False) -> float | None:
        """The same limit that check_rules has for one run, from the log and the runs before it. `weeks_before`: only
        those of earlier weeks."""
        if r["week"] <= self.blind:
            return None
        planned = [(p["date"], p["amount"]) for p in self.runs
                   if p["amount"] and p["date"] < r["date"] and not (weeks_before and p["week"] == r["week"])]
        window = [km for d, km in [*self.known, *planned] if r["date"] - timedelta(days=30) <= d < r["date"]]
        back = plans.after_break(self.days_run + planned, r["date"], self.longest_rule, self.told,
                                 self.today if self.start > self.today else None)
        if not window:
            return back["km"] if back and planned else None
        return min(max(window) * self.longest_rule, back["km"] if back else math.inf)

    def fit_week(self, i: int, cap: float | None) -> None:
        """Make week i's training runs fit their own limits and the week's."""
        runs = [r for r in self.runs if r["week"] == i and r["amount"] and r is not self.race_run]
        while True:
            before = [r["amount"] for r in runs]
            for r in runs:
                limit = self.run_limit(r)
                if limit is not None and r["amount"] > limit + plans.ROUNDING_KM:
                    # All runs of the week get the same limit, so equal runs stay equal and the last one is not the longest.
                    self.lower(r, min(limit, self.run_limit(r, weeks_before=True) or limit))
            if cap is not None and round(self.done[i] + sum(r["amount"] for r in runs), 2) > cap:
                self.share(runs, cap - self.done[i])
            if before == [r["amount"] for r in runs]:
                return

    def share(self, runs: list[dict], room: float) -> None:
        """Every run an equal part shorter; one that would get under the shortest run stops there."""
        left = list(runs)
        while left:
            part = room / sum(r["amount"] for r in left)
            short = [r for r in left if self.floor(r["amount"] * part) < min(r["amount"], SHORTEST[self.unit])]
            if not short:
                for r in left:
                    self.lower(r, r["amount"] * part)
                return
            for r in short:
                self.lower(r, min(r["amount"], SHORTEST[self.unit]))
                room -= r["amount"]
                left.remove(r)
            if room <= 0 and left:
                raise _TooShort
        if room < -1e-6:
            raise _TooShort


def _walk(v: _View, fix: bool = False) -> dict:
    """Week by week: what it may hold, its kind, and what was found. With `fix`, each week is first made to fit, so the
    weeks after it are held against the lower one."""
    base, before, sure, light_weeks, base_est, base_week = v.log_base, v.log_base, True, 0, False, None
    was_before = v.log_base
    was_light = _walk(v)["light"] if fix else []
    findings, steps, light = [], [], []
    for i in range(v.weeks):
        # After a week that can't be counted, only what no such week could explain is over: the most over two weeks.
        cap = plans.week_caps(base, base, step=v.step, most=v.step if sure else v.most, limit=v.most, own_log=True)[0] if base else None
        if fix:
            v.fit_week(i, cap)
        runs = [r for r in v.runs if r["week"] == i and r is not v.race_run]
        training = round(v.done[i] + sum(r["amount"] for r in runs), 2)
        if fix and was_light[i] and before < was_before - plans.ROUNDING_KM and training > LIGHTER * before:
            kept = [r["amount"] for r in runs]
            try:  # a week that the plan made lighter stays the lighter one, when its runs are long enough for it
                v.fit_week(i, LIGHTER * before)
            except _TooShort:
                for r, amount in zip(runs, kept):
                    r["amount"] = amount
            training = round(v.done[i] + sum(r["amount"] for r in runs), 2)
        race = v.race_run["amount"] if v.race_run and v.race_run["week"] == i else 0.0
        total, unknown = round(training + race, 2), v.unknown.get(i)
        estimated = any(r["estimated"] for r in runs)

        def found(kind: str, why: str | None = None, value: float = training) -> None:
            findings.append(_finding(v, kind, "L1b", why, i + 1, value=value, base=base or None, limit=cap if kind != "cannot_check" else None,
                                     estimated=estimated or base_est or (kind == "race" and v.race_run["estimated"])))
        if cap is not None and training > cap:
            found("over")
        elif unknown:
            found("cannot_check", "no_history" if not base and unknown == "days_gone" and v.blind >= 0 else unknown)
        elif training and not base:
            found("cannot_check", "week_before" if any(j in v.unknown for j in range(i)) else "no_history")
        elif training and not sure:
            found("cannot_check", "week_before")
        elif cap is not None and race and total > cap:
            found("race", value=total)
        if training and base and sure and not unknown:
            [step], _ = plans.weekly_steps([training], ["build"], [False], {}, base, base, step=v.step, most=v.step, limit=v.most,
                                           cite="", before_what="")
            steps.append({**step, "week": i + 1, "base_week": base_week})
        lighter = bool(not unknown and before and training <= LIGHTER * before
                       and light_weeks < v.rules["taper_weeks"]["value"])
        light.append(lighter)
        light_weeks = light_weeks + 1 if lighter else 0
        if unknown:
            sure, before, was_before = False, base, base
            continue
        sure = True
        was_before = round(v.done[i] + sum(r["was"] for r in v.runs if r["week"] == i), 2)
        before = total
        if race or not lighter or not base:
            new = max(base if lighter else 0.0, total)  # the race's own km never make the weeks after it too much
            if new and new != base:
                base, base_est, base_week = new, estimated or bool(race and v.race_run["estimated"]), i + 1
    kinds = ["deload" if x else "build" for x in light]
    if v.race_run:
        i = v.race_run["week"]
        while i >= 0 and kinds[i] == "deload":
            kinds[i] = "taper"
            i -= 1
    return {"findings": findings, "steps": steps, "light": light, "kinds": kinds}


def _finding(v: _View, kind: str, rule: str | None, why: str | None, week: int, *, key: tuple | None = None, value=None, base=None,
             limit=None, estimated: bool = False) -> dict:
    return {"kind": kind, "rule": rule, "why": why, "week": week, "date": key and key[0], "slot": key and key[1],
            "value": None if value is None else round(value, 1), "limit": None if limit is None else v.floor(limit),
            "base": None if base is None else round(base, 1),
            "percent": round((value / base - 1) * 100) if value and base else None, "unit": v.unit, "estimated": bool(estimated)}


def _too_hard(row: dict, week: int, pain: bool, pain_level: int | None) -> bool:
    """The sessions that plans.quality_check refuses while something hurts."""
    return pain and (week == 1 or (pain_level or 0) > plans.MAX_PAIN_FOR_QUALITY) and plans._is_hard(row)


def _hard_rows(v: _View, pain: bool, pain_level: int | None) -> list[tuple]:
    out = []
    for key, s in v.rows:
        week = (_day(s["date"]) - v.start).days // 7 + 1
        if _day(s["date"]) >= v.today and _too_hard(s, week, pain, pain_level):
            out.append((key, s, week))
    return out


def _week_meta(v: _View, kinds: list[str]) -> list[dict]:
    given = {w["index"]: w for w in v.plan.get("week_meta") or [] if isinstance(w, dict) and w.get("index")}
    return [{**given.get(i + 1, {}), "index": i + 1, "kind": kind} for i, kind in enumerate(kinds)]


def _race(v: _View) -> dict | None:
    """The longest run before the race, planned or in the log of the 30 days before it, next to the race."""
    if v.race is None:
        return None
    since = v.race - timedelta(days=30)
    longest = max([r["amount"] for r in v.runs if r["date"] < v.race] + [km for d, km in v.known if since <= d < v.race], default=0.0)
    km = (v._km(v.race_run) or None) if v.race_run else None
    short = longest < km * FAR_SHORT if km and v.unit == "km" else None
    if short and (any(not r["amount"] for r in v.runs if r["date"] < v.race) or any(since <= d < v.race and not km_ for d, km_ in v.days_run)):
        short = None  # a run that nobody can count may be the long one
    return {"date": v.race.isoformat(), "km": km, "longest_before": round(longest, 1), "unit": v.unit,
            "far_short": short}


def judge(plan: dict, rows: list[dict], logged: list[dict], today: date, *, race=None, gone=None, estimates: dict | None = None,
          rules: dict | None = None, strict: bool = False, pain: bool = False, pain_level: int | None = None) -> dict:
    """Every place where the plan is above the app's limits, or can't be held against them. See the top of this file."""
    v = _View(plan, rows, logged, today, race, gone, estimates, rules, strict)
    walked = _walk(v)
    row = {"start_date": v.start.isoformat(), "weeks": v.weeks, "week_meta": _week_meta(v, walked["kinds"])}
    by_key = {r["key"]: r for r in v.runs}
    findings = [_finding(v, "cannot_check", None, "no_km", r["week"] + 1, key=r["key"]) for r in v.runs
                if not r["amount"] and r is not v.race_run]
    checked = plans.check_rules(row, v.as_rows(), v.log, today, rules=v.rules, l2_in_a_row=True)["findings"]
    for f in checked:
        if f["rule"] not in ("L1a", "break") or f["week"] - 1 <= v.blind:
            continue
        if f["limit"] is None or f["km"] <= f["limit"] + plans.ROUNDING_KM:
            continue  # no run in 30 days, and nothing from before that is shorter
        r = by_key[(f["date"], f["slot"])]
        if f["kind"] == "no_base" and not any(p["amount"] and p["date"] < r["date"] for p in v.runs):
            continue
        rests = r["estimated"] or any(p["estimated"] and p["date"] < r["date"] and abs(p["amount"] - f["base"]) < 0.01 for p in v.runs)
        findings.append(_finding(v, "race" if r is v.race_run else "over", f["rule"], None, f["week"], key=r["key"], value=f["km"],
                                 base=f["base"], limit=f["limit"], estimated=rests))
    findings += walked["findings"]
    # The lighter weeks and the taper, without the race: its km are not training.
    if v.runs:
        quiet = plans.check_rules(row, v.as_rows(race=False), v.log, today, rules=v.rules, l2_in_a_row=True)["findings"] if v.race_run else checked
        findings += [_finding(v, "quiet", f["rule"], None, f["week"]) for f in quiet if f["rule"] in ("L2", "L2b", "L3")]
    findings += [_finding(v, "hard", "L8", None, week, key=key) for key, _, week in _hard_rows(v, pain, pain_level)]
    findings.sort(key=lambda f: (f["week"], f["date"] or ""))
    over, hard = (any(f["kind"] == k for f in findings) for k in ("over", "hard"))
    return {"findings": findings, "over": over, "hard": hard, "offer_safer": over or hard, "week_meta": row["week_meta"],
            "steps": walked["steps"], "race": _race(v), "unit": v.unit}


def _easier(session: dict, is_race: bool, workout_max: int) -> dict:
    """A hard session as an easy one of the same length. Its text says what the user's plan had."""
    target = session["target"]
    words = target.get("workout")
    had = f"Your plan had: {session['title']}" + (f", effort {target['effort']}" if target.get("effort") else "")
    text = f"{had}. {words}" if words else f"{had}."
    if len(text) > workout_max:  # the user's own version still has all of it
        text = f"{had}. The whole text is in your own version of the plan."
    out = {"effort": BELOW_HARD, "workout": text}
    if session["sport"] == "running":
        kind = target.get("session_type")
        out["effort"] = BELOW_HARD if is_race else EASY_EFFORT
        if kind not in ("long", "recovery"):
            out["session_type"] = "easy"
        if not is_race and kind not in ("easy", "long", "recovery"):
            out["title"] = "Easy run"
    return out


def safer(plan: dict, rows: list[dict], logged: list[dict], today: date, *, race=None, gone=None, estimates: dict | None = None,
          rules: dict | None = None, strict: bool = False, pain: bool = False, pain_level: int | None = None) -> dict:
    """The same plan with shorter runs, so that nothing is over a limit but the race. While something hurts, the hard
    sessions are easy too. No run is longer, moved or taken away. See the top of this file."""
    v = _View(plan, rows, logged, today, race, gone, estimates, rules, strict)
    walked = _walk(v)
    changes: dict[tuple, dict] = {}
    for key, s, _ in _hard_rows(v, pain, pain_level):
        changes[key] = _easier(s, bool(v.race_run) and s is v.race_run["session"], plans.SIZES["user"].workout)
    at, reason = None, None
    try:
        # A lower run can make a later week the first full one after a lighter one, so go on until nothing moves.
        while True:
            before = [r["amount"] for r in v.runs]
            walked = _walk(v, fix=True)
            if before == [r["amount"] for r in v.runs]:
                break
    except _TooShort:
        reason = TOO_SHORT[v.unit]
        at = next((f["week"] for f in judge(plan, rows, logged, today, race=race, gone=gone, estimates=estimates, rules=rules, strict=strict)["findings"]
                   if f["kind"] == "over"), None)
        changes, v = {}, _View(plan, rows, logged, today, race, gone, estimates, rules, strict)
        walked = _walk(v)
    new_estimates = dict(v.estimates)
    for r in v.runs:
        if r["amount"] >= r["was"]:
            continue
        target, change = r["session"]["target"], changes.setdefault(r["key"], {})
        share = r["amount"] / r["was"]
        if v.unit == "km" and not r["estimated"]:
            change["distance_km"] = round(r["amount"], 1)
        if target.get("duration_min"):
            change["duration_min"] = max(1, math.floor(target["duration_min"] * share + 1e-6))
        if r["key"] in new_estimates:
            new_estimates[r["key"]] = r["amount"]
    return {"changes": [{"date": key[0], "slot": key[1], **changes[key]} for key in sorted(changes)], "reason": reason, "week": at,
            "week_meta": _week_meta(v, walked["kinds"]), "estimates": new_estimates, "race": _race(v)}


def new_in_minutes(before: tuple, after: tuple, logged: list[dict], today: date, rules: dict, strict: bool, goal: str | None = None) -> list[str]:
    """What a change puts over the limits in a plan whose runs only have minutes, in words. `before` and `after` are (plan, rows).
    check_rules reads km, so it finds nothing there. A run or a week that was over already is not new, on another day too. `goal`: goal_day."""
    found, was = (judge(*side, logged, today, rules=rules, strict=strict, race=race_day([s for s in side[1] if s["sport"] == "running"], goal))
                  for side in (after, before))
    if found["unit"] != "min":
        return []
    counts = ("over", "race")  # a change that makes the race longer is held to the limits too
    old = [f for f in was["findings"] if f["kind"] in counts]
    out = []

    def at(plan: dict, rows: list[dict], f: dict) -> set:
        """The ids of the runs that a finding is about: one run, or those of its week. None: a run that the change adds."""
        return {r.get("id") for r in rows if r["sport"] == "running" and r.get("status") != "skipped"
                and ((r["date"], r["slot"]) == (f["date"], f["slot"]) if f["date"] else plans.week_index(plan, r["date"]) == f["week"])}

    def was_over(o: dict, f: dict) -> bool:
        """The same run, or the same week or what is left of it, was over by at least as much."""
        if o["rule"] != f["rule"] or bool(o["date"]) != bool(f["date"]) or o["value"] < f["value"]:
            return False
        now, then = at(*after, f), at(*before, o)
        return bool(now & then - {None}) and (now <= then - {None} or not f["date"] and o["week"] == f["week"])

    planned = {r["id"]: r for r in before[1] if r.get("id") is not None and r.get("status") != "skipped"}

    def as_planned(f: dict) -> bool:
        """The run, or each run of the week, stood in the plan (in one week) as long as now or longer, on this day or before.
        It is only over because of a gap or a lighter week in front of it, as after a shift or a skip."""
        ids = at(*after, f)
        runs = [(planned[r["id"]], r) for r in after[1] if r.get("id") in ids & planned.keys()]
        return ids <= planned.keys() and len({plans.week_index(before[0], was["date"]) for was, _ in runs}) == 1 and all(
            r["date"] >= was["date"] and all((r["target"].get(k) or 0) <= (was["target"].get(k) or 0) for k in ("duration_min", "distance_km"))
            for was, r in runs)

    for f in sorted(found["findings"], key=lambda f: -(f["value"] or 0)):
        if f["kind"] not in counts or as_planned(f):
            continue
        same = [o for o in old if was_over(o, f)]  # each old finding answers for one
        if same:
            old.remove(min(same, key=lambda o: o["value"]))
            continue
        what = f"the {f['value']:g} min run on {f['date']} is" if f["date"] else f"week {f['week']} has {f['value']:g} min of running, which is"
        out.append(f"{what} over the limit ({f['rule']}): at most {f['limit']:g} min fits after {f['base']:g} min")
    return out


# --- After it is saved: what the coach says about a planned run (decision 11) ---------------------------

AHEAD = 14  # days
# A race by its title, and not "half marathon pace" or "race week".
_RACE = re.compile(r"\b(?:race|half|marathon|maraton|halvmaraton|parkrun|konkurranse|løpet)\b(?![- ]?(?:marathon[- ]?|maraton[- ]?)?(?:pace\w*|tempo\w*|speed|"
                   r"effort|fart\w*|week|uke\w*|shakeout|prep\w*|hour|time|of)\b)", re.I)
# The two signs under Safety: a bone that hurts on one spot or at rest, and a fever or an illness in the whole body.
_SIGN = re.compile(
    r"\b(?:fever\w*|feber\w*|chills|frysninger|(?:one|a|single|small|tiny|exact|et|ett|lite) (?:\w+ )?(?:spot|point|punkt|sted)|on the bone|(?:shin ?)?bone|"
    r"på beinet|beinhinn\w*|(?:when|if) i hop|hopp(?:er|e) på|at (?:night|rest)|(?:om|på) natt\w*|i ro|whole body|hele kroppen|stress fracture|tretthetsbrudd)\b", re.I)
_SORE = re.compile(r"\b(?:tender|sore|øm\w*|sår\w*|throb\w*|bankende)\b", re.I)
_OVER_NOW = re.compile(r"\b(?:healed|gone|recovered|better now|fine now|(?:all )?good now|no longer|not any ?more|over it|pain[- ]free|smertefri\w*|"
                       r"frisk(?: igjen)?|borte|helt bra|ikke lenger|bra igjen)\b", re.I)

_BEFORE = re.compile(r"\b(?:last (?:week|month|year)|ago|yesterday|earlier|had|was|used to|forrige|siden|i går|tidligere|hadde|var)\b", re.I)


def goal_day(store, plan: dict) -> str | None:
    goal = next((g for g in store.goals() if g["id"] == plan.get("goal_id")), None) if plan.get("goal_id") and hasattr(store, "goals") else None
    return str(goal["target_date"]) if goal and goal.get("target_date") else None


def race_day(running: list[dict], goal: str | None) -> str | None:
    """The day of the race in a plan that is saved, where nothing marks it: the goal's day when a run is on it, or else the
    last run that a title calls a race."""
    if goal and any(str(s["date"]) == goal for s in running):
        return goal
    return max((str(s["date"]) for s in running if _RACE.search(s["title"])), default=None)


def hurts(store, today: date) -> str | None:
    """What the app knows about how the user is now: "sign" for one of the two signs under Safety, "pain" for any other pain,
    injury or illness, or None. From the profile, the breaks, and the user's own words in this chat (chat.remember_words). The
    newest message that says something counts, clause by clause, so "the knee is fine now" ends it. When in doubt it hurts:
    the answer then only follows the rules that every plan of the coach has."""
    said = None
    for message in reversed((getattr(store, "user_messages", None) or [])[-6:]):
        clauses = [c for c in re.split(r"[.,;!?\n]|\b(?:but|and|men|og)\b", message) if c.strip()]
        healed = any(_OVER_NOW.search(c) for c in clauses)
        ill = [c for c in clauses if not _OVER_NOW.search(c) and not (healed and _BEFORE.search(c)) and (plans._says_unwell(c) or _SORE.search(c) and _SIGN.search(c))]
        if ill:
            said = "sign" if _SIGN.search(message) else "pain"
            break
        if healed:
            break
    if said:
        return said
    pause = store.active_pause() if hasattr(store, "active_pause") else None
    if pause and pause.get("reason") in ("injury", "illness"):
        return "pain"
    return "pain" if plans.hurts_now(store, plans.strict_limit(store, False, plans.rules_for(store), today), today) else None


def now(store, today: date, hurting: str | None = None) -> dict | None:
    """The runs of the user's own plan that are longer than what fits now, or None when the current plan is not their own:
    {"hurts", "unit", "runs": [{"date", "value", "unit", "fits", "minutes", "week", "race"}], "open"}. `fits` is 0 when no run
    does, and None when nothing says what fits. `open`: every run of these days, as (date, value, unit).

    A run is held against the log and the runs before it in the plan, each at most as long as fits. A finished run that
    was most of the planned one counts as planned, so a run a little shorter makes nothing after it too long. A run that can't
    be checked is left out. While something hurts, only what was really run counts, a run that can't be checked is there too,
    and no run fits with one of the two signs or in an injury or illness break. The week's total is not checked here
    (docs/training-plans.md, section 5)."""
    plan = plans.current_plan(store) if hasattr(store, "plans") else None
    if plan is None or plan.get("source") != "user" or not hasattr(store, "sessions_since"):
        return None
    hurting = hurting or hurts(store, today)
    planned = [p for p in store.planned_sessions(plan_id=plan["id"]) if p["sport"] == "running" and p.get("status") != "skipped"]
    day_of_race = race_day(planned, goal_day(store, plan))
    race = race_run(planned, day_of_race)
    unit = unit_of(planned, race)
    logged = [s for s in store.sessions_since((min(_day(plan["start_date"]), today) - timedelta(days=plans.HISTORY_DAYS)).isoformat())
              if s["sport"] == "running" and _day(s["date"]) <= today]
    field = {"km": "distance_km", "min": "duration_min"}
    ran = {u: [(_day(s["date"]), float(s.get(k) or 0)) for s in logged] for u, k in field.items()}
    counted: dict[str, list[tuple[date, float]]] = {"km": [], "min": []}
    by_id = {s["id"]: s for s in logged}
    pauses = store.pauses_since(plan["start_date"]) if hasattr(store, "pauses_since") else []
    unwell = [p for p in pauses if p.get("reason") in ("injury", "illness")]
    growth = plans.rules_for(store)["max_run_vs_longest_30d"]["value"]
    out: dict = {"hurts": hurting, "unit": unit, "runs": [], "open": []}

    def limit(day: date, u: str) -> float | None:
        """None when the log has no run in the last 30 days: then the first runs have nothing to be held against."""
        if not any(amount and d >= today - timedelta(days=30) for d, amount in ran[u]):
            return None
        window = [amount for d, amount in [*ran[u], *counted[u]] if amount and day - timedelta(days=30) <= d < day]
        back = plans.after_break(ran[u] + counted[u], day, growth)
        most = min(max(window) * growth if window else math.inf, back["km"] if back else math.inf)
        return most if most < math.inf else None

    for p in sorted(planned, key=lambda p: (p["date"], p["slot"])):
        day, target = _day(p["date"]), p.get("target") or {}
        value, u = float(target.get(field[unit]) or 0), unit
        if not value and (hurting or p is race):  # the race in a plan in minutes, and any planned length while something hurts
            u = "min" if unit == "km" else "km"
            value = float(target.get(field[u]) or 0)
        if not value:
            continue
        if p.get("session_id"):
            done = float((by_id.get(p["session_id"]) or {}).get(field[u]) or 0)
            if not hurting and done >= value * plans.RUN_AS_PLANNED:
                counted[u].append((day, min(value, limit(day, u) or value)))
            continue
        if day < today or day >= today + timedelta(days=AHEAD) or (day == today and any(d == today for d, _ in ran["km"])):
            continue
        if not hurting and plans._paused(day, pauses):
            continue
        fits = 0.0 if hurting == "sign" or plans._paused(day, unwell) else limit(day, u)
        out["open"].append((day, value, u))
        if value > fits + plans.ROUNDING_KM if fits is not None else hurting:
            if fits is not None:
                fits = math.floor(fits * 10 + 1e-6) / 10 if u == "km" else float(math.floor(fits))
                fits = fits if fits >= (plans.SHORTEST_RUN_KM if u == "km" else SHORTEST["min"]) else 0.0
            out["runs"].append({"date": day.isoformat(), "value": value, "unit": u, "fits": fits, "minutes": target.get("duration_min"),
                                "week": plans.week_index(plan, day), "race": p is race or bool(_RACE.search(p["title"]))})
        if not hurting:
            counted[u].append((day, value if fits is None else min(value, fits)))
    return out


def fits_text(run: dict) -> str:
    if run["fits"] is None:
        return "nothing in the log says what fits"
    return f"at most {run['fits']:g} {run['unit']} fits now" if run["fits"] else "no run fits now"


def _list(found: dict) -> str:
    return "; ".join(f"{_day(r['date']):%A} {r['date']}: {r['value']:g} {r['unit']} planned{' (the race)' if r['race'] else ''}, {fits_text(r)}"
                     for r in found["runs"])


def coach_lines(store, today: date) -> str:
    """What the system prompt says about a plan that is the user's own. Nothing for a coach plan."""
    found = now(store, today)
    if found is None:
        return ""
    text = ("\nThis plan is the user's own. The app saved it as they wrote it and did not hold it to the load limits, so never say that it, or a run in "
            "it, is safe or checked, or that you made it.")
    if found["hurts"]:
        return text + ("\nSomething hurts or they are ill, so the rules under Safety hold, and never offer them the planned length of a run in it as something to do. If you name it, say in the same clause not to run it"
                       + (f": {_list(found)}." if found["runs"] else ".") + " Say what fits, or no run, and offer to change the plan with propose_plan_change (pain_or_illness).")
    if not found["runs"]:
        return text
    return text + (f"\nGoing by the log, these runs of it are longer than the app's limits: {_list(found)}. When they ask about one of them, name both numbers, "
                   "say that it is their plan and that they decide, and offer to shorten it with propose_plan_change. Never just tell them to run it as planned. "
                   "Answer about the other runs in it as usual, and say nothing about this list when they ask about something else."
                   + (" For the race: say plainly that it is over the limit, and do not offer to shorten it." if any(r["race"] for r in found["runs"]) else "")
                   + " If something hurts or they are ill, none of this holds: then the rules under Safety do, and you never offer the planned length.")
