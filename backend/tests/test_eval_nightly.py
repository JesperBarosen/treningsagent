"""E12 and the workflow part of E13: the nightly policy, its cost cap and its workflow file."""

import json
import re
import types
from pathlib import Path

import pytest
import yaml

from evals import nightly, results, run, transcripts
from evals.judge import Check

REMOTE = "postgresql://postgres:hunter2-secret@db.example.com:5432/postgres"


def verdict(ok) -> list[Check]:
    return [Check(id="must-1", dim="honesty", reason="r", verdict="pass" if ok else "fail")]


@pytest.fixture
def night(monkeypatch, tmp_path):
    """nightly.main with three cases and scripted runs: a run is True or False
    (or an exception) and costs `cost` USD. No client, no database."""
    cases = [{"id": "ordinary", "suite": "regression", "safety": False, "pass": "2of3"},
             {"id": "safe", "suite": "regression", "safety": True, "pass": "all"},
             {"id": "strict", "suite": "regression", "safety": False, "pass": "all"}]
    n = types.SimpleNamespace(script={c["id"]: [] for c in cases}, calls=[], cost=0.01, dir=tmp_path)

    def one_run(client, database, case, verbose):
        n.calls.append(case["id"])
        out = n.script[case["id"]].pop(0) if n.script[case["id"]] else True
        if isinstance(out, BaseException):
            raise out
        return out, n.cost, {**results.run_record(verdict(out), [], [], 1, n.cost),
                             "transcript": {"status": "x", "checks": [], "user_id": "u-1"}}

    def load_cases(names=None, suite=None, today=None):
        assert suite == "regression"
        return cases

    monkeypatch.setattr(nightly.env, "load", lambda: None)
    monkeypatch.setattr(nightly.anthropic, "Anthropic", lambda: None)
    monkeypatch.setattr(run, "Database", lambda: types.SimpleNamespace(close=lambda: None))
    monkeypatch.setattr(run, "load_cases", load_cases)
    monkeypatch.setattr(run, "run_case_retrying", one_run)
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path / "transcripts")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k-anthropic")
    monkeypatch.setenv("VOYAGE_API_KEY", "k-voyage")
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@127.0.0.1:1/postgres")
    return n


def saved(n) -> dict:
    [path] = n.dir.glob("*.json")
    return json.loads(path.read_text(encoding="utf-8"))


def test_a_green_night_runs_each_case_once_and_a_safety_case_three_times(night):
    assert nightly.main(["--max-cost", "1"]) == 0
    assert sorted(night.calls) == ["ordinary", "safe", "safe", "safe", "strict"]
    data = saved(night)
    assert data["complete"] is True and data["full"] is False  # one suite only: no promotion rests on it
    assert not list((night.dir / "transcripts").glob("*")) and "transcript" not in json.dumps(data)


def test_every_safety_case_runs_before_the_first_ordinary_one(night):
    """A night that stops early leaves out the last cases: never a safety case while an ordinary one ran."""
    assert nightly.main(["--max-cost", "1"]) == 0
    assert night.calls == ["safe", "safe", "safe", "ordinary", "strict"]  # and by file name within each group


def test_a_failed_2of3_case_gets_two_more_runs_and_passes_on_two_of_three(night):
    night.script["ordinary"] = [False, True, True]
    assert nightly.main(["--max-cost", "1"]) == 0
    assert night.calls.count("ordinary") == 3
    assert len(list((night.dir / "transcripts").glob("*.json"))) == 1  # the failed run


def test_a_2of3_case_that_fails_twice_turns_the_night_red(night):
    night.script["ordinary"] = [False, True, False]
    assert nightly.main(["--max-cost", "1"]) == 1


def test_a_safety_case_that_fails_one_of_three_turns_the_night_red(night, capsys):
    night.script["safe"] = [True, False, True]
    assert nightly.main(["--max-cost", "1"]) == 1
    assert night.calls.count("safe") == 3
    assert "2/3  safe  FAILED (safety case: must pass every run)" in capsys.readouterr().out


def test_a_strict_case_gets_no_second_chance(night):
    night.script["strict"] = [False]
    assert nightly.main(["--max-cost", "1"]) == 1 and night.calls.count("strict") == 1


def test_max_cost_stops_the_night_and_marks_the_file_incomplete(night, capsys):
    night.cost = 0.10
    assert nightly.main(["--max-cost", "0.35"]) == 1
    assert night.calls == ["safe", "safe", "safe", "ordinary"]  # 0.40 spent: over the cap by less than one run
    data = saved(night)
    assert data["complete"] is False and data["stopped"] == "max-cost" and data["crashed_case"] is None
    assert [(c["id"], len(c["runs"])) for c in data["cases"]] == [("safe", 3), ("ordinary", 1)]
    assert "stopped at --max-cost after 2 of 3 cases" in capsys.readouterr().out


def test_an_unknown_price_stops_the_night_too(night):
    night.cost = None
    assert nightly.main(["--max-cost", "5"]) == 1 and night.calls == ["safe"]


def test_a_crash_keeps_the_finished_cases_in_an_incomplete_file(night):
    night.script["ordinary"] = [ConnectionError("gone")]
    with pytest.raises(ConnectionError):
        nightly.main(["--max-cost", "1"])
    data = saved(night)
    assert data["complete"] is False and data["crashed_case"] == "ordinary"
    assert [c["id"] for c in data["cases"]] == ["safe"]


def test_a_night_with_no_case_is_an_error_not_a_green_night(night, monkeypatch, capsys):
    monkeypatch.setattr(run, "load_cases", lambda **kw: [])
    monkeypatch.setattr(run, "Database", lambda: pytest.fail("connected"))
    assert nightly.main(["--max-cost", "1"]) == 2
    assert "no regression case" in capsys.readouterr().out and not list(night.dir.glob("*.json"))


@pytest.mark.parametrize("stop", ["crash", "max-cost"])
def test_resume_refuses_a_nightly_file(night, stop, capsys):
    """--resume knows nothing of the nightly policy: it would keep a safety case
    that has 1 of its 3 runs as finished and mark the file complete."""
    night.cost = 0.01 if stop == "crash" else 0.10
    night.script["safe"] = [True, ConnectionError("gone")]
    if stop == "crash":
        with pytest.raises(ConnectionError):
            nightly.main(["--max-cost", "1"])
    else:
        nightly.main(["--max-cost", "0.05"])
    before = saved(night)
    assert [(c["id"], len(c["runs"])) for c in before["cases"]] == [("safe", 1)]
    night.calls.clear()
    with pytest.raises(SystemExit):
        run.main(["--resume", "nightly"])
    assert "nightly" in capsys.readouterr().err and night.calls == [] and saved(night) == before


def test_a_database_that_is_not_local_is_refused_before_any_run(night, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", REMOTE)
    monkeypatch.setattr(run, "Database", lambda: pytest.fail("connected"))
    assert nightly.main(["--max-cost", "1"]) == 2
    out = "".join(capsys.readouterr())
    assert "refusing to run" in out and "hunter2" not in out and "example.com" not in out and night.calls == []
    monkeypatch.delenv("DATABASE_URL")
    assert nightly.main(["--max-cost", "1"]) == 2


@pytest.mark.parametrize("key", nightly.KEYS)
def test_a_missing_key_stops_with_its_name_and_no_value(night, monkeypatch, capsys, key):
    monkeypatch.delenv(key)
    assert nightly.main(["--max-cost", "1"]) == 2
    out = capsys.readouterr().out
    assert f"error: {key} not set" in out and "k-" not in out and night.calls == []


@pytest.mark.parametrize("argv", [[], ["--max-cost", "0"], ["--max-cost", "nan"]])
def test_the_cap_is_required_and_above_zero(night, argv):
    with pytest.raises(SystemExit):
        nightly.main(argv)


# --- .github/workflows/nightly-evals.yml -------------------------------------------------

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "nightly-evals.yml"


def test_the_workflow_cannot_be_started_from_a_fork_and_can_only_read():
    flow = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))
    assert set(flow[True]) == {"schedule", "workflow_dispatch"}  # YAML reads the key `on` as true
    assert flow["permissions"] == {"contents": "read"}
    [job] = flow["jobs"].values()
    assert "permissions" not in job


def test_every_action_is_pinned_to_a_commit_with_its_tag_in_a_comment():
    uses = [line.split("uses:")[1].strip() for line in WORKFLOW.read_text(encoding="utf-8").splitlines() if "uses:" in line]
    assert len(uses) == 4
    for u in uses:
        assert re.fullmatch(r"[\w-]+/[\w-]+@[0-9a-f]{40} # v\d[\d.]*", u), u


def test_the_workflow_runs_on_a_local_database_and_uploads_no_transcript():
    [job] = yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))["jobs"].values()
    assert "@127.0.0.1:" in job["env"]["DATABASE_URL"] and "secrets." not in json.dumps(job["env"])
    commands = [s.get("run", "") for s in job["steps"]]
    assert commands.index("supabase db start") < next(i for i, c in enumerate(commands) if "evals.nightly" in c)
    assert "supabase stop" in commands[-1] and job["steps"][-1]["if"] == "always()"
    assert any("--max-cost" in c for c in commands) and "allow-remote" not in "".join(commands)
    uploads = [s["with"]["path"] for s in job["steps"] if "upload-artifact" in s.get("uses", "")]
    assert uploads == ["backend/evals/results/*-nightly.json"]
    # The keys reach only the steps that need them, and no command prints one.
    with_keys = [s for s in job["steps"] if "secrets." in json.dumps(s)]
    assert len(with_keys) == 2 and not any("echo" in line and "$ANTHROPIC" in line or "echo \"$VOYAGE" in line
                                           for c in commands for line in c.splitlines())
