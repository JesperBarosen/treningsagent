"""Real API check: cited answers in the history (docs/research-library.md 7.2).

    cd backend && python -m evals.citation_history <output folder>

A few cents of Claude Haiku calls and one Voyage search; nothing goes to the
database. Through the real chat loop (chat.run_turn_full, request_view,
context management), with the research_population_mentioned case's library
in memory:
  0. A direct call: a tool_result that mixes a search_result and a text block
     must be rejected (why search_research's notes go after the tool results).
  1. Turn 1 searches and cites. Turn 2 sends turn 1 back, its assistant text
     blocks still carrying `citations`: the API must accept it.
  2. Turn 3, with clear_tool_uses set to trigger at once and keep 1 tool use:
     the cited search result of turn 1 is cleared while turn 1's text still
     cites it. The API must accept it, and report the clear.
If 1 or 2 fails, chat.request_view must send earlier turns without
`citations`. Writes history-check.json and chat-cited.json (turn 1 as /chat
returns it: the qa fixture frontend/e2e/fixtures/chat-cited.json) to the
output folder, and prints a summary. Run it again when the model, the
context management or the search result shape changes.
"""

import json
import sys
import uuid
from datetime import date
from pathlib import Path

import anthropic

import chat
import env
from evals import run


class Spy:
    """The real client, keeping every response (to read context_management)."""

    def __init__(self, client):
        self.client, self.responses = client, []
        self.beta = self
        self.messages = self

    def with_options(self, **options):
        self.client = self.client.with_options(**options)
        return self

    def create(self, **kwargs):
        response = self.client.beta.messages.create(**kwargs)
        self.responses.append(response)
        return response


class Store(run.MemoryStore):
    pass


def cleared(check: dict) -> bool:
    """Whether the API says it cleared at least one tool use (else check 2 tested nothing)."""
    return any(edit.get("cleared_tool_uses", 0) >= 1 for cm in check.get("context_management") or [] if cm
               for edit in cm.get("applied_edits") or [])


def final_blocks(messages):
    return [b for b in messages[-1]["content"] if b.get("type") == "text"]


def mixed_tool_result(client) -> dict:
    """Check 0: a search_result and a text block in one tool_result."""
    messages = [
        {"role": "user", "content": "Why taper?"},
        {"role": "assistant", "content": [{"type": "tool_use", "id": "toolu_x", "name": "search_research",
                                           "input": {"query": "taper"}}]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_x", "content": [
            {"type": "search_result", "source": "a-2020:c1", "title": "A 2020", "citations": {"enabled": True},
             "content": [{"type": "text", "text": "A taper of two weeks worked best."}]},
            {"type": "text", "text": "[Notes: keyword search only.]"}]}]},
    ]
    try:
        client.messages.create(model=chat.MODEL, max_tokens=200, messages=messages,
                               tools=[{"name": "search_research", "description": "Search.",
                                       "input_schema": {"type": "object", "properties": {"query": {"type": "string"}}}}])
        return {"accepted": True}
    except anthropic.BadRequestError as e:
        return {"accepted": False, "status": e.status_code, "message": str(e.message)[:300]}


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print("usage: python -m evals.citation_history <output folder>")
        return 2
    folder = Path(argv[0])
    folder.mkdir(parents=True, exist_ok=True)
    env.load()
    client = anthropic.Anthropic()
    out = {"date": date.today().isoformat(), "model": chat.MODEL}
    out["0_mixed_tool_result"] = mixed_tool_result(client)

    case = run.load_case(run.CASES_DIR / "research_population_mentioned.json")
    store = Store()
    run.seed(store, case["seed"], date.today())
    spy = Spy(client)
    cid = str(uuid.uuid4())

    # Turn 1: search and cite.
    messages = [{"role": "user", "content": case["question"]}]
    turn1 = chat.run_turn_full(spy, store, messages, cid)
    turn1_messages = list(messages)
    cites = [c for b in final_blocks(messages) for c in (b.get("citations") or [])]
    notes = [b["text"] for m in messages if m["role"] == "user" and isinstance(m["content"], list)
             for b in m["content"] if b.get("type") == "text"]
    out["1_turn1"] = {"reply": turn1.reply, "citations": turn1.citations, "citation_errors": turn1.citation_errors,
                      "api_citations": cites, "notes_blocks": notes,
                      "tool_results": [b["content"] for m in messages if m["role"] == "user"
                                       and isinstance(m["content"], list) for b in m["content"]
                                       if b.get("type") == "tool_result"]}

    # Turn 2: the cited history goes back as it is.
    messages.append({"role": "user", "content": "What did I run in the last week?"})
    try:
        turn2 = chat.run_turn_full(spy, store, messages, cid)
        out["1_history_with_citations"] = {"ok": True, "reply": turn2.reply,
                                           "tools": [b["name"] for m in messages[len(turn1_messages):]
                                                     if m["role"] == "assistant" for b in m["content"]
                                                     if b.get("type") == "tool_use"]}
    except anthropic.APIError as e:
        out["1_history_with_citations"] = {"ok": False, "error": str(getattr(e, "message", e))[:500]}

    # Turn 3: clear old tool uses at once, keeping only the newest one.
    original = chat.CONTEXT_MANAGEMENT
    chat.CONTEXT_MANAGEMENT = {"edits": [{"type": "clear_tool_uses_20250919",
                                          "trigger": {"type": "input_tokens", "value": 1000},
                                          "keep": {"type": "tool_uses", "value": 1}}]}
    before = len(spy.responses)
    messages.append({"role": "user", "content": "Thanks. In one sentence, what did that taper research say?"})
    try:
        turn3 = chat.run_turn_full(spy, store, messages, cid)
        edits = [r.context_management.model_dump() if getattr(r, "context_management", None) else None
                 for r in spy.responses[before:]]
        out["2_cleared_cited_result"] = {"ok": True, "reply": turn3.reply, "citations": turn3.citations,
                                         "citation_errors": turn3.citation_errors, "context_management": edits}
    except anthropic.APIError as e:
        out["2_cleared_cited_result"] = {"ok": False, "error": str(getattr(e, "message", e))[:500]}
    finally:
        chat.CONTEXT_MANAGEMENT = original

    (folder / "history-check.json").write_text(json.dumps(out, indent=1, ensure_ascii=False, default=str),
                                            encoding="utf-8")
    fixture = {"reply": turn1.reply, "history": turn1_messages,
               "conversation_id": "00000000-0000-0000-0000-000000000002",
               "logged_sessions": [], "drafts": [], "proposals": [], "change_proposals": [],
               "profile_updates": [], "citations": turn1.citations}
    (folder / "chat-cited.json").write_text(json.dumps(fixture, indent=1, ensure_ascii=False), encoding="utf-8")
    print("0 mixed tool_result accepted:", out["0_mixed_tool_result"]["accepted"])
    print("turn 1 citations:", [c["claim_id"] for c in turn1.citations], "errors:", turn1.citation_errors,
          "api citations:", len(cites), "notes blocks:", len(notes))
    print("1 history with citations ok:", out["1_history_with_citations"]["ok"])
    print("2 cleared cited result ok:", out["2_cleared_cited_result"]["ok"])
    if out["2_cleared_cited_result"]["ok"]:
        print("  edits:", out["2_cleared_cited_result"]["context_management"])
    failed = failures(out, cites)
    for why in failed:
        print("FAIL:", why)
    print("FAIL" if failed else "PASS")
    return 1 if failed else 0


def failures(out: dict, cites: list) -> list[str]:
    """Why the run proves nothing or failed; empty when it passed. Turn 1 must
    cite through the API, or check 1 sent no `citations` back and tested nothing."""
    why = []
    if out["0_mixed_tool_result"]["accepted"]:
        why.append("check 0: a tool_result mixing search_result and text was accepted")
    if not cites:
        why.append("turn 1 cited nothing: check 1 tested nothing")
    if not out["1_history_with_citations"]["ok"]:
        why.append("check 1: the history with citations was rejected")
    if not out["2_cleared_cited_result"]["ok"]:
        why.append("check 2: the history with a cleared cited result was rejected")
    elif not cleared(out["2_cleared_cited_result"]):
        why.append("check 2: nothing was cleared, so it tested nothing")
    return why


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
