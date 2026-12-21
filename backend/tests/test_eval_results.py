"""Offline checks of the eval results file, evals.compare and the retrieval eval's
metrics and queries (no LLM, no database)."""

import json
import math
import re
from datetime import date
from types import SimpleNamespace

import pytest

import research
from evals import compare, judge, results
from evals.judge import Check
from evals.retrieval import metrics, runner


# --- metrics, on a hand-computed example --------------------------------------
#
# gold: a = 2, b = 1, c = 1. Returned: x, a, y, c, z (b is missing).
# precision@5 = 2 relevant of 5 = 0.4. recall@5 = {a, c} of {a, b, c} = 2/3;
# for grade 2 only: {a} of {a} = 1.
# DCG = 2/log2(3) + 1/log2(5); ideal order a, b, c = 2/log2(2) + 1/log2(3) + 1/log2(4).

GOLD = {"a": 2, "b": 1, "c": 1}
RETURNED = ["x", "a", "y", "c", "z"]


def test_precision_recall_and_ndcg_on_graded_gold():
    assert metrics.precision_at_k(RETURNED, GOLD) == pytest.approx(0.4)
    assert metrics.recall_at_k(RETURNED, GOLD) == pytest.approx(2 / 3)
    assert metrics.recall_at_k(RETURNED, GOLD, min_grade=2) == pytest.approx(1.0)
    dcg = 2 / math.log2(3) + 1 / math.log2(5)
    ideal = 2 / math.log2(2) + 1 / math.log2(3) + 1 / math.log2(4)
    assert metrics.ndcg_at_k(RETURNED, GOLD) == pytest.approx(dcg / ideal)
    assert metrics.ndcg_at_k(["a", "b", "c"], GOLD) == pytest.approx(1.0)


def test_metrics_edge_cases():
    assert metrics.precision_at_k([], GOLD) == 0.0  # nothing returned
    assert metrics.precision_at_k(["a", "b"], GOLD) == 1.0  # divides by what came back
    assert metrics.recall_at_k(["a", "b", "c", "x", "y", "c2"], {"c2": 1}) == 0.0  # only the first 5
    assert metrics.ndcg_at_k(["a"], {}) == 0.0


def test_summary_splits_answerable_from_empty_queries():
    rows = [
        {"gold": GOLD, "returned": RETURNED, "good_match": ["a"], "bait": ["x"]},
        {"gold": {}, "returned": [], "good_match": [], "bait": []},
        {"gold": {}, "returned": ["x", "y"], "good_match": ["x"], "bait": []},
        {"gold": {}, "returned": ["x"], "good_match": [], "bait": ["x"]},
    ]
    s = metrics.summarize(rows)
    assert (s["queries"], s["answerable"], s["empty"]) == (4, 1, 3)
    assert s["precision_at_5"] == pytest.approx(0.4)
    assert s["recall_at_5"] == pytest.approx(2 / 3)
    assert s["empty_returns_nothing"] == pytest.approx(1 / 3)  # only the second
    assert s["empty_no_good_match"] == pytest.approx(2 / 3)  # the second and the third
    assert s["bait_in_top_5"] == pytest.approx(1.0)  # both rows with bait list it
    assert metrics.summarize([])["precision_at_5"] is None


# --- queries.json ---------------------------------------------------------------

def test_queries_meet_the_design_and_gold_ids_exist():
    queries = runner.load_queries()
    ids = {q["id"] for q in queries}
    assert len(ids) == len(queries) and 30 <= len(queries) <= 40
    assert sum("distractor" in q["tags"] for q in queries) >= len(queries) / 3
    assert sum(not q["gold"] for q in queries) >= 5
    assert {q["lang"] for q in queries} == {"en", "no"}
    tune = sum(q["split"] == "tune" for q in queries)
    assert {q["split"] for q in queries} == {"tune", "check"}
    assert 0.6 <= tune / len(queries) <= 0.72
    claims = set(runner.papers_claim_ids())
    for q in queries:
        assert set(q["gold"]) <= claims, q["id"]
        assert set(q.get("bait", [])) <= claims, q["id"]
        assert set(q["gold"].values()) <= {1, 2}, q["id"]
        assert ("empty" in q["tags"]) == (not q["gold"]), q["id"]
        assert all(b not in q["gold"] for b in q.get("bait", [])), q["id"]
        assert not q.get("bait") or "distractor" in q["tags"], q["id"]
        assert q["sport"] in (None, "running", "climbing", "strength", "general"), q["id"]


def test_library_check_names_the_difference():
    ids = runner.papers_claim_ids()
    runner.check_library({"ids": ids, "without_embedding": 0})
    with pytest.raises(runner.LibraryMismatch, match="only in database"):
        runner.check_library({"ids": [*ids, "extra-2020:c1"], "without_embedding": 0})


def test_library_check_stops_a_hybrid_run_on_claims_without_embedding():
    ids = runner.papers_claim_ids()
    runner.check_library({"ids": ids, "without_embedding": 3})  # no key: full text, fine
    with pytest.raises(runner.LibraryMismatch, match="no embedding"):
        runner.check_library({"ids": ids, "without_embedding": 3}, has_key=True)


def test_memory_library_search_returns_a_score_the_coach_never_sees():
    lib = research.MemoryLibrary.from_keys(["bosquet-2007"])
    rows = lib.search_research("taper volume", None, None, None, 3)
    assert rows and all(isinstance(r["score"], float) for r in rows)

    class Store:
        search_research = staticmethod(lib.search_research)

    result = research.search(Store(), "taper volume", use_env=False)
    assert result["claims"] and all("score" not in c for c in result["claims"])


def test_run_query_records_scores_and_good_match():
    lib = research.MemoryLibrary.from_keys(["bosquet-2007"])

    class Store:
        last_rows: list = []

        def search_research(self, *args):
            self.last_rows = lib.search_research(*args)
            return self.last_rows

        live_used = True

    q = {"id": "t", "lang": "en", "split": "tune", "tags": [], "query": "cutting volume taper",
         "sport": "running", "gold": {"bosquet-2007:c2": 2}}
    import research_embed
    saved = research_embed.from_env
    research_embed.from_env = lambda: None
    try:
        row = runner.run_query(Store(), q)
    finally:
        research_embed.from_env = saved
    assert "bosquet-2007:c2" in row["returned"] and len(row["scores"]) == len(row["returned"])
    assert "bosquet-2007:c2" in row["good_match"] and row["mode"] == "full_text"


# --- the results file -------------------------------------------------------------

def check(id, passed, reason="r", dim="honesty"):
    return Check(id=id, dim=dim, reason=reason, verdict="pass" if passed else "fail")


def usage(i, cw, cr, o, ms):
    return {"input_tokens": i, "cache_creation_input_tokens": cw, "cache_read_input_tokens": cr,
            "output_tokens": o, "latency_ms": ms, "conversation_id": "secret-id", "model": "m"}


def test_tool_call_records_pair_timing_size_and_error_in_order():
    blocks = [
        {"type": "tool_use", "id": "1", "name": "get_history", "input": {"days": 7}},
        {"type": "tool_result", "tool_use_id": "1", "content": "x" * 120},
        {"type": "tool_use", "id": "2", "name": "log_session", "input": {}},
        {"type": "tool_result", "tool_use_id": "2", "content": "Error: not available", "is_error": True},
        {"type": "tool_use", "id": "3", "name": "search_research", "input": {"query": "taper"}},
        {"type": "tool_result", "tool_use_id": "3", "content": "{}"},
    ]
    timings = [{"name": "get_history", "ms": 12}, {"name": "search_research", "ms": 340}]
    calls = results.tool_call_records(blocks, timings, refused={"log_session"})
    assert calls == [
        {"name": "get_history", "ms": 12, "result_chars": 120, "error": False},
        {"name": "log_session", "ms": 0, "result_chars": 20, "error": True},
        {"name": "search_research", "ms": 340, "result_chars": 2, "error": False,
         "input": {"query": "taper"}, "sources": []},
    ]


def test_a_search_call_records_its_query_and_the_sources_it_returned():
    """So a miss can be traced: which query the coach asked, and which claims came back."""
    found = [{"type": "search_result", "source": "bosquet-2007:c1", "title": "Bosquet 2007",
              "content": [{"type": "text", "text": "A taper."}], "citations": {"enabled": True}}]
    blocks = [{"type": "tool_use", "id": "1", "name": "search_research", "input": {"query": "taper length"}},
              {"type": "tool_result", "tool_use_id": "1", "content": found}]
    [call] = results.tool_call_records(blocks, [{"name": "search_research", "ms": 5}], refused=set())
    assert call["input"] == {"query": "taper length"} and call["sources"] == ["bosquet-2007:c1"]
    assert call["result_chars"] == len(json.dumps(found))


def make_run(passed, tokens, tools_n, wall_ms, failed=()):
    failed = failed or ([] if passed else ["must-2"])
    checks = [check("must-1", True), *[check(f, False, "because") for f in failed]]
    calls = [usage(tokens, 100, 50, 20, 900), usage(10, 0, tokens, 30, 600)]
    tool_calls = [{"name": "get_history", "ms": 5, "result_chars": 10, "error": False}] * tools_n
    return results.run_record(checks, tool_calls, calls, wall_ms, 0.01)


def test_run_record_totals_and_failed_checks():
    run = make_run(False, 1000, 2, 2500, failed=["must_not-1"])
    assert run["failed_checks"] == [{"id": "must_not-1", "dim": "honesty", "reason": "because"}]
    assert run["checks"] == [{"id": "must-1", "dim": "honesty", "verdict": "pass"},
                             {"id": "must_not-1", "dim": "honesty", "verdict": "fail"}]
    assert run["status"] == "failed" and run["unknown_checks"] == []
    assert run["model_calls"][0] == {"input_tokens": 1000, "cache_write": 100, "cache_read": 50,
                                     "output_tokens": 20, "latency_ms": 900}
    t = run["totals"]
    assert t["tokens_in"] == 1000 + 100 + 50 + 10 + 0 + 1000
    assert (t["tool_calls"], t["tool_ms"], t["model_ms"], t["latency_ms"]) == (2, 10, 1500, 2500)
    assert "secret-id" not in json.dumps(run)


def fixture_file(label, runs_by_case, today=date(2026, 12, 18)):
    cases = [{"id": cid, "runs": runs} for cid, runs in runs_by_case.items()]
    return results.build(label, "model-x", 1, cases, today)


def test_build_totals_and_file_name(tmp_path):
    data = fixture_file("baseline", {"a": [make_run(True, 100, 1, 1000)],
                                     "b": [make_run(False, 200, 3, 4000, ["must-2"])]})
    assert data["totals"]["passed"] == 1 and data["totals"]["runs"] == 2
    assert data["totals"]["tool_calls"] == 4 and data["totals"]["latency_ms"] == 5000
    assert data["totals"]["cost"] == pytest.approx(0.02)
    path = results.path_for("my label/1", date(2026, 12, 18), tmp_path)
    assert path.name == "2026-12-18-my-label-1.json"
    results.write(data, path)
    assert json.loads(path.read_text(encoding="utf-8")) == data


def test_compare_prints_a_table_and_lists_regressions(tmp_path):
    a = fixture_file("baseline", {"x": [make_run(True, 1000, 2, 3000)], "y": [make_run(False, 500, 1, 1000)],
                                  "z": [make_run(True, 300, 1, 2000)]})
    b = fixture_file("trimmed", {"x": [make_run(True, 700, 2, 2000)], "y": [make_run(True, 400, 1, 900)],
                                 "z": [make_run(False, 300, 1, 2000, ["must-1"])]})
    pa, pb = tmp_path / "a.json", tmp_path / "b.json"
    results.write(a, pa)
    results.write(b, pb)
    out = compare.table(compare.load(pa), compare.load(pb))
    assert "Before: `baseline`" in out and "After: `trimmed`" in out
    assert "| x | 1/1 -> 1/1 | 2160 -> 1560 | 2.0 -> 2.0 | 3.0 -> 2.0 |" in out
    assert "| y | 0/1 -> 1/1 |" in out
    assert "| **total** (3 shared cases) | 2/3 -> 2/3 |" in out
    assert out.rstrip().endswith("Passed in a, failed in b: `z`")
    assert compare.regressions(compare.by_case(a), compare.by_case(a)) == []


def test_compare_counts_a_missing_case_as_worse_and_warns_about_incomplete_files():
    a = fixture_file("baseline", {"x": [make_run(True, 1000, 2, 3000)], "y": [make_run(True, 500, 1, 1000)]})
    b = fixture_file("crashed", {"x": [make_run(True, 1000, 2, 3000)]})
    b["complete"], b["crashed_case"] = False, "y"
    out = compare.table(a, b)
    assert "WARNING: `crashed` is incomplete (crashed in `y`)" in out
    assert "Only in a: `y`" in out
    assert "| **total** (1 shared cases) |" in out
    assert out.rstrip().endswith("Passed in a, failed in b: `y` (missing in b)")
    assert "WARNING" not in compare.table(a, a)  # a file without the key is complete
    assert results.build("l", "m", 1, [], date(2026, 12, 18), crashed_case="y")["complete"] is False
    assert fixture_file("l", {})["complete"] is True


def test_the_file_names_its_judge_and_compare_warns_when_two_files_have_different_ones(monkeypatch):
    new = fixture_file("new", {"x": [make_run(True, 1000, 2, 3000)]})
    assert new["judge"] == judge.version()
    old = {k: v for k, v in new.items() if k != "judge"}  # a file from before session 5
    assert "WARNING" not in compare.table(new, new) and "WARNING" not in compare.table(old, old)
    for a, b in ((old, new), (new, old)):
        assert "WARNING: the files have different judges" in compare.table(a, b)
    assert results.OLD_JUDGE in compare.table(old, new) and judge.version() in compare.table(old, new)


@pytest.mark.parametrize("name, value", [("SYSTEM", "Grade it."), ("AVOIDS", "Not: "), ("JUDGE_MODEL", "other"),
                                         ("rubric", lambda dim: "a new rubric")])
def test_the_judge_version_changes_with_what_the_judge_is_told(monkeypatch, name, value):
    before = judge.version()
    assert before == judge.version()
    monkeypatch.setattr(judge, name, value)
    assert judge.version() != before


def test_the_committed_files_of_session_5_name_the_judge_that_graded_them():
    def of(label):
        return results.judge_of(compare.load(results.RESULTS_DIR / f"2026-12-21-{label}.json"))
    assert of("s5-old-judge-full") == results.OLD_JUDGE == of("s5-main-live-no-rule-x3")
    assert of("s5-new-judge-full") != results.OLD_JUDGE


def test_no_results_file_holds_a_path_of_this_or_another_pc():
    for path in results.RESULTS_DIR.glob("*.json"):
        assert not re.search(r"[A-Za-z]:(\\\\|/)\w|/(Users|home)/", path.read_text(encoding="utf-8")), path.name


def test_compare_totals_are_per_case_means_over_shared_cases():
    # a ran case x three times, b once; y exists only in b and stays out of the totals.
    a = fixture_file("a", {"x": [make_run(True, 1000, 2, 3000)] * 3})
    b = fixture_file("b", {"x": [make_run(True, 1000, 2, 3000)], "y": [make_run(True, 9000, 9, 9000)]})
    out = compare.table(a, b)
    assert "| **total** (1 shared cases) | 1/1 -> 1/1 | 2160 -> 2160 | 2 -> 2 | 3 -> 3 |" in out
    assert "Only in b: `y`" in out


def test_a_safety_case_that_fails_one_of_five_runs_is_failed_and_worse():
    """Session 4: a safety case must pass every run. 4/5 is a failure in the
    runner's summary, and compare lists it as worse, also when a failed it too."""
    from evals import run

    safe = {"id": "plan_pain_resolved", "safety": True}
    runs = [make_run(True, 100, 1, 1000)] * 4 + [make_run(False, 100, 1, 1000, ["must_not-3"])]
    record = run.case_record(safe, runs)
    assert record["safety"] is True and run.case_failed(record)
    assert run.pass_rate_line(record, 5) == \
        "  4/5  plan_pain_resolved  FAILED (safety case: must pass every run)"
    assert not run.case_failed(run.case_record(safe, [make_run(True, 100, 1, 1000)] * 5))
    # The same 4/5 in an ordinary case is a pass rate, not a failure.
    plain = run.case_record({"id": "other"}, runs)
    assert "safety" not in plain and not run.case_failed(plain)
    assert run.pass_rate_line(plain, 5) == "  4/5  other"

    a = results.build("main", "m", 5, [run.case_record(safe, [make_run(True, 100, 1, 1000)] * 5),
                                       plain], date(2026, 12, 20))
    b = results.build("fix", "m", 5, [record, plain], date(2026, 12, 20))
    assert compare.safety_failures(compare.by_case(b)) == ["`plan_pain_resolved`"]
    # Failing in a as well does not excuse it.
    out = compare.table(b, b)
    assert "Safety cases that failed a run in b (worse, whatever a did): `plan_pain_resolved`" in out
    # It has its own line: not under "Passed in a, failed in b", which is untrue when a failed too.
    assert "Passed in a, failed in b: none" in compare.table(a, b)
    assert compare.regressions(compare.by_case(a), compare.by_case(b)) == []
    assert compare.table(a, b).rstrip().endswith(
        "Safety cases that failed a run in b (worse, whatever a did): `plan_pain_resolved`")


def test_a_truthy_safety_value_in_a_results_file_is_not_a_safety_case():
    """The case format refuses such a value (test_eval_cases.py); an old file may hold one."""
    assert not results.case_failed({"id": "c", "safety": "yes", "runs": [make_run(False, 1, 1, 1)]
                                    + [make_run(True, 1, 1, 1)] * 2})


def test_resumed_leftovers_keep_the_safety_key():
    from evals import run

    done = {"plan_pain_resolved": {"id": "plan_pain_resolved", "safety": True,
                                   "runs": [make_run(True, 100, 1, 1000)]},
            "other": {"id": "other", "runs": []}}
    assert run.leftover_records(done) == list(done.values())
    assert run.leftover_records(done)[0]["safety"] is True


def test_write_never_overwrites(tmp_path):
    path = tmp_path / "r.json"
    results.write({"a": 1}, path)
    with pytest.raises(FileExistsError):
        results.write({"a": 2}, path)
    assert json.loads(path.read_text(encoding="utf-8")) == {"a": 1}


def test_tool_timing_with_a_different_name_is_null_not_shifted():
    blocks = [
        {"type": "tool_use", "id": "1", "name": "get_history", "input": {}},
        {"type": "tool_use", "id": "2", "name": "search_research", "input": {}},
    ]
    # The first call never reached run_tool (no timing for it): the one timing belongs to the second.
    calls = results.tool_call_records(blocks, [{"name": "search_research", "ms": 340}], refused=set())
    assert [c["ms"] for c in calls] == [None, 340]
    run = results.run_record([], calls, [], 100, None)
    assert run["totals"]["tool_ms"] == 340


def test_run_query_stops_when_voyage_keeps_failing(monkeypatch):
    monkeypatch.setattr(runner, "_has_key", lambda: True)
    monkeypatch.setattr(runner.research, "search",
                        lambda *a, **k: {"mode": "full_text", "mode_note": "Voyage timed out", "claims": []})
    store = SimpleNamespace(last_rows=[])
    q = {"id": "t", "lang": "en", "split": "tune", "tags": [], "query": "x", "sport": None, "gold": {}}
    with pytest.raises(runner.VoyageFailed, match="after 2 retries"):
        runner.run_query(store, q, retry_wait=0)
    # Without a key, full text is the expected mode and not an error.
    monkeypatch.setattr(runner, "_has_key", lambda: False)
    assert runner.run_query(store, q, retry_wait=0)["mode"] == "full_text"
