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

import re

import conversations

# A fact about the body that needs a source: with no search in the turn, such a sentence came from memory.
_FACT = re.compile(r"\b(?:risk\w*|risiko\w*|skaderisiko\w*|recover(?:y|s)|restitusjon\w*|heal(?:s|ing)?|load on the|usual way)\b", re.I)
# Words that tell the user "this is from research", in English and Norwegian.
_RESEARCH = re.compile(
    r"\b(?:research|stud(?:y|ies)|trials?|meta-?analys[ei]s|systematic review|evidence|proven|scien(?:ce|tific)\w*|"
    r"forskning\w*|studie\w*|metaanalyse\w*|oversikts\w*|bevis\w*|vitenskap\w*)\b", re.I)
_DENIES = re.compile(r"\b(?:no|not|none|nothing|never|without|little|ingen\w*|ikke|uten|aldri|lite)\b|n['’]t\b", re.I)
_NUMBER = re.compile(r"(?<![\w.,])\d+(?:[.,]\d+)?(?![\w])")
_SENTENCE = re.compile(r"(?<=[.!?])\s+|\n+")

NOTE = (
    "[From the app, not the user: they have not got that answer yet. Check it against the results and the log above, and "
    "then send the whole answer again. Leave each sentence that holds as it is. Each finding needs its citation again, also a "
    "finding that you put in other words: without one, the user gets no link to the source. Change or take out only this:\n"
    "- A finding that says more than its result: a cause, a size, a time or a comparison that the result does not state, people "
    "it did not study, or two results of one study told as two studies. When the user is not like the people studied, one short "
    "remark is enough.\n"
    "- One side only, when the results point different ways: name both.\n"
    "- 'The study does not say': you see a short text, not the paper. Say that you don't have it.\n"
    "- A general fact about the body, fitness, injuries or studies that no result states. Take it out, or turn it into plain "
    "advice of your own.\n"
    "- Advice that differs from a finding you cite, or that leaves out the part they need to follow it: say in a few words that it "
    "differs, or change the advice.\n"
    "- Something about their log, such as a week's km, which days or how hard, that does not fit what you know about them. Check it "
    "day by day, look it up now, or take it out.\n"
    "- An offer of something that no tool here can do.\n"
    "- A result's own sentence beside your sentence about the same thing. Keep yours, in the user's language.\n"
    "- A finding they already got in this chat, when it does not answer this question.\n"
    "What you said about pain, illness or their safety stays first. Then their question gets a clear answer. Keep every useful step, day and amount, and "
    "the friendly tone. The answer gets shorter, not longer. Never make a call again that worked. Do not mention this "
    "message or that you changed something, but keep a word on what you could not find or search.{numbers}]")
UNCHECKED = (" A PubMed paper stays named as what it is, in words and not only with the link: found just now, and not reviewed by us "
             "yet.")
# They ask for a plan or an amount, and the only papers are ones that nobody here has reviewed.
_ASKS_TO_SET = re.compile(r"\b(?:set (?:it|this|that|one|me)? ?up|plan\w*|schedule|program\w*|how (?:many|much|long|high|far|often)|hvor (?:mange|mye|lenge|høyt|langt|ofte)|sett (?:det )?opp|lag)\b", re.I)
SETS_NOTHING = (" They asked for a plan or an amount: say in one plain sentence that you set no plan and no numbers from these papers, because they "
                "are not reviewed yet.")
ONE_STUDY = " {} are results of one and the same study."
NUMBERS = (" These numbers stand beside research, and are in no result, log or message: {}. Take each one out, or say that it is "
           "your own.")


def _values(text: str) -> set[float]:
    return {float(n.replace(",", ".")) for n in re.findall(r"(?<![\w.,])\d+(?:[.,]\d+)?", re.sub(r"(?<=\d),(?=\d{3}\b)", "", text))}


def _searched(messages: list[dict]) -> bool:
    """Whether a search_research result with a source stands in these messages."""
    return any(isinstance(b, dict) and b.get("type") == "tool_result" and isinstance(b.get("content"), list)
               for m in messages if isinstance(m["content"], list) for b in m["content"])


def _sources(turn: list[dict]) -> list[str]:
    """The ids of every claim and paper the searches in these messages returned."""
    return [r["source"] for m in turn if isinstance(m["content"], list) for b in m["content"]
            if isinstance(b, dict) and isinstance(b.get("content"), list) for r in b["content"] if r.get("source")]


def lost_sources(first: list[dict], second: list[dict]) -> dict | None:
    """A text block with the sources of the first answer, for a second answer
    that still speaks of research and has lost every link to it. They stand
    together at the end, because the app can't know which sentence each is for."""
    links = [c for b in first for c in b.get("citations") or []]
    if not links or any(b.get("citations") for b in second):
        return None
    text = " ".join(b["text"] for b in second if b.get("type") == "text")
    if not any(_RESEARCH.search(s) and not _DENIES.search(s) for s in _SENTENCE.split(text)):
        return None  # it gives no finding any more, or says that there is none
    once = list({c.get("source"): c for c in links}.values())
    return {"type": "text", "text": "\n\nSources:", "citations": once}


def is_about_research(reply: str, turn: list[dict]) -> bool:
    """This turn found research, or the answer speaks of it or of what the body does (then it must have come from somewhere)."""
    return _searched(turn) or bool(_RESEARCH.search(reply) or _FACT.search(reply))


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


def _texts(value) -> str:
    """Every text in these messages. Not as JSON: there a line break is "\\n", and its n hides the number after it."""
    if isinstance(value, dict):
        return " ".join(_texts(v) for v in value.values())
    if isinstance(value, list):
        return " ".join(_texts(v) for v in value)
    # A tool result is JSON in a string, with its own line breaks.
    return value.replace("\\n", " ") if isinstance(value, str) else str(value)


def note(reply: str, turn: list[dict], everything: list[dict], system: str) -> str | None:
    """What the app asks about this answer, or None when it is not about research."""
    if not reply.strip() or not is_about_research(reply, turn):
        return None
    loose = loose_numbers(reply, f"{system} {_texts(everything)}")
    papers: dict[str, list[str]] = {}
    for source in _sources(turn):
        ids = papers.setdefault(source.split(":")[0], [])
        if source not in ids:
            ids.append(source)
    same = "".join(ONE_STUDY.format(" and ".join(ids)) for paper, ids in papers.items() if paper != "pmid" and len(ids) > 1)
    asked = turn[0]["content"] if turn and isinstance(turn[0]["content"], str) else ""
    # Not beside a reviewed claim, which can carry a number, or under a plan card that the plan rules checked.
    sets_nothing = _ASKS_TO_SET.search(asked) and set(papers) == {"pmid"} and not any(conversations.cards(turn)[kind] for kind in ("proposals", "change_proposals"))
    unchecked = UNCHECKED + (SETS_NOTHING if sets_nothing else "") if "pmid" in papers else ""
    return NOTE.format(numbers=same + unchecked
                       + (NUMBERS.format(", ".join(loose[:8])) if loose else ""))
