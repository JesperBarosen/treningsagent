"""research_context: drafting claim contexts into the YAML files (Claude stubbed)."""

from types import SimpleNamespace

import research_context
import research_library as rl

SOURCE = """\
key: demo-2020   # a comment that must stay
claims:
  - id: c1
    text: "First finding."
    where: "Results"   # another comment
    categories: [taper]
  - id: c2
    text: "Second finding."
    context: "From a cohort already written."
    where: "Abstract"
"""


class FakeClient:
    def __init__(self):
        self.calls = []
        self.messages = self

    def create(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text='  "From a trial\nof runners." ')])


def copy_papers(tmp_path, names=("damsted-2019",)):
    for n in names:
        (tmp_path / f"{n}.yaml").write_text((rl.PAPERS_DIR / f"{n}.yaml").read_text(encoding="utf-8"),
                                            encoding="utf-8")
    return tmp_path


def test_insert_contexts_changes_only_the_named_claims_and_keeps_every_other_line():
    out = research_context.insert_contexts(SOURCE, {"c1": 'From a "trial".'})
    assert out.splitlines() == [
        *SOURCE.splitlines()[:4], '    context: "From a \\"trial\\"."', *SOURCE.splitlines()[4:]]
    assert "# a comment that must stay" in out and "# another comment" in out


def test_fill_writes_a_context_into_a_yaml_copy_and_keeps_its_comments(tmp_path):
    papers = copy_papers(tmp_path)
    path = papers / "damsted-2019.yaml"
    original = path.read_text(encoding="utf-8")
    # The repo's file already has a context: strip it to make a draft necessary.
    stripped = "".join(l for l in original.splitlines(keepends=True) if not l.startswith("    context:"))
    path.write_text(stripped, encoding="utf-8")
    assert "context" not in rl.read_paper(path)["claims"][0]

    client = FakeClient()
    drafted = research_context.fill(client, papers)
    assert drafted == {"damsted-2019:c1": "From a trial of runners."}
    written = path.read_text(encoding="utf-8")
    assert rl.read_paper(path)["claims"][0]["context"] == "From a trial of runners."
    assert [l for l in written.splitlines() if "From a trial" not in l] == stripped.splitlines()
    assert rl.validate_paper(rl.read_paper(path), "damsted-2019.yaml") == []


def test_fill_skips_claims_that_have_a_context_and_dry_run_writes_nothing(tmp_path):
    papers = copy_papers(tmp_path)
    client = FakeClient()
    assert research_context.fill(client, papers) == {} and client.calls == []
    path = papers / "damsted-2019.yaml"
    stripped = "".join(l for l in path.read_text(encoding="utf-8").splitlines(keepends=True)
                       if not l.startswith("    context:"))
    path.write_text(stripped, encoding="utf-8")
    assert research_context.fill(client, papers, dry_run=True) == {"damsted-2019:c1": "From a trial of runners."}
    assert path.read_text(encoding="utf-8") == stripped


def test_the_paper_is_one_cached_system_block_and_one_call_per_claim(tmp_path):
    papers = copy_papers(tmp_path, ("bosquet-2007",))
    path = papers / "bosquet-2007.yaml"
    path.write_text("".join(l for l in path.read_text(encoding="utf-8").splitlines(keepends=True)
                            if not l.startswith("    context:")), encoding="utf-8")
    client = FakeClient()
    assert len(research_context.fill(client, papers, dry_run=True)) == 3
    assert len(client.calls) == 3
    [block] = client.calls[0]["system"]
    assert block["cache_control"] == {"type": "ephemeral"}
    assert "27 taper studies" in block["text"] and "limits:" in block["text"]
    assert client.calls[0]["system"] == client.calls[1]["system"]  # identical, so the cache hits
    assert "bosquet-2007:c1" not in block["text"] and "c1" in client.calls[0]["messages"][0]["content"]


class CutOffClient(FakeClient):
    def create(self, **kwargs):
        return SimpleNamespace(stop_reason="max_tokens",
                               content=[SimpleNamespace(type="text", text="From a review of four")])


def test_a_cut_off_draft_stops_the_run_and_writes_nothing(tmp_path):
    import pytest
    papers = copy_papers(tmp_path)
    before = (papers / "damsted-2019.yaml").read_text(encoding="utf-8")
    stripped = "\n".join(l for l in before.splitlines() if not l.strip().startswith("context:")) + "\n"
    (papers / "damsted-2019.yaml").write_text(stripped, encoding="utf-8")
    with pytest.raises(RuntimeError, match="stopped early"):
        research_context.fill(CutOffClient(), papers)
    assert (papers / "damsted-2019.yaml").read_text(encoding="utf-8") == stripped
