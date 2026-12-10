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
    Returns Claude's final text and its citations. Citation markers for claims
    no tool returned in this turn are removed, from the reply and from the
    history, and logged with the final model call as citation errors (#170).
    """
    turn_start = len(messages) - 1  # index of the user message that started this turn
    _strip_old_thinking(messages, turn_start)
    # Read once per turn, so every step of the turn sends the same prefix.
    system = system_blocks(store, auto_save)
    offered = cached_tools(tools.tools_for(auto_save))
    # In draft mode log_session is defined (old histories call it) but refused.
    refused = set() if auto_save else {"log_session"}

    for _ in range(MAX_STEPS):
        start = time.perf_counter()
        response = client.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=system,
            tools=offered,
            messages=messages,
            # Automatic caching: the breakpoint moves to the last block as the
            # conversation grows, so the next step reads this one's prefix.
            cache_control=CACHE,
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
            try:
                if block.name in refused:
                    raise ValueError(f"{block.name} is not available: the user saves "
                                     "sessions themselves. Call draft_session instead.")
                content, is_error = tools.run_tool(store, block.name, block.input), False
            except (ValueError, TypeError) as e:
                content, is_error = f"Error: {e}", True  # let Claude correct itself
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": results})

    return Turn(f"(stopped after {MAX_STEPS} tool rounds)")


def _with_citations(store: tools.Store, messages: list, turn_start: int) -> Turn:
    """Check the final message's citation markers against this turn's tool
    results. Text blocks in the history are cleaned in place, so the next turn
    never sees a marker that was removed."""
    final = messages[-1]
    known = citations.turn_claims(messages[turn_start:])
    cited, errors, cleaned = [], [], []
    for block in final["content"]:
        if block.get("type") == "text":
            text, ok, bad = citations.clean(block["text"], known)
            block = {**block, "text": text}
            cited += [c for c in ok if c not in cited]
            errors += [e for e in bad if e not in errors]
        cleaned.append(block)
    final["content"] = cleaned
    if errors:
        log.warning("citation errors: %s", errors)
    reply = "".join(b["text"] for b in cleaned if b.get("type") == "text")
    return Turn(reply, citations.resolve(store, known, cited), errors)


THINKING_TYPES = {"thinking", "redacted_thinking"}


def _strip_old_thinking(messages: list, turn_start: int) -> None:
    """Drop thinking blocks from assistant messages before `turn_start`, in place.

    The API only needs thinking blocks within the current tool-use turn, where
    they must be sent back unchanged. In earlier turns they are dead weight, and
    a client-held history may carry signatures that no longer validate.
    """
    for i, message in enumerate(messages[:turn_start]):
        content = message.get("content")
        if message.get("role") != "assistant" or not isinstance(content, list):
            continue
        kept = [b for b in content if b.get("type") not in THINKING_TYPES]
        if kept and len(kept) != len(content):  # never leave an assistant message empty
            messages[i] = {**message, "content": kept}


def _log_model_call(store: tools.Store, conversation_id: str,
                    response: anthropic.types.Message, seconds: float,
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
