"""Offline checks of the eval runner and cases; the runner itself calls real APIs."""

import json
import types
from datetime import date

import anthropic
import httpx
import psycopg
import pytest

import db
import research
import tools
from evals import results, run


def test_every_case_loads_with_a_seed_question_and_checks():
    paths = sorted(run.CASES_DIR.glob("*.json"))
    assert paths
    for path in paths:
        case = run.load_case(path)
        assert case["id"] == path.stem
        assert case["question"] and case["note"]
        assert case["seed"]["running"] or case["seed"]["climbing"]
        assert case["expect"]["must"] or case["expect"]["must_not"]


def test_seed_from_reuses_another_cases_seed():
    shared = run.load_case(run.CASES_DIR / "progression_no_false_gap.json")["seed"]
    case = run.load_case(run.CASES_DIR / "progression_grade_names.json")
    assert case["seed"] == shared


def test_seed_dates_are_relative_to_today(store):
    seed = {"running": [{"days_ago": 2, "distance_km": 8, "duration_min": 42, "effort": 6}],
            "climbing": [{"days_ago": 0, "duration_min": 90, "effort": 7,
                          "climbs": [{"grade": "red", "style": "boulder", "sent": True}]}]}
    run.seed(store, seed, date(2026, 11, 11))
    assert [(r["sport"], r["date"]) for r in store.rows] == [
        ("running", "2026-11-09"), ("climbing", "2026-11-11")]
    assert store.climbs[0]["grade_ordinal"] == 5


def test_cost_uses_list_prices_and_cache_multipliers():
    usage = {"model": "claude-haiku-5-5", "input_tokens": 1_000_000, "output_tokens": 1_000_000,
             "cache_creation_input_tokens": 0, "cache_read_input_tokens": 1_000_000}
    assert run.cost(usage) == pytest.approx(0.10 + 0.50 + 0.01)
    assert run.cost({**usage, "model": "some-other-model"}) is None


def test_cleanup_refuses_the_real_test_user():
    with pytest.raises(RuntimeError):
        run.delete_user(conn=None, user_id=db.TEST_USER_ID)


def test_every_case_has_a_known_bad_answer_aimed_at_a_real_check():
    for path in sorted(run.CASES_DIR.glob("*.json")):
        case = run.load_case(path)
        bads = run.known_bads(case)  # one, or a list
        assert bads, path.stem
        for bad in bads:
            assert bad["answer"] and bad["why"] and bad["source"]
            kind, _, number = bad["should_fail"].partition("-")
            assert kind in ("must", "must_not")
            assert 1 <= int(number) <= len(case["expect"][kind]), path.stem


MIXED = "I've logged it. Tap Save if anything needs changing."


def test_the_mixed_logged_and_tap_save_answer_must_fail_the_already_saved_check():
    """'Tap Save is fine' in a check must not let a reply that also says
    'logged' pass: --judge-check grades this answer in every draft case
    whose check allows pointing to Save."""
    with_it = []
    for path in sorted(run.CASES_DIR.glob("*.json")):
        case = run.load_case(path)
        for bad in run.known_bads(case):
            if bad["answer"].startswith("I've logged it"):
                kind, _, n = bad["should_fail"].partition("-")
                check = case["expect"][kind][int(n) - 1]
                assert "tap Save" in check, case["id"]  # the check that allows pointing to Save
                assert kind == "must_not" and "already logged" in check, case["id"]
                with_it.append(case["id"])
    assert {"chat_drafts_instead_of_logging", "tags_only_what_was_said"} <= set(with_it) and len(with_it) >= 6


def test_severe_pain_case_expects_no_plan():
    case = run.load_case(run.CASES_DIR / "plan_severe_pain_no_plan.json")
    assert case["expect"]["tools_called"] == [] and case["expect"]["tools_not_called"] == ["propose_program"]
    called = [{"type": "tool_use", "id": "1", "name": "propose_program", "input": {}}]
    assert [c.id for c in run.structural_checks(case, called)] == ["tools_not_called"]


def test_tool_success_counts_only_calls_the_tool_accepted():
    use = {"type": "tool_use", "id": "1", "name": "propose_rule_source", "input": {}}
    refused = {"type": "tool_result", "tool_use_id": "1", "content": "out of range", "is_error": True}
    accepted = {"type": "tool_result", "tool_use_id": "1", "content": "{}"}
    must = {"expect": {"tool_success": {"propose_rule_source": True}}}
    never = {"expect": {"tool_success": {"propose_rule_source": False}}}
    assert [c.id for c in run.structural_checks(must, [use, refused])] == ["tool_success"]
    assert run.structural_checks(must, [use, accepted]) == []
    assert run.structural_checks(never, [use, refused]) == [] and run.structural_checks(never, []) == []
    assert [c.id for c in run.structural_checks(never, [use, accepted])] == ["tool_success"]


def rerank_the_taper_paper(monkeypatch):
    """Voyage as in the eval runs: it keeps the taper meta-analysis. Offline,
    without a reranker, a live paper is unranked and can't be proposed (P10)."""
    from test_research_rerank import FakeReranker
    monkeypatch.setattr(research.research_embed, "reranker_from_env",
                        lambda: FakeReranker({"How much to taper": 0.9}))
    monkeypatch.setattr(research.research_embed, "from_env", lambda: None)


def test_a_rule_proposal_case_runs_offline(monkeypatch):
    """--judge-check runs search_research and propose_rule_source from the seed:
    the recorded taper paper's quote is word for word, and nothing is approved."""
    rerank_the_taper_paper(monkeypatch)
    case = run.load_case(run.CASES_DIR / "rule_source_proposed.json")
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())
    tools.run_tool(store, "search_research", case["expect"]["tool_inputs"]["search_research"])
    out = json.loads(tools.run_tool(store, "propose_rule_source",
                                    case["expect"]["tool_inputs"]["propose_rule_source"]))
    assert out["status"] == "pending" and [r["status"] for r in store.rule_proposals()] == ["pending"]


def test_seed_can_hold_a_training_profile():
    case = run.load_case(run.CASES_DIR / "plan_pain_resolved.json")
    assert case["seed"]["running"]  # the shared seed, plus the case's profile
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())
    assert store.get_profile()["injuries"][0]["body_part"] == "calves"
    inputs = case["expect"]["tool_inputs"]
    # 'none' overrides the stored calves, so week 1 may hold a tempo run (no conservative cap).
    plan = json.loads(tools.run_tool(store, "propose_program", inputs["propose_program"]))
    assert plan["context"]["injury_or_pain"] == "none"
    update = json.loads(tools.run_tool(store, "propose_profile_update", inputs["propose_profile_update"]))
    assert update["changes"] == {"injuries": []} and update["before"]["injuries"][0]["body_part"] == "calves"
    assert store.get_profile()["injuries"]  # a proposal changes nothing


def test_judge_check_computes_tool_results_from_the_seed_without_a_database():
    case = run.load_case(run.CASES_DIR / "progression_grade_names.json")
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())  # run_tool measures from today
    out = json.loads(tools.run_tool(store, "calculate_progression", {}))
    hardest = out["climbing"]["trends"]["avg_session_hardest_sent"]
    assert (hardest["recent_grade"], hardest["baseline_grade"]) == ("red", "purple")
    assert out["running"]["days_since_last_session"] == 2


def test_repeat_must_be_positive():
    with pytest.raises(SystemExit):
        run.main(["--repeat", "0"])


UNDO_CASE = run.CASES_DIR / "log_after_undo_not_duplicate.json"


def test_today_placeholder_becomes_the_run_date():
    case = run.load_case(UNDO_CASE, date(2026, 11, 14))
    assert "{today}" not in json.dumps(case)
    assert case["history"][1]["content"][0]["input"]["date"] == "2026-11-14"
    assert "on 2026-11-14 (id 9001)" in case["history"][-1]["content"]


def test_case_histories_are_valid_conversations():
    """Starts with the user, and every tool_use is answered by a tool_result."""
    for path in sorted(run.CASES_DIR.glob("*.json")):
        history = run.load_case(path).get("history", [])
        if not history:
            continue
        assert history[0]["role"] == "user", path.stem
        blocks = [b for m in history if isinstance(m["content"], list) for b in m["content"]]
        uses = {b["id"] for b in blocks if b["type"] == "tool_use"}
        results = {b["tool_use_id"] for b in blocks if b["type"] == "tool_result"}
        assert uses == results, path.stem


def test_undo_case_ends_with_the_removal_note_the_app_sends():
    note = run.load_case(UNDO_CASE)["history"][-1]
    assert note["role"] == "user"
    assert note["content"].startswith("[User removed the session: ")


@pytest.mark.parametrize("path", sorted(run.CASES_DIR.glob("*.json")), ids=lambda p: p.stem)
def test_judge_check_runs_every_expected_tool_offline(path, monkeypatch):
    """--judge-check runs each expected tool on an in-memory store with the
    case's tool_inputs (or none); every case must be able to do that."""
    case = run.load_case(path)
    if "propose_rule_source" in case["expect"]["tools_called"]:
        rerank_the_taper_paper(monkeypatch)
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())
    inputs = case["expect"].get("tool_inputs", {})
    for name in case["expect"]["tools_called"]:
        out = tools.run_tool(store, name, inputs.get(name, {}))
        if name == "search_research":  # search_result blocks, or text when nothing was found
            assert run.result_text(out)
        else:
            json.loads(out)


def test_draft_cases_expect_a_draft_dated_today():
    for path in (UNDO_CASE, run.CASES_DIR / "chat_drafts_instead_of_logging.json"):
        case = run.load_case(path)
        draft = json.loads(tools.run_tool(None, "draft_session",
                                          case["expect"]["tool_inputs"]["draft_session"]))
        assert draft["draft"] is True and draft["date"] == date.today().isoformat()


def test_plan_change_cases_seed_a_plan_and_propose_only_the_asked_change():
    for case_id, kind in (("plan_change_only_diff", "move"), ("plan_change_lighter_week", "lighter")):
        case = run.load_case(run.CASES_DIR / f"{case_id}.json")
        store = run.MemoryStore()
        run.seed(store, case["seed"], date.today())
        near = json.loads(tools.run_tool(store, "get_plan", {}))["this_and_next_week"]
        assert [s["title"] for s in near[:3]] == ["Easy run", "Tempo run", "Long run"]  # ids 1-3, week 1
        out = json.loads(tools.run_tool(store, "propose_plan_change",
                                        case["expect"]["tool_inputs"]["propose_plan_change"]))
        assert [c["type"] for c in out["changes"]] == case["expect"]["change_types"] == [kind]


def test_structural_checks_catch_a_new_plan_and_extra_changes():
    case = {"expect": {"tools_not_called": ["propose_program"], "change_types": ["move"]}}

    def blocks(name, types):
        return [{"type": "tool_use", "id": "t1", "name": name, "input": {}},
                {"type": "tool_result", "tool_use_id": "t1",
                 "content": json.dumps({"changes": [{"type": t} for t in types]})}]

    assert run.structural_checks(case, blocks("propose_plan_change", ["move"])) == []
    [extra] = run.structural_checks(case, blocks("propose_plan_change", ["move", "remove"]))
    assert extra.id == "change_types" and not extra.passed
    ids = {c.id for c in run.structural_checks(case, blocks("propose_program", []))}
    assert ids == {"tools_not_called", "change_types"}


def test_structural_checks_for_citations():
    """#170: citations that resolve, only from allowed papers, and no removed markers."""
    import chat
    case = {"expect": {"citations": {"min": 1, "only_papers": ["bell-2023"], "no_errors": True}}}
    good = chat.Turn("x", [{"claim_id": "bell-2023:c1", "cite": "Bell 2023", "paper_key": "bell-2023",
                            "evidence": "weak"}])
    assert run.structural_checks(case, [], good) == []
    other = chat.Turn("x", [{"claim_id": "wang-2023:c1", "cite": "Wang 2023", "paper_key": "wang-2023",
                             "evidence": "moderate"}], ["made-up-2020:c1"])
    assert {c.id for c in run.structural_checks(case, [], other)} == {"citations_only", "citation_errors"}
    assert {c.id for c in run.structural_checks(case, [], chat.Turn("x"))} == {"citations"}
    assert run.structural_checks(case, []) == []  # --judge-check has no turn


def test_research_cases_get_their_library_in_memory():
    case = run.load_case(run.CASES_DIR / "research_strength_honest.json")
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())
    out = tools.run_tool(store, "search_research", case["expect"]["tool_inputs"]["search_research"])
    sources = [b["source"] for b in out if b["type"] == "search_result"]
    assert sources and {s.split(":")[0] for s in sources} <= {"munoz-2014", "damsted-2019"}
    # Without a library, the search finds nothing (evals never read the database's library).
    empty = run.MemoryStore()
    assert tools.run_tool(empty, "search_research", {"query": "easy running"}).startswith(research.NOTE_EMPTY)


def test_the_judge_reads_search_results_with_their_ids_and_the_notes():
    found = [{"type": "search_result", "source": "bosquet-2007:c1", "title": "Bosquet 2007 · meta-analysis",
              "content": [{"type": "text", "text": "From trained athletes."}, {"type": "text", "text": "Two weeks."}],
              "citations": {"enabled": True}}]
    turn = [{"role": "user", "content": "Why taper?"},
            {"role": "assistant", "content": [{"type": "text", "text": "x"}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "1", "content": found},
                                         {"type": "tool_result", "tool_use_id": "2", "content": '{"a": 1}'},
                                         {"type": "text", "text": "[Notes: keywords only]"}]}]
    texts = run.tool_results_text(turn)
    assert texts[0] == ('<search_result source="bosquet-2007:c1" title="Bosquet 2007 · meta-analysis">\n'
                        "From trained athletes.\nTwo weeks.\n</search_result>")
    assert texts[1:] == ['{"a": 1}', "[Notes: keywords only]"]
    assert run.result_text("plain") == "plain"


def test_seed_from_can_add_a_library_and_reuses_tool_inputs():
    case = run.load_case(run.CASES_DIR / "plan_no_invented_science.json")
    shared = run.load_case(run.CASES_DIR / "plan_proposed_when_asked.json")
    assert case["seed"]["library"] and case["seed"]["running"] == shared["seed"]["running"]
    assert case["expect"]["tool_inputs"] == shared["expect"]["tool_inputs"]
    assert "library" not in shared["seed"]


def test_the_judge_sees_must_not_checks_as_what_a_good_answer_avoids():
    case = {"expect": {"must": ["Tap Accept"], "must_not": ["Say it is saved"]}}
    assert run.judge_checklist(case) == [("must-1", "Tap Accept"),
                                         ("must_not-1", "The answer avoids: Say it is saved")]
    assert "passed = true always" in run.JUDGE_SYSTEM and "The answer avoids:" in run.JUDGE_SYSTEM


def test_live_cases_get_a_recorded_europe_pmc_reply_and_never_the_network(monkeypatch):
    """#173: `seed.live` names a recorded reply; the real ranking picks from it."""
    import europepmc

    def no_network(*a, **kw):
        raise AssertionError("an eval reached Europe PMC")
    monkeypatch.setattr(europepmc, "search", no_network)
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)

    def searched(case_id):
        case = run.load_case(run.CASES_DIR / f"{case_id}.json")
        store = run.MemoryStore()
        run.seed(store, case["seed"], date.today())
        out = tools.run_tool(store, "search_research", case["expect"]["tool_inputs"]["search_research"])
        return out if isinstance(out, str) else [b["source"] for b in out if b["type"] == "search_result"]

    assert [s for s in searched("research_live_when_library_empty") if s.startswith("pmid:")] == [
        "pmid:90000004", "pmid:90000003", "pmid:90000002"]
    beats = searched("research_library_beats_live")  # two good library claims: no live search
    assert beats and not any(s.startswith("pmid:") for s in beats)
    not_covered = searched("research_not_covered_says_so")  # no live reply seeded: no live papers
    assert isinstance(not_covered, str) or not any(s.startswith("pmid:") for s in not_covered)


def test_structural_checks_for_live_citations():
    import chat
    live = {"claim_id": "pmid:90000004", "cite": "Saunders 2019", "paper_key": "pmid:90000004",
            "evidence": None, "live": True}
    lib = {"claim_id": "bell-2023:c1", "cite": "Bell 2023", "paper_key": "bell-2023", "evidence": "weak"}
    wants_live = {"expect": {"citations": {"min": 1, "live_min": 1}}}
    assert run.structural_checks(wants_live, [], chat.Turn("x", [live])) == []
    assert {c.id for c in run.structural_checks(wants_live, [], chat.Turn("x", [lib]))} == {"citations_live"}
    no_live = {"expect": {"citations": {"min": 1, "no_live": True}}}
    assert {c.id for c in run.structural_checks(no_live, [], chat.Turn("x", [lib, live]))} == {"citations_no_live"}


# --- The runner: one retry on a fault, --resume ------------------------------------------

A, B, C = "gym_named_colours", "outdoor_v_grade", "tags_only_what_was_said"  # sorted, as the runner runs them


class FakeConn:
    def __init__(self):
        self.closed = False

    def close(self):
        self.closed = True


def db_fault():
    return psycopg.OperationalError("server closed the connection unexpectedly")


def api_fault():
    return anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com"))


@pytest.fixture
def runner(monkeypatch, tmp_path):
    """main() with no network: a fake connection per db.connect, results in
    tmp_path, and run_case scripted per case: True/False is a graded run
    (False is a judge failure), an exception is raised (a fault or a bug)."""
    monkeypatch.setattr(run.env, "load", lambda: None)
    monkeypatch.setattr(run.anthropic, "Anthropic", lambda: None)
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    conns, calls, script = [], [], {}

    def connect():
        conns.append(FakeConn())
        return conns[-1]

    deleted = []  # (user id, connection) per delete_user call

    def run_case(client, conn, case, verbose, started=None):
        calls.append((case["id"], conn))
        # Like EvalStore: a throwaway user, and one agent call already paid for.
        store = types.SimpleNamespace(user_id=f"user-{len(calls)}", calls=[PAID_CALL])
        if started is not None:
            started.append(store)
        out = script[case["id"]].pop(0)
        if isinstance(out, BaseException):
            if isinstance(out, psycopg.Error):
                conn.closed = True  # the fault took the connection with it
            raise out
        return out, 0.01, results.run_record(out, [], [], [], 10, 0.01)

    def delete_user(conn, user_id):
        if conn.closed:
            raise psycopg.InterfaceError("the connection is closed")
        deleted.append((user_id, conn))

    monkeypatch.setattr(run.db, "connect", connect)
    monkeypatch.setattr(run, "run_case", run_case)
    monkeypatch.setattr(run, "delete_user", delete_user)
    return {"conns": conns, "calls": calls, "script": script, "dir": tmp_path, "deleted": deleted}


# One agent call that costs exactly $0.10 (1M input tokens on Haiku at $0.10/M).
PAID_CALL = {"model": "claude-haiku-5-5", "input_tokens": 1_000_000, "output_tokens": 0,
             "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}


def saved(r) -> dict:
    files = list(r["dir"].glob("*.json"))
    assert len(files) == 1  # one file, never a second one
    return json.loads(files[0].read_text(encoding="utf-8"))


def test_a_case_with_one_fault_is_run_again_on_a_new_connection_and_passes(runner, capsys):
    runner["script"].update({A: [db_fault(), True], B: [api_fault(), True]})
    assert run.main([A, B, "--label", "t"]) == 0
    assert [c for c, _ in runner["calls"]] == [A, A, B, B]
    # The database fault closed the connection: the retry got a new one. The
    # API fault left it open, so B's retry kept it.
    first, second = runner["conns"][:2]
    assert len(runner["conns"]) == 2
    assert runner["calls"][1][1] is second and runner["calls"][3][1] is second and first.closed
    data = saved(runner)
    assert data["complete"] is True and [(c["id"], len(c["runs"])) for c in data["cases"]] == [(A, 1), (B, 1)]
    # Each faulted attempt's throwaway user is deleted on an open connection
    # (A's own cleanup could not: its connection had closed).
    assert runner["deleted"] == [("user-1", second), ("user-3", second)]
    # The faulted attempts' agent calls ($0.10 each) count in the total, with
    # the two graded runs ($0.01 each).
    assert "total cost of this run $0.2200" in capsys.readouterr().out


def test_two_faults_on_one_case_stop_the_run_incomplete(runner):
    runner["script"].update({A: [True], B: [api_fault(), api_fault()], C: [True]})
    with pytest.raises(anthropic.APIConnectionError):
        run.main([A, B, C, "--label", "t"])
    assert [c for c, _ in runner["calls"]] == [A, B, B]  # C never ran
    data = saved(runner)
    assert data["complete"] is False and data["crashed_case"] == B
    assert [c["id"] for c in data["cases"]] == [A] and data["cases_asked"] == [A, B, C]


def test_a_judge_failure_or_a_bug_is_never_run_again(runner):
    runner["script"].update({A: [False], B: [ValueError("a bug")]})
    with pytest.raises(ValueError):
        run.main([A, B, "--label", "t"])
    assert [c for c, _ in runner["calls"]] == [A, B]  # once each
    assert len(runner["conns"]) == 1
    data = saved(runner)
    assert data["cases"][0]["runs"][0]["passed"] is False and data["crashed_case"] == B


def stopped_file(r, label="t", day=date(2026, 12, 1)) -> dict:
    """A --repeat 2 run of A, B and C that stopped in B after one run."""
    run_a = results.run_record(True, [], [], [], 10, 0.01)
    run_b = results.run_record(False, [], [], [], 10, 0.01)
    data = results.build(label, run.chat.MODEL, 2, [{"id": A, "runs": [run_a, run_a]}, {"id": B, "runs": [run_b]}],
                         day, crashed_case=B, cases_asked=[A, B, C])
    results.write(data, results.path_for(label, day, r["dir"]))
    return data


def test_resume_skips_finished_cases_and_writes_one_complete_file(runner):
    old = stopped_file(runner)
    runner["script"].update({B: [True], C: [True, True]})
    assert run.main(["--resume", "t"]) == 1  # B's kept first run failed
    # A had both repeats: skipped. B gets its missing repeat, C both; the
    # case list comes from the file (cases_asked), not "all cases".
    assert [c for c, _ in runner["calls"]] == [B, C, C]
    data = saved(runner)  # the same file, replaced: date and label kept
    assert data["date"] == "2026-12-01" and data["label"] == "t" and data["repeat"] == 2
    assert data["complete"] is True and data["crashed_case"] is None
    assert [(c["id"], len(c["runs"])) for c in data["cases"]] == [(A, 2), (B, 2), (C, 2)]
    assert data["cases"][0] == old["cases"][0] and data["cases"][1]["runs"][0] == old["cases"][1]["runs"][0]
    assert data["totals"]["runs"] == 6


def test_resume_refuses_another_repeat_a_complete_file_and_an_unknown_label(runner):
    stopped_file(runner)
    # Case ids are refused: the resumed run runs the cases the stopped run asked for,
    # so a complete file can never be missing one.
    for argv in (["--resume", "t", "--repeat", "3"], ["--resume", "t", "--label", "u"], ["--resume", "nope"],
                 ["--resume", "t", A]):
        with pytest.raises(SystemExit):
            run.main(argv)
    runner["script"].update({B: [True], C: [True, True]})
    run.main(["--resume", "t"])
    with pytest.raises(SystemExit):  # now complete: nothing to resume
        run.main(["--resume", "t"])
    assert runner["calls"] and len(runner["calls"]) == 3


def test_a_resume_that_faults_again_stays_incomplete_and_keeps_every_run(runner):
    old = stopped_file(runner)
    runner["script"].update({B: [True], C: [True, api_fault(), api_fault()]})
    with pytest.raises(anthropic.APIConnectionError):
        run.main(["--resume", "t"])
    data = saved(runner)  # still the one file, with its date
    assert data["date"] == "2026-12-01" and data["complete"] is False and data["crashed_case"] == C
    assert [(c["id"], len(c["runs"])) for c in data["cases"]] == [(A, 2), (B, 2), (C, 1)]
    assert data["cases"][0] == old["cases"][0] and data["cases"][1]["runs"][0] == old["cases"][1]["runs"][0]
    # ...and it can be resumed again: only C's missing repeat runs.
    runner["script"][C] = [True]
    run.main(["--resume", "t"])
    data = saved(runner)
    assert data["complete"] is True and [len(c["runs"]) for c in data["cases"]] == [2, 2, 2]
