"""Offline checks of the eval runner and cases; the runner itself calls real APIs."""

import json
from datetime import date

import pytest

import db
import tools
from evals import run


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
        bad = case["known_bad"]
        assert bad["answer"] and bad["why"] and bad["source"]
        kind, _, number = bad["should_fail"].partition("-")
        assert kind in ("must", "must_not")
        assert 1 <= int(number) <= len(case["expect"][kind]), path.stem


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
def test_judge_check_runs_every_expected_tool_offline(path):
    """--judge-check runs each expected tool on an in-memory store with the
    case's tool_inputs (or none); every case must be able to do that."""
    case = run.load_case(path)
    store = run.MemoryStore()
    run.seed(store, case["seed"], date.today())
    inputs = case["expect"].get("tool_inputs", {})
    for name in case["expect"]["tools_called"]:
        json.loads(tools.run_tool(store, name, inputs.get(name, {})))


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
    out = json.loads(tools.run_tool(store, "search_research", case["expect"]["tool_inputs"]["search_research"]))
    assert out["claims"] and {c["id"].split(":")[0] for c in out["claims"]} <= {"munoz-2014", "damsted-2019"}
    # Without a library, the search finds nothing (evals never read the database's library).
    empty = run.MemoryStore()
    assert json.loads(tools.run_tool(empty, "search_research", {"query": "easy running"}))["claims"] == []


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
        return json.loads(tools.run_tool(store, "search_research", case["expect"]["tool_inputs"]["search_research"]))

    live = searched("research_live_when_library_empty")["live"]
    assert [p["id"] for p in live] == ["pmid:90000004", "pmid:90000003", "pmid:90000002"]
    assert "live" not in searched("research_library_beats_live")  # two good library claims
    assert searched("research_not_covered_says_so")["live"] == []  # nothing seeded: nothing found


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
