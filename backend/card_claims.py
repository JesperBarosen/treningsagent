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
_BUTTON = r"\b(?P<button>Save|Accept|Approve|Lagre|Godta|Godkjenn)\b"  # with a capital: "save your legs" is no button
_TAP = re.compile(r"\b(?i:tap|press|click|hit|use|trykk\w*|klikk\w*|bruk)\b[^\n]{0,25}?" + _BUTTON)
_WAITS = re.compile(r"\b(?i:wait\w*|venter)\b[^\n]{0,40}?" + _BUTTON)
_MADE = re.compile(r"\bI(?:'ve| have)(?: also| now)? (?:proposed|drafted|(?:suggested|put)(?= (?:a|the|this) (?:note|card)))\b|"
                   r"\bhere(?:'s| is) (?:a|the|your) (?:\w+ ){0,3}(?:proposal|draft)\b|"
                   r"\bjeg har (?:også |nå )?(?:foreslått|laget (?:et|en) (?:forslag|utkast))\b", re.I)
# A session draft is often announced without its button.
_DRAFT = re.compile(r"\bready (?:to save|as a draft)\b|\bI(?:'ve| have)(?: also| now)? drafted (?:your|the|a|this)\b(?!.*\bplan\b)|"
                    r"\bklar (?:til (?:å )?lagr\w+|som utkast)\b", re.I)
_CARD = re.compile(r"\b(?:card|kort(?:et)?)\b", re.I)
_MAYBE = re.compile(r"\b(?:would|could|once i|when i|ville|kunne)\b", re.I)  # what could be
_ELSEWHERE = re.compile(r"^\W*(?:if you|hvis du)\b.*\b(?:I can|I'll|let me|jeg kan)\b|\b(?:page|form|siden|skjema\w*|plan rules)\b|"
                        r"\b(?:open|go to|edit|åpne|gå til)\b.*\bprofil", re.I)  # an offer, or a button on a page
_SAME = {"lagre": "save", "godta": "accept", "godkjenn": "approve"}
_SETTLED = re.compile(r"\[User (?:(saved|dismissed) the (?:draft|profile change|note)|(accepted|dismissed) the plan|"
                      r"(approved|chose not))")


def _named(reply: str) -> tuple[set[str], bool, bool]:
    """The buttons the answer points to, whether it says that it proposed something now,
    and whether it says that a session draft is ready."""
    buttons, made, draft = set(), False, False
    for sentence in re.split(r"(?<=[.!?])\s+|\n+", reply.replace("’", "'").replace("*", "")):
        made = made or bool(_MADE.search(sentence))
        draft = draft or bool(_DRAFT.search(sentence))
        if _MAYBE.search(sentence) or (_ELSEWHERE.search(sentence) and not _CARD.search(sentence)):
            continue
        for found in (_TAP.search(sentence), _WAITS.search(sentence)):
            if found:
                button = found["button"].lower()
                buttons.add(_SAME.get(button, button))
    return buttons, made, draft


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


def missing(reply: str, turn: list[dict], earlier: list[dict]) -> dict[str, bool]:
    """The buttons `reply` names with no card for them from this turn, and for each
    whether an earlier turn left such a card open; "any" when it names no button and
    only says that it proposed something. An open card from before is enough, but not
    for something the answer says it proposed now: then the coach has to say which."""
    buttons, made, draft = _named(reply)
    if not (buttons or made or draft):
        return {}
    here = {BUTTONS[kind] for kind, found in conversations.cards(turn).items() if found and kind in BUTTONS}
    before = _open_before(earlier)
    if not buttons:
        if here or (before and not made):
            return {}
        if not draft or (before and "save" not in before):
            return {"any": False}
        buttons = {"save"}
    if not made or here:  # a card from this turn is what "I've proposed" is about
        buttons -= here | before
    return {button: button in before for button in buttons}
