"""The user's own training plan, from the text they paste to a page where they check it. No coach, no tools, no chat.

    POST /plans/read  {"text": "..."}

200: {"today", "pieces": [{"n", "line", "text", "row", "col"}] (plan_pieces.py), and what plan_reading.settle gives: "start", "count", "said", "weeks", "unused"}.
Nothing is stored but the token use (model_calls). The page (frontend/lib/import-plan.ts) puts the user's words beside each session, lets them correct it,
and sends the result to POST /plans. POST /plans/{id}/undo takes it back.

4xx and 5xx: {"detail": a sentence for the user}; the user's text is never in it, and never in a log.
    404 the import is not open for this user. 409 another reading of this user is going. 422 the text is empty or too long. 502 the reading failed twice.
    429 and 403 are the limits, as in limits.py."""

import logging
import os
import re
import time
import uuid
from contextlib import contextmanager
from dataclasses import asdict

import psycopg

import clock
import limits
import plan_reading
from plan_pieces import split, titled
from plan_reading import NotRead

log = logging.getLogger(__name__)
MAX_CHARS = 30_000
# Seconds since the request came in. Vercel ends it after 300 (vercel.json), and the rest is for the database.
FIRST_TRY_S, UNTIL_S = 150, 280
SHORTEST_TRY_S = 15     # no second try with less time left than this
TRIES = 2

FAILED = "The app could not read your plan this time. Nothing is saved, and your text is still here. Try again."
LATE = "Your plan took too long to read. Nothing is saved, and your text is still here. Try again, or read a part of it, such as the first 8 weeks."
TOO_LONG = "Your plan is too long to read in one go. Take a part of it, such as the first 8 weeks, and read that."
BUSY = "The app is already reading a plan for you. Wait until it is done, and try again."


class NoReading(Exception):
    """The text can't be used, or the reading failed twice. The sentence is for the user."""

    def __init__(self, status: int, text: str):
        super().__init__(text)
        self.status = status


def is_open(email: str | None) -> bool:
    """The switch: PLAN_IMPORT_USERS has emails with commas between them, or "all". With no value it is open for nobody."""
    listed = {e.strip().lower() for e in os.environ.get("PLAN_IMPORT_USERS", "").split(",") if e.strip()}
    return "all" in listed or bool(email) and email.strip().lower() in listed


def usable(text: str) -> str:
    """The text as it is read, or NoReading before anything is paid for."""
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    if not re.search(r"\w", text):
        raise NoReading(422, "Paste your plan in the box first.")
    if len(text) > MAX_CHARS:
        raise NoReading(422, f"Your text has {len(text):,} characters, and the app reads at most {MAX_CHARS:,} at a time. Take a part of the plan, such as the first 8 weeks.")
    return text


def _usage(response, seconds: float, request: dict) -> dict:
    """What one call cost, for model_calls. A call that ended without an answer may have cost something, and nobody says how much. Then the count is a
    guess on the high side: a token for each 3 letters in, and what the model can write in that time."""
    call = {"model": plan_reading.MODEL, "latency_ms": round(seconds * 1000), "purpose": limits.PLAN_READING}
    if response is None:
        letters = len(request["system"]) + len(request["messages"][0]["content"])
        return {**call, "input_tokens": letters // 3, "output_tokens": min(round(250 * seconds), plan_reading.MAX_TOKENS), "stop_reason": "no_answer"}
    used = response.usage
    return {**call, "input_tokens": used.input_tokens, "output_tokens": used.output_tokens, "cache_creation_input_tokens": getattr(used, "cache_creation_input_tokens", 0) or 0,
            "cache_read_input_tokens": getattr(used, "cache_read_input_tokens", 0) or 0, "stop_reason": response.stop_reason}


def ask(client, text: str, today, started: float, count) -> dict:
    """The answer of the model, and once more when it fails: an error, no answer in time, or not in the form. `count` gets every call that may cost."""
    import anthropic    # slow to import, so only when it is needed (as in chat.py)
    request, failed = plan_reading.request(text, today), None
    for attempt in range(TRIES):
        left = started + (UNTIL_S if attempt else FIRST_TRY_S) - time.perf_counter()
        if attempt and left < SHORTEST_TRY_S:
            break
        begun, response, billed = time.perf_counter(), None, True
        try:
            response = client.with_options(max_retries=0).beta.messages.create(**request, timeout=anthropic.Timeout(max(left, 1), connect=5.0))
            return plan_reading.parse(response)
        except anthropic.APIError as e:
            failed, billed = e, not isinstance(e, anthropic.APIStatusError)     # an answer with an error status costs nothing
        except NotRead as e:
            if e.too_long:
                raise NoReading(422, TOO_LONG) from None
            failed = e
        finally:
            if billed:
                count(_usage(response, time.perf_counter() - begun, request))
    raise NoReading(502, LATE if isinstance(failed, anthropic.APITimeoutError) else FAILED) from failed


@contextmanager
def _only_one(store, started: float):
    """One reading at a time for a user, so nobody starts twenty before the first is counted. The claim is a row in chat_runs with a fixed id for the user.
    It ends with the reading, or when Vercel would have ended the request, so a crash blocks for 5 minutes at most."""
    name, run = str(uuid.uuid5(uuid.NAMESPACE_URL, "plan_reading")), str(uuid.uuid4())
    if not store.claim_message(name, run, started + 300 - time.perf_counter()):
        raise NoReading(409, BUSY)
    try:
        yield
    finally:
        try:
            store.release_message(name, run)
        except psycopg.Error as e:  # it ends by itself, and the answer is worth more
            log.warning("a claim was not released: %s", type(e).__name__)


def read(store, client, text: str, started: float) -> dict:
    """What POST /plans/read answers. NoReading has a sentence for the user, and limits.LimitHit is a limit."""
    today, text = clock.today(), usable(text)
    with _only_one(store, started):
        limits.check_plan_reading(store)
        chat = str(uuid.uuid4())    # model_calls wants one, and this belongs to no chat

        def count(call: dict) -> None:
            try:
                store.log_model_call({"conversation_id": chat, **call})
            except Exception as e:  # as in chat.py: a call that can't be counted never takes the answer away
                log.warning("model call not logged: %s", type(e).__name__)
        answer = ask(client, text, today, started, count)
    return page(answer, text, today)


def page(answer: dict, text: str, today) -> dict:
    pieces = titled(split(text))
    return {"today": today.isoformat(), "pieces": [{k: v for k, v in asdict(p).items() if k not in ("start", "end")} for p in pieces],
            **plan_reading.settle(answer, pieces, today)}
