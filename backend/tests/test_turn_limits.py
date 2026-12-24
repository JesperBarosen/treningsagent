"""A chat turn always ends with an answer inside its time, and never saves
twice. A fake clock and a fake Claude: no waiting, no network.

The fake Claude stands in for the SDK and for Vercel: it uses up time on the
clock, stops at the request's timeout, retries as often as the client says, and
kills the request at 300 s (vercel.json)."""

import json
import random
import types
import uuid

import anthropic
import httpx2
import psycopg
import pytest
from fastapi.testclient import TestClient

import api
import chat
import tools
from conftest import FakeClient, make_message

CID = "11111111-1111-1111-1111-111111111111"
RUN = {"sport": "running", "date": "2026-11-10", "duration_min": 50, "effort": 6, "distance_km": 10.0}
THINKING = {"type": "thinking", "thinking": "hm", "signature": "sig"}
REQUEST = httpx2.Request("POST", "https://example.test")


class Killed(BaseException):
    """Vercel stops the function: no code of ours runs after this."""


class Clock:
    """In place of the `time` module in chat.py and api.py."""

    def __init__(self):
        self.now = 1000.0
        self.start = self.now

    def perf_counter(self) -> float:
        return self.now

    def spend(self, seconds: float) -> None:
        self.now = min(self.now + seconds, self.start + 300)
        if self.now >= self.start + 300:
            raise Killed

    sleep = spend

    @property
    def used(self) -> float:
        return self.now - self.start


class TimedClient(FakeClient):
    """Each scripted step is (seconds, a message or an error)."""

    def __init__(self, clock: Clock, *steps):
        super().__init__()
        self.clock, self.steps, self.retries, self.tries = clock, list(steps), 2, 0

    def with_options(self, *, max_retries: int):
        self.retries = max_retries
        return self

    def create(self, **kwargs):
        timeout = kwargs.pop("timeout", None)
        limit = 600 if timeout is None else timeout.read
        self.responses = [None]
        super().create(**kwargs)
        for left in range(self.retries, -1, -1):
            seconds, result = self.steps.pop(0)
            self.tries += 1
            self.clock.spend(min(seconds, limit))
            error = anthropic.APITimeoutError(request=REQUEST) if seconds > limit else result
            if not isinstance(error, Exception):
                return result
            if not left or isinstance(error, anthropic.BadRequestError):
                raise error


def status_error(status: int, headers: dict | None = None) -> anthropic.APIStatusError:
    kind = {400: anthropic.BadRequestError, 429: anthropic.RateLimitError}.get(status, anthropic.InternalServerError)
    return kind("no", response=httpx2.Response(status, headers=headers, request=REQUEST), body=None)


def call(name: str = "get_goals", tool_input: dict | None = None):
    return make_message("tool_use", [THINKING, {"type": "tool_use", "id": f"toolu_{uuid.uuid4().hex[:8]}",
                                                "name": name, "input": tool_input or {}}])


def say(text: str):
    return make_message("end_turn", [{"type": "text", "text": text}])


LOG = ("log_session", RUN)
DOWN = [(1, anthropic.APIConnectionError(request=REQUEST))] * 3  # all the tries of one call


@pytest.fixture
def clock(monkeypatch):
    c = Clock()
    monkeypatch.setattr(chat, "time", c)
    monkeypatch.setattr(api, "time", c, raising=False)
    return c


def run(clock, store, *steps, auto_save=True):
    client = TimedClient(clock, *steps)
    messages = [{"role": "user", "content": "Ran 10 km in 50 min, effort 6"}]
    reply = chat.run_turn(client, store, messages, CID, auto_save=auto_save)
    api_accepts(messages)
    return reply, messages, client


def api_accepts(messages: list[dict]) -> None:
    """The API's rules for a history, as it is sent in the next turn."""
    view = chat.request_view(messages)
    for m, after in zip(view, [*view[1:], None]):
        if m["role"] != "assistant":
            continue
        assert m["content"], "an empty message"
        assert any(b["type"] not in chat.THINKING_TYPES for b in m["content"]), "only thinking"
        assert all(b["text"].strip() for b in m["content"] if b["type"] == "text"), "an empty text block"
        wanted = {b["id"] for b in m["content"] if b["type"] == "tool_use"}
        given = {b["tool_use_id"] for b in after["content"] if b["type"] == "tool_result"} \
            if after and wanted else set()
        assert wanted == given, "a tool call without its result"


def sessions(store) -> int:
    return len(tools.get_history(store, 3650))


# --- The time limit --------------------------------------------------------------------

def test_a_slow_turn_ends_with_a_real_answer(clock, store):
    reply, messages, client = run(clock, store, (100, call(*LOG)), (100, call()), (39, call()),
                                  (2, call()), (20, say("Logged your 10 km run.")))
    assert reply == "Logged your 10 km run." and sessions(store) == 1
    assert clock.used <= chat.ANSWER_UNTIL_S
    last = client.calls[-1]
    assert last["tool_choice"] == {"type": "none"} and last["tools"] == client.calls[0]["tools"]
    assert last["system"] == client.calls[0]["system"]
    note = client.requests[-1][-1]
    assert note["role"] == "user" and "no more tools" in note["content"][0]["text"]
    # Only in the request: the history holds what was said and done.
    assert "no more tools" not in json.dumps(messages)
    assert "tool_choice" not in client.calls[0]


def test_a_round_that_runs_into_the_limit_still_gets_an_answer(clock, store):
    reply, _, client = run(clock, store, (10, call(*LOG)), (280, call()), (20, say("Logged.")))
    assert reply == "Logged." and sessions(store) == 1
    assert client.tries == 3 and clock.used == pytest.approx(260)  # cut at 240, and no retry of it


def test_the_first_call_can_run_into_the_limit_too(clock, store):
    reply, messages, _ = run(clock, store, (280, call()), (20, say("Sorry, that took long. Try again.")))
    assert reply.startswith("Sorry") and [m["role"] for m in messages] == ["user", "assistant"]


def test_the_last_round_is_followed_by_a_real_answer(clock, store):
    steps = [(1, call(*LOG))] + [(1, call()) for _ in range(chat.MAX_STEPS - 1)]
    reply, _, client = run(clock, store, *steps, (1, say("Here is what I found.")))
    assert reply == "Here is what I found." and sessions(store) == 1
    assert len(client.calls) == chat.MAX_STEPS + 1


def test_a_tool_that_would_start_too_late_is_not_run(clock, store, monkeypatch):
    slow = tools.run_tool

    def run_tool(store, name, tool_input):
        clock.spend(25)
        return slow(store, name, tool_input)
    monkeypatch.setattr(tools, "run_tool", run_tool)
    three = make_message("tool_use", [{"type": "tool_use", "id": f"t{i}", "name": "log_session",
                                       "input": {**RUN, "date": f"2026-11-0{i}"}} for i in (1, 2, 3)])
    reply, messages, _ = run(clock, store, (230, three), (5, say("Two are logged, the third is not.")))
    results = messages[2]["content"]
    assert [r["is_error"] for r in results] == [False, False, True] and sessions(store) == 2
    assert "saved nothing" in results[2]["content"] and clock.used <= chat.ANSWER_UNTIL_S


def test_the_clock_starts_when_the_request_comes_in(clock, store):
    """Signing in and opening the database happen before the loop."""
    def slow_store():
        clock.spend(100)
        return store
    fake = TimedClient(clock, (130, call(*LOG)), (20, call()), (20, say("Logged.")))
    api.app.dependency_overrides[api.get_client] = lambda: fake
    api.app.dependency_overrides[api.get_store] = slow_store
    try:
        res = TestClient(api.app).post("/chat", json={"message": "Ran 10 km", "auto_save": True})
    finally:
        api.app.dependency_overrides.clear()
    assert res.json()["reply"] == "Logged." and clock.used == pytest.approx(260)


# --- A model call that fails -------------------------------------------------------------

def test_a_failed_call_after_a_save_still_gets_an_answer(clock, store):
    reply, _, _ = run(clock, store, (1, call(*LOG)), *DOWN, (1, say("Logged your run.")))
    assert reply == "Logged your run." and sessions(store) == 1


def test_when_the_last_call_fails_too_the_turn_says_what_it_saved(clock, store):
    reply, messages, _ = run(clock, store, (1, call(*LOG)), *DOWN, *DOWN)
    assert reply.startswith("(stopped after a problem with the Claude API)")
    assert "the running session on 2026-11-10" in reply
    assert messages[-1] == {"role": "assistant", "content": [{"type": "text", "text": reply}]}


def test_a_capped_turn_without_a_last_answer_is_in_the_history(clock, store):
    reply, messages, _ = run(clock, store, *[(1, call())] * chat.MAX_STEPS, *DOWN)
    assert reply == f"(stopped after {chat.MAX_STEPS} tool rounds)"
    assert messages[-1] == {"role": "assistant", "content": [{"type": "text", "text": reply}]}


def test_an_error_before_any_tool_ran_is_raised(clock, store):
    for steps in (DOWN, [(1, status_error(400))], [(280, None), (280, None)]):
        with pytest.raises(anthropic.APIError):
            run(clock, store, *steps)


def test_a_retry_waits_as_long_as_the_api_asks_but_not_past_the_limit(clock, store):
    reply, _, client = run(clock, store, (1, status_error(429, {"retry-after": "30"})), (1, say("Hi.")))
    assert reply == "Hi." and clock.used == pytest.approx(32)
    clock.start = clock.now
    with pytest.raises(anthropic.RateLimitError):
        run(clock, store, (1, status_error(429, {"retry-after": "3000"})))
    with pytest.raises(anthropic.BadRequestError):  # another try won't help
        run(clock, store, (1, status_error(400)), (1, say("never")))


def test_a_model_call_that_cannot_be_logged_does_not_fail_the_turn(clock, store, monkeypatch):
    def broken(call):
        raise RuntimeError("connection lost")
    monkeypatch.setattr(store, "log_model_call", broken)
    reply, _, _ = run(clock, store, (1, call(*LOG)), (1, say("Logged.")))
    assert reply == "Logged." and sessions(store) == 1


# --- Replies the next request could not send ------------------------------------------------

CUT_CALL = {"type": "tool_use", "id": "toolu_cut", "name": "log_session", "input": {"sport": "running"}}


@pytest.mark.parametrize("content", [[THINKING, CUT_CALL], [THINKING], [{"type": "text", "text": " "}], []])
def test_a_reply_without_text_is_asked_for_once_more(clock, store, content):
    for stop_reason in ("max_tokens", "end_turn"):
        reply, messages, _ = run(clock, store, (1, make_message(stop_reason, content)), (1, say("Here it is.")))
        assert reply == "Here it is." and len(messages) == 2
        reply, messages, _ = run(clock, store, *[(1, make_message(stop_reason, content))] * 2)
        assert reply.startswith(chat.NO_TEXT) and ("cut off" in reply) == (stop_reason == "max_tokens")


@pytest.mark.parametrize("text", ["", " ", "\n\n"])
def test_a_tool_round_drops_an_empty_text_block(clock, store, text):
    log_run = {"type": "tool_use", "id": "toolu_1", "name": "log_session", "input": RUN}
    said = {"type": "text", "text": "One moment."}
    reply, messages, client = run(clock, store, (1, make_message("tool_use", [
        THINKING, {"type": "text", "text": text}, said, log_run])), (1, say("Logged.")))
    assert reply == "Logged." and sessions(store) == 1
    assert messages[1]["content"] == client.requests[1][1]["content"] == [THINKING, said, log_run]


def test_a_cut_off_reply_keeps_its_text_and_drops_the_open_call(clock, store):
    reply, messages, _ = run(clock, store, (1, make_message("max_tokens", [
        THINKING, {"type": "text", "text": "I will log"}, CUT_CALL])))
    assert reply == "I will log\n(reply cut off: hit max_tokens)" and sessions(store) == 0
    assert messages[-1]["content"] == [THINKING, {"type": "text", "text": "I will log"}]


# --- A refusal ---------------------------------------------------------------------------------

def test_a_refusal_after_a_save_names_it_and_stays_in_the_history(clock, store):
    goal = ("set_goal", {"kind": "run_pace", "band": "7_to_15km", "target_pace": 5.0})
    reply, messages, _ = run(clock, store, (1, call(*LOG)), (1, call(*goal)), (1, make_message("refusal", [])))
    assert reply.startswith("(Claude declined to answer that.)")
    assert "the running session on 2026-11-10" in reply and "run 7_to_15km at 5:00/km" in reply
    assert len(messages) == 6 and messages[-1]["content"][0]["text"] == reply


@pytest.mark.parametrize("tool", [("draft_session", RUN), ("get_goals", {}), ("log_session", {**RUN, "effort": 11})])
def test_a_refusal_after_a_draft_a_read_or_a_failed_save_names_nothing(clock, store, tool):
    reply, messages, _ = run(clock, store, (1, call(*tool)), (1, make_message("refusal", [])))
    assert reply == "(Claude declined to answer that.)" and messages == [] and sessions(store) == 0


# --- The same message sent again ------------------------------------------------------------------

@pytest.fixture
def post(clock, store):
    """post(message id, *steps) -> the answer to /chat, with auto-save on."""
    def send(message_id, *steps, **body):
        fake = body.pop("client", None) or TimedClient(clock, *steps)
        api.app.dependency_overrides[api.get_client] = lambda: fake
        api.app.dependency_overrides[api.get_store] = lambda: store
        return TestClient(api.app).post("/chat", json={
            "message": "Ran 10 km", "message_id": message_id, "auto_save": True, **body})
    yield send
    api.app.dependency_overrides.clear()


@pytest.mark.parametrize("steps, answer", [
    ([(100, call(*LOG)), (130, call()), (90, call()), (20, say("Logged."))], "Logged."),
    ([(1, call(*LOG)), *[(1, call())] * (chat.MAX_STEPS - 1), (1, say("Logged."))], "Logged."),
    ([(1, call(*LOG)), *DOWN, (1, say("Logged."))], "Logged."),
    ([(1, call(*LOG)), *DOWN, *DOWN], "(stopped after a problem with the Claude API)"),
    ([(1, call(*LOG)), (1, make_message("refusal", []))], "(Claude declined to answer that.)"),
], ids=["slow", "last-round", "failed-call", "all-failed", "refusal"])
def test_a_resend_gets_the_stored_answer_and_saves_nothing(clock, store, post, steps, answer):
    message_id = str(uuid.uuid4())
    first = post(message_id, *steps)
    assert first.status_code == 200 and first.json()["saved"] and len(first.json()["logged_sessions"]) == 1
    assert first.json()["reply"].startswith(answer)
    again = post(message_id)  # no steps: a call to Claude would fail
    assert again.json()["reply"] == first.json()["reply"] and sessions(store) == 1


def test_without_a_claim_both_sessions_stay(clock, store, post):
    """The app never deletes a session by itself: the user can remove one that is
    there twice (tests/test_overlapping_runs.py has the claim)."""
    store.claim_error = psycopg.OperationalError("down")
    message_id = str(uuid.uuid4())
    slow = TimedClient(clock, (1, call(*LOG)), (1, say("From the first.")))
    answer = slow.create

    def meanwhile(**kwargs):
        slow.create = answer
        assert post(message_id, (1, call(*LOG)), (1, say("From the resend."))).status_code == 200
        return answer(**kwargs)
    slow.create = meanwhile
    assert post(message_id, client=slow).json()["reply"] == "From the resend." and sessions(store) == 2


def test_a_turn_that_saved_goes_after_another_devices_turn(clock, store, post):
    """A 409 would ask the user to send it again, and save it twice."""
    first = post(str(uuid.uuid4()), (1, say("Hi."))).json()
    chat_ = {"conversation_id": first["conversation_id"], "history": first["history"], "stored": True}
    slow = TimedClient(clock, (1, call(*LOG)), (1, say("Logged.")))
    answer = slow.create

    def other_device(**kwargs):
        slow.create = answer
        post(str(uuid.uuid4()), (1, say("From the PC.")), message="Hello", **chat_)
        return answer(**kwargs)
    slow.create = other_device
    res = post(str(uuid.uuid4()), client=slow, **chat_)
    assert res.status_code == 200 and res.json()["reload"] and sessions(store) == 1
    said = [e["content"] for e in store.chats[first["conversation_id"]] if isinstance(e["content"], str)]
    assert said == ["Ran 10 km", "Hello", "Ran 10 km"]
    api_accepts(res.json()["history"])


def test_a_turn_that_saved_goes_after_several_turns(clock, store, post, monkeypatch):
    """Another turn can land between the reload of the chat and the save."""
    first = post(str(uuid.uuid4()), (1, say("Hi."))).json()
    cid, real, left = first["conversation_id"], store.append_events, [3]

    def append(conversation_id, base, events, create):
        if left[0]:
            left[0] -= 1
            real(cid, len(store.chats[cid]), [{"role": "user", "content": f"Hello {left[0]}", "ui": {"kind": "user"}},
                                              {"role": "assistant", "content": [{"type": "text", "text": "Hi."}],
                                               "ui": {"kind": "agent"}}], create=False)
        return real(conversation_id, base, events, create)
    monkeypatch.setattr(store, "append_events", append)
    body = {"conversation_id": cid, "history": first["history"], "stored": True}
    res = post(str(uuid.uuid4()), (1, call(*LOG)), (1, say("Logged.")), **body)
    assert res.status_code == 200 and res.json()["saved"] and sessions(store) == 1
    left[0] = 1  # a turn that saved nothing can be sent again
    assert post(str(uuid.uuid4()), (1, say("Hi.")), **body).status_code == 409


# --- Any turn ---------------------------------------------------------------------------------------

def random_step(rng: random.Random):
    seconds = rng.choice([1, 3, 30, 90, 200, 700]) * rng.uniform(0.5, 1)
    kind = rng.random()
    if kind < 0.6:
        message = call(*rng.choice([LOG, ("get_goals", {}), ("log_session", {**RUN, "effort": 11})]))
        if rng.random() < 0.3:  # an empty text before the tool call
            thinking, tool = [b.to_dict() for b in message.content]
            message = make_message("tool_use", [thinking, {"type": "text", "text": rng.choice(["", " "])}, tool])
        return seconds, message
    if kind < 0.8:
        return seconds, rng.choice([anthropic.APIConnectionError(request=REQUEST), status_error(400),
                                    status_error(529), status_error(429, {"retry-after": "20"})])
    if kind < 0.9:
        return seconds, make_message(rng.choice(["max_tokens", "end_turn"]),
                                     rng.choice([[], [THINKING], [THINKING, CUT_CALL]]))
    return seconds, rng.choice([say("Done."), make_message("refusal", [])])


@pytest.mark.parametrize("seed", range(300))
def test_any_turn_ends_in_time_with_an_answer_or_an_error_before_a_save(monkeypatch, seed):
    from conftest import FakeStore
    rng, clock, store = random.Random(seed), Clock(), FakeStore()
    monkeypatch.setattr(chat, "time", clock)
    tool = tools.run_tool

    def run_tool(*args):
        clock.spend(rng.choice([0, 0, 1, 15]))
        return tool(*args)
    monkeypatch.setattr(tools, "run_tool", run_tool)
    client = TimedClient(clock, *[random_step(rng) for _ in range(60)])
    messages = [{"role": "user", "content": "Ran 10 km"}]
    try:
        turn = chat.run_turn_full(client, store, messages, CID, auto_save=True)
    except anthropic.APIError:
        assert sessions(store) == 0 and len(messages) == 1  # nothing saved, so a resend is safe
        assert clock.used <= chat.ANSWER_UNTIL_S + 1
        return
    assert clock.used <= chat.ANSWER_UNTIL_S + 1 and turn.reply.strip()
    api_accepts(messages)
    if messages:
        assert messages[-1]["role"] == "assistant"
    # Every saved session is in the history, so the user has its card.
    assert len(api.logged_sessions(messages)) == sessions(store)
