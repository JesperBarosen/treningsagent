"""Whether an answer names a card that does not exist.

The app shows a card only for a tool result (conversations.cards). Now and then
the coach writes "tap Save on the card" and never calls the tool, and a sentence
in the prompt does not stop that (2 of 30 eval runs on 24 December 2026). So the
chat loop checks the answer here, with simple patterns in English and Norwegian.
A miss leaves the answer as it is; a false alarm costs one more model call.
"""

import re

import conversations

# The button of each card, by list in conversations.cards. A logged session has none that saves.
BUTTONS = {"drafts": "save", "profile_updates": "save", "note_proposals": "save",
           "proposals": "accept", "change_proposals": "accept", "rule_proposals": "approve"}
_BUTTON = r"(?P<button>save|accept|approve|lagre|godta)\b"
_TAP = re.compile(r"\b(?:tap|press|click|hit|trykk\w*|klikk\w*)\b[^\n]{0,25}?\b" + _BUTTON, re.I)
_WAITS = re.compile(r"\b(?:wait\w*|venter)\b[^\n]{0,40}?\b(?P<button>Save|Accept|Approve|Lagre|Godta)\b")
_MADE = re.compile(r"\bI(?:'ve| have)(?: also| now)? (?:proposed|drafted|(?:suggested|put)(?= (?:a|the|this) (?:note|card)))\b|"
                   r"\bjeg har (?:også |nå )?foreslått\b", re.I)
# What could be, or a button on a page: no card is named.
_NOT_A_CARD = re.compile(r"^\W*(?:if you|hvis du)\b|\b(?:would|could|once i|when (?:i|a|the|you)|page|form|ville|kunne|siden|skjema\w*)\b", re.I)
_SAME = {"lagre": "save", "godta": "accept"}
_SETTLED = re.compile(r"\[User (?:(saved|dismissed) the (?:draft|profile change|note)|(accepted|dismissed) the plan|"
                      r"(approved|chose not))")


def _named(reply: str) -> set[str]:
    """The buttons the answer points to, and "any" for a card with no button named."""
    out = set()
    for sentence in re.split(r"(?<=[.!?])\s+|\n+", reply.replace("’", "'").replace("*", "")):
        if _NOT_A_CARD.search(sentence):
            continue
        for found in (_TAP.search(sentence), _WAITS.search(sentence)):
            if found:
                button = found["button"].lower()
                out.add(_SAME.get(button, button))
        if _MADE.search(sentence):
            out.add("any")
    return out


def _open_before(earlier: list[dict]) -> set[str]:
    """The buttons of the cards in earlier turns that the user has not settled."""
    left = dict.fromkeys(BUTTONS.values(), 0)
    turn: list[dict] = []

    def close_turn() -> None:
        for kind, found in conversations.cards(turn).items():
            if kind in BUTTONS:
                left[BUTTONS[kind]] += len(found)
        turn.clear()

    for message in earlier:
        if message["role"] == "user" and isinstance(message["content"], str):
            close_turn()
            if done := _SETTLED.match(message["content"]):
                button = "save" if done[1] else "accept" if done[2] else "approve"
                left[button] = max(left[button] - 1, 0)
        turn.append(message)
    close_turn()
    return {button for button, n in left.items() if n}


def missing(reply: str, turn: list[dict], earlier: list[dict]) -> bool:
    """Whether `reply` names a card that neither this turn's tools made nor an
    earlier turn left open."""
    named = _named(reply)
    if not named:
        return False
    there = {BUTTONS[kind] for kind, found in conversations.cards(turn).items() if found and kind in BUTTONS}
    there |= _open_before(earlier)
    return not there if named == {"any"} else bool(named - {"any"} - there)
