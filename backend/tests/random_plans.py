"""Random plans and logs with a fixed seed, for the tests of the load rules (no test here)."""

import random
from datetime import date, timedelta

import plans

TODAY = date(2026, 12, 23)  # a Wednesday


def random_log(rng: random.Random, today: date = TODAY) -> list[dict]:
    """Up to 60 days of runs: steady, uneven, with a gap, or none."""
    kind = rng.choice(["steady", "steady", "uneven", "gap", "empty", "short"])
    if kind == "empty":
        return []
    size, every = rng.choice([4, 6, 8, 10, 14]), rng.choice([2, 2, 3, 4])
    gap = range(0)
    if kind == "gap":
        first = rng.choice([0, 0, rng.randint(1, 25)])
        gap = range(first, first + rng.randint(14, 35))
    out = []
    for ago in range(rng.randint(0, 2), 12 if kind == "short" else 60, every):
        if ago in gap or rng.random() < 0.1:
            continue
        km = round(size * rng.uniform(0.6, 1.6 if kind == "uneven" else 1.2), 1)
        out.append({"id": 1000 + ago, "sport": "running", "date": (today - timedelta(days=ago)).isoformat(),
                    "duration_min": round(km * 6), "effort": 4, "distance_km": km if rng.random() > 0.03 else None})
    if rng.random() < 0.3:
        out.append({"id": 2000, "sport": "climbing", "date": today.isoformat(), "duration_min": 60, "effort": 6})
    return sorted(out, key=lambda s: s["date"])


def random_plan(rng: random.Random, source: str = "coach", start: date | None = None, today: date = TODAY,
                km_a_week: float | None = None, no_km: float = 0.03) -> tuple[dict, list[dict]]:
    """A plan's row and its rows with slots: growth from careful to wild, lighter weeks, a taper, other sports.
    With `km_a_week` it starts there and is even: the same days each week, and careful growth."""
    size = plans.SIZES[source] if hasattr(plans, "SIZES") else None
    low, high, per_day = (size.min_weeks, size.max_weeks, size.per_day) if size else (4, 12, 2)
    weeks = rng.randint(low, high)
    start = start or plans.monday(today) + timedelta(days=7 * rng.choice([1, 1, 1, 2, 4]))
    week_km = km_a_week or rng.uniform(6, 50)
    even = km_a_week is not None
    growth = rng.choice([0, 0.05] if even else [0, 0.05, 0.09, 0.15, 0.3])
    fixed_days = sorted(rng.sample(range(7), rng.randint(2, 4)))
    kinds, rows = [], []
    for w in range(weeks):
        kind = "deload" if w % 4 == 3 and (even or rng.random() < 0.85) else "build" if even else rng.choice(["build"] * 9 + ["test"])
        if not even and w >= weeks - 2 and rng.random() < 0.3:
            kind = "taper"
        kinds.append(kind)
        share = {"deload": rng.uniform(0.5, 0.75 if even else 1.02), "taper": rng.uniform(0.3, 0.7)}.get(
            kind, 1 if even else rng.uniform(0.95, 1.05))
        days = fixed_days if even else sorted(rng.sample(range(7), rng.randint(1, 5)))
        parts = [1.0 + 0.7 * (d == days[-1]) if even else rng.uniform(0.6, 1.4) for d in days]
        for d, part in zip(days, parts):
            km = round(week_km * share * part / sum(parts), 1 if even else rng.choice([0, 1, 1, 2]))
            target = {"duration_min": max(5, round(km * 6)), "effort": 4 if even else rng.randint(2, 8),
                      "session_type": rng.choice(["easy", "easy", "long", "tempo", "strides"])}
            if km and (even or rng.random() >= no_km):
                target["distance_km"] = km
            rows.append({"date": (start + timedelta(days=7 * w + d)).isoformat(), "sport": "running", "template_id": None,
                         "title": f"Run {w + 1}.{d}", "target": target})
        for d in [0] if even else rng.sample(range(7), rng.randint(0, 2)):
            rows.append({"date": (start + timedelta(days=7 * w + d)).isoformat(), "sport": "strength", "template_id": None,
                         "title": "Strength", "target": {"duration_min": 45, "effort": 6}})
        if kind != "deload":
            week_km *= 1 + growth
    out: list[dict] = []
    for r in rows:
        slot = sum(x["date"] == r["date"] for x in out)
        if slot < per_day:
            out.append({**r, "slot": slot})
    out = [{**r, "id": i} for i, r in enumerate(out)]
    meta = [{"index": i + 1, "kind": k, "note": "break" if rng.random() < 0.03 else None} for i, k in enumerate(kinds)]
    return {"name": "Random", "goal_id": None, "start_date": start.isoformat(), "weeks": weeks, "week_meta": meta,
            "rationale": None, "source": source}, out


def coach_case(seed: int) -> tuple[tuple, dict]:
    """The arguments of plans.check_rules for one random coach plan."""
    rng = random.Random(seed)
    log = random_log(rng)
    month = sum(s.get("distance_km") or 0 for s in log if s["date"] > (TODAY - timedelta(days=28)).isoformat()) / 4
    row, rows = random_plan(rng, km_a_week=month if month and rng.random() < 0.4 else None)
    if rng.random() < 0.2:
        log.append({"sport": "running", "date": TODAY.isoformat(), "distance_km": rng.choice([5.0, 12.0, 20.0]),
                    "from_profile": True, "longest_only": rng.random() < 0.8})
    kw: dict = {"pain": rng.random() < 0.2, "faster": rng.random() < 0.3, "strict": rng.random() < 0.2,
                "l2_in_a_row": rng.random() < 0.3}
    if rng.random() < 0.2:
        kw["most_min"] = rng.choice([30, 60, 90])
    if rng.random() < 0.2:
        kw["reduced"] = {rng.randint(1, row["weeks"]): round(rng.uniform(0, 40), 1)}
    if rng.random() < 0.2:
        rule = plans.RULES["max_weekly_run_increase"]
        kw["rules"] = {**plans.RULES, "max_weekly_run_increase": {**rule, "value": rng.choice([0.05, 0.2, 0.3])},
                       "deload_factor": {"value": 0.7, "status": "sourced", "sources": [], "rule": "L2b", "source": "x", "text": "x"}}
    if rng.random() < 0.15:
        week = rng.randint(1, row["weeks"])
        kw["really"] = {"week": week, "km": 10.0, "bases": {week: rng.choice([0, 8.0, 20.0])}, "low": [week],
                        "not_run": set(rng.sample([r["id"] for r in rows], min(3, len(rows)))), "part_km": {}}
    return (row, rows, log, TODAY), kw
