"""Usage limits for the coach chat (#129, #130): one place for every limit,
price and time window.

Goal: the app never spends more than the Anthropic Console's hard limit,
however many users there are. That limit is 50 USD a month (28 December 2026),
and goes to 90. The app must stop earlier, at GLOBAL_BUDGET_USD_PER_MONTH, and
fail gracefully: a turn can make up to chat.MAX_STEPS model calls after the
check passes, and the evals use the same account. So raise the Console limit to
90 before the app may spend 50.

Checked before POST /chat calls Claude, in this order (the first hit wins,
and Claude isn't called):
  1. invite-only: the email is in public.beta_invites (api.get_store, for
     every endpoint, so unlisted users can't use the API at all);
  2. the global budget for all users: month, then day;
  3. per user: tokens today, then messages in the last 60 minutes.
Reading a pasted plan (plan_import.py) has the same checks, with a number of
readings a day in place of the messages an hour.
Logging sessions by hand never goes through these checks.

Everything is counted from the database (Vercel is serverless: nothing in
memory survives between requests). Days and months are in Europe/Oslo.
"""

import math
import os
from datetime import datetime, timedelta, timezone

# --- Limits: env vars, with these defaults -------------------------------------------

def _number(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return float(default)


def global_budget_month() -> float:
    return _number("GLOBAL_BUDGET_USD_PER_MONTH", 50)


def global_budget_day() -> float:
    return _number("GLOBAL_BUDGET_USD_PER_DAY", 3)


def messages_per_hour() -> int:
    return int(_number("CHAT_MESSAGES_PER_HOUR", 30))


def tokens_per_day() -> int:
    """About 20 messages: a turn counts about 14,000 (28 December 2026)."""
    return int(_number("CHAT_TOKENS_PER_DAY", 300_000))


def live_searches_per_day() -> int:
    """Live Europe PMC searches per user per day (#173); the API is free, this
    keeps one user from flooding it and the coach's context."""
    return int(_number("RESEARCH_LIVE_SEARCHES_PER_DAY", 20))


def plan_readings_per_day() -> int:
    """Readings of a pasted plan per user per day (plan_import.py)."""
    return int(_number("PLAN_READINGS_PER_DAY", 10))


def support_url() -> str | None:
    """Shown as "Support the app" when the monthly budget is used up; none if unset."""
    return os.environ.get("SUPPORT_URL") or None


# --- Prices ------------------------------------------------------------------------------
# USD per million tokens: (input, output). VERIFY against Anthropic's pricing page
# (https://www.anthropic.com/pricing) whenever the model or its price changes.
# Cache writes are billed at 1.25x input and cache reads at 0.1x input.
PRICES: dict[str, tuple[float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50),
    "claude-sonnet-5-6": (2.00, 10.00),     # reads a pasted plan (checked 29 December 2026)
}
CACHE_WRITE = 1.25
CACHE_READ = 0.1
# A model missing from PRICES is priced like the most expensive one listed, so
# the budget errs on the side of stopping early.
FALLBACK_PRICE = max(PRICES.values(), key=lambda p: p[0] + p[1])


def price(model: str) -> tuple[float, float]:
    return next((p for m, p in PRICES.items() if model.startswith(m)), FALLBACK_PRICE)


# model_calls.purpose of a call that reads a pasted plan (plan_import.py). It counts in the app's budget and in the user's day like
# any other call, and is no message in the hourly limit. The name is only for the numbers of the app.
PLAN_READING = "plan_reading"


def quota_tokens(usage: dict) -> float:
    """What one call counts towards CHAT_TOKENS_PER_DAY (#142): input + output,
    with cache writes and reads weighted like their price, so a turn served
    from the prompt cache uses less of the daily quota. The database sums the
    same thing (db.PostgresStore.tokens_since)."""
    return (usage.get("input_tokens", 0) + usage.get("output_tokens", 0)
            + CACHE_WRITE * usage.get("cache_creation_input_tokens", 0)
            + CACHE_READ * usage.get("cache_read_input_tokens", 0))


def cost(usage: dict) -> float:
    """USD for summed token usage of one model: input_tokens, output_tokens,
    cache_creation_input_tokens, cache_read_input_tokens."""
    price_in, price_out = price(usage["model"])
    tokens_in = (usage.get("input_tokens", 0) + CACHE_WRITE * usage.get("cache_creation_input_tokens", 0)
                 + CACHE_READ * usage.get("cache_read_input_tokens", 0))
    return (tokens_in * price_in + usage.get("output_tokens", 0) * price_out) / 1e6


# --- Europe/Oslo days and months ----------------------------------------------------------
# Computed here (CET, CEST under the EU rule: last Sunday of March to last
# Sunday of October, at 01:00 UTC), so the serverless runtime needs no tz database.

def _last_sunday(year: int, month: int) -> datetime:
    first_next = datetime(year + (month == 12), month % 12 + 1, 1, tzinfo=timezone.utc)
    last = first_next - timedelta(days=1)
    return last - timedelta(days=(last.weekday() + 1) % 7)


def oslo_offset(when: datetime) -> timedelta:
    """Oslo's offset from UTC at the UTC moment `when`."""
    start = _last_sunday(when.year, 3).replace(hour=1)
    end = _last_sunday(when.year, 10).replace(hour=1)
    return timedelta(hours=2) if start <= when < end else timedelta(hours=1)


def _oslo_midnight_utc(year: int, month: int, day: int) -> datetime:
    """The UTC moment Oslo's day year-month-day starts."""
    guess = datetime(year, month, day, tzinfo=timezone.utc) - timedelta(hours=1)
    # DST never changes at Oslo midnight, so the offset just before is the right one.
    return datetime(year, month, day, tzinfo=timezone.utc) - oslo_offset(guess)


def day_start(now: datetime) -> datetime:
    local = now + oslo_offset(now)
    return _oslo_midnight_utc(local.year, local.month, local.day)


def next_day_start(now: datetime) -> datetime:
    local = (now + oslo_offset(now)).date() + timedelta(days=1)
    return _oslo_midnight_utc(local.year, local.month, local.day)


def month_start(now: datetime) -> datetime:
    local = now + oslo_offset(now)
    return _oslo_midnight_utc(local.year, local.month, 1)


# --- The checks -----------------------------------------------------------------------------

class LimitHit(Exception):
    """A limit stops the request. `body` is the JSON the API returns."""

    def __init__(self, status: int, body: dict):
        super().__init__(body.get("limit"))
        self.status = status
        self.body = body


def _minutes_until(then: datetime, now: datetime) -> int:
    return max(1, math.ceil((then - now).total_seconds() / 60))


def check_invite(store, email: str | None) -> None:
    """Invite-only (#130): 403 {"limit": "closed_beta"} for an email that isn't listed."""
    if not email or not store.is_invited(email.strip().lower()):
        raise LimitHit(403, {"limit": "closed_beta"})


def _check_tokens(store, now: datetime) -> None:
    """The global budget, and then the user's own tokens today."""
    month, day = month_start(now), day_start(now)

    # 2. The global budget, for all users together.
    spent_month, spent_day = 0.0, 0.0
    for row in store.global_usage(month, day):
        spent_month += cost({"model": row["model"], **row["month"]})
        spent_day += cost({"model": row["model"], **row["day"]})
    if spent_month >= global_budget_month():
        body = {"limit": "global_month"}
        if support_url():
            body["support_url"] = support_url()
        raise LimitHit(429, body)
    if spent_day >= global_budget_day():
        raise LimitHit(429, {"limit": "global_day",
                             "retry_after_minutes": _minutes_until(next_day_start(now), now)})

    # 3. Per user: tokens today, then (check_chat) messages in the last hour.
    if store.tokens_since(day) >= tokens_per_day():
        raise LimitHit(429, {"limit": "daily", "retry_after_minutes": _minutes_until(next_day_start(now), now)})
    if messages_per_hour() <= 0:  # the coach switched off for everyone
        raise LimitHit(429, {"limit": "hourly", "retry_after_minutes": 60})


def check_plan_reading(store, now: datetime | None = None) -> None:
    """The limits before a pasted plan is read. It is no message, so the hourly limit does not count it. It has a number for each day of its
    own, because one reading costs as much as many messages (Sonnet, up to 0.10 USD). plan_import.py lets each user have one at a time."""
    now = now or datetime.now(timezone.utc)
    _check_tokens(store, now)
    if store.plan_readings_since(day_start(now)) >= plan_readings_per_day():
        raise LimitHit(429, {"limit": "plan_readings", "retry_after_minutes": _minutes_until(next_day_start(now), now)})


def check_chat(store, now: datetime | None = None) -> None:
    """Every limit before /chat calls Claude, in order; raises LimitHit for the
    first one hit. The last step records the message (it counts towards the
    hourly limit), so call this only right before calling Claude."""
    now = now or datetime.now(timezone.utc)
    _check_tokens(store, now)
    hourly = messages_per_hour()
    oldest = store.claim_chat_request(hourly, now - timedelta(hours=1))
    if oldest is not None:
        raise LimitHit(429, {"limit": "hourly",
                             "retry_after_minutes": _minutes_until(oldest + timedelta(hours=1), now)})
