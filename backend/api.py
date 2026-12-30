"""HTTP API for the training agent. Run: uv run uvicorn api:app --reload

In production it runs as a Vercel Python function (entrypoint set in
pyproject.toml, limits in vercel.json); see docs/deploy.md.
"""

import json
import logging
import time
import uuid
from datetime import date, timedelta
from typing import TYPE_CHECKING, Literal
from collections.abc import Iterator
from contextlib import contextmanager
from functools import cache

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

import alerts
import auth
import chat
import clock
import coach_notes
import conversations
import db
import env
import exercises
import feedback
import forms
import gyms
import limits
import pauses
import plan_import
import plans
import rule_proposals
import tools
import training_profile
from conversations import logged_sessions, profile_updates, tool_results  # noqa: F401 (also api.tool_results)

# Slow to import (most of the start time), and only the coach needs it: every other
# screen would wait for it after a quiet period. get_client loads it.
if TYPE_CHECKING:
    import anthropic

env.load()  # ANTHROPIC_API_KEY, DATABASE_URL, SUPABASE_URL and the limits (limits.py) from the root .env

app = FastAPI(title="treningsagent")
log = logging.getLogger(__name__)


@app.exception_handler(limits.LimitHit)
def limit_hit(_request: Request, e: limits.LimitHit) -> JSONResponse:
    """A usage limit (#129, #130): its JSON as is, e.g. 429 {"limit": "hourly",
    "retry_after_minutes": 12}. The app keeps the words in frontend/lib/limits.ts."""
    return JSONResponse(status_code=e.status, content=e.body)


@app.exception_handler(HTTPException)
async def http_error(request: Request, e: HTTPException) -> JSONResponse:
    """The answer as FastAPI gives it. From 500 it is our own failure, so it is reported too (alerts.py)."""
    if e.status_code >= 500:
        alerts.note(e.__cause__ or e.__context__ or e, f"HTTP {e.status_code}")
    return await http_exception_handler(request, e)


app.add_middleware(alerts.Alerts)  # before CORS, which then stands around it

# Only these origins may call the API from a browser: the frontend's URL(s)
# from ALLOWED_ORIGINS, or the Next.js dev server when it is unset.
app.add_middleware(
    CORSMiddleware,
    allow_origins=env.allowed_origins(),
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["content-type", "authorization"],
)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1)
    # The chat to go on with, as an earlier /chat or GET /conversations gave it.
    # Left out, a new chat starts and the server picks its id.
    conversation_id: uuid.UUID | None = None
    # The client's copy of the chat: the `history` it got last, unchanged, plus
    # any notes it couldn't store. The server's log wins (conversations.missing);
    # this is what the turn runs on when the log can't be read, and it holds the
    # messages the log lacks: a chat from before chats were stored, or turns
    # that couldn't be saved. A client that sends only this keeps working.
    history: list[dict] | None = None
    # The `stored` of the last response, sent back: the server had this chat.
    # If it doesn't now, the chat was deleted and `history` must not bring it back.
    stored: bool = False
    # A new id for each message the user sends, the same one when the app sends
    # that message again: an answer already stored is returned, not asked for twice.
    message_id: uuid.UUID | None = None
    # The user's "Save chat sessions without asking" setting. Off (the default):
    # the agent drafts sessions for the user to save (N4); on: it stores them.
    auto_save: bool = False

    @field_validator("history")
    @classmethod
    def messages_only(cls, history: list[dict] | None) -> list[dict] | None:
        for m in history or []:
            if m.get("role") not in ("user", "assistant") or not isinstance(m.get("content"), (str, list)):
                raise ValueError("every message needs a role and a content")
        conversations.check_history(history or [])
        return history


class ChatResponse(BaseModel):
    reply: str
    # The whole chat as Claude reads it, after this turn. Keep it and send it back.
    history: list[dict]
    conversation_id: uuid.UUID
    # False: the answer is here, but the chat could not be stored. The client
    # says so, and sends `history` with its next message, which stores it then.
    saved: bool
    # The server has this chat; the client sends it back as `stored`.
    stored: bool
    # The log held something the client didn't send, or stored something the
    # client had alone: fetch GET /conversations/{id} to draw the chat again.
    reload: bool = False
    # This reply's place in the log, which a tap on its cards names. None when not saved.
    seq: int | None = None
    # When the user last wrote in this chat, on the server's clock.
    updated_at: str | None = None
    # Sessions stored by log_session during this turn, as the tool returned them,
    # so a client can show what was logged without parsing `history`.
    logged_sessions: list[dict] = []
    # Sessions draft_session prepared this turn, for the user to save or review.
    # Not stored: they have no id.
    drafts: list[dict] = []
    # Plans propose_program made this turn (#119). Never stored, even with
    # auto_save (Q5): the app shows a card, and Accept POSTs `accept` to /plans.
    proposals: list[dict] = []
    # Changes to the current plan propose_plan_change made this turn (#131):
    # never stored; Accept POSTs `accept` to /plans/{id}/changes.
    change_proposals: list[dict] = []
    # Profile changes propose_profile_update made this turn (#137): never stored
    # until the user's Save sends `changes` to PATCH /profile.
    profile_updates: list[dict] = []
    # Rule sources propose_rule_source put in the user's inbox this turn: stored
    # as pending, used only after Approve (POST /rule-proposals/{id}/approve).
    rule_proposals: list[dict] = []
    # Notes propose_note made this turn (coach_notes.py): never stored until the
    # user's Save sends `note`, with source "coach", to POST /notes.
    note_proposals: list[dict] = []
    # The research claims the reply cites as [[claim id]] markers (#170):
    # claim_id, cite ("Bosquet 2007"), paper_key and evidence, once each in
    # the order they first appear. The backend writes the markers from the
    # API's citations; citations of sources no tool returned this turn are
    # already dropped from `reply`.
    citations: list[dict] = []


@cache
def get_client() -> "anthropic.Anthropic":
    import anthropic

    chat.quiet_libraries()
    return anthropic.Anthropic()  # one client (and connection pool) for the process


def get_store(request: Request, user: dict = Depends(auth.get_user)) -> Iterator[db.PostgresStore]:
    """A store for the signed-in user: RLS limits every query to their rows.
    Closed beta (#130): only invited emails get one, so an unlisted user can't
    use any endpoint (403 {"limit": "closed_beta"}). A GET reads everything in one
    transaction, which saves most of its trips to the database. Its route takes the
    store with scope="function": FastAPI else ends it after the answer has gone out,
    and the pooler's connection would wait for that."""
    conn = db.connect()
    try:
        store = db.PostgresStore(conn, user["id"])
        store.email = user.get("email")
        limits.check_invite(store, user.get("email"))
        if request.method == "GET":
            with store.one_transaction():
                yield store
        else:
            yield store
    finally:
        conn.close()


async def came_in() -> float:
    """When the request came in, for the turn's time limit (chat.ROUNDS_UNTIL_S)."""
    return time.perf_counter()


@app.post("/chat")
def post_chat(
    req: ChatRequest,
    # First: FastAPI fills these in order, and signing in and opening the
    # database take time that Vercel's limit counts too.
    started: float = Depends(came_in),
    client=Depends(get_client),
    store: db.PostgresStore = Depends(get_store),
) -> ChatResponse:
    """One message. The server's log is what Claude reads and what the turn is
    added to; when that fails the chat goes on with the client's history
    (conversations.py)."""
    with _only_run(store, req.message_id, started):
        return _answer(req, started, client, store)


ANSWER_POLL_S = 2  # how often a second run of a message looks if the first is done
RUN_FROM_S = 120  # a run that would start later than this has too little time left for its tools


@contextmanager
def _only_run(store, message_id: uuid.UUID | None, started: float) -> Iterator[None]:
    """One run at a time for a message. The app offers "Send again" 60 s after a
    reload, when the first run may still be going: both would save the session.
    So the second one waits, and then finds the first one's answer in the log.
    When its own time is up first, there is no answer yet (_no_answer_yet).

    The first run claims the message with a row that ends when Vercel would have
    killed that run (store.claim_message), so a crash never blocks it for longer,
    and nothing holds a database connection while Claude answers. When the
    database gives no claim, the chat goes on without: then two runs can both
    save, and the user sees both sessions and can remove one."""
    if message_id is None:  # an app from before the id
        yield
        return
    message, run = str(message_id), str(uuid.uuid4())
    claimed = waiting = warned = False
    while not claimed:
        try:
            claimed = store.claim_message(message, run, started + chat.KILLED_AT_S - time.perf_counter())
            waiting = waiting or not claimed
        except psycopg.Error as e:  # the class only: the message can hold a host or an id
            if not warned:
                log.warning("no claim on a chat message: %s", type(e).__name__)
                warned = True
            if not waiting:
                break  # otherwise the other run was still going: ask again
        if not claimed:
            if time.perf_counter() + ANSWER_POLL_S >= started + chat.ANSWER_UNTIL_S:
                raise _no_answer_yet()
            time.sleep(ANSWER_POLL_S)
    try:
        yield
    finally:
        if claimed:
            try:
                store.release_message(message, run)
            except psycopg.Error as e:  # it ends by itself
                log.warning("a claim was not released: %s", type(e).__name__)


def _no_answer_yet() -> HTTPException:
    """The app looks for a stored answer after a status from 500, and offers to
    send the message again with the same id."""
    return HTTPException(503, "The coach has no answer to this message yet. Send it again.")


def _answer(req: ChatRequest, started: float, client: "anthropic.Anthropic", store) -> ChatResponse:
    import anthropic

    turn_of_chat = _open_chat(store, req)
    if (known := conversations.answered(turn_of_chat, req.message_id)) is not None:
        return _stored_answer(store, turn_of_chat, known)
    if time.perf_counter() - started > RUN_FROM_S:  # it waited for a run that died
        raise _no_answer_yet()
    # Global budget, then the user's own limits, before Claude is called (limits.py).
    limits.check_chat(store)
    messages = [*turn_of_chat.messages, {"role": "user", "content": req.message}]
    turn_start = len(messages) - 1
    try:
        turn = chat.run_turn_full(client, store, messages, turn_of_chat.id, auto_save=req.auto_save,
                                  started=started)
    except anthropic.APIError as e:
        raise HTTPException(502, f"Claude API error: {e.message}") from e
    new = messages[turn_start:]
    shown = {"reply": turn.reply, "citations": turn.citations, **conversations.cards(new)}
    if not new:  # refused, and nothing was saved: the turn is not part of the chat
        saved = conversations.Saved(turn_of_chat.readable and not turn_of_chat.pending,
                                    updated_at=conversations.updated_at(turn_of_chat.events))
        return _chat_response(turn_of_chat, saved, messages, shown)
    events = conversations.turn_events(new, shown, req.message_id)
    for _ in range(conversations.APPEND_TRIES):
        try:
            saved = conversations.save_turn(store, turn_of_chat, events)
            return _chat_response(turn_of_chat, saved, messages, shown)
        except conversations.Conflict:
            turn_of_chat = _open_chat(store, req)
            # The same message ran twice after all (_only_run had no claim), and the
            # other answer was first: it counts. What this run saved stays: the user
            # can remove a session that is there twice, but not get back a lost one.
            if (known := conversations.answered(turn_of_chat, req.message_id)) is not None:
                return _stored_answer(store, turn_of_chat, known)
            # Another device wrote in the chat. A turn that saved something goes
            # after that: a resend would save it twice.
            if not chat.saved(new):
                break
    raise HTTPException(409, "This chat changed on another device while the coach answered. "
                             "Load it again and resend your message.")


def _open_chat(store, req: ChatRequest) -> conversations.Chat:
    try:
        return conversations.open_chat(store, req.conversation_id, req.history, req.stored, req.message_id)
    except conversations.Gone:
        raise HTTPException(404, "Chat not found.") from None
    except conversations.HistoryNeeded:
        raise HTTPException(503, "The chat can't be loaded right now. Send it with its history.") from None


def _stored_answer(store, found: conversations.Chat, answer: dict) -> ChatResponse:
    """The answer to a message the client sends again. No call to Claude."""
    try:
        saved = conversations.save_turn(store, found, [])  # what else the client has unsaved
    except conversations.Conflict:
        saved = conversations.Saved(False)
    saved.seq, saved.updated_at = answer["seq"], conversations.updated_at(found.events)
    found.reload = True
    return _chat_response(found, saved, found.messages, {k: v for k, v in answer["ui"].items() if k != "kind"})


def _chat_response(found: conversations.Chat, saved: conversations.Saved, messages: list[dict],
                   shown: dict) -> ChatResponse:
    # The log can hold more than this turn started with: a card tapped meanwhile.
    history = found.messages if saved.ok else messages
    return ChatResponse(history=history, conversation_id=found.id, saved=saved.ok, stored=found.known,
                        reload=found.reload, seq=saved.seq, updated_at=saved.updated_at, **shown)


# --- Stored chats (#220) -------------------------------------------------------------

class CardRef(BaseModel, extra="forbid"):
    """A card in a reply: the list it is in, the reply's seq, and its place in the list."""
    type: Literal[conversations.CARD_TYPES]
    seq: int = Field(ge=0)
    index: int = Field(ge=0)


class CardEvent(BaseModel, extra="forbid"):
    """What the user did with a card. Only a note in the user's own name: a
    client can't write the coach's messages or a tool's results."""
    # Read by the coach, like "[User saved the draft as: ...]".
    note: str = Field(min_length=1, max_length=4000, pattern=r"^\[User (?s:.+)\]$")
    # Left out for a card from another chat, which the coach should know about here.
    card: CardRef | None = None
    status: str | None = None
    # What the card shows now, e.g. the saved session.
    data: dict | None = None

    @model_validator(mode="after")
    def fits(self) -> "CardEvent":
        if self.card is None and (self.status is not None or self.data is not None):
            raise ValueError("status and data belong to a card")
        if self.card is not None and self.status not in conversations.CARD_STATUSES[self.card.type]:
            raise ValueError(f"not a status of {self.card.type}")
        if self.data is not None and len(json.dumps(self.data)) > 20000:
            raise ValueError("data is too large")
        return self


@contextmanager
def _stored_chats():
    """The errors of the /conversations routes. Nothing here is paid for, so
    unlike /chat they fail when the chats can't be read or saved."""
    try:
        yield
    except conversations.Gone:
        raise HTTPException(404, "Chat not found.") from None
    except conversations.Conflict:
        raise HTTPException(409, "This chat changed on another device. Load it again.") from None
    except psycopg.Error as e:
        log.warning("stored chats failed: %s", type(e).__name__)
        raise HTTPException(503, "Saved chats aren't available right now.") from None


def _view(store, conversation_id: str) -> dict:
    events = store.load_conversation(conversation_id)
    if events is None:
        raise conversations.Gone
    return conversations.view(conversation_id, events)


@app.get("/conversations")
def get_conversations(store: db.PostgresStore = Depends(get_store, scope="function")) -> list[dict]:
    """The user's past chats, the one written in last first: id, title and time."""
    with _stored_chats():
        return conversations.listed(store)


@app.get("/conversations/latest")
def get_latest_conversation(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict | None:
    """The chat the user wrote in last, on any device, or null."""
    with _stored_chats():
        latest = store.latest_conversation_id()
        try:
            return _view(store, latest) if latest else None
        except conversations.Gone:  # deleted between the two reads
            return None


@app.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: uuid.UUID,
                     store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    with _stored_chats():
        return _view(store, str(conversation_id))


@app.post("/conversations/{conversation_id}/events", status_code=201)
def post_conversation_event(conversation_id: uuid.UUID, body: CardEvent,
                            store: db.PostgresStore = Depends(get_store)) -> dict:
    """A tap on a card: the note for the coach, and the card's new state."""
    with _stored_chats():
        try:
            return {"seq": conversations.add_note(store, str(conversation_id), body.note,
                                                  body.card and body.card.model_dump(), body.status, body.data)}
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        except conversations.TooManyNotes:
            raise HTTPException(429, "This chat can't store more card changes.") from None


@app.delete("/conversations/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: uuid.UUID, store: db.PostgresStore = Depends(get_store)) -> None:
    with _stored_chats():
        if not store.delete_conversation(str(conversation_id)):
            raise conversations.Gone


@app.delete("/conversations", status_code=204)
def delete_conversations(store: db.PostgresStore = Depends(get_store)) -> None:
    """Every chat the user has. Logged sessions, plans and goals stay."""
    with _stored_chats():
        store.delete_conversations()


# Read-only views for the frontend. Each reuses the agent's own tool function,
# so the app and the agent always show the same numbers, and runs through the
# same store, so Row Level Security limits it to the user's own rows.

@app.get("/health")
def get_health() -> dict:
    """Liveness check that touches neither the database nor Claude."""
    return {"status": "ok"}


@app.get("/sessions")
def get_sessions(days: int = Query(56, ge=1, le=366),
                 store: db.PostgresStore = Depends(get_store, scope="function")) -> list[dict]:
    """Sessions from the last `days` days, oldest first, as get_history returns them."""
    return tools.get_history(store, days)


# Writes from the Log form. The models only check JSON types; the rules live in
# tools.validate_session, shared with the agent's log_session.

class ClimbIn(BaseModel, extra="forbid"):
    # A colour of the climb's gym (gym_id, else the last gym used), or with
    # grade_system "v" or "font" a V or Font grade (#98).
    grade: str
    style: str
    sent: bool
    attempts: int | None = None
    notes: str | None = None
    grade_system: Literal["gym", "v", "font"] | None = None
    gym_id: int | None = None


class SessionChanges(BaseModel, extra="forbid"):
    sport: str | None = None
    date: str | None = None
    duration_min: int | None = None
    effort: int | None = None
    notes: str | None = None
    distance_km: float | None = None
    elevation_m: int | None = None
    # Context tags (N6); [] clears them. Checked against tools.TAGS.
    tags: list[str] | None = None
    climbs: list[ClimbIn] | None = None
    # A session template (#100) and its fields by key; template_id null on an
    # edit goes back to the built-in form. Checked by forms.validate_values.
    template_id: int | None = None
    values: dict | None = None


class SessionIn(SessionChanges):
    sport: str
    date: str
    duration_min: int
    effort: int
    # "Log this" on a planned session (#132): saving links the two (#117).
    planned_id: int | None = None


def _fields(body: SessionChanges) -> dict:
    """The fields the client sent. A null `notes` clears it; other nulls are
    treated as not sent, so a running field can't be set on a climb by null."""
    fields = body.model_dump(exclude_unset=True, exclude={"climbs", "planned_id"})
    fields = {k: v for k, v in fields.items() if v is not None or k in ("notes", "template_id")}
    if body.climbs is not None:
        fields["climbs"] = [c.model_dump(exclude_none=True) for c in body.climbs]
    return fields


@app.post("/sessions", status_code=201)
def post_session(body: SessionIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Log a session from the form, with log_session's validation, and link it
    to a planned session (#117): the one it was logged from (`planned_id`), or
    a single same-day match automatically. `plan_link` says which, for the
    app's Undo, or lists the candidates for it to ask about."""
    try:
        if body.planned_id is not None:  # checked before anything is stored
            plans.check_linkable(store, body.planned_id, body.sport)
        session = tools.log_session(store, **_fields(body))
    except LookupError:
        raise HTTPException(404, "Planned session not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    return {**session, "plan_link": plans.link_after_logging(store, session, body.planned_id)}


@app.patch("/sessions/{session_id}")
def patch_session(session_id: int, body: SessionChanges,
                  store: db.PostgresStore = Depends(get_store)) -> dict:
    """Change some fields of a session; `climbs` replaces all its climbs."""
    try:
        return tools.update_session(store, session_id, _fields(body))
    except LookupError:
        raise HTTPException(404, "Session not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.delete("/sessions/{session_id}", status_code=204)
def delete_session(session_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    try:
        tools.delete_session(store, session_id)
    except LookupError:
        raise HTTPException(404, "Session not found.") from None


# --- Gyms (#98) --------------------------------------------------------------------

class GymColourIn(BaseModel, extra="forbid"):
    id: int | None = None
    name: str
    # A palette name ("blue") or its hex value.
    colour: str
    # [lowest, highest] in the gym's range_system, e.g. ["V1", "V3"]; null = unknown.
    range: list[str] | None = None
    range_text: str | None = None  # as GET returns it; ignored
    archived: bool = False


class GymIn(BaseModel, extra="forbid"):
    name: str
    range_system: Literal["v", "font"] = "v"
    colours: list[GymColourIn]


class GymChange(BaseModel, extra="forbid"):
    name: str | None = None
    range_system: Literal["v", "font"] | None = None
    archived: bool | None = None
    # The whole new list, easiest first; colours left out are deleted (only if unused).
    colours: list[GymColourIn] | None = None


@app.get("/gyms")
def get_gyms(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The user's gyms with their colours, and the gym used last."""
    return gyms.list_gyms(store)


@app.post("/gyms", status_code=201)
def post_gym(body: GymIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    try:
        return gyms.create_gym(store, body.name, body.range_system,
                               [c.model_dump(exclude_none=True) for c in body.colours])
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.patch("/gyms/{gym_id}")
def patch_gym(gym_id: int, body: GymChange, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Rename, archive or restore a gym, or replace its colours."""
    changes = body.model_dump(include=body.model_fields_set, exclude_none=True)
    if body.colours is not None:
        changes["colours"] = [c.model_dump(exclude_none=True) for c in body.colours]
    if not changes:
        raise HTTPException(422, "Nothing to change.")
    try:
        return gyms.update_gym(store, gym_id, changes)
    except LookupError:
        raise HTTPException(404, "Gym not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.delete("/gyms/{gym_id}", status_code=204)
def delete_gym(gym_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    """Delete a gym nothing uses; a used gym can only be archived (409)."""
    try:
        gyms.delete_gym(store, gym_id)
    except LookupError:
        raise HTTPException(404, "Gym not found.") from None
    except ValueError as e:
        raise HTTPException(409, str(e)) from None


# --- Exercise library ----------------------------------------------------------------

class ExerciseIn(BaseModel, extra="forbid"):
    name: str
    # The log forms to link it to; a form without an Exercises field gets one.
    template_ids: list[int] = []


class ExerciseChange(BaseModel, extra="forbid"):
    name: str | None = None
    archived: bool | None = None
    template_ids: list[int] | None = None


@app.get("/exercises")
def get_exercises(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The user's exercises, live ones first, each with the log forms it is in."""
    return {"exercises": exercises.list_library(store)}


@app.post("/exercises", status_code=201)
def post_exercise(body: ExerciseIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    try:
        return exercises.create(store, body.name, body.template_ids)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.patch("/exercises/{exercise_id}")
def patch_exercise(exercise_id: int, body: ExerciseChange,
                   store: db.PostgresStore = Depends(get_store)) -> dict:
    """Rename, archive or restore an exercise, or set the log forms it is in."""
    changes = body.model_dump(include=body.model_fields_set, exclude_none=True)
    if not changes:
        raise HTTPException(422, "Nothing to change.")
    try:
        return exercises.update(store, exercise_id, changes)
    except LookupError:
        raise HTTPException(404, "Exercise not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


# --- Session templates (#100) -------------------------------------------------------

class TemplateIn(BaseModel, extra="forbid"):
    name: str
    sport: Literal["running", "climbing", "strength", "other"]
    # The field schema (docs/custom-log-forms.md 3.2); forms.validate_template checks it.
    fields: list[dict] = []
    core_fields: list[str] = []


class TemplateChange(BaseModel, extra="forbid"):
    name: str | None = None
    sport: Literal["running", "climbing", "strength", "other"] | None = None
    fields: list[dict] | None = None
    core_fields: list[str] | None = None
    position: int | None = None
    archived: bool | None = None


class StartersIn(BaseModel, extra="forbid"):
    names: list[str] = Field(min_length=1)


@app.get("/templates")
def get_templates(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The user's templates, live ones first, and the starters they can add."""
    return {"templates": tools.list_templates(store),
            "starters": [{"name": n, "sport": s["sport"]} for n, s in forms.STARTERS.items()]}


@app.post("/templates", status_code=201)
def post_template(body: TemplateIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    try:
        return tools.create_template(store, body.name, body.sport, body.fields, body.core_fields)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.post("/templates/starters", status_code=201)
def post_starters(body: StartersIn, store: db.PostgresStore = Depends(get_store)) -> list[dict]:
    """Add starter templates (Fingerboard, Strength, Intervals, Mobility) on first use."""
    try:
        return tools.add_starters(store, body.names)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.patch("/templates/{template_id}")
def patch_template(template_id: int, body: TemplateChange,
                   store: db.PostgresStore = Depends(get_store)) -> dict:
    changes = body.model_dump(include=body.model_fields_set, exclude_none=True)
    if not changes:
        raise HTTPException(422, "Nothing to change.")
    try:
        return tools.update_template(store, template_id, changes)
    except LookupError:
        raise HTTPException(404, "Template not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.delete("/templates/{template_id}", status_code=204)
def delete_template(template_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    """Delete a template no session uses; a used one can only be archived (409)."""
    try:
        tools.delete_template(store, template_id)
    except LookupError:
        raise HTTPException(404, "Template not found.") from None
    except ValueError as e:
        raise HTTPException(409, str(e)) from None


@app.get("/training-load")
def get_training_load(weeks: int = Query(8, ge=1, le=12),
                      sport: Literal["running", "climbing", "strength", "other"] | None = None,
                      by_sport: bool = False,
                      store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """get_training_load: weekly and daily load by sport and the acute:chronic
    ratio; with `sport` (the Dashboard filter, #46), that sport's only. With
    `by_sport`, the all-sports result also carries each sport's own under
    "by_sport", so the Dashboard switches filters without another request."""
    result = tools.get_training_load(store, weeks, sport=sport)
    if by_sport and sport is None:
        result["by_sport"] = {s: tools.get_training_load(store, weeks, sport=s) for s in tools.SPORTS}
    return result


@app.get("/progression")
def get_progression(weeks: int = Query(8, ge=1, le=26),
                    store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """calculate_progression: weekly running and climbing numbers with trends."""
    return tools.calculate_progression(store, weeks)


# --- Pauses (N5) -------------------------------------------------------------------

class PauseStart(BaseModel):
    reason: Literal["injury", "illness", "travel", "other"]
    body_part: str | None = None
    pain: int | None = None
    note: str | None = None
    planned_end: str | None = None


class PauseEnd(BaseModel):
    # "continue": keep the history as the baseline; "fresh": leave the old
    # baseline out of trends for four weeks.
    resume_choice: Literal["continue", "fresh"]


@app.get("/pause")
def get_pause(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The pause that is on, if any, and the last one that ended in the past
    four weeks (the Dashboard explains a fresh start with it)."""
    recent_since = (clock.today() - timedelta(days=pauses.FRESH_DAYS)).isoformat()
    rows = store.pauses_since(recent_since)
    ended = [p for p in rows if p.get("ended_on")]
    return {"active": next((p for p in rows if not p.get("ended_on")), None),
            "recent": ended[-1] if ended else None}


@app.post("/pause", status_code=201)
def post_pause(body: PauseStart, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Start a pause today. 409 if one is already on."""
    try:
        row = pauses.validate_pause(**body.model_dump())
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    try:
        return store.start_pause(row)
    except ValueError as e:
        raise HTTPException(409, str(e)) from None


@app.patch("/pause")
def patch_pause(body: PauseStart, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Edit the pause that is on (#82): reason, injury details, note and planned
    end. The start date stays. 404 if no pause is on."""
    active = store.active_pause()
    if active is None:
        raise HTTPException(404, "No pause is on.")
    try:
        changes = pauses.validate_edit(active, **body.model_dump())
        updated = store.update_pause(changes)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    except RuntimeError as e:  # the migration isn't applied yet
        raise HTTPException(503, str(e)) from None
    if updated is None:  # ended between the read and the update
        raise HTTPException(404, "No pause is on.")
    return updated


@app.post("/pause/end")
def post_pause_end(body: PauseEnd, store: db.PostgresStore = Depends(get_store)) -> dict:
    """End the pause that is on, today. 404 if there is none."""
    ended = store.end_pause(clock.today().isoformat(), body.resume_choice)
    if ended is None:
        raise HTTPException(404, "No pause is on.")
    return ended


# --- Goals (N2) --------------------------------------------------------------------

class GoalIn(BaseModel):
    kind: Literal["climb_grade", "run_pace"]
    grade: str | None = None
    # A gym colour (gym_id, else the last gym used) or a V or Font grade (#98).
    grade_system: Literal["gym", "v", "font"] | None = None
    gym_id: int | None = None
    climb_mode: Literal["send", "flash"] | None = None
    band: str | None = None
    target_pace: float | None = None
    target_date: str | None = None


class GoalChange(BaseModel):
    # Send target_date: null to remove the date ("keep it, without a date").
    target_date: str | None = None
    # A goal can be paused, resumed or let go; "achieved" is set by progress only.
    status: Literal["active", "paused", "dropped"] | None = None


@app.get("/profile")
def get_profile(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The training profile (#137), every field present; onboarding null until
    the first-login step was shown."""
    return training_profile.read(store)


@app.patch("/profile")
def patch_profile(body: dict, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Change the given fields of the profile (the You tab, the first-login step,
    or a coach's change the user saved). Creates the profile on first save."""
    try:
        changes = training_profile.validate_changes(body)
        if not changes:
            raise ValueError("nothing to change")
        return {**training_profile.EMPTY, **store.save_profile(changes)}
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    except RuntimeError as e:  # a field whose migration has not run
        raise HTTPException(503, str(e)) from None


# --- What the coach remembers (docs/coach-memory.md) -----------------------------------
# A note is stored only by the user's tap: Save on the coach's card, or the page.

class NoteIn(BaseModel, extra="forbid"):
    text: str
    sport: Literal[forms.SPORTS] | None = None
    kind: Literal[coach_notes.KINDS]
    # Left out: today.
    observed_on: str | None = None
    claim_id: str | None = None
    # "coach": saved from a card in the chat.
    source: Literal[coach_notes.SOURCES] = "user"


class NoteChange(BaseModel, extra="forbid"):
    text: str | None = None
    # Null: about no sport in particular.
    sport: Literal[forms.SPORTS] | None = None
    kind: Literal[coach_notes.KINDS] | None = None


def _notes_call(fn, *args):
    try:
        return fn(*args)
    except LookupError:
        raise HTTPException(404, "Note not found.") from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    except RuntimeError as e:  # the migration has not run, or the database failed
        raise HTTPException(503, str(e)) from None


@app.get("/notes")
def get_notes(store: db.PostgresStore = Depends(get_store, scope="function")) -> list[dict]:
    """Every note, the last confirmed first. `old`: ask if it still holds."""
    return coach_notes.list_notes(store)


@app.post("/notes", status_code=201)
def post_note(body: NoteIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    return _notes_call(coach_notes.create, store, body.model_dump())


@app.patch("/notes/{note_id}")
def patch_note(note_id: int, body: NoteChange, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Change the text, sport or kind. A new text confirms the note too."""
    return _notes_call(coach_notes.change, store, note_id, body.model_dump(exclude_unset=True))


@app.post("/notes/{note_id}/confirm")
def post_confirm_note(note_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """The note still holds, as of today."""
    return _notes_call(coach_notes.confirm, store, note_id)


@app.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    """The note is gone from the coach's context and from "Why this session?" at once."""
    _notes_call(coach_notes.delete, store, note_id)


class FeedbackIn(BaseModel, extra="forbid"):
    kind: Literal[feedback.KINDS]
    text: str


@app.post("/feedback", status_code=201)
def post_feedback(body: FeedbackIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    """What the user writes to the maintainer. Nothing in the app reads it back."""
    try:
        return feedback.send(store, body.kind, body.text)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    except feedback.TooMany as e:
        raise HTTPException(429, str(e)) from None
    except RuntimeError as e:  # the migration has not run, or the database failed
        raise HTTPException(503, str(e)) from None


@app.get("/goals")
def get_goals(store: db.PostgresStore = Depends(get_store, scope="function")) -> list[dict]:
    """Every goal with its progress, from the user's own sessions."""
    return tools.list_goals(store)


@app.post("/goals", status_code=201)
def post_goal(body: GoalIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    try:
        return tools.set_goal(store, **body.model_dump())
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@app.patch("/goals/{goal_id}")
def patch_goal(goal_id: int, body: GoalChange, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Move or remove the date, pause, resume or let go of a goal."""
    changes = body.model_dump(include=body.model_fields_set)
    if not changes:
        raise HTTPException(422, "Nothing to change.")
    if changes.get("target_date"):
        try:
            if date.fromisoformat(changes["target_date"]) < clock.today():
                raise HTTPException(422, "The date can't be in the past.")
        except ValueError:
            raise HTTPException(422, "target_date must be YYYY-MM-DD.") from None
    if changes.get("status") is None:
        changes.pop("status", None)
    try:
        goal = store.update_goal(goal_id, changes)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    if goal is None:
        raise HTTPException(404, "Goal not found.")
    return goal


@app.delete("/goals/{goal_id}", status_code=204)
def delete_goal(goal_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    if not store.delete_goal(goal_id):
        raise HTTPException(404, "Goal not found.")


# --- Training plans (#116, docs/training-plans.md) -------------------------------------
# Plans are stored only from an accepted proposal or the user's own edits; the
# coach never writes here (#119 proposes through the approval flow). plans.py
# validates everything; these routes map its errors: ValueError 422,
# LookupError 404, RuntimeError (another plan is active) 409.

def _plans_call(fn, *args, missing: str = "Plan not found."):
    try:
        return fn(*args)
    except LookupError:
        raise HTTPException(404, missing) from None
    except RuntimeError as e:
        raise HTTPException(409, str(e)) from None
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


class PlannedIn(BaseModel):
    date: str
    sport: str
    title: str
    template_id: int | None = None
    target: dict = {}


class PlanContext(BaseModel):
    """What the coach knew when it proposed the plan, from the proposal's
    `accept`: the server checks the load rules again with it."""
    injury_or_pain: str | None = None
    recent_runs: list[dict] | None = None
    faster_than_default: bool | None = None
    checked_on: str | None = None
    injuries_seen: str | None = None
    # The day of the race in the user's own plan. Not stored: its week is no choice of faster running.
    race: str | None = None
    # The notes and claims the coach built the plan on: each session's `why`.
    note_ids: list[int] | None = None
    claim_ids: list[str] | None = None


class PlanIn(BaseModel):
    name: str
    start_date: str
    # 4-12, or 1-24 for the user's own plan. Left out: from the goal's date when it is 4-12 weeks away (Q4).
    weeks: int | None = None
    goal_id: int | None = None
    week_meta: list[dict] = []
    rationale: str | None = None
    source: Literal["coach", "user"] = "user"
    sessions: list[PlannedIn] = []
    context: PlanContext | None = None
    # The id of the current plan, when the card said that this one takes its place. It ends only if this one is saved.
    replaces: int | None = None


class PlanChange(BaseModel):
    name: str | None = None
    rationale: str | None = None
    week_meta: list[dict] | None = None
    status: Literal["active", "paused", "finished"] | None = None


class PlanChangeAccept(BaseModel):
    """An accepted change proposal (#131): its `version` and all its changes,
    or the ones the user ticked in Review, as propose_plan_change returned them."""
    version: str
    changes: list[dict]
    context: dict = {}


class PlannedAdd(PlannedIn):
    # Left out: a one-off planned session with no plan (#38, Q3).
    plan_id: int | None = None


class PlannedChange(BaseModel):
    sport: str | None = None
    template_id: int | None = None
    title: str | None = None
    target: dict | None = None


class PlannedMove(BaseModel):
    date: str


class PlannedSkip(BaseModel):
    reason: str | None = None


# --- The research library (#171): the paper sheet and the sources behind plan rules ---

@app.get("/research/claims/{claim_id}")
def get_research_claim(claim_id: str = Path(pattern=r"^[a-z0-9-]+:[a-z0-9_-]+$", max_length=80),
                       store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """A claim and its paper for the paper sheet behind a citation chip."""
    row = store.research_paper(claim_id)
    if row is None:
        raise HTTPException(404, "no such claim in the library")
    return {**row, "cite": _cite(row), "link": _paper_link(row)}


def _cite(row: dict) -> str:
    """'Bosquet 2007', like the chips in chat: the first author without their
    initials (db.research_claims does the same in SQL), and the year."""
    first = (row.get("authors") or [""])[0].strip()
    name = first.rsplit(" ", 1)[0] if " " in first else first
    return f"{name or row['paper_key']} {row['year']}"


def _paper_link(row: dict) -> str:
    """PubMed when there is a PMID, the DOI next, else the paper's own URL."""
    if row.get("pmid"):
        return f"https://pubmed.ncbi.nlm.nih.gov/{row['pmid']}/"
    if row.get("doi"):
        return f"https://doi.org/{row['doi']}"
    return row["url"]


class PaperSuggestion(BaseModel):
    pmid: str = Field(pattern=r"^[0-9]{1,10}$")
    title: str = Field(min_length=1, max_length=400)


@app.post("/research/suggestions", status_code=201)
def post_research_suggestion(body: PaperSuggestion, store: db.PostgresStore = Depends(get_store)) -> dict:
    """"Suggest for the library" on a live paper's sheet (#173): it waits for
    review, and becomes a library paper only through a PR (section 9)."""
    store.suggest_paper(body.pmid, body.title.strip())
    return {"suggested": True}


@app.get("/research/rules")
def get_research_rules(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The plan rules with a source, their words and the library claims behind
    them, for "Why this session?" and plan warnings. Rules still marked
    "needs source" are left out: they have nothing to cite. A rule with a
    source the user approved has its value, that paper as its source
    ("pmid:N") and the paper itself in `live`."""
    return {"rules": plans.rules_with_sources(plans.rules_for(store))}


@app.get("/rule-proposals")
def get_rule_proposals(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """You -> Plan rules: proposals waiting, sources in use, and the last decisions."""
    return rule_proposals.list_for_user(store)


@app.post("/rule-proposals/{proposal_id}/{decision}")
def decide_rule_proposal(proposal_id: int, decision: Literal["approve", "reject", "stop"],
                         store: db.PostgresStore = Depends(get_store)) -> dict:
    """The user's decision: approve or reject a waiting proposal, or stop
    using an approved one (the rule goes back to its default). 404 for an
    unknown id, 409 when the proposal's status doesn't allow it."""
    try:
        return rule_proposals.decide(store, proposal_id, decision)
    except LookupError:
        raise HTTPException(404, "Rule proposal not found.") from None
    except ValueError as e:
        raise HTTPException(409, str(e)) from None


@app.get("/plans")
def get_plans(store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    """The current plan (active or paused) with its sessions and planned load
    per week, and every plan without sessions (newest first). `can_import`: this
    user may import a plan of their own. `undo`: what taking the import back does."""
    current = plans.current_plan(store)
    rows = store.plans()
    return {"current": plans.get_plan(store, current["id"]) if current else None,
            "plans": rows, "can_import": plan_import.is_open(store.email), "undo": plans.undo_of(rows)}


class PlanText(BaseModel):
    text: str


@app.post("/plans/read")
def read_plan(body: PlanText, started: float = Depends(came_in), client=Depends(get_client),
              store: db.PostgresStore = Depends(get_store)) -> dict:
    """The user's own plan, from the text they paste: its sessions beside their words. Nothing is stored but the token use.
    The shape stands at the top of plan_import.py."""
    if not plan_import.is_open(store.email):
        raise HTTPException(404, "Not Found")
    try:
        return plan_import.read(store, client, body.text, started)
    except plan_import.NoReading as e:
        raise HTTPException(e.status, str(e)) from e


@app.post("/plans", status_code=201)
def post_plan(body: PlanIn, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Store a plan the user accepted (Q5: never without their tap). A coach
    plan must pass the load rules again, checked from the user's own data: 422
    if not. The user's own plan is never refused for its load, only during an
    injury or illness break or when its card is too old. 409 while another plan
    is current, unless `replaces` names it: then that one ends and this one is
    saved, or neither."""
    data = body.model_dump(exclude_none=True)
    data["sessions"] = [s.model_dump(exclude_none=True) for s in body.sessions]
    return _plans_call(plans.create_plan, store, data)


@app.get("/plans/{plan_id}")
def get_plan(plan_id: int, store: db.PostgresStore = Depends(get_store, scope="function")) -> dict:
    return _plans_call(plans.get_plan, store, plan_id)


@app.patch("/plans/{plan_id}")
def patch_plan(plan_id: int, body: PlanChange, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Rename, change week kinds or the rationale, pause, resume or finish a plan."""
    return _plans_call(plans.update_plan, store, plan_id, body.model_dump(exclude_unset=True))


@app.post("/plans/{plan_id}/changes")
def post_plan_changes(plan_id: int, body: PlanChangeAccept,
                      store: db.PostgresStore = Depends(get_store)) -> dict:
    """Apply an accepted change proposal in one transaction (Q5: never without
    the user's tap). 409 if the plan changed since the proposal; 422 if the
    changes picked break the guardrails. Returns the plan and what changed."""
    return _plans_call(plans.apply_plan_change, store, plan_id, body.version, body.changes, body.context)


@app.post("/plans/{plan_id}/leave")
def post_leave_plan(plan_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Leave a plan. Nothing is deleted; its sessions stay as a record (P23)."""
    return _plans_call(plans.leave_plan, store, plan_id)


@app.post("/plans/{plan_id}/restore")
def post_restore_plan(plan_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Get an ended plan back, such as the one a new plan replaced: it is active
    again with its sessions and links, and the current plan is left. Both or
    neither. 422 when its last day has passed."""
    return _plans_call(plans.restore_plan, store, plan_id)


@app.post("/plans/{plan_id}/undo")
def post_undo_import(plan_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Take back a plan that the user imported in the last 7 days: the plan it
    replaced is as it was. 409 when that is not possible any more."""
    return {"current": _plans_call(plans.undo_import, store, plan_id)}


@app.get("/planned-sessions")
def get_planned_sessions(since: str = Query(alias="from"), until: str = Query(alias="to"),
                         store: db.PostgresStore = Depends(get_store, scope="function")) -> list[dict]:
    """Planned sessions between two dates, from the plan and one-offs alike."""
    return _plans_call(plans.list_planned, store, since, until)


@app.post("/planned-sessions", status_code=201)
def post_planned(body: PlannedAdd, store: db.PostgresStore = Depends(get_store)) -> dict:
    return _plans_call(plans.add_planned, store, body.model_dump(exclude_none=True))


@app.patch("/planned-sessions/{planned_id}")
def patch_planned(planned_id: int, body: PlannedChange, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Change a planned session's sport, template, title or target."""
    return _plans_call(plans.edit_planned, store, planned_id, body.model_dump(exclude_unset=True),
                       missing="Planned session not found.")


@app.post("/planned-sessions/{planned_id}/move")
def post_move_planned(planned_id: int, body: PlannedMove,
                      store: db.PostgresStore = Depends(get_store)) -> dict:
    return _plans_call(plans.move_planned, store, planned_id, body.date,
                       missing="Planned session not found.")


@app.post("/planned-sessions/{planned_id}/skip")
def post_skip_planned(planned_id: int, body: PlannedSkip,
                      store: db.PostgresStore = Depends(get_store)) -> dict:
    return _plans_call(plans.skip_planned, store, planned_id, body.reason,
                       missing="Planned session not found.")


@app.delete("/planned-sessions/{planned_id}/skip")
def delete_skip_planned(planned_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Undo a skip."""
    return _plans_call(lambda s, i: plans.skip_planned(s, i, skip=False), store, planned_id,
                       missing="Planned session not found.")


class PlannedLink(BaseModel):
    session_id: int


@app.post("/planned-sessions/{planned_id}/link")
def post_link_planned(planned_id: int, body: PlannedLink,
                      store: db.PostgresStore = Depends(get_store)) -> dict:
    """Count a logged session as this planned one: the answer to "Was this
    Thursday's Easy run?", or a link changed from the session sheet (#117)."""
    return _plans_call(plans.link_planned, store, planned_id, body.session_id,
                       missing="Planned session or session not found.")


@app.delete("/planned-sessions/{planned_id}/link")
def delete_link_planned(planned_id: int, store: db.PostgresStore = Depends(get_store)) -> dict:
    """Undo a link: the planned session is open again, the logged one stays."""
    return _plans_call(plans.unlink_planned, store, planned_id, missing="Planned session not found.")


@app.delete("/planned-sessions/{planned_id}", status_code=204)
def delete_planned(planned_id: int, store: db.PostgresStore = Depends(get_store)) -> None:
    _plans_call(plans.remove_planned, store, planned_id, missing="Planned session not found.")
