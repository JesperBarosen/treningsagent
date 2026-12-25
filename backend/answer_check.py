"""A second look at an answer about research, before the user gets it.

The error analysis of 24 December 2026 found that the coach says more than its
source in 7 to 13 of 30 hard chats: a cause or a size that no result gives, a
finding used for somebody it does not cover, one study told as two. It often took
the sentence back in the next answer, so it can see the fault when it looks. This
makes it look first. The chat loop (chat.run_turn_full) holds the answer back once
and sends the note below, as it does for a card that does not exist (card_claims.py).

Code decides when to ask and which numbers have no source. What a sentence means
is for the coach. A false alarm costs one more model call.
"""

import json
import re

# Words that tell the user "this is from research", in English and Norwegian.
_RESEARCH = re.compile(
    r"\b(?:research|stud(?:y|ies)|trials?|meta-?analys[ei]s|systematic review|evidence|proven|scien(?:ce|tific)\w*|"
    r"forskning\w*|studie\w*|metaanalyse\w*|oversikts\w*|bevis\w*|vitenskap\w*)\b", re.I)
_NUMBER = re.compile(r"(?<![\w.,])\d+(?:[.,]\d+)?(?![\w])")
_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")

NOTE = (
    "[From the app, not the user: they have not got that answer yet. Check each sentence of it against the results and "
    "the log above, and then write the whole answer again.\n"
    "- A finding: only what its result says, once and in your own words. Take out a cause, a size, a time, a comparison or a "
    "'so' that the result does not state, and say who was studied just as the result does. Results from the same study are "
    "one study.\n"
    "- The user against the study: when they fall outside what was tested (level, pace, sport, how often, healthy or hurt), say "
    "it beside the finding, or leave the finding out. When results point different ways, name both.\n"
    "- All the rest is your own advice. Call it that once, and give it plainly. Take out each general fact about the body, "
    "fitness, injuries or studies that no result states, also a likely one.\n"
    "- The log: only what stands above or what a tool returned. If the advice needs more of it, look it up now.\n"
    "- Offer only what a tool here can do.\n"
    "They still need a clear answer to their question: keep every useful step, day and amount, keep what you said about pain "
    "or illness, and do not make it vaguer or longer. Never make a call again that worked. Do not mention this message or that "
    "you changed something.{numbers}]")
NUMBERS = (" These numbers stand beside research, and are in no result, log or message: {}. Take each one out, or say that it is "
           "your own.")


def _values(text: str) -> set[float]:
    return {float(n.replace(",", ".")) for n in _NUMBER.findall(re.sub(r"(?<=\d),(?=\d{3}\b)", "", text))}


def _searched(messages: list[dict]) -> bool:
    """Whether a search_research result with a source stands in these messages."""
    return any(isinstance(b, dict) and b.get("type") == "tool_result" and isinstance(b.get("content"), list)
               for m in messages if isinstance(m["content"], list) for b in m["content"])


def is_about_research(reply: str, turn: list[dict]) -> bool:
    """This turn found research, or the answer speaks of it (then it must have come from somewhere)."""
    return _searched(turn) or bool(_RESEARCH.search(reply))


def loose_numbers(reply: str, known: str) -> list[str]:
    """The numbers in the sentences about research that `known` (everything the
    coach was sent) does not hold, also not rounded. A sum or a conversion is
    listed too: the note asks, it does not forbid."""
    there = _values(known)
    out = []
    for sentence in _SENTENCE.split(reply):
        if _RESEARCH.search(sentence):
            for found in _NUMBER.findall(re.sub(r"(?<=\d),(?=\d{3}\b)", "", sentence)):
                n = found.replace(",", ".")
                digits = len(n.partition(".")[2])
                if not any(round(v, digits) == float(n) for v in there) and found not in out:
                    out.append(found)
    return out


def note(reply: str, turn: list[dict], everything: list[dict], system: str) -> str | None:
    """What the app asks about this answer, or None when it is not about research."""
    if not reply.strip() or not is_about_research(reply, turn):
        return None
    loose = loose_numbers(reply, system + json.dumps(everything, ensure_ascii=False, default=str))
    return NOTE.format(numbers=NUMBERS.format(", ".join(loose[:8])) if loose else "")
