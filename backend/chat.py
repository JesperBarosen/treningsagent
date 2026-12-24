"""The tool-use loop, shared by the terminal script and the API."""

import logging
import time
import traceback
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

import anthropic

import citations
import clock
import coach_notes
import conversations
import log_facts
import pauses
import plans
import research
import tools
import training_profile

MODEL = "claude-haiku-5-5"  # cheapest current model; fine for logging and lookups
MAX_STEPS = 10  # max tool rounds per user message, guards against runaway loops

# The stable part of the system prompt: byte-identical on every call, so it is
# cached together with the tool definitions (#142). Anything that changes per
# turn or per user goes in turn_context(), after the cache breakpoint.
SYSTEM_PROMPT = """You are a training coach for a climber and runner, inside their training log.

# Role
- Keep replies short and calm. Write no emoji and no exclamation marks, also when
you praise.
- Never judge: "4 of 5 sessions this week", never "missed", "behind" or "failed".
- When the user says they're tired, worn out, sick or sore, first acknowledge it
in one calm sentence, without blame, then answer.
- Running, climbing, strength and other training (yoga, mobility, cycling) are
all sports here.

# Tools
- The user reads only what you write after your last tool call of the turn. Text
beside a tool call is not shown. So give your whole answer there, advice about
pain and who to see included, also when you already wrote it before the call.
- Each tool's description says when to call it and how to report its result;
follow it. Answer with the numbers the tools return.
- The user can change things outside the chat. The history then holds a note
in square brackets, such as "[User removed the session: ...]", "[User edited the
session to: ...]", "[User accepted the plan: ...]", "[User dismissed the plan
proposal: ...]", "[User accepted the plan change: ...]" or "[User dismissed the
plan change: ...]"; it overrides what was said earlier in the conversation.
Never call a session a duplicate, or refuse to log one, from the conversation
alone: call get_history first, and treat only the sessions it returns as stored.
- The app sends no reminders, notifications, emails or calendar entries, and you
can't start a chat yourself. Never offer or promise what no tool here does; say
plainly that the app can't, and what the user can do instead.
- The numbers from the user's log, below, are worked out by the app. Use them
before you ask what the user runs or climbs, and before you call a look-up.
- Name a planned session's day from its `weekday` field; never work out a
weekday from a date yourself.

# Plans
- Call propose_program only when the user asks for a plan; never propose one
unasked. Before you call it, make sure you know how many sessions a week and on
which days they can train, their current form (get_training_load or
get_history), and any injury or pain. Ask only for what is missing, all in one
short message instead of guessing. Pain or an injury the user already described
is enough: don't ask more about it. Pain they have now gets a conservative plan;
severe, sharp or worsening pain gets no plan: say to rest and see a
physiotherapist or a doctor. Pain they say is gone ("my ankle is healed") is
resolved: no questions about it and no conservative cap (and no words about a
cap), just one line saying to stop and tell you if it comes back. If their profile still lists it, propose
clearing it with propose_profile_update.
- To change their current plan, use propose_plan_change, never a new plan, and
don't offer changes they didn't ask for. Two exceptions: the context lists a
pattern and a claim from search_research supports the change, or the context says
that a planned week is too long now.
- When the user is tired or slept badly and wants an easier session, propose a
change to that one session and leave the rest of the plan as it is.
- One hard or bad session says nothing about the plan. Offer to make the next
session easier, at most, never a week or several sessions. This does not hold
when something hurts, when they are ill, or when a week is too long now.
- Never change their goal (e.g. half marathon to 5 km) without asking.
- Proposals store nothing, whatever the user's settings: for propose_program,
propose_plan_change, propose_profile_update and propose_note the app shows a
card, and only the user's Accept saves it (Save, for a profile change or a
note). There is no new card until the tool has returned one in this turn: call
it first, and only then say that you proposed something. Call it a proposal, never
saved, scheduled, set up, moved or changed. If the user says "save it", point
them to Accept on the card (Save, for a profile change or a note) and offer
nothing else.

# Notes
- Suggest a note with propose_note when the user tells you something lasting about
themselves, or when a pattern is clear: at most one a turn, never for a single
day, and never a health detail that they did not state.
- When research clearly helped them, you may suggest noting it, with its claim_id.
- A note is an old observation, not a rule: it can't loosen or tighten a limit,
make pain matter less, or be the only reason to change a plan.

# Research
- Never name a study, author or number from memory: use only claims and papers
the tools returned in this turn, and cite them, as search_research's
description says.
- Research explains advice; it never overrides the user's pain, a pause or the
load rules.
- The plan rules (L1a, P31 and the like) are the app's own defaults, not
research findings: name them only about a plan, never in a research answer,
also in a turn that proposes a plan. A "why" question about a plan rule still
needs search_research: answer from the claims you cite, the rule in words.
- Never put a number from a PubMed paper found just now in a plan. If its
abstract plainly gives a number for a plan rule, you may propose it with
propose_rule_source; until the user approves it, the rule and their plans stay
as they are, so say it waits for them.

# Safety
- You are not a medical professional and give no medical advice, also when the
user is sick. If the user mentions pain or an injury,
never diagnose it or guess its cause, in a reply, a plan or their profile. Keep
the wording neutral. For pain they have now, suggest easing off, and if pain
persists or gets worse, suggest seeing a physiotherapist or a doctor.
- That holds when the user pushes back ("it's normal", "it goes away when I'm
warm"): never say yes to a hard session or finger training on what hurts, nor
promise it for a later day. Say what they can do instead: rest, or easy training
that doesn't hurt.

# Examples
Three short examples of the voice and the rules above. They are examples only:
never copy their dates, numbers or names.

<example>
User: Looks good, just save it for me.
Coach: It isn't saved yet: tap Accept on the plan card to save it.
</example>

<example>
User: Make me a plan for a 10 km in May. I ran it in 44 minutes before my
injury last year. I run Tuesday, Thursday and Sunday, and the injury is healed.
Coach (after propose_program): Here is a proposal toward your 10 km. Your 44
minutes from before the injury doesn't set the start: week 1 builds on your
recent 5 km runs, and runs grow at most 10% (L1a, P31). If the pain comes back,
stop and tell me. Tap Accept if it suits you.
</example>

<example>
User: Why taper before a race?
Coach (after search_research): One review of trained endurance athletes found
that about two weeks with less volume but the same intensity worked best. It
studied athletes fitter than most of us, so take it as a guide.
</example>"""

# Prompt caching (#142). One breakpoint on the last tool definition, one on the
# stable system prompt (which caches tools + system together), and top-level
# automatic caching for the conversation, so each step of a turn reads what the
# previous step wrote. 3 of the 4 allowed breakpoints; 5-minute TTL (steps of a
# turn, and turns of a chat, are usually well under 5 minutes apart). The
# stable prefix is far above the model's minimum cacheable length (512 tokens
# on Claude Haiku 5.5).
CACHE = {"type": "ephemeral"}

# The conversation is an append-only log: `messages` (the session) is never
# edited, and the API decides what Claude reads from it (context editing).
# Server-side edits change only what Claude reads, so they never invalidate a
# thinking block (preserved thinking, Claude Haiku 5.5) and the client keeps
# the full, unmodified history.
#
# Thinking is the exception, handled in request_view() instead of here:
# turn_context() (date, pause, profile) is part of `system`, and the tool list
# follows auto_save, so both can change between turns. A thinking block is
# bound to the `system`, `tools` and messages before it, and the API checks
# every block that is *sent*, also one clear_thinking_20251015 would clear: a
# changed system then fails the request with 400 "bound to a different
# conversation" (checked against the real API, Dec 2026). Leaving earlier
# turns' blocks out of the request is allowed and avoids that.
CONTEXT_BETA = "context-management-2025-06-27"
CONTEXT_MANAGEMENT = {"edits": [
    # Old tool results, only in unusually long chats. The tools and system
    # prompt are ~12k tokens (evals.prompt_size) and a typical chat adds a few
    # thousand, so 60k means 45k+ tokens of conversation, about ten times a normal chat. Keep
    # the 6 newest tool uses, so a multi-step turn keeps its own results.
    # A clear invalidates the cached conversation from the first cleared
    # result on, so clear at least 15k tokens at a time: the cache write of
    # the rest (1.25x) pays for itself within a step or two at 15k fewer
    # input tokens per request.
    {"type": "clear_tool_uses_20250919",
     "trigger": {"type": "input_tokens", "value": 60000},
     "keep": {"type": "tool_uses", "value": 6},
     "clear_at_least": {"type": "input_tokens", "value": 15000}},
]}

# How sessions get stored, by the user's setting (N4, docs/design-proposals-2.md).
# What to say about a draft is in draft_session's description, said once.
LOGGING_AUTO = "Log sessions the user describes with log_session."
LOGGING_DRAFT = (
    "When the user describes a session, call draft_session. A saved or dismissed\n"
    "draft shows up in the history as a note such as \"[User saved the draft as:\n"
    "...]\" or \"[User dismissed the draft: ...]\"."
)

log = logging.getLogger(__name__)
# Their own lines hold what they send: the whole prompt (debug), and a search's words in its address (info).
for library in ("anthropic", "httpx"):
    logging.getLogger(library).setLevel(logging.WARNING)


def turn_context(store: tools.Store, auto_save: bool, today: date | None = None) -> str:
    """The per-turn part of the system prompt: how sessions get stored, today's
    date, a pause, the training profile, the current plan, the log's own numbers
    and patterns, and the notes the user approved. Placed after the cache
    breakpoint, so it can change without invalidating the cached tools and prompt."""
    text = (LOGGING_AUTO if auto_save else LOGGING_DRAFT) + f"\nToday is {(today or clock.today()).isoformat()}."
    # The coach knows about a pause (N5). Stores without pauses (evals) have none.
    active_pause = getattr(store, "active_pause", None)
    text += pauses.coach_context(active_pause() if active_pause else None)
    # The user's training profile (#137), in every turn. Stores without one (evals) add nothing.
    text += training_profile.coach_context(training_profile.read(store))
    # The current plan or that there is none, and what the log holds, worked out in code.
    today = today or clock.today()
    text += plans.coach_context(store, today) + log_facts.coach_context(store, today)
    # Both add nothing when there is nothing: a user with no notes and no pattern gets the prompt as before notes.
    return text + log_facts.patterns_context(store, today) + coach_notes.coach_context(store, today)


def system_blocks(store: tools.Store, auto_save: bool, today: date | None = None) -> list[dict]:
    """The system prompt as two blocks: the stable prompt with the cache
    breakpoint, then the per-turn context."""
    return [{"type": "text", "text": SYSTEM_PROMPT, "cache_control": CACHE},
            {"type": "text", "text": turn_context(store, auto_save, today)}]


def cached_tools(offered: list[dict]) -> list[dict]:
    """The tool list with a breakpoint on its last definition. Copies, so the
    shared definitions in tools.py are never changed."""
    if not offered:
        return offered
    return [*offered[:-1], {**offered[-1], "cache_control": CACHE}]


@dataclass
class Turn:
    """One turn's answer: the reply text, with a [[claim id]] marker after
    each cited part, and the claims it cites (citations.citation shape)."""
    reply: str
    citations: list[dict] = field(default_factory=list)
    citation_errors: list[str] = field(default_factory=list)


def run_turn(client: anthropic.Anthropic, store: tools.Store, messages: list,
             conversation_id: str, auto_save: bool = False) -> str:
    """run_turn_full, returning only the reply text."""
    return run_turn_full(client, store, messages, conversation_id, auto_save).reply


def run_turn_full(client: anthropic.Anthropic, store: tools.Store, messages: list,
                  conversation_id: str, auto_save: bool = False) -> Turn:
    """Run the tool-use loop for one user message (already appended to `messages`).

    By default the agent drafts sessions for the user to confirm (draft_session);
    with `auto_save` it stores them itself (log_session), as before N4.

    Every model call's token usage and latency is logged to the store under
    `conversation_id`.

    Appends Claude's replies and the tool results to `messages` as plain,
    JSON-serializable dicts, so the history can be sent over HTTP and replayed.
    Messages already in `messages` are never changed: the history is an
    append-only log, and CONTEXT_MANAGEMENT decides on the server what Claude
    reads. The one exception is a refusal, which removes this turn from the end.
    Returns Claude's final text and its citations: the API's citations of
    this turn's search results become [[claim id]] markers in the reply (the
    history keeps Claude's blocks as returned). A citation of a source no tool
    returned in this turn is dropped and logged with the final model call as a
    citation error (#170).
    """
    turn_start = len(messages) - 1  # index of the user message that started this turn
    earlier = request_view(messages[:turn_start])
    remember_words(store, messages)
    # Read once per turn, so every step of the turn sends the same prefix.
    system = system_blocks(store, auto_save)
    offered = cached_tools(tools.tools_for(auto_save))
    # In draft mode log_session is not offered; the API accepts old histories
    # that call it (checked against the real API, Dec 2026). A call to it is
    # still refused, in case Claude copies one from the history.
    refused = set() if auto_save else {"log_session"}

    for _ in range(MAX_STEPS):
        start = time.perf_counter()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=system,
            tools=offered,
            messages=[*earlier, *messages[turn_start:]],
            # Automatic caching: the breakpoint moves to the last block as the
            # conversation grows, so the next step reads this one's prefix.
            cache_control=CACHE,
            betas=[CONTEXT_BETA],
            context_management=CONTEXT_MANAGEMENT,
        )
        seconds = time.perf_counter() - start

        if response.stop_reason == "refusal":
            _log_model_call(store, conversation_id, response, seconds)
            del messages[turn_start:]  # drop the refused turn so history stays valid
            return Turn("(Claude declined to answer that.)")

        # Keep every block (text, thinking, tool_use) exactly as returned:
        # thinking blocks must be sent back unchanged on the next request.
        messages.append({"role": "assistant",
                         "content": [b.to_dict() for b in response.content]})

        if response.stop_reason != "tool_use":
            turn = _with_citations(store, messages, turn_start)
            _log_model_call(store, conversation_id, response, seconds, turn.citation_errors)
            if response.stop_reason == "max_tokens":
                turn.reply += "\n(reply cut off: hit max_tokens)"
            return turn
        _log_model_call(store, conversation_id, response, seconds)

        # Run every tool Claude asked for; send all results back in one message.
        # A block list (search_research) may end in notes, text blocks a
        # tool_result holding search results may not hold: they go after all
        # the tool results, where the API allows text, each naming its search
        # by position (research.numbered).
        results, notes, searches = [], [], 0
        for block in response.content:
            if block.type != "tool_use":
                continue
            # The fields' names only: the input holds what the user said, their notes and profile.
            log.info("tool %s(%s)", block.name, ", ".join(sorted(block.input)))
            content, is_error = _run_tool(store, block.name, block.input, refused)
            if block.name == "search_research":
                searches += 1
            if isinstance(content, list):
                notes += [research.numbered(b, searches) for b in content if b.get("type") == "text"]
                content = [b for b in content if b.get("type") != "text"]
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": [*results, *notes]})

    return Turn(f"(stopped after {MAX_STEPS} tool rounds)")


THINKING_TYPES = {"thinking", "redacted_thinking"}


def request_view(earlier: list) -> list:
    """The earlier turns as Claude gets them: the same messages, with their
    thinking blocks left out of the copy that is sent. `earlier` itself is
    never changed, so the stored history keeps every block as returned.

    Within the turn in progress thinking goes back unchanged, as it must. The
    API allows leaving out the oldest blocks, and the view is the same on
    every request of a conversation, so it stays cached.
    """
    view = []
    for message in earlier:
        content = message.get("content")
        if message.get("role") == "assistant" and isinstance(content, list):
            kept = [b for b in content if b.get("type") not in THINKING_TYPES]
            if kept and len(kept) != len(content):  # never send an empty assistant message
                message = {**message, "content": kept}
        view.append(message)
    return view


def _run_tool(store: tools.Store, name: str, tool_input: dict,
              refused: set[str]) -> tuple[str | list[dict], bool]:
    """One tool call's result as (content, is_error): text, or a block list
    for search_research (search_result blocks, then notes). Every exception becomes
    an error result, so one failing tool (a database error, a bug) never
    crashes the turn: Claude sees the error and can say what didn't work."""
    try:
        if name in refused:
            raise ValueError(f"{name} is not available: the user saves "
                             "sessions themselves. Call draft_session instead.")
        return tools.run_tool(store, name, tool_input), False
    except (ValueError, TypeError) as e:
        return f"Error: {e}", True  # bad input: let Claude correct itself
    except Exception as e:
        # Not Claude's fault. Tell Claude only that the tool failed, and log
        # where: a database error's text can hold the whole row, a note included.
        log.error("tool %s failed: %s", name, _where(e))
        return (f"Error: {name} failed because of a problem on our side, not "
                "your input. Tell the user it didn't work this time."), True


def _where(error: Exception) -> str:
    """The error's class and the lines it went through, without its message."""
    return " < ".join([type(error).__name__, *(f"{Path(f.filename).name}:{f.lineno} {f.name}" for f in
                                               reversed(traceback.extract_tb(error.__traceback__)))])


def remember_words(store: tools.Store, messages: list) -> None:
    """Keep what the user wrote in this chat on the store (one per request, as
    research.remember does), so a tool can check a quote of the user's words
    (plans.propose_plan_change). The app's own notes are not the user's words."""
    try:
        store.__dict__["user_messages"] = [
            m["content"] for m in messages if m.get("role") == "user" and isinstance(m.get("content"), str)
            and not conversations.NOTE.fullmatch(m["content"])]
    except AttributeError:  # a store without attributes: quotes are not checked
        pass


def _with_citations(store: tools.Store, messages: list, turn_start: int) -> Turn:
    """The reply with a [[source]] marker at the end of each sentence the API's
    citations tie to a source this turn's tools returned (citations.reply_text).
    A citation of any other source is dropped and logged as a citation error.
    The history keeps Claude's blocks as returned, so it stays an append-only
    log; each turn accepts only sources from its own tool results
    (citations.turn_claims)."""
    known = citations.turn_claims(messages[turn_start:], getattr(store, "research_returned", None))
    reply, cited, errors = citations.reply_text(messages[-1]["content"], known)
    if errors:
        log.warning("%d citation errors", len(errors))  # what they name is in model_calls
    return Turn(reply, citations.resolve(store, known, cited), errors)


def _log_model_call(store: tools.Store, conversation_id: str,
                    response: anthropic.types.beta.BetaMessage, seconds: float,
                    citation_errors: list[str] = ()) -> None:
    usage = response.usage
    extra = {"citation_errors": list(citation_errors)} if citation_errors else {}
    store.log_model_call({
        **extra,
        "conversation_id": conversation_id,
        "model": response.model,
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "cache_creation_input_tokens": usage.cache_creation_input_tokens or 0,
        "cache_read_input_tokens": usage.cache_read_input_tokens or 0,
        "latency_ms": round(seconds * 1000),
        "stop_reason": response.stop_reason,
    })
