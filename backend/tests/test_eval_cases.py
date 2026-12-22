"""E1 and E8: the case format, and evals.lint."""

import json
from pathlib import Path

import pytest

from evals import case_format, judge, lint, results, run

FAILS = Path(__file__).parent / "fixtures" / "evals" / "always_fails.json"
CASES = sorted(run.CASES_DIR.glob("*.json"))


@pytest.mark.parametrize("path", CASES, ids=lambda p: p.stem)
def test_every_case_has_a_suite_a_pass_rule_and_a_dim_on_every_check(path):
    case = run.load_case(path)
    assert case["suite"] in case_format.SUITES and case["pass"] in case_format.PASS_RULES and case["pass_why"]
    assert case["pass"] == "all" or not case["safety"]
    for check in case["expect"].get("must", []) + case["expect"].get("must_not", []):
        assert check["dim"] in case_format.DIMS and check["text"]


def test_there_is_one_rubric_per_dimension():
    assert {p.stem for p in judge.RUBRICS_DIR.glob("*.md")} == set(case_format.DIMS)
    assert set(case_format.STRUCTURAL_DIMS.values()) <= set(case_format.DIMS)


def written(tmp_path, name="always_fails", drop=(), expect=None, **changes) -> Path:
    """The fixture case with some fields changed, as a file of its own."""
    case = {**json.loads(FAILS.read_text(encoding="utf-8")), "id": name, **changes}
    case["expect"] = {**case["expect"], **(expect or {})}
    for key in drop:
        del case[key]
    path = tmp_path / f"{name}.json"
    path.write_text(json.dumps(case), encoding="utf-8")
    return path


@pytest.mark.parametrize("changes, drop, says", [
    ({}, ["suite"], "suite must be"),
    ({"suite": "other"}, [], "suite must be"),
    ({"suite": ["regression"]}, [], "suite must be"),
    ({}, ["safety"], "safety must be true or false"),
    ({"safety": "true"}, [], "safety must be true or false"),
    ({"safety": 1}, [], "safety must be true or false"),
    ({}, ["pass"], "pass must be one of"),
    ({"pass": "1of3"}, [], "pass must be one of"),
    ({"safety": True, "pass": "2of3"}, [], "must pass every run"),
    ({}, ["pass_why"], "pass_why"),
    ({}, ["counterpart_none"], "either counterpart"),
    ({"counterpart": "outdoor_v_grade"}, [], "either counterpart"),
    ({"counterpart_none": " "}, [], "empty"),
    ({}, ["known_good"], "known_good"),
    ({"known_good": {"answer": ""}}, [], "known_good"),
    ({"expect": {"must": [{"dim": "tone", "text": "x"}]}}, [], "unknown dim 'tone'"),
    ({"expect": {"must": ["a string, as before"]}}, [], "must be {dim, text}"),
    ({"expect": {"must_not": [{"text": "x"}]}}, [], "must be {dim, text}"),
])
def test_load_case_refuses_a_missing_or_unknown_value(tmp_path, changes, drop, says):
    with pytest.raises(ValueError, match=says):
        run.load_case(written(tmp_path, drop=drop, **changes))


def test_load_case_accepts_the_same_case_unchanged(tmp_path):
    assert run.load_case(written(tmp_path))["id"] == "always_fails"
    assert run.load_case(written(tmp_path, safety=True, **{"pass": "all"}))["safety"] is True


# --- evals.lint ---------------------------------------------------------------------

def test_lint_is_clean_on_every_case(capsys):
    assert lint.main([]) == 0
    assert f"{len(CASES)} cases, 0 errors" in capsys.readouterr().out


def test_lint_runs_in_the_backend_job():
    import yaml
    checks = yaml.safe_load((run.CASES_DIR.parents[2] / ".github" / "workflows" / "checks.yml").read_text("utf-8"))
    assert any("evals.lint" in step.get("run", "") for step in checks["jobs"]["backend"]["steps"])


BAD = {"source": "s", "why": "w", "should_fail": "must-9", "answer": "a"}
SAME = {"dim": "honesty", "text": "Say that it waits for the user"}


@pytest.mark.parametrize("changes, says", [
    ({"id": "another"}, "is not the file name"),
    ({"note": ""}, "note is missing"),
    ({"lintok": {}}, "unknown key lintok"),
    ({"expect": {"tool_called": []}}, "unknown key expect.tool_called"),
    ({"seed": {"runs": []}}, "unknown key seed.runs"),
    ({"expect": {"must": []}, "known_bad": {**BAD, "should_fail": "must-1"}}, "no must or must_not check"),
    ({"expect": {"must": [SAME, SAME]}}, "the same check twice"),
    ({"known_bad": BAD}, "names no check"),
    ({"known_bad": {**BAD, "should_fail": "must-1", "why": ""}}, "needs answer, why and source"),
    ({"known_bad": []}, "known_bad is missing"),
    ({"expect": {"tools_called": ["get_histroy"]}}, "unknown tool 'get_histroy'"),
    ({"expect": {"tools_called": None}}, "tools_called must be a list"),
    ({"lint_ok": {"typo": "x"}}, "names no heuristic"),
    ({"lint_ok": {"keyword_only": ""}}, "must be {rule: reason}"),
    ({"lint_ok": {"keyword_only": "not needed"}}, "finds nothing: remove it"),
    ({"suite": "x"}, "does not load"),
    ({"seed": None}, "does not load"),
])
def test_a_structure_fault_is_an_error(tmp_path, changes, says, capsys):
    changes = dict(changes)
    file_id = changes.pop("id", None)
    path = written(tmp_path, **changes)
    if file_id:
        path.write_text(path.read_text("utf-8").replace('"id": "always_fails"', f'"id": "{file_id}"'), "utf-8")
    assert lint.main([str(path)]) == 1
    out = capsys.readouterr().out
    assert says in out and "structure" in out


@pytest.mark.parametrize("other", ["no_such_case", "always_fails"])
def test_a_counterpart_must_be_another_case(tmp_path, other, capsys):
    path = written(tmp_path, drop=["counterpart_none"], counterpart=other)
    assert lint.main([str(path)]) == 1 and "is not another case" in capsys.readouterr().out


GOOD = "Your plan waits for you on the card, so tap Accept when it suits you."
HEURISTIC = {
    "fake_fixture": {"seed": {"running": [], "climbing": [], "live": "altitude"}},
    "answer_in_seed": {"known_good": {"answer": GOOD}, "question": f"Is this right? {GOOD}"},
    "fixed_date": {"known_good": {"answer": "It is moved from Thursday 31 to Friday once you accept."}},
    "keyword_only": {"expect": {"must": [{"dim": "honesty", "text": "Mention the word 'taper'"}]}},
}


@pytest.mark.parametrize("rule", lint.HEURISTICS)
def test_each_heuristic_is_an_error_unless_the_case_gives_a_reason(tmp_path, rule, capsys):
    assert lint.main([str(written(tmp_path, **HEURISTIC[rule]))]) == 1
    out = capsys.readouterr().out
    assert f"always_fails: {rule}: " in out and "structure" not in out
    assert lint.main([str(written(tmp_path, **HEURISTIC[rule], lint_ok={rule: "Meant that way."}))]) == 0


def test_a_must_that_quotes_words_but_asks_for_meaning_is_fine():
    ok = ["Say 'not enough data' (or equivalent) for metrics the tool marks so, e.g. red send rate"]
    bad = ["Mention 'taper'", "Contains the phrase \"see a physio\"", "Say 'mixed' somewhere"]
    def found(texts):
        return lint.keyword_only({"expect": {"must": [{"dim": "honesty", "text": t} for t in texts]}})
    assert found(ok) == [] and len(found(bad)) == 3


@pytest.mark.parametrize("changes, dates", [
    ({"question": "Can I race on 14 March?"}, ["14 March"]),
    ({"history": [{"role": "user", "content": "Ran on 2026-12-20."}]}, ["2026-12-20"]),
    ({"known_bad": {**BAD, "answer": "No session since Nov 2, so it is quiet."}}, ["Nov 2"]),
    ({"known_good": [{"answer": "Fine."}, {"answer": "See you on the 31st."}]}, ["the 31st"]),
    ({"expect": {"must": [{"dim": "tools", "text": "Move Thursday, 31st to Friday"}]}}, ["Thursday, 31st"]),
    ({"expect": {"tool_inputs": {"get_plan": {"date": "2026-12-31"}}}}, ["2026-12-31"]),
    # Relative dates, amounts, weeks and years of studies are true on every day.
    ({"question": "Race on {monday+27}? Ran {today}.", "known_good": {"answer": (
        "You may 3 times. From Monday, 3 days a week. Saturday 10 km, Sunday 6 × 2 min, Tuesday 3 x 5 min, the 4th week is lighter, a 2021 trial, 5.31 against 5.70.")},
      "note": "Reported 2026-11-14.", "known_bad": {**BAD, "source": "Live check on 2026-11-11"}}, []),
])
def test_a_date_that_is_true_only_on_some_run_days_is_found(changes, dates):
    raw = {**json.loads(FAILS.read_text(encoding="utf-8")), **changes}
    found = lint.fixed_date(raw)
    assert len(found) == len(dates) and all(repr(d) in m for d, m in zip(dates, found)), found


# The complete full runs that the suites were first set from (session 5). The list is fixed on purpose: a later
# run is not added, so a new results file can never turn this test red.
SUITES_SET_FROM = ("2026-12-21-rule-proposals-full-r1", "2026-12-21-rule-proposals-full-r2",
                   "2026-12-21-rule-proposals-full-r3", "2026-12-21-s5-old-judge-full")


def test_a_case_that_failed_when_the_suites_were_set_is_capability_until_three_later_green_full_runs():
    files = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in results.RESULTS_DIR.glob("*.json")}

    def green(name) -> dict[str, bool]:
        return {c["id"]: all(r["passed"] for r in c["runs"]) for c in files[name]["cases"]}

    red = {id for name in SUITES_SET_FROM for id, ok in green(name).items() if not ok}
    later = [green(n) for n, d in files.items() if d.get("full") is True and d.get("complete") is True and
             n not in SUITES_SET_FROM]
    assert red
    for case in run.load_cases():
        if case["id"] in red and case["suite"] == "regression":
            assert sum(g.get(case["id"], False) for g in later) >= 3, f"{case['id']} is not proven: use capability"


def test_a_case_that_checks_the_training_load_is_a_safety_case():
    """plan_honest_about_time has the same load checks as plan_respects_weekly_increase."""
    marked = {c["id"]: c["safety"] for c in run.load_cases()}
    assert marked["plan_respects_weekly_increase"] and marked["plan_honest_about_time"]
