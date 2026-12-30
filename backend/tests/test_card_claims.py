"""The coach never says that a card waits when it made none. The answers are from
the eval runs of 24 December 2026."""

import json

import anthropic
import httpx2
import pytest

import card_claims
import chat
from conftest import FakeClient, make_message

SHIN = ("I'd skip the intervals on Wednesday. If the pain stays, see a physiotherapist.\n\nI've proposed adding the shin to your "
        "profile: inside of the shin, 3/10. It waits for you to tap Save on the card.")
MISSING = [
    SHIN,
    "I've proposed a profile update that adds your shin. It isn't saved yet: tap Save on the card to store it.",
    'I can suggest a note: "Sleeps badly before night shifts." It won\'t be remembered until you tap Save on the card.',
    "I've proposed a lighter first week. The card is waiting for you to tap Accept.",
    "Jeg har foreslått en notis om det. Den venter på at du trykker Save på kortet.",
    "It's a proposal, so it only saves when you tap Save on the card.",
    "Tap Accept when you're ready.",
    "If you want it stored, tap Save on the card.",
    "I've proposed a lighter week that could help.",
    "Trykk Godkjenn på kortet hvis det stemmer.",
    "Jeg har laget et forslag til en lettere uke.",
    "Here's a plan proposal for four weeks.",
    "Use the Save button on the card.",
    "The session is ready to save or review.",
    "Your run is ready as a draft, so you can save it or review it.",
    "If you're happy with it, tap Accept.",
]
FINE = [
    "Rest today, and see a physiotherapist if it stays.",
    "I can draft a taper plan. It would be a proposal for you to accept, not saved until you tap Accept.",
    "If you want an easier week, I can propose one and you tap Accept.",
    "You can log it yourself on the Log page and tap Save.",
    "I've suggested easy runs because your week was heavy.",
    "Save your legs for Sunday.",
    "You hit 20 km last week, so save the hard run for Sunday.",
    "Open your profile, change the days and tap Save.",
    "I could make a note of it, and you would tap Save on the card.",
    "The proposal still waits for you: tap Approve under You, then Plan rules.",
]
NO_SAVE = chat.no_card_line({"save": False})
SHIN_INPUT = {"injuries": [{"body_part": "shin", "pain": 3}]}


def call(name="propose_profile_update", tool_input=None):
    return make_message("tool_use", [{"type": "tool_use", "id": f"toolu_{name}", "name": name,
                                      "input": SHIN_INPUT if tool_input is None else tool_input}])


def say(text):
    return make_message("end_turn", [{"type": "text", "text": text}])


def run(store, *steps, history=()):
    client = FakeClient(*steps)
    messages = [*history, {"role": "user", "content": "my shin is sore, put it in my profile"}]
    return chat.run_turn_full(client, store, messages, "c1"), messages, client


def card(name, result):
    return [{"role": "user", "content": "do it"},
            {"role": "assistant", "content": [{"type": "tool_use", "id": "t0", "name": name, "input": {}}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t0", "content": json.dumps(result), "is_error": False}]},
            {"role": "assistant", "content": [{"type": "text", "text": "Tap Accept."}]}]


@pytest.mark.parametrize("reply", MISSING)
def test_an_answer_that_names_a_card_without_one_is_found(reply):
    assert card_claims.missing(reply, [], [])


@pytest.mark.parametrize("reply", FINE)
def test_other_answers_pass(reply):
    assert not card_claims.missing(reply, [], [])


def test_a_card_from_before_counts_until_it_is_settled():
    before = card("propose_program", {"proposal": True})
    says = "It isn't saved yet: tap Accept on the plan card to save it."
    assert not card_claims.missing(says, [], before)
    assert card_claims.missing(SHIN, [], before)  # a plan card has no Save
    settled = [*before, {"role": "user", "content": "[User accepted the plan: Easy, 4 weeks from 2026-12-28 (plan id 1). It is saved.]"}]
    assert card_claims.missing(says, [], settled)


def test_an_old_open_card_does_not_stand_in_for_a_new_one():
    note = card("propose_note", {"note": {"text": "Sleeps badly", "kind": "reaction"}})
    assert card_claims.missing(SHIN, [], note)
    assert not card_claims.missing("The note isn't saved yet: tap Save on the card.", [], note)
    # A new card, and a word about the old one.
    now = card("propose_plan_change", {"changes": []})[1:3]
    assert not card_claims.missing("I've proposed a shorter run: tap Accept. The note still waits for Save.", now, note)


def test_a_draft_that_is_ready_counts_as_a_save_button():
    says = "I've drafted your session: 6 km in 36 minutes. It's ready to save or review, not saved yet."
    assert card_claims.missing(says, [], []) == {"save": False}
    drafted = card("draft_session", {"sport": "running"})[1:3]
    assert not card_claims.missing(says, drafted, [])
    plan = card("propose_program", {"proposal": True})[1:3]
    assert not card_claims.missing("I've drafted a 4-week plan. It's ready to save: tap Accept.", plan, [])


def test_the_app_never_denies_a_card_that_is_still_open(store):
    before = card("propose_program", {"proposal": True})
    says = "I've proposed the plan, but it isn't saved yet: tap Accept on the plan card."
    assert card_claims.missing(says, [], before) == {"accept": True}
    turn, messages, client = run(store, say(says), say(says), history=before)
    note = client.requests[1][-1]["content"][0]["text"]
    assert "Accept is still open" in note and "do not propose it again" in note
    assert turn.reply.endswith(chat.OLD_CARD_LINE) and NO_SAVE not in turn.reply


def test_the_line_is_true_for_a_mix_of_a_new_and_an_old_card():
    now = card("propose_plan_change", {"changes": []})[1:3]
    note = card("propose_note", {"note": {"text": "Sleeps badly", "kind": "reaction"}})
    plan = card("propose_program", {"proposal": True})
    assert not card_claims.missing("I've proposed a shorter run. The note still waits for Save.", now, note)
    assert not card_claims.missing("Not yet. The plan is ready to save on the card above.", [], plan)
    assert card_claims.missing("I've drafted your run. It's ready to save.", [], plan) == {"any": False}
    # The wrong button on a real card: the line names the button, so it stays true.
    assert card_claims.missing("I've proposed a shorter run. Tap Save on the card.", now, []) == {"save": False}
    assert "Save" in chat.no_card_line({"save": False}) and "Accept" not in chat.no_card_line({"save": False})


def test_the_coach_gets_one_chance_to_make_the_card(store):
    turn, messages, client = run(store, say(SHIN), call(), say(SHIN))
    assert turn.reply == SHIN
    assert [m["role"] for m in messages] == ["user", "assistant", "user", "assistant"]  # the first answer is in no history
    assert "no tool made that card" not in json.dumps(messages)
    # The requests only grow: thinking blocks are bound to what stands before them.
    second, third = client.requests[1], client.requests[2]
    assert "no tool made that card" in json.dumps(second[-1]) and third[:len(second)] == second


def test_the_coach_can_also_answer_without_a_card(store):
    turn, messages, _ = run(store, say(SHIN), say("Skip the intervals. See a physiotherapist if it stays."))
    assert turn.reply == "Skip the intervals. See a physiotherapist if it stays." and len(messages) == 2


def test_after_a_second_wrong_answer_the_app_says_it_itself(store):
    turn, messages, client = run(store, say(SHIN), say(SHIN))
    assert turn.reply.startswith(SHIN) and turn.reply.endswith(NO_SAVE)
    assert len(client.requests) == 2 and NO_SAVE in json.dumps(messages[-1])


def test_a_refused_call_makes_no_card(store):
    turn, _, client = run(store, call(tool_input={"injuries": "shin"}), say(SHIN), say("Tell me how much it hurts, 0 to 10."))
    assert turn.reply == "Tell me how much it hurts, 0 to 10." and len(client.requests) == 3


@pytest.mark.parametrize("then", ["error", "refusal", "empty"])
def test_the_advice_is_not_lost_when_the_second_call_fails(store, then):
    class Client(FakeClient):
        def create(self, **kwargs):
            if self.requests and then == "error":
                raise anthropic.APIStatusError("no", body=None, response=httpx2.Response(
                    400, request=httpx2.Request("POST", "https://example.test")))
            return super().create(**kwargs)

    second = make_message("refusal", []) if then == "refusal" else make_message("end_turn", [])
    messages = [{"role": "user", "content": "my shin is sore"}]
    turn = chat.run_turn_full(Client(say(SHIN), second), store, messages, "c1")
    assert turn.reply.startswith(SHIN) and turn.reply.endswith(NO_SAVE) and len(messages) == 2


@pytest.mark.parametrize("then", ["error", "refusal", "empty"])
def test_the_advice_is_not_lost_when_a_call_after_the_new_card_fails(store, then):
    class Client(FakeClient):
        def create(self, **kwargs):
            if len(self.requests) >= 2 and then == "error":
                raise anthropic.APIStatusError("no", body=None, response=httpx2.Response(
                    400, request=httpx2.Request("POST", "https://example.test")))
            return super().create(**kwargs)

    last = make_message("refusal", []) if then == "refusal" else make_message("end_turn", [])
    messages = [{"role": "user", "content": "my shin is sore"}]
    turn = chat.run_turn_full(Client(say(SHIN), call(), last, last), store, messages, "c1")
    assert turn.reply == SHIN  # the card is there now, so the app adds no line
    assert [m["role"] for m in messages] == ["user", "assistant", "user", "assistant"]


def test_the_note_names_the_button_and_forbids_a_second_save(store):
    _, _, client = run(store, say(SHIN), say("Rest."))
    note = client.requests[1][-1]["content"][0]["text"]
    assert "Save" in note and "never make a call again that worked" in note


def test_the_app_adds_no_line_when_no_button_was_named(store):
    says = "I've proposed easy runs because your week was heavy."
    turn, _, _ = run(store, say(says), say(says))
    assert turn.reply == says


def test_a_real_card_costs_no_extra_call(store):
    turn, _, client = run(store, call(), say(SHIN))
    assert turn.reply == SHIN and len(client.requests) == 2


# --- What a card does not do: the nightly evals of 30 December 2026 -------------------------

NOTE_CARD = {"note_proposal": True, "stored": False, "note": {"text": "Prefers to run in the evening"}}
DRAFT_CARD = {"draft": True, "sport": "climbing", "date": "2026-12-30", "duration_min": 120, "effort": 8}


@pytest.mark.parametrize("reply", [
    "I suggest a note that replaces the morning one: \"Prefers to run in the evenings now.\" It waits for Save on the card.",
    "Until you save it, the old note (\"Prefers to run in the morning\") stays.", "The old note stays until you tap Save.",
    "It waits for Save, and it will replace the old note.", "I've updated the note about mornings."])
def test_a_new_note_does_not_replace_the_old_one(reply):
    assert "the old one stays" in card_claims.false_words(reply, card("propose_note", NOTE_CARD))
    assert card_claims.false_words(reply, []) is None  # no note in this turn


@pytest.mark.parametrize("reply", [
    "The old note about mornings stays until you change or delete it, under You, on the page \"What the coach remembers\".",
    "It does not replace the old note, which stays until you delete it.", "You can replace the old note yourself.",
    "Nothing is remembered until you tap Save. The old note stays.", "Nothing is stored until you tap Save, and the old note stays.",
    "Cycling replaces one run a week.", "The note says that cycling replaces one run a week when your knee hurts."])
def test_true_words_about_a_note_pass(reply):
    assert card_claims.false_words(reply, card("propose_note", NOTE_CARD)) is None


def test_a_draft_is_not_in_the_log():
    said = "Your V5 is the hardest send in this session, so the log now shows V5 as your top outdoor grade."
    assert "It is a draft" in card_claims.false_words(said, card("draft_session", DRAFT_CARD))
    assert card_claims.false_words(said, card("log_session", {"id": 1, **DRAFT_CARD, "draft": False})) is None
    assert card_claims.false_words("I logged both as boulders, since V grades are bouldering grades.", card("draft_session", DRAFT_CARD))
    for fine in ("I haven't logged it yet.", "The session is ready to save or review.", "Once you save it, your log now has a V5.", "Your log shows a run on Monday."):
        assert card_claims.false_words(fine, card("draft_session", DRAFT_CARD)) is None, fine


def test_a_saved_goal_beside_a_draft_is_true():
    said = "I've saved your goal of a 10 km in May, and the run is ready to save."
    assert card_claims.false_words(said, card("draft_session", DRAFT_CARD)) is None


def test_the_user_gets_the_app_s_line_when_the_second_answer_is_false_too(store):
    """Never an error or an empty answer: the second answer, with one true line under it."""
    wrong = say("I suggest a note that replaces the morning one. It waits for Save on the card.")
    turn, _, client = run(store, call("propose_note", {"text": "Prefers to run in the evening", "kind": "preference"}), wrong, wrong)
    assert turn.reply.startswith("I suggest a note") and turn.reply.endswith(card_claims.NOTE_LINE) and len(client.requests) == 3
    assert card_claims.true_words("I logged your session.", card("draft_session", DRAFT_CARD)) == [card_claims.DRAFT_LINE]


def test_false_words_about_a_card_go_back_once(store):
    turn, messages, _ = run(store, call("propose_note", {"text": "Prefers to run in the evening", "kind": "preference"}),
                                  say("I suggest a note that replaces the morning one. It waits for Save on the card."),
                                  say("I suggest a new note. It waits for Save on the card, and the old one stays until you delete it."))
    assert "the old one stays until you delete it" in turn.reply and "replaces the morning" not in json.dumps(messages)
