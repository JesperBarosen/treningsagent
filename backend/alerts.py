"""Tells the maintainer that the app failed (session 11): one small event to Sentry, which sends an email.

The event is built here from known fields and nothing else: the error's type, the files and lines of our own code, the route
as it is written in the code (/plans/{plan_id}), the release and a random request id. Never an error's text, a variable, a
request or a user: a database error can hold a whole row, and a Claude error a whole chat. So there is no Sentry library here.
It collects all of those by default, and a new version can add more.

    note(error, kind)   something failed in this request. The first one counts, so one fault gives one event
    new_feedback(id)    a user wrote to the maintainer: an event with the row's id and no word of it
    Alerts              the middleware: gives a crash its answer, and sends the event after the answer has gone out

Without SENTRY_DSN nothing is sent. The other side is frontend/lib/report.ts, for what this one can't see. Docs:
docs/architecture.md, "When something fails"."""

import asyncio
import json
import logging
import os
import re
import sys
import time
import traceback
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

log = logging.getLogger(__name__)

HERE = Path(__file__).resolve().parent
SEND_S = 2.0  # how long Sentry gets, after the answer has gone out
FRAMES = 20

# What failed in the request that runs now. None outside a request: evals and scripts report nothing.
_failed: ContextVar[dict | None] = ContextVar("failed", default=None)


def note(error: BaseException | None = None, kind: str | None = None) -> None:
    """Something failed in this request, also when the user still gets an answer. `kind` is a fixed text from the code."""
    failed = _failed.get()
    if failed is None or "type" in failed:
        return
    name = _class_of(error) if error is not None else None
    failed["type"] = f"{kind} ({name})" if kind and name else kind or name or "Error"
    failed["frames"] = _places(error) or [_place(sys._getframe(1))]


def new_feedback(feedback_id: str) -> None:
    """The email about it leaves after the answer. `feedback_id` is random and comes from the database."""
    if (failed := _failed.get()) is not None:
        failed["feedback"] = feedback_id


def _class_of(error: BaseException) -> str:
    cls = type(error)
    module = cls.__module__.split(".")[0]
    return cls.__name__ if module in ("builtins", "__main__") else f"{module}.{cls.__name__}"


def _place(frame, line: int | None = None) -> dict:
    return {"filename": Path(frame.f_code.co_filename).name, "lineno": line or frame.f_lineno, "in_app": True}


def _places(error: BaseException | None) -> list[dict]:
    """Where in our own files, the outermost first. No other file and no function's arguments."""
    walk = traceback.walk_tb(error.__traceback__) if error is not None else ()
    return [_place(frame, line) for frame, line in walk if Path(frame.f_code.co_filename).resolve().parent == HERE][-FRAMES:]


def _dsn() -> tuple[str, str] | None:
    """The address to send to and the public key, from SENTRY_DSN: https://<key>@<host>/<project>."""
    raw = os.environ.get("SENTRY_DSN", "").strip()
    if not raw:
        return None
    try:
        url = urlsplit(raw)
        project = url.path.strip("/")
        if url.scheme in ("http", "https") and url.username and url.hostname and re.fullmatch(r"\d+", project):
            host = url.hostname + (f":{url.port}" if url.port else "")
            return f"{url.scheme}://{host}/api/{project}/envelope/", url.username
    except ValueError:
        pass
    log.warning("SENTRY_DSN is not an address of Sentry, so nothing is reported")
    return None


def fault(failed: dict, route: str, request_id: str) -> dict:
    return {"transaction": route, "tags": {"request_id": request_id},
            "exception": {"values": [{"type": failed["type"], "stacktrace": {"frames": failed["frames"]}}]}}


def feedback(feedback_id: str) -> dict:
    # Its own fingerprint: Sentry emails about a new issue, and would put the second one under the first.
    return {"logentry": {"formatted": f"New feedback {feedback_id}"}, "fingerprint": ["feedback", feedback_id]}


def envelope(what: dict) -> bytes:
    """The bytes that leave: `fault` or `feedback`, and the fields here."""
    event_id = uuid.uuid4().hex
    event = {
        "event_id": event_id,
        "timestamp": time.time(),
        "platform": "python",
        "level": "error",  # also for feedback: Sentry's usual alert skips what is less
        **what,
        # Without this Sentry keeps the address that the event came from.
        "sdk": {"name": "treningsagent.backend", "version": "1", "settings": {"infer_ip": "never"}},
    }
    if release := os.environ.get("VERCEL_GIT_COMMIT_SHA"):
        event["release"] = release
    head = {"event_id": event_id, "sent_at": datetime.now(timezone.utc).isoformat()}
    return "\n".join(json.dumps(part) for part in (head, {"type": "event"}, event)).encode() + b"\n"


async def _send(to: tuple[str, str], body: bytes) -> None:
    import httpx  # only when something failed: the start must stay short

    address, key = to
    headers = {"content-type": "application/x-sentry-envelope", "user-agent": "treningsagent",
               "x-sentry-auth": f"Sentry sentry_version=7, sentry_client=treningsagent/1, sentry_key={key}"}
    try:
        async with asyncio.timeout(SEND_S), httpx.AsyncClient() as http:
            answer = await http.post(address, content=body, headers=headers)
        if answer.status_code >= 400:
            log.warning("Sentry refused an event: %s", answer.status_code)
    except Exception as e:  # the app never fails because of this
        log.warning("an event did not reach Sentry: %s", type(e).__name__)


class Alerts:
    """Stands inside the CORS middleware, so the browser can read the answer to a crash too. Without that the app takes a crash
    for a lost connection."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        failed: dict = {}
        token = _failed.set(failed)
        request_id = uuid.uuid4().hex
        started = False

        async def sending(message) -> None:
            nonlocal started
            started = True
            await send(message)

        try:
            await self.app(scope, receive, sending)
        except Exception as e:
            note(e)
            if not (os.environ.get("VERCEL") or os.environ.get("SENTRY_DSN")):  # on your own PC the whole story, with the error's text
                log.error("a request crashed", exc_info=e)
            if not started:
                body = json.dumps({"detail": "Something went wrong on our side. Try again."}).encode()
                await send({"type": "http.response.start", "status": 500, "headers": [(b"content-type", b"application/json")]})
                await send({"type": "http.response.body", "body": body})
        finally:
            _failed.reset(token)
        if "feedback" in failed and (to := _dsn()):
            await _send(to, envelope(feedback(failed["feedback"])))
        if "type" not in failed:
            return
        route = f"{scope['method']} {getattr(scope.get('route'), 'path', None) or 'unknown'}"
        # The same id is in the event, so an email leads to its line in the log. No error text here either.
        log.error("request %s failed: %s in %s at %s", request_id, failed["type"], route,
                  " > ".join(f"{f['filename']}:{f['lineno']}" for f in failed["frames"]))
        if to := _dsn():
            await _send(to, envelope(fault(failed, route, request_id)))
