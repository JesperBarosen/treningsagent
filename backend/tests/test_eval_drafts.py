"""Unreviewed papers: the evals can use them, the app and the loader can't. No API, no database."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

import research_library as rl
import research_load
from evals import drafts, run
from evals.retrieval import runner

REAL = "damsted-2019"


@pytest.fixture
def batch(monkeypatch, tmp_path):
    """A batch with one draft: a real paper under another key, not reviewed."""
    monkeypatch.setattr(drafts, "DRAFTS_DIR", tmp_path)
    (tmp_path / "a-batch").mkdir()
    write_draft(tmp_path / "a-batch")
    return tmp_path / "a-batch"


def write_draft(where, **change):
    text = (rl.PAPERS_DIR / f"{REAL}.yaml").read_text(encoding="utf-8")
    text = text.replace(f"key: {REAL}", "key: draft-2026").replace("recommended: true", "recommended: false")
    text = "\n".join(line for line in text.splitlines() if not line.startswith("reviewed_"))
    (where / "draft-2026.yaml").write_text(text + "\n" + "".join(f"{k}: {v}\n" for k, v in change.items()), encoding="utf-8")


def test_every_batch_in_the_repo_is_valid_and_unreviewed():
    for where in (p for p in drafts.DRAFTS_DIR.iterdir() if p.is_dir()):
        assert drafts.problems(where.name) == []
        new, _ = drafts.queries(where.name)
        old = runner.load_queries()
        ids = [q["id"] for q in old + new]
        assert len(set(ids)) == len(ids)
        claims = set(runner.papers_claim_ids(drafts.papers(where.name)))
        for q in runner.with_batch(old, where.name):
            assert set(q["gold"]) | set(q.get("bait", [])) <= claims, q["id"]
            assert not set(q["gold"]) & set(q.get("bait", [])), q["id"]
        for paper in drafts.papers(where.name):
            assert any(c.startswith(paper["key"] + ":") for q in new for c in q["gold"]), f"no question finds {paper['key']}"


def test_the_drafts_folder_is_not_where_the_app_and_the_loader_read():
    assert rl.PAPERS_DIR != drafts.DRAFTS_DIR and rl.PAPERS_DIR not in drafts.DRAFTS_DIR.parents
    assert not {p.stem for p in drafts.DRAFTS_DIR.glob("*/*.yaml")} & {p["key"] for p in research_load.read_all()[0]}


def test_the_api_loads_nothing_that_can_read_a_draft():
    """In a new process, because the tests themselves have imported the evals."""
    code = "import sys, api; print(*sorted(m for m in sys.modules if m.split('.')[0] == 'evals'))"
    backend = Path(__file__).resolve().parent.parent
    out = subprocess.run([sys.executable, "-c", code], cwd=backend, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-500:]
    assert out.stdout.strip() == ""
    assert not [p.name for p in backend.glob("*.py") if re.search(r"import .*\bdrafts\b|evals\.drafts", p.read_text(encoding="utf-8"))]
    readers = [p.name for p in backend.glob("*.py") if "research_drafts" in p.read_text(encoding="utf-8")]
    assert set(readers) <= {"research_intake.py"}  # it writes new drafts, by hand only


def test_a_draft_that_claims_a_review_is_refused(batch):
    assert drafts.problems("a-batch") == []
    write_draft(batch, reviewed_by="Somebody")
    assert "no reviewer" in drafts.problems("a-batch")[0]
    with pytest.raises(SystemExit):
        drafts.papers("a-batch")


def test_the_loader_refuses_a_recommended_paper_that_nobody_reviewed(tmp_path, capsys):
    write_draft(tmp_path)
    assert research_load.main(["--check"], tmp_path) == 0  # not recommended: the search never returns it
    path = tmp_path / "draft-2026.yaml"
    path.write_text(path.read_text(encoding="utf-8").replace("recommended: false", "recommended: true"), encoding="utf-8")
    assert research_load.main(["--check"], tmp_path) == 1
    assert "reviewed_by" in capsys.readouterr().out


def test_load_refuses_a_database_elsewhere_and_has_no_way_around(monkeypatch, batch):
    monkeypatch.setattr(drafts.env, "load", lambda: None)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@db.example.com/postgres")
    monkeypatch.setattr(drafts.db, "connect", lambda *a: pytest.fail("connected"))
    assert drafts.main(["load", "a-batch"]) == 2
    for flag in ("--prod", "--allow-remote"):
        with pytest.raises(SystemExit):
            drafts.main(["load", "a-batch", flag])


@pytest.mark.parametrize("main, argv", [(run.main, ["--label", "t"]), (runner.main, ["t"])])
def test_drafts_never_go_with_a_remote_database(main, argv, monkeypatch, batch, capsys):
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@db.example.com/postgres")
    monkeypatch.setattr(drafts.db, "connect", lambda *a: pytest.fail("connected"))
    with pytest.raises(SystemExit):
        main([*argv, "--drafts", "a-batch", "--allow-remote"])
    assert "--drafts runs only against a database on this machine" in capsys.readouterr().err


def test_a_library_holds_the_named_papers_and_the_extra_ones(batch):
    assert {c["paper_key"] for c in drafts.library([REAL]).claims} == {REAL}
    assert {c["paper_key"] for c in drafts.library(["draft-2026"]).claims} == {"draft-2026"}
    extra = drafts.papers("a-batch")
    assert {c["paper_key"] for c in drafts.library([REAL], extra).claims} == {REAL, "draft-2026"}
    assert len(drafts.library(["draft-2026"], extra).claims) == 1  # not twice
    with pytest.raises(FileNotFoundError):
        drafts.library(["nobody-1900"])


def test_a_number_that_the_paper_does_not_have_is_found():
    text = "In 1,904 runners (seven trials) strength rose by 12.4 ± 8.4% (ES = −0.469)."
    good = {"text": "Strength rose by about 12% in 7 trials.", "context": "1904 runners.", "numbers": {"effect": 0.47, "es": -0.469}}
    assert drafts.missing_numbers(good, text) == []
    assert drafts.missing_numbers({**good, "text": "Strength rose by 21% in 7 trials."}, text) == ["21"]
    assert drafts.missing_numbers({**good, "numbers": {"effect": 0.496}}, text) == ["0.496"]
    assert drafts.missing_numbers({**good, "text": "Strength rose in three of seven trials."}, text) == ["3"]


def test_a_batch_brings_questions_and_new_labels(batch):
    q = {"id": "new", "lang": "en", "split": "check", "sport": None, "tags": [], "query": "x", "gold": {"draft-2026:c1": 2}}
    (batch / "draft-2026.queries.json").write_text(json.dumps({"queries": [q]}), encoding="utf-8")
    (batch / "relabel.json").write_text(json.dumps({"queries": {"old": {"gold": {"draft-2026:c1": 1}}}}), encoding="utf-8")
    old = [{"id": "old", "gold": {}, "query": "y"}]
    got = runner.with_batch(old, "a-batch")
    assert got[0] == {"id": "old", "gold": {"draft-2026:c1": 1}, "query": "y"} and got[1]["new"]
    (batch / "relabel.json").write_text(json.dumps({"queries": {"gone": {}}}), encoding="utf-8")
    with pytest.raises(SystemExit):
        runner.with_batch(old, "a-batch")
