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


def open_before(earlier: list[dict]) -> set[str]:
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
    before = open_before(earlier)
    if not buttons:
        if here or (before and not made):
            return {}
        if not draft or (before and "save" not in before):
            return {"any": False}
        buttons = {"save"}
    if not made or here:  # a card from this turn is what "I've proposed" is about
        buttons -= here | before
    return {button: button in before for button in buttons}


# What the answer may not say about a card: a new note stands beside the old one, and a draft is not in the log.
# What it replaces must be a note: "the note says that cycling replaces one run a week" is true.
_REPLACES = re.compile(r"\b(?:replac(?:es?|ing)|overwrit(?:es?|ing)|erstatter) (?:(?:the|your|that|this|den|det|ditt|an?|et) )?(?:[\w-]+ ){0,2}?(?:notes?|(?:old|morning|earlier|existing|previous|first) one|it|notat\w*)\b", re.I)
_CHANGED_NOTE = re.compile(r"\bI(?:'ve| have) (?:now )?(?:updated|changed|fixed|corrected|deleted|removed)\b[^.!?]{0,30}\bnotes?\b", re.I)
_OLD_STAYS = r"\b(?:old|earlier|existing|previous|current|gamle)\b[^.!?]*\b(?:stays?|remains?|blir)\b"
_UNTIL_SAVED = r"\b(?:until|till|til) (?:you|du)(?:'ve| have| har)? (?:tap |press |trykker )?(?:save|lagre)\w*"
_STAYS_UNTIL_SAVED = re.compile(rf"^\W*{_UNTIL_SAVED}[^.!?]*{_OLD_STAYS}|{_OLD_STAYS} (?:(?:there|as it is|in place) )?{_UNTIL_SAVED}", re.I)
_NEGATED = re.compile(r"\b(?:not|no|never|nothing|ikke|ingen|aldri)\b|n't\b|\byou (?:can |may )?(?:replace|overwrite)\b", re.I)
_IN_THE_LOG = re.compile(r"\b(?:your|the) log now (?:shows?|has|holds?|counts?)\b|\bnow in (?:your|the) log\b|\bI(?:'ve| have)?(?: now| also)? (?:logged|saved)\b(?! (?:(?:your|the|a|this|that|both|new) ){0,2}(?:\w+ )?(?:goals?|notes?|profile|preferences?|plan)\b)", re.I)
_LATER = re.compile(r"\b(?:once|when|after|if|until|når|hvis)\b", re.I)


NOTE_LINE = "(The new note does not change an old one. You can change or delete notes under You, on the page \"What the coach remembers\".)"
DRAFT_LINE = "(This session is a draft. It is not in your log until you save it.)"


def _false(reply: str, turn: list[dict]) -> tuple[bool, bool]:
    """Whether the answer says that a new note replaces an old one, and whether it says that a draft is in the log."""
    found = conversations.cards(turn)
    sentences = re.split(r"(?<=[.!?])\s+|\n+", reply.replace("’", "'").replace("*", ""))
    note = bool(found["note_proposals"]) and any(
            _CHANGED_NOTE.search(s) or _STAYS_UNTIL_SAVED.search(s)
            or _REPLACES.search(s) and not _NEGATED.search(s) for s in sentences)
    draft = bool(found["drafts"]) and not found["logged_sessions"] and any(_IN_THE_LOG.search(s) and not _LATER.search(s) for s in sentences)
    return note, draft


def true_words(reply: str, turn: list[dict]) -> list[str]:
    """The app's lines to the user under an answer that still says it (false_words)."""
    return [text for is_false, text in zip(_false(reply, turn), (NOTE_LINE, DRAFT_LINE)) if is_false]


def false_words(reply: str, turn: list[dict]) -> str | None:
    """The app's note to Claude about an answer that says of a card from this turn what the card does not do, or None."""
    note, draft = _false(reply, turn)
    said = []
    if note:
        said.append("that a new note replaces or changes an old one. It does not: Save adds the new note, and the old one stays, "
                    "also after Save, until the user changes or deletes it under You, on the page \"What the coach remembers\"")
    if draft:
        said.append("that the session is in the log. It is a draft: nothing is in the log until the user saves it")
    if not said:
        return None
    return ("[From the app, not the user: your answer says " + "; and ".join(said) + ". They did not get that answer. Never make a call "
            "again that worked. Write the whole answer again with this put right, keep the rest, and do not mention this message.]")
