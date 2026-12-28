"""Stored chats (#220): one conversation is an append-only log of events.

An event is one message of the history Claude reads ({"role", "content"}) plus
`ui`, what the screen shows for it: {"kind": "user"} for the user's message,
{"kind": "agent", reply, citations, cards} on the last message of the coach's
turn, {"kind": "note", card, status, data} for a tap on a card, or None for the
messages in between (tool calls and results).

The log is the truth and the browser has a cache. Nothing in the log ever
changes: messages the server lacks go after what it has. When the log can't be
read or written, the chat goes on with the history the client sent, and the
client sends it again with its next message, which stores it then.
"""

import json
import logging
import re
import uuid
from dataclasses import dataclass, field

import alerts
import citations

log = logging.getLogger(__name__)


class Conflict(Exception):
    """Another request wrote at this place in the log first, or stored this message."""


class TooManyNotes(Exception):
    """The chat holds as many notes (taps on cards) as it may."""


class Gone(LookupError):
    """The conversation is not in the database (deleted, or another user's)."""


class HistoryNeeded(Exception):
    """The log can't be read, and the client sent no history to go on with."""


# --- What a turn shows ------------------------------------------------------------------

# The card lists in ChatResponse, and what the user can do with a card in each.
# A saved draft becomes a logged session on its own card, so it can go on changing.
_SESSION = {"edited", "removed", "linked"}
CARD_STATUSES = {
    "logged_sessions": _SESSION,
    "drafts": {"saved", "dismissed", *_SESSION},
    "proposals": {"accepted", "dismissed"},
    "change_proposals": {"accepted", "dismissed"},
    "profile_updates": {"saved", "dismissed"},
    "rule_proposals": {"approve", "reject", "stop"},
    "note_proposals": {"saved", "dismissed"},
}
CARD_TYPES = tuple(CARD_STATUSES)


def cards(turn: list[dict]) -> dict[str, list[dict]]:
    """Everything the app shows as a card for these messages, by list."""
    return {"logged_sessions": logged_sessions(turn),
            "drafts": tool_results(turn, "draft_session"),
            "proposals": tool_results(turn, "propose_program"),
            "change_proposals": tool_results(turn, "propose_plan_change"),
            "profile_updates": profile_updates(turn),
            "rule_proposals": tool_results(turn, "propose_rule_source"),
            "note_proposals": note_proposals(turn)}


def note_proposals(turn: list[dict]) -> list[dict]:
    """The notes propose_note proposed in these messages. The same note proposed
    twice is one card: saving both would store it twice."""
    unique: list[dict] = []
    for proposal in tool_results(turn, "propose_note"):
        if all(proposal["note"]["text"] != seen["note"]["text"] for seen in unique):
            unique.append(proposal)
    return unique


def profile_updates(turn: list[dict]) -> list[dict]:
    """The profile changes propose_profile_update proposed in these messages,
    once each: a second call with the same changes (e.g. made again next to a
    retried propose_program) would show the user two identical Save cards."""
    unique: list[dict] = []
    for update in tool_results(turn, "propose_profile_update"):
        if all(update.get("changes") != seen.get("changes") for seen in unique):
            unique.append(update)
    return unique


def logged_sessions(turn: list[dict]) -> list[dict]:
    """The sessions log_session stored in these messages."""
    return tool_results(turn, "log_session")


def tool_results(turn: list[dict], name: str) -> list[dict]:
    """The JSON results of the `name` calls that succeeded in these messages,
    in call order."""
    calls = {block["id"] for m in turn if m["role"] == "assistant"
             for block in _blocks(m) if block.get("type") == "tool_use"
             and block.get("name") == name}
    return [json.loads(block["content"]) for m in turn if m["role"] == "user"
            for block in _blocks(m) if block.get("type") == "tool_result"
            and block.get("tool_use_id") in calls and not block.get("is_error")]


def _blocks(message: dict) -> list[dict]:
    content = message["content"]
    return content if isinstance(content, list) else []


# --- A history the client sends ---------------------------------------------------------

# The fields read here and in citations.py and chat.request_view, by block type.
# Other types and other fields pass: the API has more of both.
_BLOCK_FIELDS = {"text": ("text",), "tool_use": ("id", "name"), "tool_result": ("tool_use_id",)}


def _check_block(block) -> None:
    if not isinstance(block, dict) or not isinstance(block.get("type"), str):
        raise ValueError("every content block needs a type")
    if any(not isinstance(block.get(f), str) for f in _BLOCK_FIELDS.get(block["type"], ())):
        raise ValueError(f"a {block['type']} block is missing a field")
    cited = block.get("citations")
    if block["type"] == "text" and cited is not None:
        if not isinstance(cited, list) or any(
                isinstance(c, dict) and not isinstance(c.get("source"), (str, type(None))) for c in cited):
            raise ValueError("citations must be a list")
    inner = block.get("content")
    if block["type"] == "tool_result" and not isinstance(inner, (str, type(None))):
        if not isinstance(inner, list):
            raise ValueError("a tool_result's content must be text or blocks")
        for b in inner:
            _check_block(b)


def check_history(messages: list[dict]) -> None:
    """ValueError for blocks this server can't read: they would fail the turn
    half way, or be kept from the log for good."""
    for m in messages:
        for block in _blocks(m):
            _check_block(block)
    for unit in units(messages):
        try:  # the card results must be readable, as when the turn ran
            readable = all(isinstance(r, dict) for found in cards(unit).values() for r in found)
        except (KeyError, TypeError, ValueError, AttributeError):
            readable = False
        if not readable:
            raise ValueError("a tool result can't be read")


# --- Messages and events ----------------------------------------------------------------

def message(event: dict) -> dict:
    return {"role": event["role"], "content": event["content"]}


def units(messages: list[dict]) -> list[list[dict]]:
    """The messages in parts that belong together: a turn (the user's message
    up to the coach's answer), or one note. Each starts at a user message
    that is text; tool results are block lists."""
    out: list[list[dict]] = []
    for m in messages:
        if not out or (m["role"] == "user" and isinstance(m["content"], str)):
            out.append([])
        out[-1].append(m)
    return out


def missing(stored: list[dict], sent: list[dict]) -> list[dict]:
    """The turns and notes the client has and the log lacks. The log wins:
    what it holds is never changed or reordered, because other devices have
    already shown it. The rest goes after it, so no turn is lost."""
    have, theirs = units(stored), units(sent)
    same = 0
    while same < min(len(have), len(theirs)) and have[same] == theirs[same]:
        same += 1
    return [m for unit in theirs[same:] if unit not in have[same:] for m in unit]


NOTE = re.compile(r"\[User .+\]", re.DOTALL)


def turn_events(messages: list[dict], agent_ui: dict | None, message_id: uuid.UUID | None = None) -> list[dict]:
    """One unit as events; `agent_ui` is what its answer shows, if it has one."""
    events = [{**m, "ui": None} for m in messages]
    if isinstance(messages[0]["content"], str) and messages[0]["role"] == "user":
        events[0]["ui"] = {"kind": "user", **({"message_id": str(message_id)} if message_id else {})}
    if agent_ui is not None:
        events[-1]["ui"] = {"kind": "agent", **agent_ui}
    return events


def imported_events(store, messages: list[dict]) -> list[dict]:
    """Messages from a client's history as events. What the screen shows is
    worked out again from the messages, as it was when the turn ran."""
    events = []
    for unit in units(messages):
        if len(unit) == 1 and isinstance(unit[0]["content"], str) and NOTE.fullmatch(unit[0]["content"]):
            # The text doesn't name its card: `imported` closes by kind (view).
            events.append({**unit[0], "ui": {"kind": "note", "imported": True}})
        else:
            answered = len(unit) > 1 or unit[0]["role"] == "assistant"
            events += turn_events(unit, _shown(store, unit) if answered else None)
    return events


def _shown(store, unit: list[dict]) -> dict:
    last, reply, cited = unit[-1], "(stopped after too many tool rounds)", []
    if last["role"] == "assistant" and isinstance(last["content"], str):
        reply = last["content"]
    elif last["role"] == "assistant":
        known = citations.turn_claims(unit)
        reply, ids, _ = citations.reply_text(last["content"], known)
        cited = citations.resolve(store, known, ids)
    return {"reply": reply, "citations": cited, **cards(unit)}


# --- One /chat call ---------------------------------------------------------------------

@dataclass
class Chat:
    """The conversation a /chat call goes on with."""
    id: str
    events: list[dict] | None  # the log; None when the server has none, or can't read it
    pending: list[dict] = field(default_factory=list)  # the client's messages the log lacks
    readable: bool = True
    known: bool = False  # the server has, or had, this conversation
    reload: bool = False  # the client should fetch the chat: it misses something
    had_chats: bool = False  # for a chat not on the server: the user had others at the load

    @property
    def messages(self) -> list[dict]:
        return [*map(message, self.events or []), *self.pending]


@dataclass
class Saved:
    ok: bool
    seq: int | None = None  # the last event of the turn
    updated_at: str | None = None


def open_chat(store, conversation_id: uuid.UUID | None, history: list[dict] | None, stored: bool,
              message_id: uuid.UUID | None) -> Chat:
    """The log, plus what the client has and the log lacks.

    Gone when the server doesn't have the conversation and the client either
    sent no history or says it was stored before: then it was deleted, and an
    old cache must not bring it back. Otherwise an unknown conversation with
    a history is a chat to import. HistoryNeeded when the log can't be read
    and there is no history to go on with."""
    sent = [message(m) for m in history or []]
    try:
        if conversation_id is None and message_id is not None:
            # The first message, sent again because its answer never arrived.
            conversation_id = store.find_chat_message(str(message_id))
        cid = str(conversation_id or uuid.uuid4())
        events = store.load_conversation(cid) if conversation_id else None
        had_chats = events is None and store.latest_conversation_id() is not None
    except Exception as e:  # the class only: the message can hold chat text
        log.warning("chat not loaded: %s", type(e).__name__)
        alerts.note(e, "Chat not loaded")
        if conversation_id and history is None:
            raise HistoryNeeded from None
        return Chat(str(conversation_id or uuid.uuid4()), None, sent, readable=False, known=stored)
    if events is None:
        if conversation_id and (history is None or stored):
            raise Gone
        return Chat(cid, None, sent, reload=bool(sent), had_chats=had_chats)
    current = [message(e) for e in events]
    return Chat(cid, events, missing(current, sent), known=True, reload=current != sent)


def answered(chat: Chat, message_id: uuid.UUID | None) -> dict | None:
    """The stored answer to this message (its `agent` event), when the client
    sends a message again that the server already answered."""
    events = chat.events or []
    asked = next((i for i, e in enumerate(events)
                  if message_id and (e["ui"] or {}).get("message_id") == str(message_id)), None)
    if asked is None:
        return None
    return next((e for e in events[asked:] if (e["ui"] or {}).get("kind") == "agent"), None)


def updated_at(events: list[dict] | None) -> str | None:
    """When the user last wrote. A tap on a card doesn't count, so deciding a
    card in an old chat doesn't make that chat the latest."""
    return max((e["created_at"] for e in events or [] if (e["ui"] or {}).get("kind") == "user"), default=None)


APPEND_TRIES = 5
# Taps on cards stored per chat. A card gets a few, so nobody comes near this; it
# stops POST /conversations/{id}/events, which costs nothing, from filling the database.
MAX_NOTES = 500


def append(store, chat: Chat, new: list[dict]) -> None:
    """Add events at the end of the log, all or nothing, and update `chat`.
    When only notes (taps on cards) came in between, the events go after
    them. Any other change by someone else is a Conflict."""
    for _ in range(APPEND_TRIES):
        before = chat.events or []
        try:
            when = store.append_events(chat.id, len(before), new, create=chat.events is None)
        except Conflict:
            if chat.events is None:
                raise
            now = store.load_conversation(chat.id)
            if now is None:
                raise Gone from None
            between = now[len(before):]
            if not between or any((e["ui"] or {}).get("kind") != "note" for e in between):
                raise
            chat.events, chat.reload = now, True
            continue
        chat.events = [*before, *({**e, "seq": len(before) + i, "created_at": when} for i, e in enumerate(new))]
        chat.known = True
        return
    raise Conflict


def save_turn(store, chat: Chat, turn: list[dict]) -> Saved:
    """Store the client's unsaved messages and this turn's events. Raises
    Conflict when another turn was stored meanwhile. Any other failure only
    means "not saved": the user still gets the answer."""
    if not chat.readable:
        return Saved(False)
    try:
        new = [*imported_events(store, chat.pending), *turn]
        if new:
            # A chat that is new to the server, and the user's chats are all gone
            # since the load: "Delete all chats". It counts as deleted with them
            # (`known`), so the client's copy is not imported later either.
            if chat.events is None and chat.had_chats and store.latest_conversation_id() is None:
                chat.known = True
                return Saved(False)
            append(store, chat, new)
            chat.reload = chat.reload or bool(chat.pending)
            chat.pending = []
    except Conflict:
        raise
    except Exception as e:  # the class only: the message can hold chat text
        log.warning("chat not saved: %s", type(e).__name__)
        alerts.note(e, "Chat not saved")
        return Saved(False)
    return Saved(True, chat.events[-1]["seq"] if turn else None, updated_at(chat.events))


# --- A tap on a card ----------------------------------------------------------------------

def add_note(store, conversation_id: str, note: str, card: dict | None, status: str | None,
             data: dict | None) -> int:
    """Append what the user did with a card: the note the coach reads, and the
    card's new state. The same tap sent twice is stored once. Gone for an
    unknown conversation, ValueError for a card that isn't there, TooManyNotes
    after MAX_NOTES."""
    events = store.load_conversation(conversation_id)
    if events is None:
        raise Gone
    if card is not None:
        shown = events[card["seq"]]["ui"] if card["seq"] < len(events) else None
        if (shown or {}).get("kind") != "agent" or card["index"] >= len(shown.get(card["type"]) or []):
            raise ValueError("there is no such card in this chat")
    ui = {"kind": "note", "card": card, "status": status, "data": data}
    about = [e for e in events if (e["ui"] or {}).get("kind") == "note" and e["ui"].get("card") == card]
    if card is not None and about and about[-1]["content"] == note and about[-1]["ui"].get("status") == status:
        return about[-1]["seq"]
    for _ in range(APPEND_TRIES):  # a note can go after anything
        if sum((e["ui"] or {}).get("kind") == "note" for e in events) >= MAX_NOTES:
            raise TooManyNotes
        try:
            store.append_events(conversation_id, len(events), [{"role": "user", "content": note, "ui": ui}],
                                create=False)
            return len(events)
        except Conflict:
            events = store.load_conversation(conversation_id)
            if events is None:
                raise Gone from None
    raise Conflict


# --- The chat as the screen shows it --------------------------------------------------------

# How a note in an imported chat tells which kind of card it settled.
_SETTLES = [("saved the draft", "drafts"), ("dismissed the draft", "drafts"),
            ("accepted the plan change", "change_proposals"), ("dismissed the plan change", "change_proposals"),
            ("accepted the plan:", "proposals"), ("dismissed the plan proposal", "proposals"),
            ("saved the profile change", "profile_updates"), ("dismissed the profile change", "profile_updates"),
            ("approved ", "rule_proposals"), ("chose not to use ", "rule_proposals"),
            ("stopped using ", "rule_proposals"),
            ("saved the note", "note_proposals"), ("dismissed the note", "note_proposals")]
_CHANGES_SESSION = re.compile(r"\[User (?:removed the session|edited the session to): .*\(id (\d+)\)", re.DOTALL)


LISTED_CHATS = 50
TITLE_CHARS = 120


def listed(store) -> list[dict]:
    """The user's chats for the list of past chats, the one written in last
    first. The title is the start of the user's first message, on one line."""
    return [{"conversation_id": c["id"], "title": " ".join(c["text"].split())[:TITLE_CHARS].rstrip(),
             "updated_at": c["updated_at"]} for c in store.conversation_list(LISTED_CHATS)]


def view(conversation_id: str, events: list[dict]) -> dict:
    """The chat for the app: the history to send back, and the items to draw.
    Each reply has `cards`, the state of the cards the user did something with."""
    items, replies = [], {}
    for e in events:
        ui = e["ui"] or {}
        if ui.get("kind") == "user":
            items.append({"seq": e["seq"], "kind": "user", "text": e["content"]})
        elif ui.get("kind") == "agent":
            shown = {"seq": e["seq"], **ui, "cards": []}
            replies[e["seq"]] = shown
            items.append(shown)
        elif ui.get("kind") == "note" and ui.get("imported"):
            _close(replies.values(), e["content"])
        elif ui.get("kind") == "note" and ui.get("card"):
            card = ui["card"]
            _settle(replies[card["seq"]], card["type"], card["index"], ui["status"], ui.get("data"))
    return {"conversation_id": conversation_id, "updated_at": updated_at(events),
            "history": [message(e) for e in events], "items": items}


def _settle(shown: dict, type_: str, index: int, status: str, data: dict | None) -> None:
    state = next((c for c in shown["cards"] if (c["type"], c["index"]) == (type_, index)), None)
    if state is None:
        state = {"type": type_, "index": index, "status": status, "data": None}
        shown["cards"].append(state)
    state["status"] = status
    if data is not None:
        state["data"] = data


def _close(replies, note: str) -> None:
    """An imported note says what the user did but not with which card. Every
    card of that kind above it becomes "closed" (no buttons): a proposal that
    looks open and was saved before could be saved twice."""
    type_ = next((t for text, t in _SETTLES if note.startswith(f"[User {text}")), None)
    session = _CHANGES_SESSION.match(note)
    for shown in replies:
        settled = {(c["type"], c["index"]) for c in shown["cards"]}
        for i in range(len(shown.get(type_) or []) if type_ else 0):
            if (type_, i) not in settled:
                _settle(shown, type_, i, "closed", None)
        for i, logged in enumerate(shown["logged_sessions"] if session else []):
            if str(logged.get("id")) == session.group(1):
                removed = note.startswith("[User removed")
                _settle(shown, "logged_sessions", i, "removed" if removed else "closed", None)
