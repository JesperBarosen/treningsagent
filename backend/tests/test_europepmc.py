"""Live search in Europe PMC (#173, docs/research-library.md 6.3), offline:
recorded-format responses in tests/fixtures/europepmc, a fake HTTP transport,
and the daily cap. No test reaches the network."""

import json
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import api
import citations
import europepmc
import research
from conftest import FakeStore

FIXTURES = Path(__file__).parent / "fixtures" / "europepmc"


def recorded(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def client(reply, seen: list | None = None) -> httpx.Client:
    """An httpx client whose transport answers with `reply` (a dict, or an exception to raise)."""
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if isinstance(reply, Exception):
            raise reply
        return httpx.Response(200, json=reply)
    return httpx.Client(transport=httpx.MockTransport(handler))


# --- Filters and ranking ---------------------------------------------------------

def test_query_keeps_pubmed_abstracts_in_english_or_norwegian_and_drops_query_syntax():
    q = europepmc.build_query('altitude "training" (camps): AND [x]')
    assert q.startswith("(altitude training camps AND x) AND SRC:MED AND HAS_ABSTRACT:Y")
    assert '(LANG:"eng" OR LANG:"nor")' in q


def test_filters_drop_retracted_corrected_preprints_other_languages_and_no_abstract():
    kept = {r["pmid"] for r in recorded("altitude")["resultList"]["result"] if europepmc.reliable(r)}
    assert kept == {"90000001", "90000002", "90000003", "90000004", "90000010"}


def test_ranks_trusted_types_first_then_recent_then_relevance():
    ranked = [r["pmid"] for r in europepmc.rank(recorded("altitude")["resultList"]["result"], this_year=2026)]
    # Meta-analysis, systematic review, RCT; the 2005 meta-analysis only if nothing newer; the narrative review never.
    assert ranked == ["90000004", "90000003", "90000002"]


def test_older_papers_count_when_nothing_recent_matches():
    results = recorded("altitude")["resultList"]["result"]
    assert [r["pmid"] for r in europepmc.rank(results, this_year=2040)][:1] == ["90000004"]
    old_only = [r for r in results if r["pmid"] == "90000010"]
    assert [r["pmid"] for r in europepmc.rank(old_only, this_year=2026)] == ["90000010"]


def test_other_study_types_only_as_a_weaker_fallback():
    live = [europepmc.to_live(r) for r in europepmc.rank(recorded("only-weak")["resultList"]["result"], 2026)]
    assert [x["id"] for x in live] == ["pmid:90000021", "pmid:90000022"]
    assert {x["grade"] for x in live} == {"weak"}


def test_a_live_paper_has_an_automatic_grade_a_pubmed_link_and_a_trimmed_untrusted_abstract():
    top = europepmc.search("altitude training", http=client(recorded("altitude")))
    assert [x["id"] for x in top] == ["pmid:90000004", "pmid:90000003", "pmid:90000002"]
    first = top[0]
    assert first["cite"] == "Metason 2019" and first["grade"] == "review" and first["publication_type"] == "meta-analysis"
    assert top[2]["grade"] == "single trial"
    assert first["link"] == "https://pubmed.ncbi.nlm.nih.gov/90000004/"
    assert first["abstract"].startswith("<untrusted_abstract>Background Twenty trials")
    # The results of a paper are at the end of its abstract: the last sentence is kept.
    assert first["abstract"].endswith("Running economy changed little.</untrusted_abstract>")
    assert "<b>" not in first["abstract"] and "<h4>" not in first["abstract"]
    assert len(first["abstract"]) < europepmc.ABSTRACT_MAX + 60
    assert not any(x["grade"] in ("strong", "moderate") for x in top)


def test_one_call_with_the_filters_and_a_timeout_raises():
    seen: list = []
    europepmc.search("taper", http=client(recorded("altitude"), seen))
    assert len(seen) == 1
    assert seen[0].url.params["resultType"] == "core" and "SRC:MED" in seen[0].url.params["query"]
    with pytest.raises(europepmc.LiveSearchError, match="3 s"):
        europepmc.search("taper", http=client(httpx.ReadTimeout("slow")))
    with pytest.raises(europepmc.LiveSearchError):
        europepmc.search("taper", http=client({"unexpected": True}))


# --- When search_research goes live ----------------------------------------------

class LiveStore(FakeStore):
    """A store with a library of `claims` (their texts) and a counted daily cap."""

    def __init__(self, claims=(), cap=20, live=None):
        super().__init__()
        self.rows = [{"id": f"p-2020:c{i}", "paper_key": "p-2020", "cite": "P 2020", "evidence": "moderate",
                      "study_type": "rct", "population": None, "text": text}
                     for i, text in enumerate(claims)]
        self.cap, self.claimed, self.searches = cap, 0, []
        self.live_search = live or (lambda q: self.searches.append(q) or [europepmc.to_live(
            recorded("altitude")["resultList"]["result"][3])])

    def search_research(self, query, embedding, sports, categories, k):
        return self.rows

    def claim_live_search(self, limit, since):
        assert limit == 20 and since <= datetime.now(timezone.utc)
        if self.claimed >= self.cap:
            return False
        self.claimed += 1
        return True


GOOD = "Training at altitude improved sea-level running economy."
WEAK = "A taper of two weeks keeps training intensity and cuts volume."


def go(store, query="altitude training"):
    return research.search(store, query, use_env=False)


def test_an_empty_library_searches_live_and_says_only_live_papers_may_be_cited():
    store = LiveStore()
    result = go(store)
    assert [x["id"] for x in result["live"]] == ["pmid:90000004"]
    *papers, notes = research.to_content(result)
    assert [p["source"] for p in papers] == ["pmid:90000004"]
    assert papers[0]["title"].endswith("· not reviewed")
    assert research.NOTE_ONLY_LIVE in notes["text"] and "live_note" not in result
    # The rule-source route comes first: named last, and only as an exception, the coach stopped using it.
    route, rule = notes["text"].index("call propose_rule_source"), notes["text"].index("don't build a plan or set a number")
    assert route < rule
    assert store.claimed == 1


def test_two_good_library_claims_mean_no_live_search():
    store = LiveStore(claims=[GOOD, "Altitude camps of three weeks raised haemoglobin mass."])
    assert "live" not in go(store)
    assert store.searches == [] and store.claimed == 0


def test_one_good_claim_still_goes_live_and_library_claims_come_first():
    # Without the rerank, a claim that is only a weak word match is dropped (good_match).
    store = LiveStore(claims=[GOOD, WEAK])
    result = go(store)
    assert [c["id"] for c in result["claims"]] == ["p-2020:c0"]
    assert result["live"] and list(result).index("claims") < list(result).index("live")


def test_with_claims_and_live_papers_both_are_citable_search_results():
    # The claims may be near misses: a note saying only they may be cited
    # kept the coach from citing the live paper (research_live_when_library_empty).
    # Now both are search results with citations on, the claims first.
    result = go(LiveStore(claims=[GOOD]))
    content = research.to_content(result)
    blocks = [b for b in content if b["type"] == "search_result"]
    assert [b["source"].startswith("pmid:") for b in blocks] == [False, True]
    assert all(b["citations"] == {"enabled": True} for b in blocks)
    paper = blocks[1]
    assert paper["content"][0]["text"].startswith("Found in PubMed just now and not reviewed by us")
    assert paper["content"][1]["text"].startswith("<untrusted_abstract>")


def test_with_claims_and_no_live_papers_there_is_no_live_note():
    result = go(LiveStore(claims=[GOOD], live=lambda q: []))
    assert result["live"] == [] and "live_note" not in result


def test_at_most_one_live_search_per_message():
    store = LiveStore()
    go(store)
    assert "live" not in go(store, "another question")
    assert store.claimed == 1


def test_the_daily_cap_stops_live_search_and_says_so():
    store = LiveStore(cap=0)
    result = go(store)
    assert result["live"] == [] and result["live_note"] == research.NOTE_LIVE_CAPPED
    assert store.searches == []


def test_a_failure_falls_back_to_the_library():
    def boom(q):
        raise europepmc.LiveSearchError("Europe PMC took over 3 s")
    result = go(LiveStore(claims=[GOOD], live=boom))
    assert result["live"] == [] and result["live_note"] == europepmc.NOTE_LIVE_FAILED
    assert len(result["claims"]) == 1


def test_a_good_match_shares_two_distinctive_words():
    q = "altitude training half marathon performance"
    assert not research.good_match(q, WEAK)  # "training" is in every question
    assert not research.good_match(q, "Altitude exposure raised haemoglobin mass.")
    assert research.good_match(q, "Altitude exposure before a marathon.")
    assert research.good_match("altitude", GOOD)  # the question's only distinctive word
    assert not research.good_match("training performance", GOOD)  # nothing distinctive asked


def test_stores_without_live_search_never_go_live(store):
    assert "live" not in research.search(store, "altitude", use_env=False)


# --- Citing a live paper ---------------------------------------------------------

def live_turn(live: dict) -> list[dict]:
    result = {"claims": [], "live": [live]}
    return [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1",
                                          "content": research.to_content(result)[:-1]}]}]


def cited(source: str, text: str) -> dict:
    return {"type": "text", "text": text, "citations": [
        {"type": "search_result_location", "source": source, "title": "x", "cited_text": "y",
         "search_result_index": 0, "start_block_index": 1, "end_block_index": 2}]}


def test_a_live_papers_citation_becomes_a_live_chip_with_what_the_sheet_needs():
    """S1: the API cites the live paper's search result; the chip is a live one."""
    live = europepmc.to_live(recorded("altitude")["resultList"]["result"][3])
    store = FakeStore()
    store.research_returned = {live["id"]: {**live, "live": True}}  # what research.remember keeps
    known = citations.turn_claims(live_turn(live), store.research_returned)
    reply, ids, errors = citations.reply_text([{"type": "text", "text": "A 2019 review I found, "},
                                               cited("pmid:90000004", "altitude helped a little"),
                                               cited("pmid:1", ".")], known)
    assert reply == "A 2019 review I found, altitude helped a little [[pmid:90000004]]."
    assert ids == ["pmid:90000004"] and errors == ["pmid:1"]
    [chip] = citations.resolve(store, known, ids)
    assert chip == {"claim_id": "pmid:90000004", "cite": "Metason 2019", "paper_key": "pmid:90000004",
                    "evidence": None, "live": True, "title": "Altitude exposure and running economy: a meta-analysis",
                    "journal": "Test Journal of Sport", "year": 2019, "publication_type": "meta-analysis",
                    "grade": "review", "link": "https://pubmed.ncbi.nlm.nih.gov/90000004/"}


def test_a_live_chip_without_the_kept_details_still_says_live_and_links_pubmed():
    live = europepmc.to_live(recorded("altitude")["resultList"]["result"][3])
    known = citations.turn_claims(live_turn(live))
    [chip] = citations.resolve(FakeStore(), known, ["pmid:90000004"])
    assert chip["live"] is True and chip["cite"] == "Metason 2019"
    assert chip["link"] == "https://pubmed.ncbi.nlm.nih.gov/90000004/"


# --- Suggest for the library -----------------------------------------------------

def test_suggest_for_the_library(store):
    store.suggested = []
    store.suggest_paper = lambda pmid, title: store.suggested.append((pmid, title))
    api.app.dependency_overrides[api.get_store] = lambda: store
    try:
        http = TestClient(api.app)
        res = http.post("/research/suggestions", json={"pmid": "90000004", "title": " A meta-analysis "})
        assert res.status_code == 201 and store.suggested == [("90000004", "A meta-analysis")]
        assert http.post("/research/suggestions", json={"pmid": "pmid:1", "title": "x"}).status_code == 422
    finally:
        api.app.dependency_overrides.clear()
