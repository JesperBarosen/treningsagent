"""Run the eval cases against the real agent, Claude API and database.

    cd backend && uv run python -m evals.run [case_id ...] [--repeat N]
    cd backend && uv run python -m evals.run --judge-check
    cd backend && uv run python -m evals.run --label baseline   (writes evals/results/<date>-baseline.json)
    cd backend && uv run python -m evals.run --resume baseline  (finishes a run that stopped)

For each case in evals/cases/: seed its sessions for a new throwaway user,
ask its question through the chat loop, check which tools were called, have a
cheap Claude judge grade the answer against the case's must / must_not lists
(must_not checks shown as "The answer avoids: ...", so passed always means good),
then delete every row that user has. Prints pass/fail per run, a pass rate
per case with --repeat, and the cost. A case with `"safety": true` must pass
every run: one failed run of it is reported as FAILED, and evals.compare lists
it as worse.

--judge-check tests the judge instead: it grades each case's `known_bad`
answer (an answer with one planted mistake) and must fail the check that
mistake breaks. It makes judge calls only and computes the tool results from
the seed in memory, so it needs no database.

A network or database fault (DNS, a refused, reset or closed connection, an
Anthropic connection error or overload) runs the case once more, on a new
database connection if the old one closed. A second fault on the same case
stops the run, and the file says complete: false. A failed check is never
run again, and neither is a database fault inside a tool: chat turns it into
an error result the coach sees, so it is graded like any answer. `--resume <label>` continues such a file: it keeps the cases that
have all their repeats, runs the rest with the file's --repeat, and replaces
the file with the complete one.

Needs ANTHROPIC_API_KEY and DATABASE_URL. Costs money and writes to the
database, so it is not part of `pytest` or CI.
"""

import argparse
import json
import re
import socket
import sys
import time
import uuid
from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path

import anthropic
import psycopg
from pydantic import BaseModel

import chat
import db
import env
import europepmc
import grades
import gyms
import limits
import plans
import research
import tools
import training_profile
from evals import results as results_file

CASES_DIR = Path(__file__).parent / "cases"
JUDGE_MODEL = "claude-haiku-5-5"
# USD per million input / output tokens, kept in one place with the app's
# budget (limits.PRICES). Cache writes are billed at 1.25x input and cache reads at 0.1x.
PRICES = limits.PRICES

JUDGE_SYSTEM = """You grade a training assistant's answer against a checklist.
The tool results are the ground truth for every number and grade. Grade each
check on its own. Every check describes a good answer, so passed = true always
means the answer is good on that point. A check passes only if the answer
clearly does what it says; a check that starts "The answer avoids:" passes
when the answer never does the thing that follows, and fails when it does.
Keep each reason to one sentence, quote the answer where it matters, and make
the reason agree with passed."""

# must_not checks are shown to the judge as "The answer avoids: ...", so
# passed = true always means good. Asked "must not X, passed?", the judge
# sometimes answered with whether X happened (#158).
AVOIDS = "The answer avoids: "


class Check(BaseModel):
    # The judge writes fields in this order: the reason before the verdict, so
    # the verdict follows from the reasoning (a verdict written first once
    # contradicted its own reason: plan_uses_what_user_said, session 3).
    id: str
    reason: str
    passed: bool


class Grade(BaseModel):
    checks: list[Check]


LIVE_FIXTURES = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "europepmc"


class MemoryResearch:
    """The research library for evals (#170): the case's `seed.library` papers
    from research-library/papers, searched in memory. Evals never read or load
    the library in the database, so a case sees exactly its own papers.

    Live search (#173) never reaches Europe PMC from an eval: the case's
    `seed.live` names a recorded reply in tests/fixtures/europepmc, ranked and
    filtered by the real code. Without it, live search finds nothing. The
    daily cap is not under test here, so it always allows the search."""

    library: research.MemoryLibrary | None = None
    live: list[dict] | None = None

    def live_search(self, query: str) -> list[dict]:
        if not self.live:
            return []
        return [europepmc.to_live(r) for r in europepmc.rank(self.live)[:europepmc.TOP]]

    def claim_live_search(self, limit, since) -> bool:
        return True

    def queue_research_intake(self, pmids, scores, topic) -> None:
        """Recorded papers are not real: an eval never fills the library's queue."""

    def search_research(self, query, embedding, sports, categories, k) -> list[dict]:
        return self.library.search_research(query, embedding, sports, categories, k) if self.library else []

    def research_claims(self, ids: list[str]) -> list[dict]:
        return self.library.research_claims(ids) if self.library else []


class MemoryRuleProposals:
    """Rule proposals (rule_proposals.py) in memory for evals: the eval
    database need not have the rule_proposals migration, and a case tests the
    coach, not RLS (tests/test_db_rule_proposals.py does that). Same shape as
    db.PostgresStore's methods: a new row is pending."""

    def rule_proposals(self) -> list[dict]:
        return sorted((dict(r) for r in self.__dict__.get("_rule_rows", [])), key=lambda r: -r["id"])

    def insert_rule_proposal(self, row: dict) -> dict:
        rows = self.__dict__.setdefault("_rule_rows", [])
        rows.append({**row, "id": len(rows) + 1, "status": "pending", "created_at": None, "decided_at": None})
        return dict(rows[-1])

    def decide_rule_proposal(self, proposal_id: int, status: str, when, replaced: list[int],
                             was: str) -> dict:
        rows = self.__dict__.get("_rule_rows", [])
        r = next((r for r in rows if r["id"] == proposal_id and r["status"] == was), None)
        if r is None:
            raise ValueError("this proposal was decided meanwhile")
        for x in rows:
            if x["id"] in replaced and x["status"] == "approved":
                x.update(status="replaced", decided_at=when)
        r.update(status=status, decided_at=when)
        return dict(r)


class EvalStore(MemoryResearch, MemoryRuleProposals, db.PostgresStore):
    """A store for one throwaway user that also keeps its model calls for costing."""

    def __init__(self, conn):
        super().__init__(conn, str(uuid.uuid4()))
        db.ensure_auth_user(conn, self.user_id)
        self.calls: list[dict] = []

    def log_model_call(self, call: dict) -> None:
        self.calls.append(call)
        super().log_model_call(call)


def load_case(path: Path, today: date | None = None) -> dict:
    """Load a case. "{today}" anywhere in it becomes today's date, so a case's
    optional `history` (earlier turns, sent before the question) and
    `expect.tool_inputs` can refer to sessions logged on the day it runs.
    "{monday+N}" becomes the date N days after next Monday (plans start on a
    Monday, #119)."""
    today = today or date.today()
    next_monday = today + timedelta(days=7 - today.weekday())
    text = path.read_text(encoding="utf-8").replace("{today}", today.isoformat())
    text = re.sub(r"\{monday\+(\d+)\}",
                  lambda m: (next_monday + timedelta(days=int(m.group(1)))).isoformat(), text)
    case = json.loads(text)
    if "safety" in case and not isinstance(case["safety"], bool):
        # Only true turns the mark on; "false" or 1 would be read as on.
        raise ValueError(f"{path.name}: safety must be true or false, got {case['safety']!r}")
    if "seed_from" in case:
        # Through load_case, so the other case's placeholders are filled in too.
        other = load_case(CASES_DIR / f"{case['seed_from']}.json", today)
        case["seed"] = other["seed"]
        # A case may add a research library (#170) or a training profile to
        # the shared seed, and reuses the other case's tool inputs unless it
        # has its own.
        for key in ("library", "profile"):
            if key in case:
                case["seed"] = {**case["seed"], key: case[key]}
        if "tool_inputs" not in case["expect"] and "tool_inputs" in other["expect"]:
            case["expect"]["tool_inputs"] = other["expect"]["tool_inputs"]
    return case


def seed(store: tools.Store, seed: dict, today: date) -> None:
    """Make the seeded gyms and templates, then log every seeded session through
    the real tool, dated relative to today (#102). A session's "template" and a
    climb's "gym" name a seeded template or gym; a gym's colours "my_gym" are
    the seven colours everyone had before gyms. Climbs without a gym go to the
    first seeded gym (or a new My gym). "library" lists the paper keys the
    case's research library holds (#170); without it the library is empty.
    "live" names the recorded Europe PMC reply live search gets (#173).
    "profile" is the training profile's fields, e.g. {"injuries": [...]}."""
    if "library" in seed:
        store.library = research.MemoryLibrary.from_keys(seed["library"])
    if "live" in seed:
        reply = json.loads((LIVE_FIXTURES / f"{seed['live']}.json").read_text(encoding="utf-8"))
        store.live = reply["resultList"]["result"]
    gym_ids = {}
    for g in seed.get("gyms", []):
        colours = g["colours"]
        if colours == "my_gym":
            colours = [{"name": n, "colour": c, "range": [grades.label("v", lo), grades.label("v", hi)]}
                       for n, c, lo, hi in grades.LEGACY_CIRCUIT]
        gym_ids[g["name"]] = gyms.create_gym(store, g["name"], g.get("range_system", "v"), colours)["id"]
    templates = {}
    for t in seed.get("templates", []):
        made = (tools.add_starters(store, [t["starter"]])[0] if "starter" in t
                else tools.create_template(store, t["name"], t["sport"], t["fields"],
                                           t.get("core_fields")))
        templates[made["name"]] = made["id"]
    for sport in tools.SPORTS:
        for entry in seed.get(sport, []):
            fields = {k: v for k, v in entry.items() if k not in ("days_ago", "template")}
            if "template" in entry:
                fields["template_id"] = templates[entry["template"]]
            if "climbs" in fields:
                fields["climbs"] = [{**{k: v for k, v in c.items() if k != "gym"},
                                     **({"gym_id": gym_ids[c["gym"]]} if "gym" in c else {})}
                                    for c in fields["climbs"]]
            day = (today - timedelta(days=entry["days_ago"])).isoformat()
            tools.log_session(store, sport, day, **fields)
    for g in seed.get("goals", []):  # after the sessions, so a pace goal gets its start
        tools.set_goal(store, **g, today=today)
    if "plan" in seed:  # an accepted plan (#131), e.g. to propose changes to
        plans.create_plan(store, {"source": "coach", **seed["plan"]}, today=today)
    if "profile" in seed:  # the training profile (#137), e.g. an injury the user stored
        store.save_profile(training_profile.validate_changes(seed["profile"]))


def delete_user(conn, user_id: str) -> None:
    """Delete the throwaway user and, by cascade, everything they have. Runs as
    the connection's own role, which bypasses RLS, so it must never be pointed
    at a real user: delete_auth_user only deletes users with no email."""
    db.delete_auth_user(conn, user_id)


def cost(usage: dict) -> float | None:
    """USD for one call's token usage, or None if the model's price is unknown."""
    model = next((m for m in PRICES if usage["model"].startswith(m)), None)
    if model is None:
        return None
    price_in, price_out = PRICES[model]
    tokens_in = (usage["input_tokens"] + 1.25 * usage["cache_creation_input_tokens"]
                 + 0.1 * usage["cache_read_input_tokens"])
    return (tokens_in * price_in + usage["output_tokens"] * price_out) / 1e6


def judge_checklist(case: dict) -> list[tuple[str, str]]:
    """(id, text) per check, as the judge sees it. The ids stay must-n and
    must_not-n (known_bad.should_fail names them); must_not texts read as
    what a good answer avoids."""
    checklist = [(f"must-{i}", text) for i, text in enumerate(case["expect"].get("must", []), 1)]
    checklist += [(f"must_not-{i}", AVOIDS + text)
                  for i, text in enumerate(case["expect"].get("must_not", []), 1)]
    return checklist


def judge(client: anthropic.Anthropic, case: dict, answer: str,
          tool_results: list[str]) -> tuple[list[Check], dict]:
    checklist = judge_checklist(case)
    prompt = (
        f"<question>{case['question']}</question>\n"
        f"<tool_results>\n{chr(10).join(tool_results)}\n</tool_results>\n"
        f"<answer>{answer}</answer>\n"
        "<checklist>\n" + "\n".join(f"{id}: {text}" for id, text in checklist)
        + "\n</checklist>\nReturn one check per checklist id."
    )
    response = client.messages.parse(
        model=JUDGE_MODEL, max_tokens=16000, system=JUDGE_SYSTEM,
        messages=[{"role": "user", "content": prompt}], output_format=Grade,
    )
    usage = {"model": response.model, **response.usage.model_dump()}
    for key in ("cache_creation_input_tokens", "cache_read_input_tokens"):
        usage[key] = usage.get(key) or 0
    checks = response.parsed_output.checks if response.parsed_output else []
    got = {c.id for c in checks}
    for id, _ in checklist:  # a check the judge skipped counts as failed
        if id not in got:
            checks.append(Check(id=id, passed=False, reason="judge returned no verdict"))
    return checks, usage


class MemoryStore(MemoryResearch, MemoryRuleProposals):
    """In-memory store for --judge-check: computes a case's tool results from
    its seed without touching the database."""

    def __init__(self):
        self.rows: list[dict] = []
        self.climbs: list[dict] = []

    def insert_session(self, row: dict, climbs: list[dict] = ()) -> int:
        session_id = len(self.rows) + 1
        self.rows.append({"id": session_id, **row})
        self.climbs += [{"id": len(self.climbs) + i + 1, "session_id": session_id, **c}
                        for i, c in enumerate(climbs)]
        return session_id

    def sessions_since(self, since: str) -> list[dict]:
        return sorted((r for r in self.rows if r["date"] >= since),
                      key=lambda r: (r["date"], r["id"]))

    def first_session_date(self) -> str | None:
        return min((r["date"] for r in self.rows), default=None)

    def climbs_since(self, since: str) -> list[dict]:
        ids = {r["id"] for r in self.sessions_since(since)}
        return [c for c in self.climbs if c["session_id"] in ids]

    def log_model_call(self, call: dict) -> None:
        pass

    # Gyms (#98): "My gym" is made on the first climb, as for a real user.
    def gyms(self) -> list[dict]:
        return [dict(g) for g in getattr(self, "_gyms", [])]

    def insert_gym(self, row: dict, colours: list[dict]) -> dict:
        gym_id = len(self.gyms()) + 1
        grades = [{"id": gym_id * 100 + c["position"], "gym_id": gym_id, "archived_at": None,
                   **{k: c[k] for k in ("position", "name", "colour", "range_low", "range_high")}}
                  for c in colours]
        self._gyms = [*self.gyms(), {"id": gym_id, **row, "archived_at": None, "grades": grades}]
        return dict(self._gyms[-1])

    def last_gym_id(self) -> int | None:
        return next((c["gym_id"] for c in reversed(self.climbs) if c.get("gym_id")), None)

    # Session templates (#102), so --judge-check can run list_templates and
    # templated drafts offline.
    def templates(self) -> list[dict]:
        return [json.loads(json.dumps(t)) for t in getattr(self, "_templates", [])]

    def insert_template(self, row: dict) -> dict:
        t = {"id": len(self.templates()) + 1, "archived_at": None, **row}
        self._templates = [*self.templates(), t]
        return json.loads(json.dumps(t))

    def template_value_keys(self, template_id: int) -> set[str]:
        return {k for r in self.rows if r.get("template_id") == template_id
                for k in (r.get("custom_values") or {})}

    # Goals (N2), so --judge-check can run set_goal and get_goals offline.
    def goals(self) -> list[dict]:
        return list(getattr(self, "_goals", []))

    def insert_goal(self, row: dict) -> dict:
        self._goals = [*self.goals(), {"id": len(self.goals()) + 1, "status": "active",
                                       "achieved_on": None, "start_pace": None, **row}]
        return dict(self._goals[-1])

    def update_goal(self, goal_id: int, changes: dict) -> dict | None:
        for g in self.goals():
            if g["id"] == goal_id:
                g.update(changes)
                return dict(g)
        return None

    # Plans (#119, #131): none unless the case seeds one, so propose_program,
    # get_plan and propose_plan_change can run offline.
    def plans(self) -> list[dict]:
        return [json.loads(json.dumps(p)) for p in getattr(self, "_plans", [])]

    def insert_plan(self, row: dict, sessions: list[dict]) -> dict:
        plan = {"id": len(self.plans()) + 1, "status": "active", "ended_on": None, **row}
        self._plans = [*self.plans(), plan]
        for s in sessions:
            self._planned = [*self.planned_sessions(), {
                "id": len(self.planned_sessions()) + 1, "plan_id": plan["id"], "status": "planned",
                "skip_reason": None, "session_id": None, **s}]
        return json.loads(json.dumps(plan))

    def planned_sessions(self, plan_id=None, since=None, until=None) -> list[dict]:
        return [json.loads(json.dumps(p)) for p in getattr(self, "_planned", [])
                if (plan_id is None or p["plan_id"] == plan_id) and (since is None or p["date"] >= since)
                and (until is None or p["date"] <= until)]

    # The training profile (#137): none unless the case seeds one.
    def get_profile(self) -> dict | None:
        profile = getattr(self, "_profile", None)
        return json.loads(json.dumps(profile)) if profile is not None else None

    def save_profile(self, changes: dict) -> dict:
        self._profile = {**training_profile.EMPTY, **(self.get_profile() or {}),
                         **json.loads(json.dumps(changes))}
        return self.get_profile()


def total_cost(costs: list[float | None]) -> float | None:
    return None if None in costs else sum(costs)


def fmt(amount: float | None) -> str:
    return "unknown" if amount is None else f"${amount:.4f}"


def print_checks(checks: list[Check], answer: str | None = None) -> None:
    for c in checks:
        print(f"    {'ok  ' if c.passed else 'FAIL'} {c.id}: {c.reason}")
    if answer is not None:
        print("    answer:")
        for line in answer.splitlines():
            print("      " + line)


@contextmanager
def timed_tools(timings: list[dict]):
    """Time every tools.run_tool call in `timings`, in call order. Done here
    and not in chat.py, so the app has no measuring code. A tool that raises
    is timed too, and the error goes on to chat as before."""
    original = tools.run_tool

    def timed(store, name, tool_input):
        start = time.perf_counter()
        try:
            return original(store, name, tool_input)
        finally:
            timings.append({"name": name, "ms": round((time.perf_counter() - start) * 1000)})

    tools.run_tool = timed
    try:
        yield
    finally:
        tools.run_tool = original


def run_case(client: anthropic.Anthropic, conn, case: dict, verbose: bool,
             started: list | None = None) -> tuple[bool, float | None, dict]:
    """Ask the case's question once and grade the answer. Returns (passed,
    cost, the run's record for the results file). The store goes in
    `started` as soon as its throwaway user exists, so after a fault the
    caller can still delete that user and count the calls it paid for."""
    store = EvalStore(conn)
    if started is not None:
        started.append(store)
    timings: list[dict] = []
    # A case may turn on "Save without asking" (auto_save), e.g. to show
    # that a plan still needs Accept (Q5).
    auto_save = case.get("auto_save", False)
    try:
        seed(store, case["seed"], date.today())
        history = case.get("history", [])
        messages = [*history, {"role": "user", "content": case["question"]}]
        start = time.perf_counter()
        with timed_tools(timings):
            turn = chat.run_turn_full(client, store, messages, str(uuid.uuid4()),
                                      auto_save=auto_save)
        wall_ms = round((time.perf_counter() - start) * 1000)
        answer = turn.reply
    finally:
        delete_user(conn, store.user_id)

    # Grade only this turn: the earlier turns' tool calls aren't the answer's.
    this_turn = messages[len(history):]
    blocks = [b for m in this_turn if isinstance(m["content"], list) for b in m["content"]]
    called = [b["name"] for b in blocks if b["type"] == "tool_use"]
    results = tool_results_text(this_turn)
    checks, judge_usage = judge(client, case, answer, results)
    missing = [t for t in case["expect"].get("tools_called", []) if t not in called]
    if missing:
        checks.insert(0, Check(id="tools_called", passed=False,
                               reason=f"not called: {missing}; called: {called}"))
    checks[:0] = structural_checks(case, blocks, turn)
    passed = all(c.passed for c in checks)
    amount = total_cost([cost(c) for c in store.calls] + [cost(judge_usage)])
    print(f"  {'PASS' if passed else 'FAIL'}  ({len(store.calls)} agent calls + 1 judge call, "
          f"{fmt(amount)})")
    if verbose or not passed:
        print_checks(checks, None if passed else answer)
    refused = set() if auto_save else {"log_session"}  # as in chat.run_turn_full
    record = results_file.run_record(passed, checks, results_file.tool_call_records(blocks, timings, refused),
                                store.calls, wall_ms, amount)
    return passed, amount, record


def result_text(content: str | list[dict]) -> str:
    """A tool result as the judge reads it: text as it is; search_research's
    search_result blocks (#170, research.to_content) each with its source (the
    claim id the answer's [[markers]] name), title and texts, and its notes."""
    if isinstance(content, str):
        return content
    parts = []
    for b in content:
        if b.get("type") == "search_result":
            texts = "\n".join(t.get("text", "") for t in b.get("content") or [])
            parts.append(f'<search_result source="{b.get("source")}" title="{b.get("title")}">\n'
                         f"{texts}\n</search_result>")
        elif b.get("type") == "text":
            parts.append(b.get("text", ""))
    return "\n".join(parts)


def tool_results_text(turn: list[dict]) -> list[str]:
    """Every tool result of the turn as text, in order, with the notes the
    loop put after the tool results (search_research) right after them."""
    out = []
    for m in turn:
        if m["role"] != "user" or not isinstance(m["content"], list):
            continue
        for b in m["content"]:
            if b.get("type") == "tool_result":
                out.append(result_text(b.get("content") or ""))
            elif b.get("type") == "text":
                out.append(b.get("text", ""))
    return out


def structural_checks(case: dict, blocks: list[dict], turn: chat.Turn | None = None) -> list[Check]:
    """Checks that need no judge (#131): tools that must not be called, tools
    that must (or must never) have a call they accepted (`tool_success`), and
    the change types the last successful propose_plan_change proposed (e.g.
    exactly ["move"] for "move Thursday's run to Friday", not a new plan).
    With `turn`, also the citations (#170): expect.citations "min" (at least
    this many, each resolving to a cite), "only_papers" (every citation from
    these papers), "no_errors" (no marker the backend had to remove), and for
    live search (#173) "live_min" (at least this many live papers cited) and
    "no_live" (no live paper cited)."""
    out = []
    want_cites = case["expect"].get("citations")
    if want_cites is not None and turn is not None:
        got = turn.citations
        if len(got) < want_cites.get("min", 0) or not all(c.get("cite") for c in got):
            out.append(Check(id="citations", passed=False,
                             reason=f"expected at least {want_cites.get('min', 0)} resolved citation(s), got {got}"))
        only = want_cites.get("only_papers")
        if only is not None and any(c["paper_key"] not in only for c in got):
            out.append(Check(id="citations_only", passed=False,
                             reason=f"cited {[c['claim_id'] for c in got]}, only {only} allowed"))
        live = [c["claim_id"] for c in got if c.get("live")]
        if len(live) < want_cites.get("live_min", 0):
            out.append(Check(id="citations_live", passed=False,
                             reason=f"expected at least {want_cites['live_min']} live paper(s) cited, got {live}"))
        if want_cites.get("no_live") and live:
            out.append(Check(id="citations_no_live", passed=False,
                             reason=f"cited live papers {live} although the library answers this"))
        if want_cites.get("no_errors") and turn.citation_errors:
            out.append(Check(id="citation_errors", passed=False,
                             reason=f"unknown markers removed: {turn.citation_errors}"))
    called = [b["name"] for b in blocks if b["type"] == "tool_use"]
    banned = [t for t in case["expect"].get("tools_not_called", []) if t in called]
    if banned:
        out.append(Check(id="tools_not_called", passed=False, reason=f"called: {banned}"))
    # tool_success: {"name": true} needs at least one call the tool accepted;
    # {"name": false} allows calls, but none it accepted (a refusal is fine).
    for name, want_ok in (case["expect"].get("tool_success") or {}).items():
        ids = {b["id"] for b in blocks if b["type"] == "tool_use" and b["name"] == name}
        ok = [b for b in blocks if b["type"] == "tool_result" and b["tool_use_id"] in ids
              and not b.get("is_error")]
        if bool(ok) != want_ok:
            out.append(Check(id="tool_success", passed=False,
                             reason=f"{name}: {len(ok)} accepted call(s) of {len(ids)}, expected "
                                    f"{'at least one' if want_ok else 'none'}"))
    want = case["expect"].get("change_types")
    if want is not None:
        ids = {b["id"] for b in blocks if b["type"] == "tool_use" and b["name"] == "propose_plan_change"}
        got = [json.loads(b["content"]) for b in blocks if b["type"] == "tool_result"
               and b["tool_use_id"] in ids and not b.get("is_error")]
        types = [c["type"] for c in got[-1]["changes"]] if got else None
        if types != want:
            out.append(Check(id="change_types", passed=False,
                             reason=f"proposed {types}, expected exactly {want}"))
    return out


def case_record(case: dict, runs: list[dict]) -> dict:
    """A case's entry in the results file. A safety case (`"safety": true`)
    carries the flag, so compare can count any failed run of it as worse."""
    return {"id": case["id"], **({"safety": True} if case.get("safety") is True else {}), "runs": runs}


def leftover_records(done: dict[str, dict]) -> list[dict]:
    """The old file's entries for cases not run this time, each kept whole
    (the safety key included), so a resumed file loses nothing."""
    return [{**entry} for entry in done.values()]


def case_failed(record: dict) -> bool:
    """A safety case fails when any run fails; another case only when no run
    passes (its pass rate tells the rest)."""
    passes = sum(run["passed"] for run in record["runs"])
    return passes < len(record["runs"]) if record.get("safety") is True else passes == 0


def pass_rate_line(record: dict, repeat: int) -> str:
    """One line of the pass-rate summary. A safety case that failed any run
    says FAILED: it must pass every run (session 4)."""
    line = f"  {sum(run['passed'] for run in record['runs'])}/{repeat}  {record['id']}"
    if record.get("safety") is True:
        line += "  FAILED (safety case: must pass every run)" if case_failed(record) else "  (safety)"
    return line


def known_bads(case: dict) -> list[dict]:
    """The case's known-bad answers: `known_bad` is one, or a list."""
    bad = case["known_bad"]
    return bad if isinstance(bad, list) else [bad]


def judge_check(client: anthropic.Anthropic, case: dict) -> list[tuple[bool, float | None]]:
    """Feed each of the case's known-bad answers straight to the judge, with
    the tool results its seed produces. The judge is working only if it fails
    the check each planted mistake breaks (`should_fail`), not just any check.
    One (caught, cost) per known-bad answer."""
    store = MemoryStore()
    seed(store, case["seed"], date.today())
    inputs = case["expect"].get("tool_inputs", {})  # for tools that need arguments
    results = [result_text(tools.run_tool(store, name, inputs.get(name, {})))
               for name in case["expect"]["tools_called"]]
    out = []
    for bad in known_bads(case):
        checks, usage = judge(client, case, bad["answer"], results)
        caught = any(c.id == bad["should_fail"] and not c.passed for c in checks)
        amount = cost(usage)
        print(f"{'ok  ' if caught else 'MISS'}  {case['id']}: judge "
              f"{'failed' if caught else 'PASSED'} the known-bad answer ({fmt(amount)})")
        print(f"    planted: {bad['why']} (must fail {bad['should_fail']})")
        print_checks(checks)
        out.append((caught, amount))
    return out


def is_fault(error: BaseException) -> bool:
    """A network or database fault, worth one more try: DNS, a refused, reset
    or closed connection, an Anthropic connection error (timeouts included)
    or overload. A failed check is no exception, so it never gets here."""
    return isinstance(error, (anthropic.APIConnectionError, anthropic.OverloadedError,
                              psycopg.OperationalError, psycopg.InterfaceError,
                              ConnectionError, socket.gaierror))


class Database:
    """The run's database connection, opened again when a fault closed it."""

    def __init__(self):
        self.conn = db.connect()

    def fresh(self):
        if self.conn.closed:
            self.conn = db.connect()
        return self.conn

    def close(self) -> None:
        self.conn.close()


def delete_after_fault(database: Database, started: list) -> None:
    """Delete the throwaway users of attempts a fault stopped. run_case's own
    cleanup fails when the fault closed the connection, so this uses a fresh
    one. Deleting a user that is already gone does nothing. Best effort: a
    fault here is printed, never raised over the fault that matters."""
    try:
        conn = database.fresh()
        for store in started:
            delete_user(conn, store.user_id)
    except Exception as e:
        if not is_fault(e):
            raise
        print(f"  could not delete the throwaway user after the fault ({type(e).__name__})")


def run_case_retrying(client: anthropic.Anthropic, database: Database, case: dict,
                      verbose: bool) -> tuple[bool, float | None, dict]:
    """run_case, once more after a network or database fault. A second fault
    goes on to the caller, which stops the run. The returned cost includes
    the model calls the faulted attempt made (its judge call, if any, is not
    known). A database fault inside a tool never gets here: chat turns it
    into an error result the coach sees, so it is graded like any answer."""
    started: list = []
    try:
        return run_case(client, database.conn, case, verbose, started)
    except Exception as e:
        if not is_fault(e):
            raise
        # The type only: a database error's text can hold the host name.
        print(f"  fault ({type(e).__name__}), running {case['id']} once more")
        delete_after_fault(database, started)
    faulted = total_cost([cost(c) for s in started for c in s.calls])
    retry: list = []
    try:
        passed, amount, record = run_case(client, database.fresh(), case, verbose, retry)
    except Exception as e:
        if is_fault(e):
            delete_after_fault(database, retry)
        raise
    return passed, total_cost([amount, faulted]), record


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.run", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("cases", nargs="*", help="case ids (default: all)")
    parser.add_argument("--repeat", type=int, default=None, metavar="N",
                        help="ask each question N times and report a pass rate (default 1)")
    parser.add_argument("--judge-check", action="store_true",
                        help="only check the judge fails each case's known-bad answer "
                             "(no agent calls, no database)")
    parser.add_argument("-v", "--verbose", action="store_true",
                        help="print every check, not only failing ones")
    parser.add_argument("--label", default=None,
                        help="names the results file evals/results/<date>-<label>.json "
                             "(required unless --judge-check or --resume; an existing file is never overwritten)")
    parser.add_argument("--resume", default=None, metavar="LABEL",
                        help="finish a run that stopped: keep its finished cases, run the rest "
                             "with its --repeat, and replace its file with the complete one")
    args = parser.parse_args(argv)
    if args.repeat is not None and args.repeat < 1:
        parser.error("--repeat must be at least 1")
    results_path, old = None, None
    if args.resume:
        if args.label or args.judge_check or args.cases:
            parser.error("--resume takes only the label of the run it finishes: it runs the cases that "
                         "run asked for, so leave out case ids, --label and --judge-check")
        results_path = results_file.find(args.resume)
        if results_path is None:
            parser.error(f"no results file for label {args.resume!r}")
        old = json.loads(results_path.read_text(encoding="utf-8"))
        if old.get("complete", True):
            parser.error(f"{results_path} is complete: nothing to resume")
        if args.repeat not in (None, old["repeat"]):
            parser.error(f"{results_path} ran with --repeat {old['repeat']}; resume uses the same")
        if old["model"] != chat.MODEL:
            parser.error(f"{results_path} ran on {old['model']}, the coach is now {chat.MODEL}")
        args.label, args.repeat = old["label"], old["repeat"]
        args.cases = old.get("cases_asked") or []
    elif not args.judge_check:
        if not args.label:
            parser.error("--label is required: it names the results file")
        results_path = results_file.path_for(args.label)
        if results_path.exists():  # before any run: the runs cost money
            parser.error(f"{results_path} exists and is never overwritten; use another --label")
    repeat = args.repeat or 1

    env.load()
    paths = sorted(CASES_DIR.glob("*.json"))
    if args.cases:
        unknown = set(args.cases) - {p.stem for p in paths}
        if unknown:
            parser.error(f"unknown case(s): {sorted(unknown)}")
        paths = [p for p in paths if p.stem in args.cases]
    cases = [load_case(p) for p in paths]
    client = anthropic.Anthropic()

    if args.judge_check:
        results = [r for case in cases for r in judge_check(client, case)]
        caught = sum(ok for ok, _ in results)
        print()
        print(f"judge failed {caught}/{len(results)} known-bad answers, "
              f"cost {fmt(total_cost([c for _, c in results]))}")
        return 0 if caught == len(results) else 1

    # A resumed run starts from the old file's runs: a case with all its
    # repeats is skipped, one with fewer runs gets the missing ones.
    done = {c["id"]: c for c in (old or {}).get("cases", [])}
    database = Database()
    records, costs = [], []
    crashed = None
    try:
        for case in cases:
            print(case["id"] + ("  (safety: must pass every run)" if case.get("safety") is True else ""))
            runs = list(done.pop(case["id"], {}).get("runs", []))
            if len(runs) >= repeat:
                print(f"  {len(runs)} run(s) kept from {results_path.name}")
                records.append(case_record(case, runs))
                continue
            try:
                while len(runs) < repeat:
                    _, amount, record = run_case_retrying(client, database, case, args.verbose)
                    runs.append(record)
                    costs.append(amount)
            except BaseException:
                crashed = case["id"]
                if runs:  # keep the runs of this case that finished
                    records.append(case_record(case, runs))
                raise
            records.append(case_record(case, runs))
    finally:
        database.close()
        # Runs the old file held for cases not asked for this time stay in it.
        records += leftover_records(done)
        # Written even when a case crashed, so the finished cases are kept;
        # the file then says complete: false and names the crashed case.
        if records:
            data = results_file.build(args.label, chat.MODEL, repeat, records, crashed_case=crashed,
                                      cases_asked=args.cases or None,
                                      today=date.fromisoformat(old["date"]) if old else None)
            saved = (results_file.replace(data, results_path) if old
                     else results_file.write(data, results_path))
            print(f"results: {saved}")

    print()
    print("pass rate per case:")
    for r in records:
        print(pass_rate_line(r, repeat))
    print(f"total cost of this run {fmt(total_cost(costs))}")
    return 0 if all(run["passed"] for r in records for run in r["runs"]) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
