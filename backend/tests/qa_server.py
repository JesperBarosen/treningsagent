"""The real API for the qa flows (#220): api.app on a local Supabase database,
with a scripted coach in Claude's place and test users in Supabase Auth's. It
calls no outside service. Not a test; tests/test_db_qa_server.py covers it.

Start (from backend/, with the local database up and every migration applied):
    DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55422/postgres \\
        python -m tests.qa_server
It listens on http://127.0.0.1:8099 (NEXT_PUBLIC_API_URL in
frontend/playwright.qa.config.ts) and prints its pid. MOCK_API_PORT and QA_PORT
move it and the app it serves, as in that config. Stop it with Ctrl+C or by
stopping that pid. It refuses a database that is not on this machine.

Users: the token from frontend/e2e/layout/mock-auth.ts, for any user id
00000000-0000-4000-8000-0000000e2eXX (two hex digits) and any @example.test
email. A user is made on the first request. Every start, and POST /qa/reset,
deletes these users with all their rows.

The coach picks its script from a word in the message:
    draft     a draft card (draft_session), 10 km today
    log       logs a session with log_session; needs auto_save
    research  a reply with a citation chip, from the real library search
    remember  a note card (propose_note): "Sleeps badly before night shifts"
    recall    the notes the coach was given in this turn, or "No notes."
    profile   the training profile the coach was given, or "No profile."
    slow      waits 8 seconds, then a plain reply
    refuse    Claude declines: the turn is not stored
    error     the Claude API fails: 502
    anything else: "Reply N: <message>", where N counts the user's messages and
    card notes the coach was sent, so a lost history shows as a lower N.

"Import my plan" (POST /plans/read) is open for every test user. The script reads "Week N", and "Tue: ... 5 km" or
"... 45 min" on lines of their own; it finds no start, so the page asks for it. A text with the word "error" fails: 502.
A line it does not know is not used.

For "Why this session?": POST /plans with source "coach" and, in `context`,
{"note_ids": [id], "claim_ids": ["bosquet-2007:c1"]} gives every session a why.

Break the storage: POST /qa/storage {"broken": "save"} makes storing fail,
"all" makes loading fail too (as before the migration has run), null repairs it.
"""

import json
import os
import re
import sys
import time
from datetime import date
from typing import Literal

import anthropic
import httpx2
import jwt
import uvicorn
from anthropic.types.beta import BetaMessage
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel

from evals import local_db

HOST, PORT = "127.0.0.1", int(os.environ.get("MOCK_API_PORT", 8099))
SECRET = "layout-check-only"  # mock-auth.ts signs with it; nothing else accepts it
USER_ID = re.compile(r"00000000-0000-4000-8000-0000000e2e[0-9a-f]{2}")
OUTSIDE = ("ANTHROPIC_API_KEY", "VOYAGE_API_KEY")  # nothing here may use them

broken: str | None = None


def say(text: str, citations: list[dict] | None = None) -> list[dict]:
    return [{"type": "text", "text": text, "citations": citations}]


class ScriptedCoach:
    """Stands in for anthropic.Anthropic: the answer follows from the request."""

    def __init__(self):
        self.beta = self
        self.messages = self

    def with_options(self, **_):
        return self

    def create(self, *, messages: list[dict], system=(), **rest) -> BetaMessage:
        if "output_config" in rest and isinstance(system, str):
            return self._reading(messages[0]["content"])
        said = [m["content"] for m in messages if m["role"] == "user" and isinstance(m["content"], str)]
        words = set(re.findall(r"[a-z]+", said[-1].lower()))
        last = messages[-1]["content"]
        results = last if isinstance(last, list) else None  # the results of this turn's tool call
        if "error" in words:
            raise anthropic.APIConnectionError(request=httpx2.Request("POST", "http://127.0.0.1/scripted"))
        if "refuse" in words:
            return self._message("refusal", [])
        if "slow" in words:
            time.sleep(8)
        run = {"sport": "running", "date": date.today().isoformat(), "duration_min": 50, "effort": 6,
               "distance_km": 10.0}
        if "draft" in words:
            return self._message("end_turn", say("Here is your run, ready to save.")) if results else \
                self._call("draft_session", run)
        if "log" in words:
            return self._message("end_turn", say("Your run is logged.")) if results else self._call("log_session", run)
        if "remember" in words:
            return self._message("end_turn", say("I suggest noting that. Tap Save if you want it.")) if results else \
                self._call("propose_note", {"text": "Sleeps badly before night shifts", "kind": "reaction"})
        if "recall" in words:
            block = re.search(r"<coach_notes>\n(.*)\n</coach_notes>", "".join(b["text"] for b in system), re.S)
            return self._message("end_turn", say(block[1] if block else "No notes."))
        if "profile" in words:
            block = re.search(r"The user's training profile[^\n]*\n(.*?)\nUse it instead", "".join(b["text"] for b in system), re.S)
            return self._message("end_turn", say(block[1] if block else "No profile."))
        if "research" in words:
            if not results:
                return self._call("search_research", {"query": "taper volume before a race", "sport": "running"})
            return self._message("end_turn", self._cited(results))
        return self._message("end_turn", say(f"Reply {len(said)}: {said[-1]}"))

    def _reading(self, asked: str) -> BetaMessage:
        text = re.search(r"<plan>\n(.*)\n</plan>", asked, re.S)[1]
        if re.search(r"\berror\b", text):
            raise anthropic.APIConnectionError(request=httpx2.Request("POST", "http://127.0.0.1/scripted"))
        weeks = []
        for n, words in re.findall(r"<(\d+)>([^<\n]*)", text):
            if week := re.match(r"\s*Week (\d+)", words):
                weeks.append({"head": [int(n)], "number": int(week[1]), "sessions": []})
            elif weeks and (day := re.match(r"\s*(Mon|Tue|Wed|Thu|Fri|Sat|Sun): (.*?)(?:(\d+) (km|min))?\s*$", words)) and day[3]:
                run = {"sport": "running", "kind": "easy", "dist": int(day[3]), "unit": "km"} if day[4] == "km" else \
                    {"sport": "strength", "name": day[2].strip(), "min": int(day[3])}
                weeks[-1]["sessions"].append({"p": [int(n)], "day": day[1], **run})
        return self._message("end_turn", say(json.dumps({
            "count": "up", "start": {"how": "none"}, "weeks_said": 0, "weeks": weeks, "unused": []})))

    @staticmethod
    def _cited(results: list[dict]) -> list[dict]:
        found = [r for block in results if isinstance(block.get("content"), list) for r in block["content"]]
        if not found:
            return say("The library has nothing on that.")
        return say("A shorter, lighter taper helped trained athletes.", [{
            "type": "search_result_location", "source": found[0]["source"], "title": found[0]["title"],
            "cited_text": found[0]["content"][-1]["text"], "search_result_index": 0,
            "start_block_index": 0, "end_block_index": 1}])

    def _call(self, name: str, tool_input: dict) -> BetaMessage:
        return self._message("tool_use", [{"type": "tool_use", "id": f"toolu_{time.time_ns()}", "name": name,
                                           "input": tool_input}])

    @staticmethod
    def _message(stop_reason: str, content: list[dict]) -> BetaMessage:
        return BetaMessage.model_validate({
            "id": "msg_scripted", "type": "message", "role": "assistant", "model": "scripted",
            "content": content, "stop_reason": stop_reason, "stop_sequence": None,
            "usage": {"input_tokens": 0, "output_tokens": 0}})


def build():
    """api.app with the scripted coach, the test users and the /qa routes.
    Raises local_db.NotLocal before any connection when the database is remote."""
    local_db.require_local()
    url = os.environ["DATABASE_URL"]
    os.environ["ALLOWED_ORIGINS"] = f"http://localhost:{os.environ.get('QA_PORT', 3200)},http://localhost:3000"
    os.environ.setdefault("SUPABASE_URL", "http://localhost:54321")  # never contacted
    os.environ["CHAT_MESSAGES_PER_HOUR"] = os.environ["PLAN_READINGS_PER_DAY"] = "1000"
    os.environ["PLAN_IMPORT_USERS"] = "all"
    import api
    import auth
    import chat
    import db
    import europepmc
    import research_library
    import research_load
    # api loads the .env, which never replaces a variable that is set. Check it anyway.
    if os.environ["DATABASE_URL"] != url:
        raise local_db.NotLocal(local_db.REFUSED)
    chat.CHECK_ANSWERS = False  # the scripted coach answers by the last message, so a second look would confuse it
    for name in OUTSIDE:
        os.environ.pop(name, None)

    def no_live_search(*_args, **_kwargs):
        raise europepmc.LiveSearchError("off in the qa server")
    europepmc.search = no_live_search

    def test_user(credentials: HTTPAuthorizationCredentials | None = Depends(auth._bearer)) -> dict:
        try:
            claims = jwt.decode(credentials.credentials, SECRET, algorithms=["HS256"], audience=auth.AUDIENCE)
        except (AttributeError, jwt.InvalidTokenError):
            raise HTTPException(401, "Not signed in.") from None
        uid, email = claims["sub"], claims.get("email") or ""
        if not USER_ID.fullmatch(uid) or not email.endswith("@example.test"):
            raise HTTPException(401, "Not a qa test user.")
        with db.connect() as conn:
            db.ensure_auth_user(conn, uid)
            conn.execute("insert into public.beta_invites (email) values (%s) on conflict do nothing", (email,))
        return {"id": uid, "email": email}

    def reset() -> None:
        with db.connect() as conn:
            conn.execute("delete from auth.users where id::text ~ %s and email is null",
                         (f"^{USER_ID.pattern}$",))
            if not conn.execute("select exists (select 1 from public.research_papers) as n").fetchone()["n"]:
                papers, errors = research_load.read_all(research_library.PAPERS_DIR)
                assert not errors
                research_load.load(conn, papers, prune=False)

    def breakable(real, when: set[str]):
        def call(self, *args, **kwargs):
            if broken in when:
                with self._as_user() as conn:  # a real database error, on the real connection
                    conn.execute("select 1 from public.qa_missing_table")
            return real(self, *args, **kwargs)
        return call
    store = db.PostgresStore
    if not getattr(store, "_qa", False):
        store._qa = True
        store.append_events = breakable(store.append_events, {"save", "all"})
        for name in ("load_conversation", "latest_conversation_id", "find_chat_message"):
            setattr(store, name, breakable(getattr(store, name), {"all"}))

    class Storage(BaseModel):
        broken: Literal["save", "all"] | None

    @api.app.post("/qa/storage")
    def qa_storage(body: Storage) -> dict:
        global broken
        broken = body.broken
        return {"broken": broken}

    @api.app.post("/qa/reset")
    def qa_reset() -> dict:
        global broken
        broken = None
        reset()
        return {"reset": True}

    coach = ScriptedCoach()
    api.app.dependency_overrides[api.get_client] = lambda: coach
    api.app.dependency_overrides[auth.get_user] = test_user
    reset()
    return api.app


def main() -> int:
    try:
        app = build()
    except local_db.NotLocal as e:
        print(e, file=sys.stderr)
        return 2
    print(f"qa server on http://{HOST}:{PORT}, pid {os.getpid()}", flush=True)
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
