"""alerts.py: what reaches Sentry when the app fails, and what never does. The API runs in a real server here, and a false
Sentry keeps the raw bytes, so a test looks at what left and not at what we meant to send."""

import contextlib
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import anthropic
import httpx
import httpx2
import psycopg
import pytest
import uvicorn
from conftest import FakeClient, make_message
from fastapi import HTTPException

import alerts
import api
import chat
import conversations
import db
import limits
import tools

CHAT = "my left kneecap hurts since the divorce"
INJURY = "stress fracture in the pelvis"
EMAIL = "kari.nordmann@example.com"
TOKEN = "eyJhbGciOiJIUzI1NiJ9.c2VjcmV0.c2lnbmF0dXJl"
PRIVATE = [CHAT, INJURY, EMAIL, TOKEN, "kneecap", "pelvis", "nordmann", "c2VjcmV0"]
TEXT = " / ".join(PRIVATE)


class Sentry:
    """Keeps every byte that arrives: the address, the headers and the body."""

    def __init__(self):
        self.raw: list[bytes] = []
        box = self.raw

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["content-length"]))
                box.append(f"{self.path}\n{self.headers}\n".encode() + body)
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.dsn = f"http://publickey@127.0.0.1:{self.server.server_port}/42"

    def events(self) -> list[dict]:
        return [json.loads(raw.decode().strip().splitlines()[-1]) for raw in self.raw]


@pytest.fixture
def sentry(monkeypatch):
    found = Sentry()
    monkeypatch.setenv("SENTRY_DSN", found.dsn)
    yield found
    found.server.shutdown()


@pytest.fixture(scope="module")
def address():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(api.app, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.02)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(10)


@pytest.fixture
def app(address, store):
    """Calls the API as the browser does. `app.claude` is what Claude answers next."""
    class App:
        claude = FakeClient()

        def ask(self, method: str, path: str, **more):
            headers = {"authorization": f"Bearer {TOKEN}", "origin": "http://localhost:3000", "cookie": f"mail={EMAIL}",
                       "content-type": "application/json"}
            return httpx.request(method, address + path, headers=headers, timeout=30, **more)

        def chat(self, message: str = CHAT):
            return self.ask("POST", "/chat", json={"message": message})
    found = App()
    api.app.dependency_overrides[api.get_client] = lambda: found.claude
    api.app.dependency_overrides[api.get_store] = lambda: store
    yield found
    api.app.dependency_overrides.clear()


def raises(error):
    def fail(*args, **kwargs):
        private = TEXT  # noqa: F841 (a variable where it fails, which Sentry's own library sends)
        raise error
    return fail


def down(status: int = 529) -> anthropic.APIStatusError:
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages", content=TEXT, headers={"x-api-key": TOKEN})
    return anthropic.InternalServerError(TEXT, response=httpx2.Response(status, request=request, text=TEXT), body={"message": TEXT})


def one(sentry) -> dict:
    """The one event. Waits a little: it leaves after the answer."""
    end = time.time() + 5
    while not sentry.raw and time.time() < end:
        time.sleep(0.02)
    time.sleep(0.2)  # a second one would come now
    assert len(sentry.raw) == 1
    return sentry.events()[0]


def nothing(sentry) -> None:
    time.sleep(0.4)
    assert sentry.raw == []


def tool_use(name: str, tool_input: dict):
    return make_message("tool_use", [{"type": "tool_use", "id": "t1", "name": name, "input": tool_input}])


SAY = make_message("end_turn", [{"type": "text", "text": "Hi!"}])


# --- E1: nothing private leaves ------------------------------------------------------------------------------------------

def crash(app, store, monkeypatch):
    monkeypatch.setattr(type(store), "plans", raises(RuntimeError(TEXT)), raising=False)
    return app.ask("GET", "/plans")


def database(app, store, monkeypatch):
    monkeypatch.setattr(type(store), "sessions_since", raises(psycopg.errors.CheckViolation(TEXT)), raising=False)
    return app.ask("GET", "/sessions?days=56&note=" + EMAIL)


def not_saved(app, store, monkeypatch):
    app.claude, store.save_error = FakeClient(SAY), psycopg.OperationalError(TEXT)
    return app.chat()


def not_loaded(app, store, monkeypatch):
    app.claude, store.load_error = FakeClient(SAY), psycopg.OperationalError(TEXT)
    return app.ask("POST", "/chat", json={"message": CHAT, "history": [], "conversation_id": "22222222-2222-2222-2222-222222222222"})


def claude(app, store, monkeypatch):
    monkeypatch.setattr(chat, "CALL_TRIES", 1)
    app.claude = FakeClient()
    app.claude.create = raises(down())
    return app.chat()


def stopped(app, store, monkeypatch):
    """A tool ran, and then Claude is gone: the user gets "(stopped after ...)"."""
    monkeypatch.setattr(chat, "CALL_TRIES", 1)
    calls = []

    def create(**kwargs):
        calls.append(1)
        if len(calls) == 1:
            return tool_use("get_history", {"days": 7})
        raise down()
    app.claude = FakeClient()
    app.claude.create = create
    return app.chat()


def cut_off(app, store, monkeypatch):
    app.claude = FakeClient(make_message("max_tokens", [{"type": "text", "text": f"Rest, because {TEXT}"}]))
    return app.chat()


def tool(app, store, monkeypatch):
    monkeypatch.setattr(tools, "run_tool", raises(psycopg.errors.NotNullViolation(TEXT)))
    app.claude = FakeClient(tool_use("get_history", {"days": 7}), SAY)
    return app.chat()


def no_answer_yet(app, store, monkeypatch):
    monkeypatch.setattr(api, "_answer", lambda *a: (_ for _ in ()).throw(HTTPException(503, TEXT)))
    return app.chat()


FAULTS = {crash: (500, "RuntimeError", "GET /plans"), database: (500, "psycopg.CheckViolation", "GET /sessions"),
          not_saved: (200, "Chat not saved (psycopg.OperationalError)", "POST /chat"),
          not_loaded: (200, "Chat not loaded (psycopg.OperationalError)", "POST /chat"),
          claude: (502, "HTTP 502 (anthropic.InternalServerError)", "POST /chat"),
          stopped: (200, "Coach answer stopped (anthropic.InternalServerError)", "POST /chat"),
          cut_off: (200, "Coach answer cut off", "POST /chat"),
          tool: (200, "Tool failed (psycopg.NotNullViolation)", "POST /chat"),
          no_answer_yet: (503, "HTTP 503 (fastapi.HTTPException)", "POST /chat")}


@pytest.mark.parametrize("fault", FAULTS, ids=lambda f: f.__name__)
def test_one_event_that_says_what_and_where_and_nothing_private(fault, app, store, sentry, monkeypatch):
    status, kind, route = FAULTS[fault]
    monkeypatch.setenv("VERCEL_GIT_COMMIT_SHA", "a1b2c3")
    answer = fault(app, store, monkeypatch)
    assert answer.status_code == status, answer.text
    event = one(sentry)
    assert event["exception"]["values"][0]["type"] == kind and event["transaction"] == route and event["release"] == "a1b2c3"
    frames = event["exception"]["values"][0]["stacktrace"]["frames"]
    assert frames and all(f["filename"].endswith(".py") and f["lineno"] > 0 for f in frames)
    for private in PRIVATE:
        assert private.encode() not in sentry.raw[0]


def test_the_event_has_these_fields_and_no_other(app, store, sentry, monkeypatch):
    crash(app, store, monkeypatch)
    event = one(sentry)
    assert set(event) == {"event_id", "timestamp", "platform", "level", "transaction", "exception", "tags", "sdk"}
    assert set(event["exception"]["values"][0]) == {"type", "stacktrace"} and set(event["tags"]) == {"request_id"}
    assert all(set(f) == {"filename", "lineno", "in_app"} for f in event["exception"]["values"][0]["stacktrace"]["frames"])
    assert event["sdk"]["settings"] == {"infer_ip": "never"}
    # As Sentry's own library sends it: an address with the project, a head, the type of the part, and the part.
    path, *_ = sentry.raw[0].decode().splitlines()
    head, part, _ = sentry.raw[0].decode().strip().splitlines()[-3:]
    assert path == "/api/42/envelope/" and "sentry_key=publickey" in sentry.raw[0].decode()
    assert json.loads(head)["event_id"] == event["event_id"] and json.loads(part) == {"type": "event"}


def test_a_route_with_an_id_is_the_route_of_the_code(app, store, sentry, monkeypatch):
    monkeypatch.setattr(type(store), "load_conversation", raises(psycopg.OperationalError(TEXT)))
    assert app.ask("GET", "/conversations/22222222-2222-2222-2222-222222222222").status_code == 503
    assert one(sentry)["transaction"] == "GET /conversations/{conversation_id}"
    assert b"22222222" not in sentry.raw[0]


# --- E2, E3 --------------------------------------------------------------------------------------------------------------

def test_two_faults_in_one_request_are_one_event(app, store, sentry, monkeypatch):
    store.save_error = psycopg.OperationalError(TEXT)
    monkeypatch.setattr(tools, "run_tool", raises(psycopg.OperationalError(TEXT)))
    app.claude = FakeClient(tool_use("get_history", {"days": 7}), SAY)
    assert app.chat().json()["saved"] is False
    assert one(sentry)["exception"]["values"][0]["type"].startswith("Tool failed")


def test_the_browser_can_read_the_answer_to_a_crash(app, store, sentry, monkeypatch):
    """Else the app takes it for a lost connection, and reports it once more."""
    answer = crash(app, store, monkeypatch)
    assert answer.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert answer.json() == {"detail": "Something went wrong on our side. Try again."}
    one(sentry)


@pytest.mark.parametrize("ask", [
    lambda app: app.chat(), lambda app: app.ask("GET", "/health"), lambda app: app.ask("GET", "/no-such-page"),
    lambda app: app.ask("POST", "/chat", json={"message": ""}),
    lambda app: app.ask("GET", "/conversations/22222222-2222-2222-2222-222222222222")], ids=["an answer", "health", "404", "422", "a chat that is gone"])
def test_what_is_no_fault_of_ours_sends_nothing(ask, app, store, sentry):
    app.claude = FakeClient(SAY)
    assert ask(app).status_code < 500
    nothing(sentry)


def test_a_usage_limit_sends_nothing(app, store, sentry, monkeypatch):
    monkeypatch.setattr(limits, "check_chat", raises(limits.LimitHit(503, {"limit": "monthly_budget"})))
    assert app.chat().json() == {"limit": "monthly_budget"}
    nothing(sentry)


def test_a_wrong_token_sends_nothing(app, store, sentry):
    api.app.dependency_overrides.pop(api.get_store)
    assert app.ask("GET", "/sessions").status_code == 401
    nothing(sentry)


def test_a_model_call_that_works_at_the_second_try_sends_nothing(app, store, sentry, monkeypatch):
    monkeypatch.setattr(chat, "_retry_wait", lambda e, attempt: 0)
    answers = [down(), SAY]

    def create(**kwargs):
        if isinstance(now := answers.pop(0), Exception):
            raise now
        return now
    app.claude = FakeClient()
    app.claude.create = create
    assert app.chat().json()["reply"] == "Hi!"
    nothing(sentry)


# --- E4, E5 --------------------------------------------------------------------------------------------------------------

def test_a_sentry_that_never_answers_costs_the_user_nothing(app, store, monkeypatch):
    with socket.socket() as silent:  # it takes the call and says nothing
        silent.bind(("127.0.0.1", 0))
        silent.listen()
        monkeypatch.setenv("SENTRY_DSN", f"http://key@127.0.0.1:{silent.getsockname()[1]}/42")
        monkeypatch.setattr(alerts, "SEND_S", 8.0)  # far more than an answer takes, also on a busy machine
        start = time.perf_counter()
        assert app.ask("GET", "/health").status_code == 200
        assert time.perf_counter() - start < 4
        start = time.perf_counter()
        assert crash(app, store, monkeypatch).status_code == 500
        assert time.perf_counter() - start < 4  # before the send is over
        silent.settimeout(5)
        silent.accept()  # it was asked


@pytest.mark.parametrize("dsn", ["", "  ", "not an address", "https://o1.ingest.de.sentry.io/42", "https://key@o1.ingest.de.sentry.io/", "https://key@[broken/42"])
def test_without_a_good_key_nothing_is_sent(dsn, app, store, monkeypatch):
    monkeypatch.setenv("SENTRY_DSN", dsn)
    sent = []
    async def send(to, body):
        sent.append(to)
    monkeypatch.setattr(alerts, "_send", send)
    assert crash(app, store, monkeypatch).status_code == 500
    time.sleep(0.2)  # it is sent after the answer
    assert sent == []
    monkeypatch.setenv("SENTRY_DSN", "https://key@o1.ingest.de.sentry.io/42")  # with a good one it is
    assert crash(app, store, monkeypatch).status_code == 500
    time.sleep(0.2)
    assert sent == [("https://o1.ingest.de.sentry.io/api/42/envelope/", "key")]


@pytest.mark.parametrize("error, told", [(psycopg.errors.CheckViolation, True), (psycopg.errors.NotNullViolation, True),
                                         (psycopg.errors.UniqueViolation, False), (psycopg.errors.ForeignKeyViolation, False)])
def test_a_save_that_the_database_refused_is_told_when_it_is_our_fault(error, told, app, store, sentry, monkeypatch):
    """db.py turns it into a ValueError, so the user gets a 422 and nobody else would know."""
    real = db.PostgresStore.__new__(db.PostgresStore)
    real._sharing, real._shared, real.conn = False, None, None
    monkeypatch.setattr(real, "_begin", contextlib.nullcontext)
    monkeypatch.setattr(real, "_without_missing_columns", lambda row: row)
    monkeypatch.setattr(real, "_insert", raises(error(TEXT)), raising=False)
    monkeypatch.setattr(type(store), "insert_session", lambda self, *a, **k: real.insert_session(*a, **k), raising=False)
    answer = app.ask("POST", "/sessions", json={"sport": "running", "date": "2026-12-01", "duration_min": 30, "effort": 5})
    assert answer.status_code == 422, answer.text
    if told:
        assert one(sentry)["exception"]["values"][0]["type"] == f"Save refused (psycopg.{error.__name__})"
    else:
        nothing(sentry)


def test_the_address_from_the_key(monkeypatch):
    monkeypatch.setenv("SENTRY_DSN", "https://abc@o1.ingest.de.sentry.io/4509")
    assert alerts._dsn() == ("https://o1.ingest.de.sentry.io/api/4509/envelope/", "abc")


def test_outside_a_request_nothing_happens(sentry, store):
    """The evals and the scripts run the coach without a request."""
    alerts.note(RuntimeError(TEXT))
    store.save_error = psycopg.OperationalError(TEXT)
    chat_ = conversations.Chat("22222222-2222-2222-2222-222222222222", [], [])
    conversations.save_turn(store, chat_, [{"role": "user", "content": "hi", "ui": {"kind": "user"}}])
    nothing(sentry)
