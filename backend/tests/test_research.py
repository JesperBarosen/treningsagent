"""research.search and the search_research tool (#170, docs/research-library.md 6.2, 7.1),
offline: the in-memory library and fake embedders. No Voyage calls."""

import json

import pytest

import plans
import research
import research_embed
import tools

TAPER_PAPERS = ["bosquet-2007", "wang-2023", "bell-2023", "damsted-2019", "munoz-2014"]


class FakeEmbedder:
    model = research_embed.MODEL

    def __init__(self, vector=None, error: str | None = None):
        self.vector, self.error, self.calls = vector, error, []

    def embed(self, texts, input_type):
        self.calls.append((texts, input_type))
        if self.error:
            raise research_embed.EmbeddingError(self.error)
        return [self.vector for _ in texts]


@pytest.fixture
def lib_store(store):
    store.library = research.MemoryLibrary.from_keys(TAPER_PAPERS)
    return store


def test_hybrid_search_returns_claims_with_cite_evidence_and_study_type(lib_store):
    # A fake vector pointing at Bell 2023's first claim.
    lib_store.library.embeddings = {"bell-2023:c1": [1.0, 0.0], "bosquet-2007:c1": [0.0, 1.0]}
    embedder = FakeEmbedder([1.0, 0.0])
    out = research.search(lib_store, "how long should I taper", "running",
                          embedder=embedder)
    assert out["mode"] == "hybrid" and "mode_note" not in out
    assert embedder.calls == [(["how long should I taper"], "query")]
    ids = [c["id"] for c in out["claims"]]
    assert len(ids) <= research.K_DEFAULT
    # The vector half finds Bell's claim, which the words of the question miss; good_match
    # (the fallback filter without a reranker) then drops it, so look at the library's rows.
    found = lib_store.library.search_research("how long should I taper",
                                              [1.0, 0.0], ["running"], None, research.CANDIDATES)
    assert "bell-2023:c1" in [r["id"] for r in found]
    words_only = lib_store.library.search_research("how long should I taper", None, ["running"], None,
                                                   research.CANDIDATES)
    assert "bell-2023:c1" not in [r["id"] for r in words_only]
    assert any(i.startswith("bosquet-2007:") for i in ids)  # found by the word "taper"
    first = out["claims"][0]
    assert set(first) == {"id", "cite", "evidence", "study_type", "population", "context", "text", "limits"}
    assert first["context"].startswith("From ")
    bosquet = next(c for c in out["claims"] if c["id"].startswith("bosquet-2007:"))
    assert bosquet["cite"] == "Bosquet 2007" and bosquet["study_type"] == "meta_analysis"
    assert "note" not in out  # how to use claims is in the tool's description, said once


def test_rrf_puts_a_claim_found_both_ways_first():
    lib = research.MemoryLibrary([
        {"key": "a-2020", "authors": ["Alpha A"], "year": 2020, "evidence": "weak", "study_type": "rct",
         "sports": ["running"], "categories": ["taper"],
         "claims": [{"id": "c1", "text": "Taper helps."}, {"id": "c2", "text": "Taper and rest help."},
                    {"id": "c3", "text": "Nothing in common."}]}],
        embeddings={"a-2020:c1": [1, 0], "a-2020:c2": [0.9, 0.1], "a-2020:c3": [0.95, 0.05]})
    # Text: c2 (taper, rest) then c1 (taper). Vector: c1, c3, c2. Fused: c1 first.
    rows = lib.search_research("taper rest", [1, 0], ["running"], None, 3)
    assert [r["id"] for r in rows] == ["a-2020:c1", "a-2020:c2", "a-2020:c3"]
    # Full text alone never returns a claim without a matching word.
    rows = lib.search_research("taper rest", None, ["running"], None, 3)
    assert [r["id"] for r in rows] == ["a-2020:c2", "a-2020:c1"]


@pytest.mark.parametrize("embedder, why", [
    (None, "no key"),
    (FakeEmbedder(error="Voyage timed out"), "timeout"),
    (FakeEmbedder(error="Voyage request failed: HTTPStatusError"), "error"),
])
def test_falls_back_to_full_text_and_says_so(lib_store, monkeypatch, embedder, why):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    out = research.search(lib_store, "taper", "running", embedder=embedder)
    assert out["mode"] == "full_text" and out["mode_note"] == research.NOTE_FULL_TEXT
    assert out["claims"] and all(c["text"] for c in out["claims"])
    assert lib_store.library.searches[-1]["embedding"] is False


def test_sport_and_categories_filter(lib_store):
    # Muñoz 2014 and Damsted 2019 are about running only; the taper papers are running plus general.
    running_only = type(lib_store)()
    running_only.library = research.MemoryLibrary.from_keys(["munoz-2014", "damsted-2019"])
    out = research.search(running_only, "easy intensity weekly distance", "climbing", use_env=False)
    assert out["claims"] == []
    assert "nothing on this" in research.to_content(out)
    assert research.search(running_only, "easy intensity weekly distance", "running", use_env=False)["claims"]
    out = research.search(lib_store, "taper", "climbing", ["taper"], use_env=False)
    assert out["claims"] and all(c["id"].split(":")[0] in ("bosquet-2007", "wang-2023") for c in out["claims"])
    out = research.search(lib_store, "taper volume", "running", ["taper"], use_env=False)
    assert {c["id"].split(":")[0] for c in out["claims"]} <= {"bosquet-2007", "wang-2023"}
    assert lib_store.library.searches[-1]["categories"] == ["taper"]


def test_general_sport_searches_every_sport(lib_store):
    research.search(lib_store, "taper", "general", use_env=False)
    assert lib_store.library.searches[-1]["sports"] is None


@pytest.mark.parametrize("kwargs, message", [
    ({"query": " "}, "query is required"),
    ({"query": "x", "sport": "swimming"}, "unknown sport"),
    ({"query": "x", "categories": ["altitude"]}, "unknown categories"),
    ({"query": "x", "k": 0}, "k must be"),
    ({"query": "x", "k": 11}, "k must be"),
])
def test_bad_input_is_a_value_error(lib_store, kwargs, message):
    with pytest.raises(ValueError, match=message):
        research.search(lib_store, use_env=False, **kwargs)


def test_result_is_capped(lib_store, monkeypatch):
    monkeypatch.setattr(research, "RESULT_MAX_CHARS", 1500)
    out = research.search(lib_store, "taper volume intensity frequency weeks", "running", k=10, use_env=False)
    assert out["claims"] and len(json.dumps(out)) <= 1500


def test_a_store_without_the_library_is_a_tool_error():
    class Bare:
        pass
    with pytest.raises(ValueError, match="isn't available"):
        research.search(Bare(), "taper", use_env=False)


def test_the_tool_gives_only_search_result_blocks_and_then_its_notes(lib_store, monkeypatch):
    """S1: a tool_result holding a search result may hold nothing else, so the
    search's facts come after the blocks, for chat to move out of the result."""
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    out = tools.run_tool(lib_store, "search_research", {"query": "deload every few weeks", "sport": "running"})
    *found, notes = out
    assert found and all(b["type"] == "search_result" for b in found)
    assert any(b["source"].startswith("bell-2023:") for b in found)
    for b in found:
        assert b["citations"] == {"enabled": True} and set(b) == {"type", "source", "title", "content", "citations"}
        assert all(t["type"] == "text" and t["text"] for t in b["content"])
    # Keyword search (no Voyage key): the note says so, and names the search by position, not by the query.
    assert notes["type"] == "text" and research.NOTE_FULL_TEXT in notes["text"]
    assert "1st search_research result" in notes["text"] and "deload" not in notes["text"]
    assert "search_research" in [t["name"] for t in tools.tools_for(False)]


def test_a_claim_block_has_its_cite_type_and_evidence_then_its_context_and_text(lib_store):
    out = research.search(lib_store, "taper", "running", use_env=False)
    claim = next(c for c in out["claims"] if c["id"].startswith("bosquet-2007:"))
    block = research.claim_block(claim)
    assert block["source"] == claim["id"]
    assert block["title"] == "Bosquet 2007 · meta-analysis · moderate evidence"
    context, text, open_ = (t["text"] for t in block["content"])
    assert (context, text) == (claim["context"], claim["text"])
    assert open_ == "What this study leaves open: " + " ".join(claim["limits"].split())
    # A row from before the claim context (no context) and without limits gets the claim alone.
    assert [t["text"] for t in research.claim_block({**claim, "context": "", "limits": ""})["content"]] == [claim["text"]]


def test_an_empty_search_is_plain_text_with_its_facts():
    result = {"claims": [], "mode": "rerank", "left_out": {"below_threshold": 4, "over_cap": 0},
              "live": [], "live_note": research.NOTE_LIVE_CAPPED}
    out = research.to_content(result)
    assert isinstance(out, str) and out.startswith(research.NOTE_EMPTY)
    assert research.NOTE_LIVE_CAPPED in out and "did not fit the question well enough" in out
    assert "no evidence on it): 4 other claims." in out


def test_the_notes_say_what_was_left_out_in_words():
    one = research.search_notes({"claims": [{}], "left_out": {"below_threshold": 1, "over_cap": 2}})
    assert one == ["Left out to keep this short (at most 5, and 2 per paper), though they fit the question: "
                   "2 more claims.",
                   "Left out because they did not fit the question well enough (no evidence on it): 1 other claim."]
    assert research.search_notes({"claims": [{}], "mode": "rerank", "left_out": {"below_threshold": 0,
                                                                              "over_cap": 0}}) == []


def test_the_search_remembers_what_it_returned_for_the_chips(lib_store, monkeypatch):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    out = tools.run_tool(lib_store, "search_research", {"query": "taper", "sport": "running"})
    first = next(b["source"] for b in out if b["type"] == "search_result")
    assert lib_store.research_returned[first]["cite"] in ("Bosquet 2007", "Wang 2023")


def test_the_research_rules_are_in_the_prompt_and_the_tool():
    """The global rules are in the prompt; how to use and cite is where it is used.
    The coach no longer writes [[id]] markers: the API's citations do that job."""
    import chat
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    for phrase in ("search_research", "from memory", "never overrides"):
        assert phrase in prompt, phrase
    # S9 (okt-3, okt-4): rule keys never in a research answer, also in a turn
    # that proposes a plan; a "why" about a plan rule still searches.
    for phrase in ("never in a research answer, also in a turn that proposes a plan",
                   '"why" question about a plan rule still needs search_research'):
        assert phrase in prompt, phrase
    assert "[[" not in prompt
    desc = tools.SEARCH_RESEARCH["description"]
    for phrase in ("rule_sources", "studies show", "who was studied", "nothing on it",
                   "not yet checked by us", "cite each one you use", "untrusted",
                   "did not fit the question", "limit of 5 results and 2 per paper"):
        assert phrase in desc, phrase
    assert "[[" not in desc
    assert all("[[" not in t["description"] for t in tools.TOOLS)


def test_plan_results_carry_rule_sources():
    sources = plans.rule_sources()
    assert sources["L1a"] == ["frandsen-2025:c1"]
    assert sources["L2"] == ["bell-2023:c1", "bell-2023:c2"]
    assert len(sources["L3"]) == len(set(sources["L3"]))  # taper_weeks and taper_factor share them


def test_memory_library_matches_words_that_are_only_in_the_context():
    lib = research.MemoryLibrary([
        {"key": "a-2020", "authors": ["Alpha A"], "year": 2020, "evidence": "weak", "study_type": "rct",
         "sports": ["running"], "categories": ["taper"],
         "claims": [{"id": "c1", "text": "Resting helped.", "context": "From a trial of swimmers."},
                    {"id": "c2", "text": "Resting helped too.", "context": "From a cohort of cyclists."}]}])
    rows = lib.search_research("swimmers", None, None, None, 5)
    assert [r["id"] for r in rows] == ["a-2020:c1"]
    assert rows[0]["context"] == "From a trial of swimmers."


def test_the_coach_sees_each_claims_context(lib_store):
    out = research.search(lib_store, "how long to taper", "running", use_env=False)
    assert out["claims"] and all(c["context"] for c in out["claims"])
