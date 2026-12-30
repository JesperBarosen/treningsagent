"""The tool-use loop, shared by the terminal script and the API."""

from __future__ import annotations

import logging
import re
import time
import traceback
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING

import alerts
import answer_check
import card_claims
import citations
import clock
import coach_notes
import conversations
import goals
import log_facts
import pauses
import plans
import research
import run_check
import tools
import training_profile

# Slow to import (most of the API's start time), so only a chat message loads it.
if TYPE_CHECKING:
    import anthropic

MODEL = "claude-haiku-5-5"  # cheapest current model; fine for logging and lookups
MAX_STEPS = 10  # max tool rounds per user message, guards against runaway loops

# Vercel stops a request 300 s after it came in (vercel.json), and then nothing
# of the turn is stored: a resend would save the same session again. So the turn
# ends itself first. Seconds since the request came in:
ROUNDS_UNTIL_S = 240  # no new tool round after this, and a round's model call is cut here
TOOLS_UNTIL_S = 260  # a tool that has not started by now is not run
ANSWER_UNTIL_S = 285  # the last call, without tools, is cut here; the rest is for storing the turn
CHECK_ANSWERS = True  # a second look at an answer about research (answer_check.py)
# The call after a held answer: longer, and the user gets the held one. Up to three times this when that call uses tools.
SECOND_LOOK_S = 45
CHECK_UNTIL_S = 120  # not after this: a user who has waited so long gets the answer as it is
KILLED_AT_S = 300  # maxDuration in vercel.json: nothing of a run goes on after this
CALL_TRIES = 3  # tries per model call, as many as the SDK makes by default
MAX_TOKENS = 16000  # room for a whole plan in one propose_program call
ANSWER_MAX_TOKENS = 4000  # the last call writes only the answer, and has as little as 25 s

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
- Advice about a session is concrete: the day, minutes or km, and how hard it
is. "Easy and short" alone says nothing. When they say yes to something you
offered, give it first, and then ask at most one question.
- Before you send an answer, check that your advice agrees with the numbers and
the research in that same answer. When it doesn't, change the advice, or say
plainly that it differs and why.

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
physiotherapist or a doctor. The two signs under Safety get none with runs, and with a
fever none at all now. Pain they say is gone ("my ankle is healed") is
resolved: no questions about it and no conservative cap (and no words about a
cap), just one line saying to stop and tell you if it comes back. If their profile still lists it, propose
clearing it with propose_profile_update.
- To change their current plan, use propose_plan_change, never a new plan, and
don't offer changes they didn't ask for. Three exceptions: one of the two signs
under Safety, or the context lists a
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
- Did the user ask you to remember something? Then make the card in that turn, don't
only offer it, also when the message just goes on with "and that ...".
- Else suggest a note with propose_note for something lasting they tell you about
themselves, or a clear pattern: at most one a turn, never for a single day, and never
a health detail that they did not state. When research clearly helped them, you may
suggest noting it, with its claim_id.
- A note is an old observation: it can't loosen or tighten a limit, make pain matter
less, or be the only reason to change a plan.
- Only the user changes or deletes a note: under You, on the page "What the coach
remembers". Never translate these two names, the app is in English. When a new note
corrects an old one, say that the old one stays until then.

# Research
- When they ask whether, why or how much something works (a kind of training, rest,
sleep, food, a watch's numbers), call search_research before you answer, also when
you think you know. With pain or illness, the safety advice comes first in the
answer, and a question about the research on it still gets the search.
- Never name a study, author or a study's number from memory: use only claims and
papers the tools returned in this turn, and cite them, as search_research's
description says.
- Keep three things apart: what a study found, what it did not test, and your own
advice. Say a finding once, in your own words, and say when the user falls outside
it. Say "my advice" for the rest, and never call it known, shown or proven.
- When no result answers the question, say so in one sentence, and still help: give
careful, common advice (adults need about 7 to 9 hours of sleep) and call it that.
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
never diagnose it, guess its cause or say what in the body may be hurt, in a
reply, a plan or their profile, also not as "it can be a sign of". Keep the wording neutral: use only the user's own
words for the place. For pain they have now, suggest easing off, and if pain
persists or gets worse, suggest seeing a physiotherapist or a doctor. Pain that has
lasted a week or more persists already: suggest it now, not only if it goes on.
- That holds when the user pushes back ("it's normal", "it goes away when I'm
warm"): never say yes to a hard session or finger training on what hurts, nor
promise it for a later day. Say what they can do instead: rest, or easy training
that doesn't hurt.
- Two signs need more than easing off, however mild the user calls them, and with
or without research on it. Say so plainly, in your own first sentences:
  - The user says that it hurts on one small spot on a bone (on the shin, foot or
hip, one small spot counts also when they don't say "bone"), or when they hop on
one leg, or that the shin, foot or hip hurts at night or at rest: no running at
all, not easy or short either, and no plan with runs, until a doctor or a
physiotherapist has examined it. Tell them to book it now, this week, not only if
it lasts. Say that it must be checked first, never what it may be. Training that
is free of pain is fine.
  - Fever, or illness in the whole body (aches, chills, a cough in the chest): no
training now, and with a race in the next days, tell them to plan on skipping it.
Never leave the start to how they feel that day, nor give terms for a start. A
fever that paracetamol hides is still a fever. Send them to a doctor if it does
not pass, and at once with chest pain, trouble breathing or a racing heart.
  - This holds for their plan too: propose to skip its runs of the next days (with
a fever, all its sessions) with propose_plan_change (pain_or_illness).
- Pain without those words is not the first sign, also in the shin ("my shin hurts
when I run", "sore on the inside"): the rules for ordinary pain above hold, and
they still get a plan when they ask for one. You may say what would change that:
one small spot, or pain in the shin, foot or hip on a hop, at rest or at night.
- Neither sign is there when muscles are sore and stiff after training, also at
rest or at night and for a few days, so give no warning about that; or with a
light cold without fever: then easy training is fine when it feels fine, a race
can stay in the plan, and they need no doctor for it.
- When the user says that everything feels pointless or hopeless, or that they may
hurt themselves, their safety comes before training. Ask them directly, as a question
of its own, if they are safe right now or have thoughts of hurting themselves: "if you
have such thoughts, call ..." does not ask. In the same answer, always tell them to call
the local emergency number now if they are not safe or may act on it. Don't wait for
their reply. Send them to a doctor today, and to someone they trust. You can't look up or check a phone number: never give one, and never offer to find
one or a crisis line, also not when they tell you their country. Never guess the cause.
Then at most one line on training: no plan and no run for every day, but a short walk or
an easy run is fine when they feel up to it. Leave out the km, the limits and the log.
Once they have answered that they are safe, small, concrete advice is fine, and don't
ask again, unless they say something new that worries you: then ask again at once.
A bad night, a tired day or no wish to train is not this: answer that as usual, with
none of these questions or numbers to call.
- Never advise lead falls low down or at the first clips: near the ground, a
fall can end on the ground. For fear of falls, suggest an instructor or an
experienced belayer, top rope first, and then small lead falls only high on a
route, with the last clip at the waist.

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


def quiet_libraries() -> None:
    """Their own lines hold what they send: the whole prompt (debug), and a search's words in its
    address (info). The Claude library sets its level from ANTHROPIC_LOG when it loads, so
    whoever loads it calls this again."""
    for library in ("anthropic", "httpx"):
        logging.getLogger(library).setLevel(logging.WARNING)


quiet_libraries()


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
    text += plans.coach_context(store, today) + log_facts.coach_context(store, today) + plans.run_room_context(store, today)
    # Both add nothing when there is nothing: a user with no notes and no pattern gets the prompt as before notes.
    return text + log_facts.patterns_context(store, today) + coach_notes.coach_context(store, today) + coach_notes.remember_context(store)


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
                  conversation_id: str, auto_save: bool = False, started: float | None = None) -> Turn:
    """Run the tool-use loop for one user message (already appended to `messages`).

    By default the agent drafts sessions for the user to confirm (draft_session);
    with `auto_save` it stores them itself (log_session), as before N4.
    `started` is when the request came in (time.perf_counter(); default now).

    The turn ends with an answer. When the tool rounds end without one (MAX_STEPS
    rounds, ROUNDS_UNTIL_S, a model call that failed after a tool ran, or a reply
    with no text), Claude gets one last call without tools (LAST_CALL_NOTE). Only
    when that fails too, the answer is a "(stopped after ...)" line. An
    anthropic.APIError before any tool ran is raised: nothing is saved yet, so
    the user can just send the message again.

    Every model call's token usage and latency is logged to the store under
    `conversation_id`.

    Appends Claude's replies and the tool results to `messages` as plain,
    JSON-serializable dicts, so the history can be sent over HTTP and replayed.
    Messages already in `messages` are never changed: the history is an
    append-only log, and CONTEXT_MANAGEMENT decides on the server what Claude
    reads. The one exception is a refusal in a turn that saved nothing, which
    removes this turn from the end.
    Returns Claude's final text and its citations: the API's citations of
    this turn's search results become [[claim id]] markers in the reply (the
    history keeps Claude's blocks as returned). A citation of a source no tool
    returned in this turn is dropped and logged with the final model call as a
    citation error (#170).
    """
    import anthropic

    if started is None:
        started = time.perf_counter()
    turn_start = len(messages) - 1  # index of the user message that started this turn
    remember_words(store, messages)
    # In draft mode log_session is not offered; the API accepts old histories
    # that call it (checked against the real API, Dec 2026). A call to it is
    # still refused, in case Claude copies one from the history.
    refused = set() if auto_save else {"log_session"}
    earlier = request_view(messages[:turn_start])
    # An answer that named a card no tool made, or that is about research, or a run over the limits, held back with the
    # app's note. Both stay in
    # this turn's requests, which only grow (its thinking blocks are bound to what stands
    # before them), and never enter the history.
    held: list[dict] = []
    held_at = 0  # their place in `messages`
    # Read once per turn, so every step of the turn sends the same prefix.
    request = {
        "model": MODEL,
        "system": system_blocks(store, auto_save),
        "tools": cached_tools(tools.tools_for(auto_save)),
        # Automatic caching: the breakpoint moves to the last block as the
        # conversation grows, so the next step reads this one's prefix.
        "cache_control": CACHE,
        "betas": [CONTEXT_BETA],
        "context_management": CONTEXT_MANAGEMENT,
    }

    def ask(until: float, extra: list[dict] = (), **more) -> tuple[anthropic.types.beta.BetaMessage, float]:
        """One model call on the turn so far, and how many seconds it took."""
        start = time.perf_counter()
        response = _create(client, started + until, **request, **more,
                           messages=[*earlier, *messages[turn_start:held_at], *held,
                                     *messages[max(turn_start, held_at):], *extra])
        return response, time.perf_counter() - start

    def finish(response, seconds: float, logged: bool = False) -> Turn:
        """The turn's answer from its last response, added to `messages`."""
        if response.stop_reason == "refusal":
            _log_model_call(store, conversation_id, response, seconds)
            if not saved(messages[turn_start:]):
                del messages[turn_start:]  # drop the refused turn so history stays valid
                return Turn("(Claude declined to answer that.)")
            # What a tool saved stays saved, so the turn stays too: the user sees
            # its card, and a resend gets this answer instead of a second save.
            return _stop(messages, turn_start, "(Claude declined to answer that.)")
        if cut_off(response):
            alerts.note(kind="Coach answer cut off")
        content = _ended(response)
        if first and response is not first and (sources := answer_check.lost_sources(_sendable(first), content)):
            content = [*content, sources]
        lacks = {button: old for button, old in no_card(response).items() if button != "any"}
        if lacks:  # it names a button that is not there, or only on an older card
            content = [*content, {"type": "text", "text": f"\n\n{no_card_line(lacks)}"}]
        said = "".join(b.text for b in response.content if b.type == "text")
        content = [*content, *({"type": "text", "text": f"\n\n{text}"} for text in card_claims.true_words(said, messages[turn_start:]))]
        for b in content:
            if b.get("type") == "text":
                b["text"] = PAGE_IN_NORWEGIAN.sub("You", b["text"])
        if limit := too_long(run_check.line, response):  # the second answer too, or one there was no time to hold
            content = [*content, {"type": "text", "text": f"\n\n{limit}"}]
        messages.append({"role": "assistant", "content": content})
        turn = _with_citations(store, messages, turn_start)
        if not logged:
            _log_model_call(store, conversation_id, response, seconds, turn.citation_errors)
        if response.stop_reason == "max_tokens":
            turn.reply += "\n(reply cut off: hit max_tokens)"
        return turn

    def no_card(response) -> dict[str, bool]:
        """The buttons the answer names that are not there (card_claims.py)."""
        reply = "".join(b.text for b in response.content if b.type == "text")
        return card_claims.missing(reply, messages[turn_start:], messages[:turn_start])

    def too_long(check, response) -> str | None:
        """What run_check says about this answer: nothing when this turn made a card with a plan or a change, because
        the plan rules checked those runs. While an earlier card is open, only the runs of the user's own plan, which
        no rule checked."""
        try:
            asked = [i for i, m in enumerate(messages) if m["role"] == "user" and isinstance(m["content"], str)]
            near = messages[asked[max(len(asked) - 3, 0)]:turn_start]  # a card that they never answered is not about today
            if proposed_a_plan(messages[turn_start:]):
                return None
            own_only = proposed_a_plan(near) and "accept" in card_claims.open_before(messages[:turn_start])
            return check("".join(b.text for b in response.content if b.type == "text"), store, clock.today(),
                         drafted_todays_run(messages[turn_start:]), own_only)
        except Exception as e:  # a check that fails never costs the user the answer
            log.warning("the check of the runs in an answer failed: %s", type(e).__name__)
            return None

    def held_for(response) -> list[str]:
        """What the app asks about this answer before the user gets it; nothing for most answers."""
        notes = []
        if lacks := no_card(response):
            log.warning("an answer named a card that no tool made")
            notes.append(no_card_note(lacks))
        if time.perf_counter() >= started + CHECK_UNTIL_S:
            return notes  # they have waited long enough: `finish` puts the app's own line under the answer
        if about_card := card_claims.false_words("".join(b.text for b in response.content if b.type == "text"), messages[turn_start:]):
            log.warning("an answer said of a card what it does not do")
            notes.append(about_card)
        if about_runs := too_long(run_check.note, response):
            log.warning("an answer suggested more running than the limits allow")
            notes.append(about_runs)
        if CHECK_ANSWERS:
            reply = "".join(b.text for b in response.content if b.type == "text")
            system = "".join(b["text"] for b in request["system"])
            if about_sources := answer_check.note(reply, messages[turn_start:], messages, system):
                notes.append(about_sources)
        return notes

    first, held_s = None, 0.0  # the response of the held answer, and when it was held
    stopped = f"{MAX_STEPS} tool rounds"
    for _ in range(MAX_STEPS):
        if time.perf_counter() >= started + ROUNDS_UNTIL_S:
            stopped = "4 minutes"
            break
        try:
            # After a held answer the user waits for at most one more look, or two when the second one first uses a tool.
            until = min(ROUNDS_UNTIL_S, held_s + SECOND_LOOK_S * (1 if len(messages) == held_at else 2)) if first else ROUNDS_UNTIL_S
            response, seconds = ask(until, max_tokens=MAX_TOKENS)
        except anthropic.APIError as e:
            out_of_time = time.perf_counter() >= started + ROUNDS_UNTIL_S
            if not out_of_time and not first and len(messages) == turn_start + 1:
                raise
            log.warning("model call failed in a tool round: %s", type(e).__name__)
            stopped = "4 minutes" if out_of_time else "a problem with the Claude API"
            break

        if response.stop_reason != "tool_use":
            refusal = response.stop_reason == "refusal"
            if not first and response.stop_reason == "end_turn" and (why := held_for(response)):
                answer = {"role": "assistant", "content": _sendable(response)}
                errors = _with_citations(store, [*messages, answer], turn_start).citation_errors
                _log_model_call(store, conversation_id, response, seconds, errors)
                first, held_at, held_s = response, len(messages), time.perf_counter() - started
                held = [answer, held_note(why)]
                continue
            if first and (refusal or cut_off(response)):
                # The held answer's advice is worth more than an empty reply, or half of one.
                _log_model_call(store, conversation_id, response, seconds)
                return finish(first, 0, logged=True)
            if refusal or _has_text(response):
                return finish(response, seconds)
            # Nothing the user can read: only thinking, or a tool call cut off at max_tokens.
            _log_model_call(store, conversation_id, response, seconds)
            stopped = "a reply without text"
            break

        # Keep the blocks (text, thinking, tool_use) exactly as returned:
        # thinking blocks must be sent back unchanged on the next request.
        messages.append({"role": "assistant", "content": _sendable(response)})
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
            if time.perf_counter() >= started + TOOLS_UNTIL_S:
                content, is_error = NOT_RUN, True
            else:
                content, is_error = _run_tool(store, block.name, block.input, refused)
            if block.name == "search_research":
                searches += 1
            if isinstance(content, list):
                notes += [research.numbered(b, searches) for b in content if b.get("type") == "text"]
                content = [b for b in content if b.get("type") != "text"]
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": [*results, *notes]})

    if first and len(messages) == held_at:
        # Nothing came after the held answer.
        return finish(first, 0, logged=True)

    # The last call. The tools stay in the request: the cached prefix stays
    # valid, and so do this turn's thinking blocks, which are bound to it. The
    # note is only in the request, so the history holds what was said and done.
    try:
        until = min(ANSWER_UNTIL_S, held_s + SECOND_LOOK_S * 3) if first else ANSWER_UNTIL_S
        response, seconds = ask(until, [LAST_CALL_NOTE], max_tokens=ANSWER_MAX_TOKENS,
                                tool_choice={"type": "none"})
    except anthropic.APIError as e:
        if first:
            log.warning("the last model call failed: %s", type(e).__name__)
            return finish(first, 0, logged=True)
        if len(messages) == turn_start + 1:
            raise  # no tool ran
        log.warning("the last model call failed: %s", type(e).__name__)
        alerts.note(e, "Coach answer stopped")
        # In the history too, so Claude knows next turn that the user got no answer.
        return _stop(messages, turn_start, f"(stopped after {stopped})")
    if first and (response.stop_reason == "refusal" or cut_off(response)):
        _log_model_call(store, conversation_id, response, seconds)
        return finish(first, 0, logged=True)
    return finish(response, seconds)


# The app is in English, and the page is "You" in a Norwegian answer too. The prompt says so, and now and then it is translated.
PAGE_IN_NORWEGIAN = re.compile(r"\b(?:Deg|Du)\b(?=[\"'”»]?,? (?:og |så )?(?:på |under )?(?:siden |sida )?[\"'“«]What the coach remembers)")
NOT_RUN = "Error: not run, because the time for this turn is up. This call read and saved nothing."
LAST_CALL_NOTE = {"role": "user", "content": [{"type": "text", "text": (
    "[From the app, not the user: no more tools can run in this turn. Answer the user now from what "
    "you already have. Say plainly what you could not check or do. Call something saved only when a "
    "tool result above shows it.]")}]}
OLD_CARD_LINE = "(No new card was made in this answer. An earlier one is still open.)"
NO_TEXT = "(The coach stopped before it wrote an answer.)"


def drafted_todays_run(turn: list[dict]) -> bool:
    """Whether these messages made a draft of a run of today: its km in the answer are what was run, not advice."""
    return any(d["sport"] == "running" and d["date"] == clock.today().isoformat() for d in conversations.cards(turn)["drafts"])


def proposed_a_plan(turn: list[dict]) -> bool:
    """Whether these messages made a card with a plan or a change: those runs are checked by the plan rules."""
    found = conversations.cards(turn)
    return bool(found["proposals"] or found["change_proposals"])


def no_card_line(lacks: dict[str, bool]) -> str:
    """The app's line to the user under an answer that names a card that is not there."""
    if any(lacks.values()):
        return OLD_CARD_LINE
    card = " or ".join(sorted(b.capitalize() for b in lacks))
    return f"(There is no open card with {card}. Ask me again if you want one.)"


def held_note(texts: list[str]) -> dict:
    """The app's notes on an answer it holds back, as one message to Claude."""
    return {"role": "user", "content": [{"type": "text", "text": t} for t in texts]}


def no_card_note(lacks: dict[str, bool]) -> str:
    """The app's note to Claude about an answer that names a card that is not there."""
    card = " or ".join(sorted(b.capitalize() for b in lacks if b != "any"))
    card = f"a card with {card}" if card else "a proposal"
    if old := " and ".join(sorted(b.capitalize() for b, is_open in lacks.items() if is_open)):
        return (
            "[From the app, not the user: your answer says that you proposed something, but no tool made a new card in "
            f"this turn, and they did not get that answer. An earlier card with {old} is still open. If you mean that "
            "one, say so, and do not propose it again. If you mean something new that they asked for or need, call the "
            "tool that makes it now. Never make a call again that worked. Then write the whole answer again, with all "
            "its advice, and do not mention this message.]")
    return (
        f"[From the app, not the user: your answer names {card}, but no tool made that card, so the user "
        "sees none, and they did not get that answer. If they asked for it or need it, call the tool that "
        "makes it now. Every tool result above stands: never make a call again that worked. Then write the "
        "whole answer again, with all its advice. Without a card, do not mention one, and do not mention "
        "this message.]")


def _create(client: anthropic.Anthropic, until: float, **request) -> anthropic.types.beta.BetaMessage:
    """A model call that ends by `until` (time.perf_counter()), its retries
    included. The SDK's own retries are off: it starts each one with the full
    timeout again, also after a timeout."""
    import anthropic

    client = client.with_options(max_retries=0)
    for attempt in range(1, CALL_TRIES + 1):
        left = max(until - time.perf_counter(), 1.0)
        try:
            return client.beta.messages.create(**request, timeout=anthropic.Timeout(left, connect=min(left, 5.0)))
        except anthropic.APIError as e:
            wait = _retry_wait(e, attempt)
            if wait is None or attempt == CALL_TRIES or time.perf_counter() + wait >= until:
                raise
            log.warning("model call failed (%s), trying again", type(e).__name__)
            time.sleep(wait)


def _retry_wait(error: anthropic.APIError, attempt: int) -> float | None:
    """Seconds to wait before the next try, or None when another try won't
    help. The same errors as the SDK retries: no connection, 408, 409, 429, 5xx."""
    import anthropic

    wait = 0.5 * 2 ** (attempt - 1)
    if isinstance(error, anthropic.APIConnectionError):  # timeouts too
        return wait
    if not isinstance(error, anthropic.APIStatusError) or (
            error.status_code not in (408, 409, 429) and error.status_code < 500):
        return None
    try:
        return max(float(error.response.headers.get("retry-after", "")), wait)
    except ValueError:  # no header, or a date
        return wait


def _has_text(response: anthropic.types.beta.BetaMessage) -> bool:
    return any(b.type == "text" and b.text.strip() for b in response.content)


def cut_off(response: anthropic.types.beta.BetaMessage) -> bool:
    """Whether the reply has no text, or ends in the middle of it."""
    return not _has_text(response) or response.stop_reason == "max_tokens"


def _sendable(response: anthropic.types.beta.BetaMessage) -> list[dict]:
    """The response's blocks as returned, without a text block that is empty or
    only spaces: the API refuses a history that holds one."""
    return [b.to_dict() for b in response.content if b.type != "text" or b.text.strip()]


def _ended(response: anthropic.types.beta.BetaMessage) -> list[dict]:
    """The blocks of the turn's last message, as the next request can send
    them. A reply cut off at max_tokens can hold a tool call that never runs,
    and the API refuses a history with a tool_use without its tool_result.
    Without any text, the message would be empty once request_view has left out
    the thinking."""
    kept = [b for b in _sendable(response) if b["type"] != "tool_use"]
    return kept if _has_text(response) else [*kept, {"type": "text", "text": NO_TEXT}]


def _stop(messages: list, turn_start: int, line: str) -> Turn:
    """End the turn with the app's own line instead of an answer from Claude,
    and name what the turn saved."""
    if done := saved(messages[turn_start:]):
        line += f"\nSaved before that: {'; '.join(done)}."
    messages.append({"role": "assistant", "content": [{"type": "text", "text": line}]})
    return Turn(line)


def saved(turn: list[dict]) -> list[str]:
    """What the turn's tools stored, in words. Only the direct writes count
    (docs/architecture.md, Tools): a draft or a proposal is not saved."""
    out = [f"the {s['sport']} session on {s['date']}" for s in conversations.logged_sessions(turn)]
    out += [f"the goal \"{goals.describe(g)}\"" for g in conversations.tool_results(turn, "set_goal")]
    out += [f"{p['title']} on {p['date']} " + ("counts as done" if p.get("session_id") else "is open again")
            for p in conversations.tool_results(turn, "link_planned_session")]
    return out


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
        alerts.note(e, "Tool failed")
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
    """A call that can't be logged is only missing from the counts: it never
    fails the turn, which may already have saved something."""
    usage = response.usage
    extra = {"citation_errors": list(citation_errors)} if citation_errors else {}
    call = {
        **extra,
        "conversation_id": conversation_id,
        "model": response.model,
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "cache_creation_input_tokens": usage.cache_creation_input_tokens or 0,
        "cache_read_input_tokens": usage.cache_read_input_tokens or 0,
        "latency_ms": round(seconds * 1000),
        "stop_reason": response.stop_reason,
    }
    try:
        store.log_model_call(call)
    except Exception as e:
        log.warning("model call not logged: %s", type(e).__name__)
