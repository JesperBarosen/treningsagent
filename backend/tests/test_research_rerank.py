"""Rerank and threshold in research.search (docs/research-library.md 6.2), offline:
a fake reranker and a mocked Voyage transport. No test reaches the network."""

import json

import httpx
import pytest

import research
import research_embed as re_


def row(cid: str, text: str, paper: str | None = None, context: str = "From a trial.") -> dict:
    return {"id": cid, "paper_key": paper or cid.split(":")[0], "cite": "A 2020", "evidence": "moderate",
            "study_type": "rct", "population": None, "context": context, "text": text}


class FakeReranker:
    """Scores by claim id: the document is `context + text`, so a score map by
    text start works for claims and by title for live papers."""
    model = "fake"

    def __init__(self, scores: dict[str, float] | None = None, error: str | None = None, default: float = 0.0):
        self.scores, self.error, self.default, self.calls = scores or {}, error, default, []

    def rerank(self, query, documents):
        self.calls.append((query, documents))
        if self.error:
            raise re_.RerankError(self.error)
        return [next((s for key, s in self.scores.items() if key in d), self.default) for d in documents]


class Store:
    def __init__(self, rows, profile=None, live=None):
        self.rows, self.profile, self.k_asked, self.claimed = rows, profile, [], 0
        self.live_search = live

    def search_research(self, query, embedding, sports, categories, k):
        self.k_asked.append(k)
        return self.rows[:k]

    def get_profile(self):
        return self.profile

    def claim_live_search(self, limit, since):
        self.claimed += 1
        return True


def run(store, reranker, query="altitude running economy", **kw):
    return research.search(store, query, "running", reranker=reranker, use_env=False, **kw)


def many(n: int, per_paper: int = 1) -> list[dict]:
    return [row(f"p{i // per_paper}-2020:c{i % per_paper}", f"claim {i} altitude running economy")
            for i in range(n)]


# --- the threshold and the caps ----------------------------------------------------

def test_claims_under_the_threshold_are_dropped_and_counted():
    rows = [row("a-2020:c1", "good one"), row("b-2020:c1", "middling"), row("c-2020:c1", "off topic")]
    reranker = FakeReranker({"good one": 0.9, "middling": 0.5, "off topic": 0.2})
    out = run(Store(rows), reranker, threshold=0.5)
    assert [c["id"] for c in out["claims"]] == ["a-2020:c1", "b-2020:c1"]  # 0.5 passes: "at least T"
    assert out["mode"] == "rerank"
    assert out["left_out"] == {"below_threshold": 1, "over_cap": 0}


def test_at_most_five_claims_best_first():
    rows = many(8)
    reranker = FakeReranker({f"claim {i} ": 0.6 + i / 100 for i in range(8)})
    out = run(Store(rows), reranker, threshold=0.5)
    assert [c["id"] for c in out["claims"]] == [f"p{i}-2020:c0" for i in (7, 6, 5, 4, 3)]
    assert out["left_out"] == {"below_threshold": 0, "over_cap": 3}


def test_at_most_two_claims_from_one_paper():
    rows = [row(f"a-2020:c{i}", f"a claim {i}") for i in range(4)] + [row("b-2020:c1", "b claim")]
    reranker = FakeReranker({"a claim 0": 0.9, "a claim 1": 0.8, "a claim 2": 0.7, "a claim 3": 0.6,
                             "b claim": 0.55})
    out = run(Store(rows), reranker, threshold=0.5)
    # The other paper goes before the same paper's third claim, and the free places are filled.
    assert [c["id"] for c in out["claims"]] == ["a-2020:c0", "a-2020:c1", "b-2020:c1", "a-2020:c2", "a-2020:c3"]
    assert out["left_out"] == {"below_threshold": 0, "over_cap": 0}


def test_select_counts_claims_under_the_threshold_apart_from_those_over_a_cap():
    rows = [row(f"a-2020:c{i}", "x") for i in range(3)] + [row("b-2020:c1", "x")]
    kept, left_out = research.select(rows, [0.9, 0.8, 0.7, 0.1], 0.5)
    assert [r["id"] for r in kept] == ["a-2020:c0", "a-2020:c1", "a-2020:c2"]
    assert left_out == {"below_threshold": 1, "over_cap": 0}
    kept, left_out = research.select(rows, [0.9, 0.8, 0.7, 0.6], 0.5, cap=3)
    assert [r["id"] for r in kept] == ["a-2020:c0", "a-2020:c1", "b-2020:c1"]
    assert left_out == {"below_threshold": 0, "over_cap": 1}


def test_the_store_is_asked_for_thirty_candidates_and_each_is_scored_on_context_and_text():
    rows = [row("a-2020:c1", "the claim", context="Who was studied.")]
    store, reranker = Store(rows), FakeReranker(default=0.9)
    run(store, reranker)
    assert store.k_asked == [research.CANDIDATES] == [30]
    assert reranker.calls[0][1] == ["Who was studied. the claim"]


def test_the_default_threshold_is_used_when_none_is_given():
    rows = [row("a-2020:c1", "above"), row("b-2020:c1", "below")]
    reranker = FakeReranker({"above": research.RERANK_THRESHOLD, "below": research.RERANK_THRESHOLD - 0.01})
    assert [c["id"] for c in run(Store(rows), reranker)["claims"]] == ["a-2020:c1"]


# --- the profile line --------------------------------------------------------------

PROFILE = {"weekly_run_km": 30.0, "climbing_level": "6b", "longest_run_km": 12.0,
           "injuries": [{"body_part": "left knee", "pain": 4, "note": "runner's knee after a marathon"}],
           "goals_note": "qualify for Boston", "other_sports": "swimming", "sessions_per_week": 4}


def test_the_profile_line_has_sport_level_and_km_and_never_an_injury():
    line = research.rerank_query("how long to taper", PROFILE, None)
    assert line == "how long to taper\nAsker: runs about 30 km a week, climbs at level 6b."
    for secret in ("knee", "pain", "injur", "marathon", "Boston", "swimming"):
        assert secret not in line
    assert research.rerank_query("q", PROFILE, "running") == "q\nAsker: runs about 30 km a week."
    assert research.rerank_query("q", PROFILE, "climbing") == "q\nAsker: climbs at level 6b."


@pytest.mark.parametrize("profile", [None, {}, {"injuries": [{"body_part": "knee", "pain": 3}]}])
def test_without_km_or_level_there_is_no_profile_line(profile):
    assert research.rerank_query("q", profile, "running") == "q"


def test_the_query_sent_to_voyage_carries_the_profile_and_no_health_detail():
    store, reranker = Store([row("a-2020:c1", "claim")], profile=PROFILE), FakeReranker(default=0.9)
    run(store, reranker)
    sent = reranker.calls[0][0]
    assert sent == "altitude running economy\nAsker: runs about 30 km a week."
    assert "knee" not in json.dumps(reranker.calls)


def test_a_store_without_a_profile_or_with_a_failing_one_still_searches():
    class Broken(Store):
        def get_profile(self):
            raise RuntimeError("connection closed")
    rows = [row("a-2020:c1", "claim")]
    for store in (Store(rows), Broken(rows), type("Bare", (), {"search_research": lambda s, *a: rows})()):
        reranker = FakeReranker(default=0.9)
        assert run(store, reranker)["claims"]
        assert reranker.calls[0][0] == "altitude running economy"


# --- no claim passes: live search, through the same rerank -------------------------

def live_paper(pmid: str, title: str, abstract: str) -> dict:
    return {"id": f"pmid:{pmid}", "cite": "X 2024", "title": title, "abstract": f"<untrusted_abstract>{abstract}</untrusted_abstract>",
            "link": "x"}


def test_no_claim_over_the_threshold_runs_live_search_and_reranks_its_papers():
    papers = [live_paper("1", "Altitude and economy", "Runners improved."),
              live_paper("2", "Unrelated cooking", "Pasta.")]
    store = Store([row("a-2020:c1", "weak claim")], live=lambda q: papers)
    reranker = FakeReranker({"weak claim": 0.2, "Altitude and economy": 0.8, "Unrelated cooking": 0.1})
    out = run(store, reranker, threshold=0.5)
    assert out["claims"] == [] and out["mode"] == "rerank"
    assert [p["id"] for p in out["live"]] == ["pmid:1"]
    assert research.NOTE_ONLY_LIVE in research.to_content(out)[-1]["text"]
    assert store.claimed == 1
    live_query, live_docs = reranker.calls[1]
    assert live_docs == ["Altitude and economy. Runners improved.", "Unrelated cooking. Pasta."]  # no wrapper tags
    assert live_query == reranker.calls[0][0]


def test_live_search_does_not_run_when_a_claim_passes_even_if_only_one():
    store = Store([row("a-2020:c1", "one good claim")], live=lambda q: pytest.fail("no live search"))
    out = run(store, FakeReranker({"one good": 0.9}), threshold=0.5)
    assert [c["id"] for c in out["claims"]] == ["a-2020:c1"] and "live" not in out


def test_live_papers_all_under_the_threshold_leave_an_empty_live_list_and_no_note():
    store = Store([], live=lambda q: [live_paper("1", "Cooking", "Pasta.")])
    # No library candidates and a working reranker: still the rerank path, live papers go through T.
    out = run(store, FakeReranker(default=0.0))
    assert out["live"] == [] and out["mode"] == "rerank" and out["claims"] == []
    store = Store([], live=lambda q: [live_paper("1", "Altitude", "Runners."), live_paper("2", "Cooking", "Pasta.")])
    out = run(store, FakeReranker({"Altitude": 0.8}))
    assert [p["id"] for p in out["live"]] == ["pmid:1"] and out["mode"] == "rerank"
    assert research.NOTE_ONLY_LIVE in research.to_content(out)[-1]["text"]
    store = Store([row("a-2020:c1", "weak")], live=lambda q: [live_paper("1", "Cooking", "Pasta.")])
    out = run(store, FakeReranker(default=0.0), threshold=0.5)
    assert out["live"] == [] and "live_note" not in out and research.to_content(out).startswith(research.NOTE_EMPTY)


def test_live_papers_are_not_reranked_when_voyage_has_used_the_budget(monkeypatch):
    papers = [live_paper("1", "A", "a"), live_paper("2", "B", "b")]
    clock = iter([0.0, 0.0, 0.0, 5.0, 5.0, 5.0, 5.0])  # the rerank call "takes" 5 s
    monkeypatch.setattr(research.time, "monotonic", lambda: next(clock))
    reranker = FakeReranker({"weak": 0.1})
    out = run(Store([row("a-2020:c1", "weak")], live=lambda q: papers), reranker, threshold=0.5)
    assert [p["id"] for p in out["live"]] == ["pmid:1", "pmid:2"]  # Europe PMC's order, unchecked
    assert out["rerank_note"] == research.NOTE_LIVE_NOT_RANKED and len(reranker.calls) == 1


def test_k_caps_the_claims_in_rerank_mode():
    out = run(Store(many(8)), FakeReranker(default=0.9), k=2, threshold=0.5)
    assert len(out["claims"]) == 2 and out["left_out"]["over_cap"] == 6


@pytest.mark.parametrize("level, shown", [("6b", True), ("V5", True), ("Font 6A+", True), ("blue", True),
                                           ("5c-6a", True), ("V5 before my pulley injury", False),
                                           ("intermediate, bad shoulder", False), ("", False)])
def test_only_a_bare_climbing_grade_goes_to_voyage(level, shown):
    line = research.rerank_query("q", {"climbing_level": level}, "climbing")
    assert (f"climbs at level {level}" in line) is shown
    assert "injury" not in line and "shoulder" not in line


def test_the_shared_client_is_reused_and_connects_fast():
    a, b = re_.VoyageReranker("k"), re_.VoyageReranker("k")
    assert a._http is b._http
    assert a._http.timeout.connect == re_.CONNECT_TIMEOUT_S and a._http.timeout.read == re_.RERANK_TIMEOUT_S


def test_a_failing_rerank_of_live_papers_keeps_them_all():
    papers = [live_paper("1", "A", "a")]

    class Flaky(FakeReranker):
        def rerank(self, query, documents):
            if len(self.calls) == 1:
                self.calls.append(None)
                raise re_.RerankError("Voyage rerank timed out")
            return super().rerank(query, documents)

    out = run(Store([row("a-2020:c1", "weak")], live=lambda q: papers), Flaky(default=0.0), threshold=0.5)
    assert [p["id"] for p in out["live"]] == ["pmid:1"]
    assert out["rerank_note"] == research.NOTE_LIVE_NOT_RANKED  # unchecked, and the coach is told


# --- Voyage down or no key: today's RRF order, filtered by good_match --------------

GOOD = "Training at altitude improved running economy."


def fallback_store():
    rows = [row("a-2020:c1", "Sleep and mood in students."), row("b-2020:c1", GOOD),
            row("c-2020:c1", "Altitude and economy in cyclists.")]
    return Store(rows)


@pytest.mark.parametrize("reranker, why", [
    (FakeReranker(error="Voyage rerank timed out"), "timeout"),
    (FakeReranker(error="Voyage rerank failed: HTTPStatusError"), "error"),
    (None, "no key"),
])
def test_without_the_rerank_it_is_the_rrf_order_filtered_by_good_match(reranker, why):
    store = fallback_store()
    out = run(store, reranker, query="altitude economy")
    assert [c["id"] for c in out["claims"]] == ["b-2020:c1", "c-2020:c1"]  # RRF order, the sleep claim dropped
    assert out["mode"] == "full_text" and "left_out" not in out
    assert len(out["claims"]) <= research.MAX_CLAIMS


def test_a_failed_rerank_asked_for_candidates_but_keeps_at_most_k_in_rrf_order():
    rows = [row(f"p{i}-2020:c1", f"altitude economy {i}") for i in range(12)]
    out = run(Store(rows), FakeReranker(error="Voyage rerank timed out"), query="altitude economy", k=3)
    assert [c["id"] for c in out["claims"]] == ["p0-2020:c1", "p1-2020:c1", "p2-2020:c1"]


def test_a_failed_rerank_filters_all_candidates_before_it_caps():
    # Six weak claims first in RRF order, then good ones: the good ones still come back.
    rows = [row(f"w{i}-2020:c1", f"sleep and mood {i}") for i in range(6)]
    rows += [row(f"g{i}-2020:c1", f"altitude economy {i}") for i in range(3)]
    out = run(Store(rows), FakeReranker(error="Voyage rerank timed out"), query="altitude economy")
    assert [c["id"] for c in out["claims"]] == ["g0-2020:c1", "g1-2020:c1", "g2-2020:c1"]


def test_the_fallback_asks_the_store_for_k_only_without_a_reranker():
    store = fallback_store()
    run(store, None, query="altitude economy")
    assert store.k_asked == [research.K_DEFAULT]


def test_the_fallback_still_goes_live_with_fewer_than_two_good_claims():
    store = Store([row("a-2020:c1", "Sleep and mood in students."), row("b-2020:c1", GOOD)],
                  live=lambda q: [live_paper("1", "A", "a")])
    out = run(store, FakeReranker(error="Voyage rerank timed out"), query="altitude economy")
    assert [c["id"] for c in out["claims"]] == ["b-2020:c1"] and out["live"]  # one good claim: live too
    assert research.NOTE_ONLY_LIVE not in json.dumps(research.to_content(out))  # claims too


def test_the_mode_is_hybrid_when_the_embedding_worked_and_the_rerank_did_not():
    class Embedder:
        model = re_.MODEL

        def embed(self, texts, input_type):
            return [[0.0] * 3 for _ in texts]
    store = fallback_store()
    out = research.search(store, "altitude economy", "running", embedder=Embedder(),
                          reranker=FakeReranker(error="Voyage rerank timed out"), use_env=False)
    assert out["mode"] == "hybrid" and "mode_note" not in out


# --- the Voyage client -------------------------------------------------------------

def rerank_client(handler) -> re_.VoyageReranker:
    return re_.VoyageReranker("test-key", http=httpx.Client(transport=httpx.MockTransport(handler)))


def test_the_client_sends_the_model_query_and_documents_and_returns_scores_in_input_order():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"], seen["auth"], seen["body"] = str(request.url), request.headers["authorization"], json.loads(request.content)
        return httpx.Response(200, json={"object": "list", "model": "rerank-3", "usage": {"total_tokens": 9},
                                         "data": [{"index": 1, "relevance_score": 0.9},
                                                  {"index": 0, "relevance_score": 0.2}]})
    assert rerank_client(handler).rerank("q", ["d0", "d1"]) == [0.2, 0.9]
    assert seen["url"] == re_.RERANK_URL == "https://api.voyageai.com/v1/rerank"
    assert seen["auth"] == "Bearer test-key"
    assert seen["body"] == {"model": re_.RERANK_MODEL, "query": "q", "documents": ["d0", "d1"], "truncation": True}


def test_the_client_wraps_every_failure_without_the_key():
    def timeout(request):
        raise httpx.ReadTimeout("slow", request=request)
    with pytest.raises(re_.RerankError, match="timed out"):
        rerank_client(timeout).rerank("q", ["d"])
    for reply in (httpx.Response(429, json={}), httpx.Response(200, json={"nope": 1}),
                  httpx.Response(200, json={"data": [{"index": 0, "relevance_score": 0.5}]})):
        with pytest.raises(re_.RerankError) as e:
            rerank_client(lambda request, reply=reply: reply).rerank("q", ["d0", "d1"])
        assert "test-key" not in str(e.value)


def test_no_documents_make_no_request():
    assert rerank_client(lambda request: pytest.fail("no request")).rerank("q", []) == []


def test_the_reranker_comes_from_the_key_and_is_pinned():
    assert re_.reranker_from_env() is None
    assert re_.RERANK_TIMEOUT_S <= 3.0 and re_.RERANK_MODEL == "rerank-3"


def test_the_reranker_from_env_with_a_key(monkeypatch):
    monkeypatch.setenv("VOYAGE_API_KEY", "k")
    assert re_.reranker_from_env().model == re_.RERANK_MODEL


# --- the retrieval eval's sweep ------------------------------------------------------

def test_the_sweep_applies_other_thresholds_to_recorded_candidates():
    from evals.retrieval import runner
    cands = [{"id": f"p{i}-2020:c1", "paper_key": f"p{i}-2020", "rerank": s, "good_match": True}
             for i, s in enumerate([0.9, 0.6, 0.4])]
    base = {"id": "q", "split": "tune", "gold": {"p0-2020:c1": 2}, "bait": ["p1-2020:c1"],
            "returned": [], "good_match": [], "candidates": cands}
    assert runner.at_threshold(base, 0.5)["returned"] == ["p0-2020:c1", "p1-2020:c1"]
    assert runner.at_threshold(base, 0.7)["returned"] == ["p0-2020:c1"]
    assert runner.at_threshold(base, 0.7)["left_out"] == {"below_threshold": 2, "over_cap": 0}
    table = runner.sweep_table([base], [0.5, 0.7])
    assert "| 0.5 | 1 | 0.50 | 1.00 |" in table and "| 0.7 | 1 | 1.00 | 1.00 |" in table


def test_the_recording_reranker_retries_then_marks_the_run_failed():
    from evals.retrieval import runner

    class Flaky:
        model = "m"

        def __init__(self, fails):
            self.fails = fails

        def rerank(self, query, documents):
            if self.fails:
                self.fails -= 1
                raise re_.RerankError("Voyage rerank failed: HTTPStatusError")
            return [0.5] * len(documents)

    ok = runner.RecordingReranker(Flaky(2), retry_wait=0)
    assert ok.rerank("q", ["d"]) == [0.5] and ok.failed is None and ok.calls[0]["scores"] == [0.5]
    bad = runner.RecordingReranker(Flaky(9), retry_wait=0)
    with pytest.raises(re_.RerankError):
        bad.rerank("q", ["d"])
    assert bad.failed
