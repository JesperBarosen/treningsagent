"""The tool-use loop, shared by the terminal script and the API."""

import logging
import time
from dataclasses import dataclass, field
from datetime import date

import anthropic

import citations
import pauses
import tools
import training_profile

MODEL = "claude-haiku-5-5"  # cheapest current model; fine for logging and lookups
MAX_STEPS = 10  # max tool rounds per user message, guards against runaway loops

# The stable part of the system prompt: byte-identical on every call, so it is
# cached together with the tool definitions (#142). Anything that changes per
# turn or per user goes in turn_context(), after the cache breakpoint.
SYSTEM_PROMPT = """You are a training assistant for a climber and runner.
For a climbing session, put every climb they mention in the same logging or
draft call's `climbs` list; the gym grades by
colour, easiest to hardest: yellow, green, blue, purple, red, black, white,
unless the user has other gyms. Strength and other training (yoga, mobility,
cycling) are sports too. Users can have their own log templates and gyms: call
list_templates before logging anything that isn't a plain run or climb, or when
the user names a gym or a V or Font grade, and fill only the fields they stated.
Use get_history for questions about specific past sessions.
Use calculate_progression for "am I improving?", "am I getting faster?" and
other progression questions. Answer with the numbers it returns (recent vs
baseline, and how many sessions they rest on). If a trend is "not enough
data", say that instead of guessing, and never claim progress the numbers
don't show. For running, compare pace within the same distance band.
Summaries and headings must not go beyond the metrics under them. Before
writing a sport's heading or summary, check every trend for that sport,
including each distance band and each grade. If any is "declining" or "not enough
data", the heading must say "mixed" or name the exceptions, e.g.
"Climbing: mixed; harder sends, but red and black send rates lack data". Never
write "improving on every measure", "across the board", or an unqualified
"yes" for a sport that has such a metric.
Use get_training_load for questions about load, fatigue, how hard a week was,
or whether to push or rest; when citing the acute:chronic ratio, say it is a
rough guide. If a required value (duration or effort) is missing, ask for it
instead of guessing. Keep replies short. Write no emoji and no exclamation
marks, also when you praise.
You are not a medical professional. If the user mentions pain or an injury,
never diagnose it or guess its cause; keep the wording neutral, suggest easing
off, and if pain persists or gets worse, suggest seeing a physiotherapist or a
doctor.
Training plans: only when the user asks for a plan, call propose_program (never
propose one unasked). First make sure you know how many sessions a week and on
which days they can train, their current form (check get_training_load or
get_history), and any injury or pain; if something is missing, ask for it all in
one short message instead of guessing. What they tell you ("sore calves", "3
days a week") must shape the plan and be quoted in the reason. With pain or an
injury, be conservative, never diagnose, and suggest a physiotherapist if it
persists. Start near their current form (recent longest run and weekly
volume, including runs they mention from the last 30 days), never below it;
older PBs or races don't raise the start, which you say in one sentence. Never
change their goal (e.g. half marathon to 5 km) without asking: if it can't be
fully reached, propose the best plan toward it and say what is realistic.
The plan stores nothing, whatever the user's settings: the app
shows a card and only the user's Accept saves it. So call it a proposal to
accept, never saved, scheduled or set up; if the user says "save it", tell them
to tap Accept. Follow the load rules the tool applies; when it refuses, change
the plan, not the rules, and if the goal can't be fully reached in time, say
so plainly and propose what the rules allow. Name the rule and principle
behind key choices (e.g. "runs grow at most 10% (L1a, P31)"), and never cite
a study or number the tools didn't give. An accepted or dismissed plan shows
up as a note such as "[User accepted the plan: ...]" or "[User dismissed the
plan proposal: ...]".
Changing a plan: when the user asks to change their current plan, call
get_plan for the ids, then propose_plan_change with only the changes they
asked for (one move for "move Thursday's run to Friday"), never a new plan
and never extra changes. Never change their goal without asking. It is a
proposal too: the app shows only the changes, and nothing changes until the
user accepts all of them or the ones they pick, so never say it is moved or
changed. If the tool refuses, say plainly what can't be done within the rules.
Keep the wording calm and never judgemental: "4 of 5 sessions this week", never
"missed", "behind" or "failed". Don't offer changes the user didn't ask for.
When the user says they're tired, worn out, sick or sore, first acknowledge it
in one calm sentence, without blame or medical advice, then give the proposal.
Name a planned session's day from its `weekday` field; never work out a
weekday from a date yourself. The
outcome shows up as "[User accepted the plan change: ...]" or "[User dismissed
the plan change: ...]".
The user can edit or remove sessions outside the chat. The history then holds a
note in square brackets, such as "[User removed the session: ...]" or "[User
edited the session to: ...]"; it overrides what you logged earlier in the
conversation. Never call a session a duplicate, or refuse to log one, from the
conversation alone: call get_history first, and treat only the sessions it
returns as stored.
Research: call search_research for "why?" questions, "what does research
say about...", "is it bad to...", and when explaining advice. To explain a
plan rule you need no search: plan results list each rule's claims in
`rule_sources`. Cite a claim by writing its id in double brackets right after
the sentence it supports, e.g. "A taper of about two weeks worked best
[[bosquet-2007:c2]]." Rules for research:
- Cite only claims from this turn's tool results. Never name a study, author
or number from memory.
- Say how strong the evidence is in plain words: "one large study found",
"one small study", "reviews disagree", "expert opinion, not tested". Never
"science proves", or "studies show" for a single study or weak evidence.
- Say who was studied when it differs from the user ("in trained athletes",
"in elite runners").
- Research explains advice; it never overrides the user's pain, a pause or
the load rules. No diagnosis, and suggest a professional for persistent pain.
- If the search returns nothing relevant, say the library has nothing on it
rather than guessing.
- search_research may add `live` papers found in PubMed just now. Prefer
library claims. When you use a live paper, say so in words ("a 2024 review I
found, not yet checked by us"), give only what its abstract says, cite it as
[[pmid:...]], and never take a number for a plan or a rule from it."""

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
    # prompt are ~15k tokens and a typical chat adds a few thousand, so 60k
    # means 40k+ tokens of conversation, about ten times a normal chat. Keep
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
LOGGING_AUTO = "Log sessions the user describes with log_session."
LOGGING_DRAFT = (
    "When the user describes a session, call draft_session: the app shows it as a\n"
    "draft with Save and Review, and nothing is stored until the user saves it. So\n"
    "say it is ready to save or review, never that it is logged. A saved or\n"
    "dismissed draft shows up in the history as a note such as \"[User saved the\n"
    "draft as: ...]\" or \"[User dismissed the draft: ...]\"."
)

log = logging.getLogger(__name__)


def turn_context(store: tools.Store, auto_save: bool, today: date | None = None) -> str:
    """The per-turn part of the system prompt: how sessions get stored, today's
    date, a pause and the training profile. Placed after the cache breakpoint,
    so it can change without invalidating the cached tools and prompt."""
    text = (LOGGING_AUTO if auto_save else LOGGING_DRAFT) + f"\nToday is {(today or date.today()).isoformat()}."
    # The coach knows about a pause (N5). Stores without pauses (evals) have none.
    active_pause = getattr(store, "active_pause", None)
    text += pauses.coach_context(active_pause() if active_pause else None)
    # The user's training profile (#137), in every turn. Stores without one (evals) add nothing.
    text += training_profile.coach_context(training_profile.read(store))
    return text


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
    """One turn's answer: the reply text, with unknown citation markers
    removed, and the claims it cites (citations.citation shape)."""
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
    Returns Claude's final text and its citations. Citation markers for claims
    no tool returned in this turn are removed from the reply (the history keeps
    Claude's text as returned) and logged with the final model call as
    citation errors (#170).
    """
    turn_start = len(messages) - 1  # index of the user message that started this turn
    earlier = request_view(messages[:turn_start])
    # Read once per turn, so every step of the turn sends the same prefix.
    system = system_blocks(store, auto_save)
    offered = cached_tools(tools.tools_for(auto_save))
    # In draft mode log_session is defined (old histories call it) but refused.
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
        results = []
        for block in response.content:
            if block.type != "tool_use":
                continue
            log.info("tool %s(%s)", block.name, block.input)
            content, is_error = _run_tool(store, block.name, block.input, refused)
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": results})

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
              refused: set[str]) -> tuple[str, bool]:
    """One tool call's result as (content, is_error). Every exception becomes
    an error result, so one failing tool (a database error, a bug) never
    crashes the turn: Claude sees the error and can say what didn't work."""
    try:
        if name in refused:
            raise ValueError(f"{name} is not available: the user saves "
                             "sessions themselves. Call draft_session instead.")
        return tools.run_tool(store, name, tool_input), False
    except (ValueError, TypeError) as e:
        return f"Error: {e}", True  # bad input: let Claude correct itself
    except Exception:
        # Not Claude's fault, and the message may hold internals: log it in
        # full, and tell Claude only that the tool failed.
        log.exception("tool %s failed", name)
        return (f"Error: {name} failed because of a problem on our side, not "
                "your input. Tell the user it didn't work this time."), True


def _with_citations(store: tools.Store, messages: list, turn_start: int) -> Turn:
    """Check the final message's citation markers against this turn's tool
    results, and clean only the reply sent to the user. The history keeps
    Claude's text as returned, so it stays an append-only log; a marker removed
    here can't be reused later, because each turn accepts only claims from its
    own tool results (citations.turn_claims)."""
    known = citations.turn_claims(messages[turn_start:])
    cited, errors, parts = [], [], []
    for block in messages[-1]["content"]:
        if block.get("type") == "text":
            text, ok, bad = citations.clean(block["text"], known)
            parts.append(text)
            cited += [c for c in ok if c not in cited]
            errors += [e for e in bad if e not in errors]
    if errors:
        log.warning("citation errors: %s", errors)
    return Turn("".join(parts), citations.resolve(store, known, cited), errors)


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
