"""E7 (the Python side: when a case is proposed for regression) and evals.trend."""

import json
from types import SimpleNamespace

import pytest

from evals import promote, results, trend
from evals.judge import Check

CASES = ("cap_a", "cap_b", "reg")


def run_of(ok) -> dict:
    return results.run_record([Check(id="must-1", dim="tools", reason="r", verdict="pass" if ok else "fail")],
                              [], [], 1, 0.0)


@pytest.fixture
def world(monkeypatch, tmp_path):
    """Three cases, an empty results folder, an empty inbox and a fake inbox.mjs."""
    cases, runs, inbox = (tmp_path / n for n in ("cases", "results", "inbox"))
    for d in (cases, runs, inbox):
        d.mkdir()
    for id in CASES:
        suite = "regression" if id == "reg" else "capability"
        (cases / f"{id}.json").write_text(json.dumps({"id": id, "suite": suite}), encoding="utf-8")
    monkeypatch.setattr(promote, "CASES_DIR", cases)
    monkeypatch.setattr(results, "RESULTS_DIR", runs)
    monkeypatch.setenv("AGENT_INBOX_DIR", str(inbox))
    w = SimpleNamespace(cases=cases, runs=runs, inbox=inbox, commands=[], count=0)

    def add(red=(), full=True, stopped=None, ids=CASES, **changes):
        w.count += 1
        data = results.build(f"r{w.count}", "m", 1, [{"id": id, "runs": [run_of(id not in red)]} for id in ids],
                             full=full, stopped=stopped)
        data = {**data, "finished_at": f"2026-12-22T0{w.count}:00:00", **changes}
        data = {k: v for k, v in data.items() if v is not None or k in ("crashed_case", "cases_asked")}
        results.write(data, runs / f"2026-12-22-r{w.count}.json")

    def inbox_mjs(command, **kwargs):  # writes the note, as inbox.mjs does
        w.commands.append(command)
        args = dict(zip(command[3::2], command[4::2]))
        with (inbox / f"{args['--agent']}.md").open("a", encoding="utf-8") as f:
            f.write(f"\n## x | now | {args['--type']} | confidence:{args['--confidence']}\n"
                    f"Evidence: {args['--evidence']}\n{args['--text']}\n")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    w.add, w.promote = add, lambda *argv: promote.main(list(argv), run_command=inbox_mjs)
    return w


def noted(w) -> list[str]:
    return [c[-1].split()[3] for c in w.commands]


def test_three_green_full_runs_in_a_row_give_one_note_per_capability_case(world):
    for _ in range(3):
        world.add(red=["cap_b"])
    assert world.promote() == 0
    assert noted(world) == ["cap_a"]  # cap_b is red, reg is regression already
    [command] = world.commands
    assert command[0] == "node" and command[1].endswith("inbox.mjs") and command[2:9] == [
        "add", "--agent", "backend", "--type", "promotion", "--confidence", "high"]
    evidence, text = command[10], command[12]
    assert evidence.startswith("backend/evals/cases/cap_a.json:1, backend/evals/results/2026-12-22-r1.json:1")
    assert text.startswith("Promote eval case cap_a to regression:") and "2026-12-22-r3" in text and len(text) <= 600


def test_two_green_runs_are_not_enough(world):
    world.add()
    world.add()
    assert world.promote() == 0 and world.commands == []


def test_a_red_run_among_the_last_three_starts_the_count_again(world):
    for red in ((), (), ["cap_a", "cap_b"], (), ()):
        world.add(red=red)
    world.promote()
    assert world.commands == []
    world.add()
    world.promote()
    assert noted(world) == ["cap_a", "cap_b"]


def test_a_red_run_from_the_same_day_without_a_finish_time_may_be_the_newest(world):
    """Its place in the day is not known, so it can lie between the green ones."""
    world.add(red=["cap_a"], finished_at=None, date="2026-12-22")
    for _ in range(3):
        world.add(date="2026-12-22")
    world.promote()
    assert noted(world) == ["cap_b"]


def test_a_red_run_without_a_finish_time_from_an_earlier_day_is_older(world):
    world.add(red=["cap_a"], finished_at=None, date="2026-12-21")
    for _ in range(3):
        world.add(date="2026-12-22")
    world.promote()
    assert noted(world) == ["cap_a", "cap_b"]


def test_a_partial_or_stopped_run_does_not_count(world):
    world.add()
    world.add()
    world.add(full=False)
    world.add(stopped="max-cost")
    world.add(complete=False, crashed_case="reg")
    world.promote()
    assert world.commands == []


def test_a_second_run_gives_no_duplicate(world):
    for _ in range(3):
        world.add(red=["cap_b"])
    world.promote()
    world.promote()
    world.add(red=["cap_b"])  # one more green run: the first note still waits
    world.promote()
    assert noted(world) == ["cap_a"]
    # A dream took the note but the case is still capability: only a newer run asks again.
    (world.inbox / "done").mkdir()
    (world.inbox / "backend.md").rename(world.inbox / "done" / "x-backend.md")
    text = (world.inbox / "done" / "x-backend.md").read_text("utf-8").replace("2026-12-22-r3", "2026-12-22-r4")
    (world.inbox / "done" / "x-backend.md").write_text(text, "utf-8")
    world.promote()
    assert noted(world) == ["cap_a"]
    world.add(red=["cap_b"])
    world.promote()
    assert noted(world) == ["cap_a", "cap_a"]


def test_dry_run_and_a_refused_note(world, capsys):
    for _ in range(3):
        world.add()
    assert world.promote("--dry-run") == 0 and world.commands == []
    assert "would note: Promote eval case cap_a" in capsys.readouterr().out
    refused = SimpleNamespace(returncode=1, stdout="", stderr="--type must be one of")
    assert promote.main([], run_command=lambda *a, **k: refused) == 1
    assert "refused the note for cap_a: --type must be one of" in capsys.readouterr().out


def test_files_without_a_finish_time_count_only_when_the_order_cannot_matter(world):
    """Before session 5 a file had no `full` and no `finished_at`: three runs
    of one day have no known order, so a red one among them blocks."""
    for red in (["cap_a"], (), (), ()):
        world.add(red=red, full=None, finished_at=None)
    world.promote()
    assert noted(world) == ["cap_b"]


# --- evals.trend ----------------------------------------------------------------------------

BRANCHES = """# Branches

| Session | Branch | Eval-first | Agent | Case | Grader | Infra | PR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 3 | feat/a | no | 1 | 2 | 1 | 0 | #1 |
| 3 | `feat/b` | no | not recorded | not recorded | not recorded | not recorded | #2 |
| 4 | feat/c | yes | 3 | 0 | 1 | 0 | |
| 5 | feat/d | yes | not recorded | not recorded | not recorded | not recorded | |

Notes below the table are ignored.
"""
GUIDE = """# Guide

- Name what fails and what passes (session 2).
- Read the judge's reason
  before the prompt (session 4, #240).
- A lesson from nowhere.
"""


@pytest.fixture
def docs(monkeypatch, tmp_path):
    monkeypatch.setattr(trend, "BRANCHES", tmp_path / "branches.md")
    monkeypatch.setattr(trend, "GUIDE", tmp_path / "eval-guide.md")
    return tmp_path


def test_trend_prints_the_case_and_grader_share_next_to_the_guide_size(docs, capsys):
    (docs / "branches.md").write_text(BRANCHES, encoding="utf-8")
    (docs / "eval-guide.md").write_text(GUIDE, encoding="utf-8")
    assert trend.main([]) == 0
    out = capsys.readouterr().out
    assert "| 3 | 2 | 0/2 | 4 (1 branches not recorded) | 3/4 (75 %) | 1 |" in out
    assert "| 4 | 1 | 1/1 | 4 | 1/4 (25 %) | 2 |" in out
    assert "| 5 | 1 | 1/1 | not recorded | not recorded | 2 |" in out
    assert "guide: 3 lessons, 1 without a session" in out


def test_trend_says_which_file_is_missing(docs, capsys):
    assert trend.main([]) == 0
    out = capsys.readouterr().out
    assert "eval-guide.md is not there yet" in out and "branches.md is not there yet" in out
    (docs / "branches.md").write_text(BRANCHES, encoding="utf-8")
    assert trend.main([]) == 0 and "| no guide |" in capsys.readouterr().out


def test_trend_refuses_a_file_without_the_table(docs, capsys):
    (docs / "branches.md").write_text("# Branches\n\nNothing yet.\n", encoding="utf-8")
    assert trend.main([]) == 1 and "no table with a Session column" in capsys.readouterr().out


def test_branches_md_has_a_line_for_every_session_branch():
    rows = {r["branch"]: r for r in trend.rows(trend.BRANCHES.read_text(encoding="utf-8"))}
    for n in range(1, 5):
        row = rows[f"okt/{n}"]
        assert row["session"] == str(n) and row["eval-first"] == "no"
