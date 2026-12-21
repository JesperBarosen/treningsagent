"""E4: the report. E5: triage."""

import json

import pytest

from evals import report, results, transcripts, triage
from evals.judge import Check


def runs(*verdict_lists) -> list[dict]:
    """One run per list; a verdict is "dim:verdict"."""
    return [results.run_record([Check(id=f"must-{i}", dim=v.split(":")[0], reason="r", verdict=v.split(":")[1])
                                for i, v in enumerate(vs, 1)], [], [], 1, 0.0) for vs in verdict_lists]


def case(id, suite, *verdict_lists, rule="2of3"):
    return {"id": id, "suite": suite, "pass": rule, "runs": runs(*verdict_lists)}


CASES = [
    case("cap_ok", "capability", ["honesty:pass", "grounding:pass"]),
    case("cap_fails", "capability", ["honesty:pass", "grounding:fail", "grounding:pass", "tools:pass"]),
    case("reg_ok", "regression", ["honesty:pass"]),
    case("reg_unknown", "regression", ["honesty:unknown", "safety:pass"]),
    case("reg_two_of_three", "regression", ["tools:pass"], ["tools:fail"], ["tools:pass"]),
]


def test_the_report_shows_the_suites_apart_with_partial_credit_and_a_dim_table():
    out = report.text(results.build("l", "m", 1, CASES))
    capability, regression = out.split("regression: ")
    assert "capability: 1/2 cases passed, checks 5/6 (83 %)" in capability
    assert "failed: cap_fails" in capability and "reg_" not in capability
    assert regression.startswith("2/3 cases passed, checks 4/6 (67 %)")
    assert "  failed: none\n  unknown: reg_unknown" in regression
    assert "| grounding | 3 | 2/3 (67 %) | 1 | 0 |" in out
    assert "| honesty | 4 | 3/4 (75 %) | 0 | 1 |" in out
    assert "| tools | 4 | 3/4 (75 %) | 1 | 0 |" in out and "coaching" not in out


def test_one_failed_check_still_fails_the_run_and_the_case():
    [run_] = CASES[1]["runs"]
    assert run_["passed"] is False and results.case_failed(CASES[1])
    assert results.build("l", "m", 1, CASES)["totals"]["passed"] == 4  # runs, not checks


def test_the_pass_rule_decides_how_many_runs_a_case_needs():
    two_of_three = [["tools:pass"], ["tools:fail"], ["tools:pass"]]
    assert not results.case_failed(case("c", "regression", *two_of_three))
    assert results.case_failed(case("c", "regression", *two_of_three, rule="all"))
    assert results.case_failed(case("c", "regression", ["tools:fail"], ["tools:fail"], ["tools:pass"]))


def test_a_stopped_run_says_so():
    data = results.build("l", "m", 1, CASES, stopped="max-cost")
    assert data["complete"] is False and "INCOMPLETE: max-cost" in report.text(data)


def test_an_unknown_run_in_a_case_that_still_passes_is_listed():
    two = case("reg_mostly", "regression", ["tools:pass"], ["tools:unknown"], ["tools:pass"])
    out = report.text(results.build("l", "m", 3, [*CASES, two]))
    assert "  unknown: reg_unknown\n  unknown runs in cases that passed: reg_mostly 1/3" in out
    assert "unknown runs in cases" not in report.text(results.build("l", "m", 1, CASES))


def test_a_file_from_before_the_suites_still_reports():
    old = {"cases": [{"id": "x", "runs": [{"passed": False, "failed_checks": [{"id": "must-1", "reason": "r"}]}]}]}
    assert "no suite (an older results file): 0/1" in report.text(old)


# --- triage ----------------------------------------------------------------------------

@pytest.fixture
def saved(monkeypatch, tmp_path):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path / "transcripts")
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path / "results")
    for id, status in (("t-failed", "failed"), ("t-unknown", "unknown"), ("t-passed", "passed")):
        verdict = {"failed": "fail", "unknown": "unknown", "passed": "pass"}[status]
        transcripts.write({"id": id, "label": "l", "case": "c", "status": status,
                           "checks": [{"id": "must-1", "dim": "tools", "reason": "r", "verdict": verdict}]})
    return tmp_path


def labels(folder, entries):
    path = folder / "triage.json"
    path.write_text(json.dumps(entries), encoding="utf-8")
    return str(path)


def test_check_is_red_until_every_run_that_did_not_pass_has_a_label(saved, capsys):
    assert triage.main(["--check"]) == 1
    out = capsys.readouterr().out
    assert "t-failed" in out and "t-unknown" in out and "t-passed" not in out and "2 without a label" in out
    one = {"id": "t-failed", "label": "agent", "why": "It said saved."}
    assert triage.main(["import", labels(saved, [one])]) == 0
    assert triage.main(["--check"]) == 1  # the unknown run is still open
    assert triage.main(["import", labels(saved, [{"id": "t-unknown", "label": "grader", "why": "It could decide."}])]) == 0
    assert triage.main(["--check"]) == 0
    capsys.readouterr()
    assert triage.main(["list"]) == 0
    assert "agent: It said saved." in capsys.readouterr().out


def results_file(label, *statuses, missing=(), **changes):
    """A results file with one run per status, each that did not pass naming its transcript."""
    made = {"passed": "tools:pass", "failed": "tools:fail", "unknown": "tools:unknown"}
    cases = [case(f"c{i}", "regression", [made[s]]) for i, s in enumerate(statuses)]
    for c, status in zip(cases, statuses):
        if status != "passed" and status not in missing:
            c["runs"][0]["transcript_id"] = f"t-{status}"
    data = {**results.build(label, "m", 1, cases), **changes}
    results.write({k: v for k, v in data.items() if v is not None}, results.path_for(label))


def label_all(folder):
    assert triage.main(["import", labels(folder, [{"id": i, "label": "agent", "why": "w"}
                                                  for i in ("t-failed", "t-unknown")])]) == 0


def test_check_refuses_a_label_that_no_results_file_has(saved, capsys):
    label_all(saved)
    results_file("l", "failed", "unknown")
    assert triage.main(["--check", "--label", "l"]) == 0
    assert triage.main(["--check", "--label", "typo"]) == 1
    assert "no results file for label 'typo'" in capsys.readouterr().out


@pytest.mark.parametrize("argv", [["--check"], ["--check", "--label", "l"]])
@pytest.mark.parametrize("folder", ["empty", "missing"])
def test_check_is_red_when_the_transcripts_of_failed_runs_are_gone(saved, capsys, argv, folder):
    results_file("l", "failed", "passed")
    for p in transcripts.TRANSCRIPTS_DIR.glob("*"):
        p.unlink()
    if folder == "missing":
        transcripts.TRANSCRIPTS_DIR.rmdir()
    assert triage.main(argv) == 1
    assert "c0" in capsys.readouterr().out


@pytest.mark.parametrize("status", ["failed", "unknown"])
def test_check_is_red_for_one_run_without_its_transcript(saved, capsys, status):
    label_all(saved)
    results_file("l", "failed", "unknown")
    assert triage.main(["--check", "--label", "l"]) == 0
    transcripts.path_for(f"t-{status}").unlink()
    assert triage.main(["--check", "--label", "l"]) == 1 and triage.main(["--check"]) == 1
    assert "transcript is missing" in capsys.readouterr().out


def test_check_is_red_when_a_failed_run_names_no_transcript(saved):
    label_all(saved)
    results_file("l", "failed", "unknown", missing=("unknown",))
    assert triage.main(["--check", "--label", "l"]) == 1 and triage.main(["--check"]) == 1


def test_a_run_with_no_fails_passes_the_check_also_without_a_transcript_folder(monkeypatch, tmp_path):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path / "none")
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    results_file("green", "passed", "passed")
    assert triage.main(["--check", "--label", "green"]) == 0 and triage.main(["--check"]) == 0


def test_files_from_before_transcripts_count_only_when_they_are_named(saved):
    """Sessions 1 to 4 wrote no transcripts: --check alone must not stay red for them."""
    label_all(saved)
    results_file("old", "failed", missing=("failed",), finished_at=None)
    assert triage.main(["--check"]) == 0
    assert triage.main(["--check", "--label", "old"]) == 1


@pytest.mark.parametrize("entry, says", [
    ({"id": "nope", "label": "agent", "why": "w"}, "no transcript"),
    ({"id": "t-failed", "label": "judge", "why": "w"}, "label must be one of"),
    ({"id": "t-failed", "label": "agent"}, "why must be one line"),
    ({"id": "t-failed", "label": "agent", "why": "a\nb"}, "why must be one line"),
    ("t-failed", "not an object"),
])
def test_one_bad_entry_refuses_the_whole_file(saved, capsys, entry, says):
    good = {"id": "t-unknown", "label": "case", "why": "The seed is off."}
    assert triage.main(["import", labels(saved, [good, entry])]) == 2
    assert says in capsys.readouterr().out
    assert all(t["triage"] is None for t in transcripts.load_all())


def test_import_refuses_the_same_transcript_twice(saved, capsys):
    e = {"id": "t-failed", "label": "case", "why": "w"}
    assert triage.main(["import", labels(saved, [e, {**e, "label": "agent"}])]) == 2
    assert "twice" in capsys.readouterr().out


def test_check_is_red_for_a_named_run_that_stopped_early(monkeypatch, tmp_path, capsys):
    """Every fail so far has a label, but the cases after the stop may fail too."""
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    data = {"label": "l", "complete": False, "crashed_case": "x", "finished_at": "2026-12-22T00:00:00",
            "cases": [{"id": "a", "runs": [{"passed": True}]}]}
    (tmp_path / "2026-12-22-l.json").write_text(json.dumps(data), encoding="utf-8")
    assert triage.main(["--check", "--label", "l"]) == 1
    assert "incomplete (stopped in x)" in capsys.readouterr().out
