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
]
FINE = [
    "Rest today, and see a physiotherapist if it stays.",
    "I can draft a taper plan. It would be a proposal for you to accept, not saved until you tap Accept.",
    "If you want an easier week, I can propose one and you tap Accept.",
    "You can log it yourself on the Log page and tap Save.",
    "I've suggested easy runs because your week was heavy.",
    "Save your legs for Sunday.",
]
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


def test_the_coach_gets_one_chance_to_make_the_card(store):
    turn, messages, client = run(store, say(SHIN), call(), say(SHIN))
    assert turn.reply == SHIN
    assert [m["role"] for m in messages] == ["user", "assistant", "user", "assistant"]  # the first answer is in no history
    assert "no tool made a card" not in json.dumps(messages)
    # The requests only grow: thinking blocks are bound to what stands before them.
    second, third = client.requests[1], client.requests[2]
    assert "no tool made a card" in json.dumps(second[-1]) and third[:len(second)] == second


def test_the_coach_can_also_answer_without_a_card(store):
    turn, messages, _ = run(store, say(SHIN), say("Skip the intervals. See a physiotherapist if it stays."))
    assert turn.reply == "Skip the intervals. See a physiotherapist if it stays." and len(messages) == 2


def test_after_a_second_wrong_answer_the_app_says_it_itself(store):
    turn, messages, client = run(store, say(SHIN), say(SHIN))
    assert turn.reply.startswith(SHIN) and turn.reply.endswith(chat.NO_CARD_LINE)
    assert len(client.requests) == 2 and chat.NO_CARD_LINE in json.dumps(messages[-1])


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
    assert turn.reply.startswith(SHIN) and turn.reply.endswith(chat.NO_CARD_LINE) and len(messages) == 2


def test_a_real_card_costs_no_extra_call(store):
    turn, _, client = run(store, call(), say(SHIN))
    assert turn.reply == SHIN and len(client.requests) == 2
