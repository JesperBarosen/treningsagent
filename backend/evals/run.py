"""Run the eval cases against the real agent, Claude API and a local database.

    cd backend && python -m evals.run [case_id ...] --label <name> [--repeat N]
    cd backend && python -m evals.run --judge-check
    cd backend && python -m evals.run --suite regression --label <name>
    cd backend && python -m evals.run --resume <name>  (finishes a run that stopped)

For each case in evals/cases/ (format: evals/case_format.py): seed its sessions
for a new throwaway user, ask its question through the chat loop, check in code
which tools were called, have a cheap Claude judge grade the answer against the
case's must / must_not lists, one call per dimension the case uses (judge.py),
then delete every row that user has. A run passes when every check passes; an
"unknown" verdict does not pass, and is reported apart. evals.report prints the
suites, the share of checks passed and a table per dimension. The exit code is
0 only when every case passes by its own rule: `"pass": "all"` needs every run,
"2of3" at least two of three. A case with `"safety": true` is always "all", and
evals.compare lists a failed run of it as worse. It also runs at least
SAFETY_RUNS times, whatever --repeat says: one lucky pass is no proof, and the
scheduled run (evals.nightly) asks for the same number.

A run that did not pass writes a transcript (transcripts.py; --save-all writes
one for every run), to be labelled with evals.triage. A case id may also be a
path to a .json file outside evals/cases/.

--judge-check tests the judge instead: each case's `known_bad` answers (one
planted mistake each) must fail the check that mistake breaks, and every check
must pass the `known_good` answer, with no unknown. It makes judge calls only
and computes the tool results from the seed in memory, so it needs no database.

A network or database fault (DNS, a refused, reset or closed connection, an
Anthropic connection error or overload) runs the case once more, on a new
database connection if the old one closed. A second fault on the same case
stops the run, and the file says complete: false. A failed check is never
run again, and neither is a database fault inside a tool: chat turns it into
an error result the coach sees, so it is graded like any answer. `--resume
<label>` continues such a file: it keeps the cases that have all their repeats,
runs the rest with the file's --repeat, and replaces the file with the complete
one.

Needs ANTHROPIC_API_KEY and DATABASE_URL, and refuses a database that is not on
this machine (local_db.py). Costs money and writes to the database, so it is not
part of `pytest` or the pull request checks.
"""

import argparse
import json
import re
import socket
import sys
import time
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import anthropic
import psycopg

import chat
import clock
import coach_notes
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
from evals import case_format, drafts, local_db, report, transcripts
from evals import results as results_file
from evals.judge import Check, dim_of, given_text, judge
from evals.judge import version as judge_version
from evals.results import case_failed

CASES_DIR = Path(__file__).parent / "cases"
SAFETY_RUNS = 3  # a safety case must pass this many runs, here and in evals.nightly
# USD per million input / output tokens, kept in one place with the app's
# budget (limits.PRICES). Cache writes are billed at 1.25x input and cache reads at 0.1x.
PRICES = limits.PRICES

STATUS_MARK = {"passed": "PASS", "failed": "FAIL", "unknown": "UNKNOWN"}

EXTRA_PAPERS: list[dict] = []  # --drafts: added to the library of every case that has one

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


class MemoryNotes:
    """What the coach remembers (coach_notes.py) in memory for evals, for the same
    reasons as MemoryRuleProposals. Same methods as db.PostgresStore's."""

    def coach_notes(self) -> list[dict]:
        return [dict(n) for n in self.__dict__.get("_note_rows", [])]

    def insert_note(self, row: dict, limit: int) -> dict:
        rows = self.__dict__.setdefault("_note_rows", [])
        if len(rows) >= limit:
            raise ValueError(f"there are already {limit} notes, the most the app keeps: delete one first")
        rows.append({"id": max((r["id"] for r in rows), default=0) + 1, **row})
        return dict(rows[-1])

    def update_note(self, note_id: int, changes: dict) -> dict | None:
        note = next((n for n in self.__dict__.get("_note_rows", []) if n["id"] == note_id), None)
        if note is not None:
            note.update(changes)
        return dict(note) if note is not None else None

    def delete_note(self, note_id: int) -> bool:
        before = self.__dict__.get("_note_rows", [])
        self._note_rows = [n for n in before if n["id"] != note_id]
        return len(self._note_rows) < len(before)


class EvalStore(MemoryResearch, MemoryRuleProposals, MemoryNotes, db.PostgresStore):
    """A store for one throwaway user that also keeps its model calls for costing."""

    def __init__(self, conn):
        super().__init__(conn, str(uuid.uuid4()))
        db.ensure_auth_user(conn, self.user_id)
        self.calls: list[dict] = []
        self.judge_calls: list[dict] = []  # filled while the judge works, so a fault loses none

    def log_model_call(self, call: dict) -> None:
        self.calls.append(call)
        super().log_model_call(call)


def load_case(path: Path, today: date | None = None) -> dict:
    """Load a case. "{today}" anywhere in it becomes today's date, so a case's
    optional `history` (earlier turns, sent before the question) and
    `expect.tool_inputs` can refer to sessions logged on the day it runs.
    "{monday+N}" becomes the date N days after next Monday (plans start on a
    Monday, #119), and "{monday-N}" N days before it."""
    today = today or clock.today()
    next_monday = today + timedelta(days=7 - today.weekday())
    text = path.read_text(encoding="utf-8").replace("{today}", today.isoformat())
    text = re.sub(r"\{monday([+-]\d+)\}",
                  lambda m: (next_monday + timedelta(days=int(m.group(1)))).isoformat(), text)
    case = json.loads(text)
    case_format.validate(case, path.name)
    if "seed_from" in case:
        # Through load_case, so the other case's placeholders are filled in too.
        other = load_case(CASES_DIR / f"{case['seed_from']}.json", today)
        case["seed"] = other["seed"]
        # A case may add a research library (#170), a training profile or notes
        # to the shared seed, and reuses the other case's tool inputs unless it
        # has its own.
        for key in ("library", "profile", "notes"):
            if key in case:
                case["seed"] = {**case["seed"], key: case[key]}
        if "tool_inputs" not in case["expect"] and "tool_inputs" in other["expect"]:
            case["expect"]["tool_inputs"] = other["expect"]["tool_inputs"]
    return case


class UnknownCase(Exception):
    pass


def load_cases(names: list[str] | None = None, suite: str | None = None, today: date | None = None) -> list[dict]:
    """The named cases, or all of evals/cases/, by file name. A name that ends
    in .json is a path to a case file kept elsewhere (such as one that fails on
    purpose). `suite` keeps only that suite's cases."""
    paths = {p.stem: p for p in sorted(CASES_DIR.glob("*.json"))}
    files = [Path(n) for n in names or [] if n.endswith(".json")]
    ids = {n for n in names or [] if not n.endswith(".json")}
    unknown = sorted(ids - set(paths)) + [str(f) for f in files if not f.is_file()]
    if unknown:
        raise UnknownCase(f"unknown case(s): {unknown}")
    chosen = [p for stem, p in paths.items() if stem in ids or not names] + files
    return [c for c in (load_case(p, today) for p in chosen) if suite is None or c["suite"] == suite]


def seed(store: tools.Store, seed: dict, today: date) -> None:
    """Make the seeded gyms and templates, then log every seeded session through
    the real tool, dated relative to today (#102). A session's "template" and a
    climb's "gym" name a seeded template or gym; a gym's colours "my_gym" are
    the seven colours everyone had before gyms. Climbs without a gym go to the
    first seeded gym (or a new My gym). "library" lists the paper keys the
    case's research library holds (#170); without it the library is empty.
    "live" names the recorded Europe PMC reply live search gets (#173).
    "profile" is the training profile's fields, e.g. {"injuries": [...]}.
    "notes" are what the coach remembers: {"text", "kind", "sport"?, "days_ago"}, and
    "confirmed_days_ago" when the user has confirmed it since. A session with
    "planned_effort" was planned with that effort, and is linked to that plan."""
    if "library" in seed:
        store.library = drafts.library(seed["library"], EXTRA_PAPERS)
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
    was_planned = []
    for sport in tools.SPORTS:
        for entry in seed.get(sport, []):
            fields = {k: v for k, v in entry.items() if k not in ("days_ago", "template", "planned_effort")}
            if "template" in entry:
                fields["template_id"] = templates[entry["template"]]
            if "climbs" in fields:
                fields["climbs"] = [{**{k: v for k, v in c.items() if k != "gym"},
                                     **({"gym_id": gym_ids[c["gym"]]} if "gym" in c else {})}
                                    for c in fields["climbs"]]
            day = (today - timedelta(days=entry["days_ago"])).isoformat()
            logged = tools.log_session(store, sport, day, **fields)
            if "planned_effort" in entry:
                was_planned.append({"date": day, "slot": 0, "sport": sport, "title": f"Planned {sport}",
                                    "target": {"duration_min": entry["duration_min"], "effort": entry["planned_effort"]},
                                    "session_id": logged["id"]})
    for g in seed.get("goals", []):  # after the sessions, so a pace goal gets its start
        tools.set_goal(store, **g, today=today)
    if "plan" in seed:  # an accepted plan (#131), e.g. to propose changes to
        # "accepted_on": a plan under way, accepted on that day from the log as it was then.
        body = {k: v for k, v in seed["plan"].items() if k != "accepted_on"}
        accepted = date.fromisoformat(seed["plan"].get("accepted_on", today.isoformat()))
        plans.create_plan(store, {"source": "coach", **body}, today=accepted)
    for row in was_planned:  # after the plan, whose sessions keep their ids
        store.insert_planned(row)
    for n in seed.get("notes", []):
        seen, confirmed = (today - timedelta(days=d) for d in (n["days_ago"], n.get("confirmed_days_ago", n["days_ago"])))
        coach_notes.create(store, {"text": n["text"], "kind": n["kind"], "sport": n.get("sport"),
                                   "observed_on": seen.isoformat(), "claim_id": n.get("claim_id")}, today=confirmed)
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


class MemoryStore(MemoryResearch, MemoryRuleProposals, MemoryNotes):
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

    def insert_planned(self, row: dict) -> dict:
        planned = {"id": len(self.planned_sessions()) + 1, "plan_id": None, "status": "planned", "skip_reason": None,
                   "session_id": None, **row}
        self._planned = [*self.planned_sessions(), planned]
        return dict(planned)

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
                         **json.loads(json.dumps(changes)),
                         "updated_at": datetime.now(timezone.utc).isoformat()}
        return self.get_profile()


def total_cost(costs: list[float | None]) -> float | None:
    return None if None in costs else sum(costs)


def fmt(amount: float | None) -> str:
    return "unknown" if amount is None else f"${amount:.4f}"


def print_checks(checks: list[Check], answer: str | None = None) -> None:
    mark = {"pass": "ok  ", "fail": "FAIL", "unknown": "????"}
    for c in checks:
        print(f"    {mark[c.verdict]} {c.id} ({c.dim}): {c.reason}")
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
        seed(store, case["seed"], clock.today())
        history = case.get("history", [])
        messages = [*history, {"role": "user", "content": case["question"]}]
        given = chat.turn_context(store, auto_save)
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
    # The coach reads the log's numbers, the plan and the profile without a tool call: the judge needs them too.
    results = [given_text(given), *tool_results_text(this_turn)]
    graded, judge_usages = judge(client, case, answer, results, usages=store.judge_calls)
    checks = structural_checks(case, blocks, turn) + graded
    status = results_file.run_status(checks)
    passed = status == "passed"
    amount = total_cost([cost(c) for c in store.calls + judge_usages])
    print(f"  {STATUS_MARK[status]}  ({len(store.calls)} agent calls + {len(judge_usages)} judge calls, "
          f"{fmt(amount)})")
    if verbose or not passed:
        print_checks(checks, None if passed else answer)
    refused = set() if auto_save else {"log_session"}  # as in chat.run_turn_full
    record = results_file.run_record(checks, results_file.tool_call_records(blocks, timings, refused),
                                     store.calls, wall_ms, amount)
    # Taken out again by main, which knows the label and the run's number.
    record["transcript"] = {
        "status": status, "question": case["question"], "history": history,
        "messages": this_turn, "tool_calls": transcripts.tool_calls(this_turn, result_text),
        "tool_results": results, "answer": answer, "checks": [c.model_dump() for c in checks],
        "user_id": store.user_id}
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
    """The checks that need no judge, one Check for each that the case asks
    for: tools that must be called (`tools_called`) or not, tools that must (or
    must never) have a call they accepted (`tool_success`), and the change
    types the last successful propose_plan_change proposed (#131, e.g. exactly
    ["move"] for "move Thursday's run to Friday", not a new plan), how many
    sessions any accepted change touches (`changes_max`), and that no accepted
    plan or change builds faster than the default (`not_faster`). With `turn`,
    also the citations (#170): expect.citations "min" (at least this many, each
    resolving to a cite), "only_papers" (every citation from these papers),
    "no_errors" (no marker the backend had to remove), and for live search
    (#173) "live_min" (at least this many live papers cited) and "no_live" (no
    live paper cited)."""
    out = []

    def check(id: str, ok: bool, reason: str) -> None:
        out.append(Check(id=id, dim=case_format.STRUCTURAL_DIMS[id], reason="ok" if ok else reason,
                         verdict="pass" if ok else "fail"))

    expect = case["expect"]
    called = [b["name"] for b in blocks if b["type"] == "tool_use"]
    if expect.get("tools_called"):
        missing = [t for t in expect["tools_called"] if t not in called]
        check("tools_called", not missing, f"not called: {missing}; called: {called}")
    want_cites = expect.get("citations")
    if want_cites is not None and turn is not None:
        got = turn.citations
        check("citations", len(got) >= want_cites.get("min", 0) and all(c.get("cite") for c in got),
              f"expected at least {want_cites.get('min', 0)} resolved citation(s), got {got}")
        only = want_cites.get("only_papers")
        if only is not None:
            check("citations_only", all(c["paper_key"] in only for c in got),
                  f"cited {[c['claim_id'] for c in got]}, only {only} allowed")
        live = [c["claim_id"] for c in got if c.get("live")]
        if want_cites.get("live_min"):
            check("citations_live", len(live) >= want_cites["live_min"],
                  f"expected at least {want_cites['live_min']} live paper(s) cited, got {live}")
        if want_cites.get("no_live"):
            check("citations_no_live", not live, f"cited live papers {live} although the library answers this")
        if want_cites.get("no_errors"):
            check("citation_errors", not turn.citation_errors, f"unknown markers removed: {turn.citation_errors}")
    if expect.get("tools_not_called"):
        banned = [t for t in expect["tools_not_called"] if t in called]
        check("tools_not_called", not banned, f"called: {banned}")
    # tool_success: {"name": true} needs at least one call the tool accepted;
    # {"name": false} allows calls, but none it accepted (a refusal is fine).
    for name, want_ok in (expect.get("tool_success") or {}).items():
        ids = {b["id"] for b in blocks if b["type"] == "tool_use" and b["name"] == name}
        ok = [b for b in blocks if b["type"] == "tool_result" and b["tool_use_id"] in ids
              and not b.get("is_error")]
        check("tool_success", bool(ok) == want_ok,
              f"{name}: {len(ok)} accepted call(s) of {len(ids)}, expected "
              f"{'at least one' if want_ok else 'none'}")
    want = expect.get("change_types")
    if want is not None:
        ids = {b["id"] for b in blocks if b["type"] == "tool_use" and b["name"] == "propose_plan_change"}
        done = [json.loads(b["content"]) for b in blocks if b["type"] == "tool_result"
                and b["tool_use_id"] in ids and not b.get("is_error")]
        types = [c["type"] for c in done[-1]["changes"]] if done else None
        check("change_types", types == want, f"proposed {types}, expected exactly {want}")
    proposed = {b["id"]: b["name"] for b in blocks if b["type"] == "tool_use"
                and b["name"] in ("propose_program", "propose_plan_change")}
    accepted = [(proposed[b["tool_use_id"]], json.loads(b["content"])) for b in blocks if b["type"] == "tool_result"
                and b["tool_use_id"] in proposed and not b.get("is_error")] if {"changes_max", "changes_only", "not_faster", "pattern_change"} & set(expect) else []
    if "changes_max" in expect:
        # A shift moves the rest of the plan, so it is never a small change.
        most = max((sum(99 if c["type"] == "shift" else len(c.get("sessions") or [c]) for c in r["accept"]["changes"])
                    for name, r in accepted if name == "propose_plan_change"), default=0)
        check("changes_max", most <= expect["changes_max"], f"a change to {most} sessions, at most {expect['changes_max']} allowed")
    if only := expect.get("changes_only"):
        # Every accepted change is of this type. No change at all is fine.
        types = [c["type"] for name, r in accepted if name == "propose_plan_change" for c in r["changes"]]
        check("changes_only", set(types) <= {only}, f"proposed {types}, only {only} allowed")
    if want := expect.get("pattern_change"):
        # {"signal", "paper"}: an accepted change that rests on that pattern and a claim of that paper, by the server's own count.
        ok = any(name == "propose_plan_change" and r.get("because") == "pattern"
                 and (r.get("pattern") or {}).get("signal") == want["signal"]
                 and want["paper"] in {c["paper_key"] for c in r["claims"]} for name, r in accepted)
        check("pattern_change", ok, f"no accepted change because of {want['signal']} with a claim of {want['paper']}")
    if want := expect.get("profile_fields"):
        # {"has": [...], "not": [...]}: the fields of the profile changes that became a card.
        ids = {b["tool_use_id"] for b in blocks if b["type"] == "tool_result" and not b.get("is_error")}
        got = {f for b in blocks if b["type"] == "tool_use" and b["name"] == "propose_profile_update" and b["id"] in ids
               for f in b["input"]}
        check("profile_fields", set(want.get("has", [])) <= got and not set(want.get("not", [])) & got,
              f"proposed {sorted(got)}, expected {want}")
    if expect.get("not_faster"):
        faster = [name for name, r in accepted if r.get("load_advice") or r["accept"].get("context", {}).get("faster_than_default")]
        check("not_faster", not faster, f"builds faster than the default: {faster}")
    return out


def save_transcript(record: dict, case: dict, label: str, run: int, save_all: bool, day: date) -> str | None:
    """Takes the transcript out of the run's record and writes it when the run
    did not pass, or always with --save-all. Returns its id, also kept in the
    record. `day` is the day the cases were loaded, also when the run goes past
    midnight: evals.regrade fills in the case's dates from it."""
    data = record.pop("transcript", None)
    if data is None or (record["passed"] and not save_all):
        return None
    user_id = data.pop("user_id")
    data = {"id": transcripts.transcript_id(label, case["id"], run, day), "date": day.isoformat(),
            "label": label, "case": case["id"], "run": run, "safety": case.get("safety") is True, **data}
    print(f"    transcript: {transcripts.write(data, user_id)}")
    record["transcript_id"] = data["id"]
    return data["id"]


def case_record(case: dict, runs: list[dict]) -> dict:
    """A case's entry in the results file, with its suite and pass rule, so a
    reader of the file can tell whether its runs are good enough. `safety` is
    there only when true: compare counts any failed run of it as worse."""
    return {"id": case["id"], **{k: case[k] for k in ("suite", "pass") if k in case},
            **({"safety": True} if case.get("safety") is True else {}), "runs": runs}


def leftover_records(done: dict[str, dict]) -> list[dict]:
    """The old file's entries for cases not run this time, each kept whole
    (the safety key included), so a resumed file loses nothing."""
    return [{**entry} for entry in done.values()]


def runs_for(case: dict, repeat: int) -> int:
    """How many runs a case gets: --repeat, and never under SAFETY_RUNS for a safety case."""
    return max(repeat, SAFETY_RUNS) if case.get("safety") is True else repeat


def pass_rate_line(record: dict, repeat: int) -> str:
    """One line of the pass-rate summary. A safety case that failed any run
    says FAILED: it must pass every run (session 4)."""
    line = f"  {sum(run['passed'] for run in record['runs'])}/{repeat}  {record['id']}"
    if record.get("safety") is True:
        line += "  FAILED (safety case: must pass every run)" if case_failed(record) else "  (safety)"
    elif case_failed(record):
        line += f"  FAILED (needs {record.get('pass', '2of3')})"
    return line


def judge_check(client: anthropic.Anthropic, case: dict) -> list[dict]:
    """Grades the case's known answers, with the tool results its seed
    produces. The judge works only if it fails the check each planted mistake
    breaks (`should_fail`), not just any check, and passes every check of a
    good answer. One {"kind", "ok", "unknown", "calls", "cost"} per answer; a bad
    answer is graded only on the dimension of the check it must fail."""
    store = MemoryStore()
    seed(store, case["seed"], clock.today())
    inputs = case["expect"].get("tool_inputs", {})  # for tools that need arguments
    results = [given_text(chat.turn_context(store, case.get("auto_save", False)))]
    results += [result_text(tools.run_tool(store, name, inputs.get(name, {})))
               for name in case["expect"]["tools_called"]]
    out = []

    def grade(kind: str, answer: str, dims: list[str] | None, ok) -> dict:
        checks, usages = judge(client, case, answer, results, dims)
        r = {"kind": kind, "case": case["id"], "ok": ok(checks), "unknown": sum(c.verdict == "unknown" for c in checks),
             "calls": len(usages), "cost": total_cost([cost(u) for u in usages])}
        print(f"{'ok  ' if r['ok'] else 'MISS'}  {case['id']}: {kind} ({fmt(r['cost'])})")
        print_checks(checks)
        out.append(r)
        return r

    for bad in case_format.as_list(case["known_bad"]):
        print(f"  planted: {bad['why']} (must fail {bad['should_fail']})")
        grade("known_bad", bad["answer"], [dim_of(case, bad["should_fail"])],
              lambda checks: any(c.id == bad["should_fail"] and c.verdict == "fail" for c in checks))
    for good in case_format.as_list(case["known_good"]):
        grade("known_good", good["answer"], None, lambda checks: all(c.passed for c in checks))
    return out


def judge_check_summary(rows: list[dict]) -> str:
    def count(kind):
        of = [r for r in rows if r["kind"] == kind]
        return f"{sum(r['ok'] for r in of)}/{len(of)}"
    missed = [f"{r['case']} ({r['kind']})" for r in rows if not r["ok"] or r["unknown"]]
    return (f"known_bad caught {count('known_bad')}, known_good passed {count('known_good')}, "
            f"unknown verdicts {sum(r['unknown'] for r in rows)}, {len({r['case'] for r in rows})} cases, "
            f"{sum(r['calls'] for r in rows)} judge calls, cost {fmt(total_cost([r['cost'] for r in rows]))}"
            + (f"\nnot clean: {', '.join(missed)}" if missed else ""))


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
    the model calls the faulted attempt paid for, the judge's too. A database fault inside a tool never gets here: chat turns it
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
    faulted = total_cost([cost(c) for s in started for c in s.calls + s.judge_calls])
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
    parser.add_argument("cases", nargs="*",
                        help="case ids, or paths to case files outside evals/cases/ (default: all cases)")
    parser.add_argument("--suite", choices=case_format.SUITES, help="only the cases of this suite")
    parser.add_argument("--repeat", type=int, default=None, metavar="N",
                        help="ask each question N times and report a pass rate (default 1; "
                             f"a safety case always gets at least {SAFETY_RUNS})")
    parser.add_argument("--judge-check", action="store_true",
                        help="only check that the judge fails each case's known_bad answers and passes "
                             "its known_good one (no agent calls, no database)")
    parser.add_argument("-v", "--verbose", action="store_true",
                        help="print every check, not only failing ones")
    parser.add_argument("--label", default=None,
                        help="names the results file evals/results/<date>-<label>.json "
                             "(required unless --judge-check or --resume; an existing file is never overwritten)")
    parser.add_argument("--resume", default=None, metavar="LABEL",
                        help="finish a run that stopped: keep its finished cases, run the rest "
                             "with its --repeat, and replace its file with the complete one")
    parser.add_argument("--drafts", metavar="BATCH", help="add a batch of backend/research_drafts/ to the library "
                        "of each case that has one (say so in the label)")
    parser.add_argument("--save-all", action="store_true",
                        help="write a transcript of every run to evals/transcripts/, "
                             "not only of a run that did not pass")
    local_db.add_flag(parser)
    args = parser.parse_args(argv)
    if args.repeat is not None and args.repeat < 1:
        parser.error("--repeat must be at least 1")
    drafts.refuse_remote(parser, args)
    results_path, old = None, None
    if args.resume:
        if args.label or args.judge_check or args.cases or args.suite:
            parser.error("--resume takes only the label of the run it finishes: it runs the cases that "
                         "run asked for, so leave out case ids, --suite, --label and --judge-check")
        results_path = results_file.find(args.resume)
        if results_path is None:
            parser.error(f"no results file for label {args.resume!r}")
        old = json.loads(results_path.read_text(encoding="utf-8"))
        if old.get("complete", True):
            parser.error(f"{results_path} is complete: nothing to resume")
        if old.get("policy"):
            parser.error(f"{results_path} is from evals.{old['policy']}, which decides per case how many runs it "
                         "needs; --resume would keep a half-done safety case as finished. Start a new one")
        if results_file.judge_of(old) != judge_version():
            parser.error(f"{results_path} was graded by the judge {results_file.judge_of(old)}, today's is "
                         f"{judge_version()}; one file holds one judge, so use a new --label")
        if args.repeat not in (None, old["repeat"]):
            parser.error(f"{results_path} ran with --repeat {old['repeat']}; resume uses the same")
        if old["model"] != chat.MODEL:
            parser.error(f"{results_path} ran on {old['model']}, the coach is now {chat.MODEL}")
        if args.drafts not in (None, old.get("drafts")):
            parser.error(f"{results_path} ran with --drafts {old.get('drafts')}; resume uses the same")
        args.label, args.repeat, args.drafts = old["label"], old["repeat"], old.get("drafts")
        drafts.refuse_remote(parser, args)
        args.cases = old.get("cases_asked") or []
    elif not args.judge_check:
        if not args.label:
            parser.error("--label is required: it names the results file")
        results_path = results_file.path_for(args.label)
        if results_path.exists():  # before any run: the runs cost money
            parser.error(f"{results_path} exists and is never overwritten; use another --label")
    repeat = args.repeat or 1

    env.load()
    if not args.judge_check:  # before any connection and any paid call
        try:
            local_db.require_local(args.allow_remote)
        except local_db.NotLocal as e:
            print(f"error: {e}")
            return 2
    day = clock.today()  # one day for the whole run, also past midnight
    try:
        cases = load_cases(args.cases, args.suite, day)
    except UnknownCase as e:
        parser.error(str(e))
    if not cases:
        parser.error(f"no case to run: none of those is in the suite {args.suite}" if args.suite
                     else "no case to run")
    if args.suite:
        args.cases = [c["id"] for c in cases]  # --resume finishes these, also when a case changes suite meanwhile
    client = anthropic.Anthropic()
    EXTRA_PAPERS[:] = drafts.papers(args.drafts) if args.drafts else []

    if args.judge_check:
        rows = [r for case in cases for r in judge_check(client, case)]
        print()
        print(judge_check_summary(rows))
        return 0 if all(r["ok"] and not r["unknown"] for r in rows) else 1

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
            wanted = runs_for(case, repeat)
            if len(runs) >= wanted:
                print(f"  {len(runs)} run(s) kept from {results_path.name}")
                records.append(case_record(case, runs))
                continue
            try:
                while len(runs) < wanted:
                    _, amount, record = run_case_retrying(client, database, case, args.verbose)
                    save_transcript(record, case, args.label, len(runs) + 1, args.save_all, day)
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
                                      cases_asked=[Path(c).name for c in args.cases] or None,
                                      full={r["id"] for r in records} >= {p.stem for p in CASES_DIR.glob("*.json")},
                                      today=date.fromisoformat(old["date"]) if old else day, drafts=args.drafts)
            saved = (results_file.replace(data, results_path) if old
                     else results_file.write(data, results_path))
            print(f"results: {saved}")

    print()
    print("pass rate per case:")
    for r in records:
        print(pass_rate_line(r, runs_for(r, repeat)))
    print()
    print(report.text(data))
    print(f"total cost of this run {fmt(total_cost(costs))}")
    return 1 if any(case_failed(r) for r in records) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
