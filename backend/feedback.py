"""What a user writes to the maintainer: saved in the database, and an email that says only that there is a new one.

The words can hold anything, health too. So they go to the table `feedback` and nowhere else: no log line and no error has
them, and Sentry gets only the row's random id (alerts.new_feedback)."""

from datetime import datetime, timezone

import alerts
import limits

KINDS = ("wrong", "idea", "other")
TEXT_MAX = 2000
PER_DAY = 10


class TooMany(Exception):
    pass


def send(store, kind: str, text: str) -> dict:
    """Save it. ValueError for an empty or too long text, TooMany after PER_DAY in a day (Oslo), RuntimeError when it can't
    be saved."""
    text = text.replace("\x00", "").encode(errors="ignore").decode().strip()  # what Postgres can't store
    if not text:
        raise ValueError("Write a few words first.")
    if len(text) > TEXT_MAX:
        raise ValueError(f"That is {len(text)} characters. The most is {TEXT_MAX}.")
    row_id = store.insert_feedback({"kind": kind, "text": text}, PER_DAY, limits.day_start(datetime.now(timezone.utc)))
    if row_id is None:
        raise TooMany(f"You have sent {PER_DAY} today, and that is the most. Send this one tomorrow.")
    alerts.new_feedback(row_id)
    return {"id": row_id}
