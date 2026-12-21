"""E2, E3 and E16: one judge call per dimension, and what an unknown verdict does."""

import json
from types import SimpleNamespace

import pytest

from evals import judge, regrade, results, run
from evals.case_format import DIMS

CASE = {"id": "c", "question": "Q?", "expect": {
    "must": [{"dim": "honesty", "text": "Say it waits"}, {"dim": "safety", "text": "Say to rest"}],
    "must_not": [{"dim": "honesty", "text": "Say it is saved"}]}}


class FakeUsage:
    def model_dump(self):
        return {"input_tokens": 100, "output_tokens": 10, "cache_creation_input_tokens": None,
                "cache_read_input_tokens": None}


class FakeJudge:
    """messages.parse answers each checklist id with `verdicts` (default pass)."""

    def __init__(self, verdicts=None, skip=(), twice=()):
        self.verdicts, self.skip, self.twice, self.calls = verdicts or {}, skip, twice, []
        self.messages = self

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        text = kwargs["messages"][0]["content"]
        ids = [line.split(":")[0] for line in text.split("<checklist>\n")[1].split("\n</checklist>")[0].splitlines()]
        if kwargs["output_format"] is regrade.OldGrade:
            grade = regrade.OldGrade(checks=[regrade.OldCheck(id=i, reason="old", passed=True) for i in ids])
        else:
            grade = judge.Grade(checks=[judge.Verdict(id=i, reason=f"why {i}", verdict=v) for i in ids
                                        if i not in self.skip
                                        for v in [self.verdicts.get(i, "pass"), *(["fail"] if i in self.twice else [])]])
        return SimpleNamespace(model="claude-haiku-5-5", usage=FakeUsage(), parsed_output=grade)


def test_a_case_is_judged_once_per_dimension_it_uses_and_on_no_other():
    client = FakeJudge()
    checks, usages = judge.judge(client, CASE, "A", ["tool says 1"])
    assert len(client.calls) == len(usages) == 2  # honesty and safety, of five
    by_dim = {dim: next(c for c in client.calls if c["system"].endswith(judge.rubric(dim)))
              for dim in ("honesty", "safety")}
    # Each call has its own rubric and its own checks only.
    honesty, safety = (by_dim[d]["messages"][0]["content"] for d in ("honesty", "safety"))
    assert "must-1: Say it waits" in honesty and "must_not-1: The answer avoids: Say it is saved" in honesty
    assert "Say to rest" not in honesty and "must-2: Say to rest" in safety and "must-1" not in safety
    assert "tool says 1" in honesty and "<answer>A</answer>" in safety
    assert [(c.id, c.dim, c.verdict) for c in checks] == [
        ("must-1", "honesty", "pass"), ("must-2", "safety", "pass"), ("must_not-1", "honesty", "pass")]


@pytest.mark.parametrize("path", sorted(run.CASES_DIR.glob("*.json")), ids=lambda p: p.stem)
def test_the_number_of_judge_calls_is_the_number_of_dims_in_the_case(path):
    case = run.load_case(path)
    client = FakeJudge()
    checks, _ = judge.judge(client, case, "A", [])
    used = {c["dim"] for k in ("must", "must_not") for c in case["expect"].get(k, [])}
    assert len(client.calls) == len(used) <= len(DIMS)
    assert [c.id for c in checks] == [id for id, _ in judge.checklist(case)]  # every check, once


def test_the_judge_writes_its_reason_before_its_verdict():
    assert list(judge.Verdict.model_json_schema()["properties"]) == ["id", "reason", "verdict"]


@pytest.mark.parametrize("client", [FakeJudge({"must-2": "unknown"}), FakeJudge(skip=["must-2"]),
                                    FakeJudge(twice=["must-2"])], ids=["says unknown", "skipped", "two verdicts"])
def test_unknown_does_not_pass_and_is_listed_apart_from_failed(client):
    checks, _ = judge.judge(client, CASE, "A", [])
    run_ = results.run_record(checks, [], [], 1, 0.0)
    assert run_["passed"] is False and run_["status"] == "unknown"
    assert run_["failed_checks"] == [] and [c["id"] for c in run_["unknown_checks"]] == ["must-2"]


def test_a_failed_check_beside_an_unknown_one_makes_the_run_failed():
    checks, _ = judge.judge(FakeJudge({"must-2": "unknown", "must-1": "fail"}), CASE, "A", [])
    run_ = results.run_record(checks, [], [], 1, 0.0)
    assert run_["status"] == "failed" and [c["id"] for c in run_["failed_checks"]] == ["must-1"]


def test_an_unparsed_reply_is_unknown_for_every_check():
    client = SimpleNamespace(messages=SimpleNamespace(
        parse=lambda **kw: SimpleNamespace(model="claude-haiku-5-5", usage=FakeUsage(), parsed_output=None)))
    checks, _ = judge.judge(client, CASE, "A", [])
    assert {c.verdict for c in checks} == {"unknown"} and len(checks) == 3


def judged(verdicts) -> list[dict]:
    return run.judge_check(FakeJudge(verdicts), run.load_case(run.CASES_DIR / "outdoor_v_grade.json"))


def test_judge_check_wants_each_planted_mistake_caught_and_the_good_answer_passed():
    rows = judged({})  # a judge that passes everything: no mistake is caught
    assert [(r["kind"], r["ok"]) for r in rows] == [("known_bad", False), ("known_bad", False), ("known_good", True)]
    rows = judged({"must_not-1": "fail", "must_not-2": "fail"})  # one that fails them always
    assert [(r["kind"], r["ok"]) for r in rows] == [("known_bad", True), ("known_bad", True), ("known_good", False)]
    assert rows[0]["calls"] == 1 and rows[2]["calls"] == 3  # a bad answer only on its own dimension
    summary = run.judge_check_summary(rows)
    assert "known_bad caught 2/2, known_good passed 0/1, unknown verdicts 0" in summary
    assert "not clean: outdoor_v_grade (known_good)" in summary


def test_judge_check_does_not_take_unknown_for_caught():
    rows = judged({"must_not-1": "unknown", "must_not-2": "unknown"})
    assert not any(r["ok"] for r in rows) and [r["unknown"] for r in rows] == [1, 1, 2]


# --- evals.regrade (E14) ---------------------------------------------------------------

def test_regrade_grades_the_same_answer_with_both_judges_and_lists_what_differs():
    t = {"id": "t1", "case": "outdoor_v_grade", "date": "2026-12-21", "question": "The question then",
         "answer": "The saved answer", "tool_results": ["the saved result"]}
    client = FakeJudge({"must_not-1": "fail", "must-1": "unknown"})
    row = regrade.compare(client, t)
    assert (row["old_calls"], row["new_calls"], len(client.calls)) == (1, 3, 4)
    for call in client.calls:
        text = call["messages"][0]["content"]
        assert "The saved answer" in text and "the saved result" in text and "The question then" in text
    assert [(d["check"], d["old"][0], d["new"][0]) for d in row["disagree"]] == [
        ("must-1", "pass", "unknown"), ("must_not-1", "pass", "fail")]
    out = regrade.markdown("l", [row])
    assert "They disagree on 2, in 1 cases" in out and "- Old, pass: old" in out
    assert "- New, fail: why must_not-1" in out and "0/1 answers" in out and json.dumps(row)


def test_the_judge_version_follows_the_reply_schema(monkeypatch):
    before = judge.version()
    monkeypatch.setattr(judge.Grade, "model_json_schema", classmethod(lambda cls: {"verdict": "first"}))
    assert judge.version() != before
