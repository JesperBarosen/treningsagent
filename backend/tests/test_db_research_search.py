"""search_research_claims against a real database (#170, docs/research-library.md 6.2).

Needs migrations 20261126120000_create_research_library.sql and
20261129120000_search_research_claims.sql. Skipped unless TEST_DATABASE_URL is
set, like test_db.py. Test papers use keys starting with "test-" and are
deleted afterwards. Embeddings are fake: one-hot vectors, so the vector
ranking is known exactly.
"""

import copy

import pytest

import research_library as rl
import research_load
from evals import drafts
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

DIM = 1024


def one_hot(i: int, j: int | None = None) -> list[float]:
    """A unit vector along axis i, or halfway between axes i and j."""
    v = [0.0] * DIM
    v[i] = 1.0
    if j is not None:
        v[j] = 1.0
    return v


def vec(values: list[float]) -> str:
    return "[" + ",".join(map(str, values)) + "]"


def paper(key: str, claims: list[dict], **over) -> dict:
    base = copy.deepcopy(rl.read_paper(rl.PAPERS_DIR / "damsted-2019.yaml"))
    return {**base, "key": key, "claims": claims, **over}


TAPER = {"id": "c1", "text": "A short taper improved race performance in trained athletes.",
         "where": "Results", "categories": ["taper"]}
REST = {"id": "c2", "text": "Resting before a race helped; cutting volume mattered more than cutting intensity.",
        "where": "Results", "categories": ["taper"]}
LOAD = {"id": "c1", "text": "Large jumps in weekly distance went with more running injuries.",
        "where": "Results", "categories": ["load"]}
FINGERS = {"id": "c1", "text": "Hangboard training raised finger strength in climbers.", "where": "Results",
           "categories": ["load"]}


@pytest.fixture
def lib(conn):
    c = conn[0]
    research_load.load(c, [
        paper("test-taper-2020", [TAPER, REST], categories=["taper"]),
        paper("test-load-2021", [LOAD], categories=["load"]),
        paper("test-climb-2022", [FINGERS], sports=["climbing"], categories=["load"]),
        paper("test-general-2023", [{"id": "c1", "text": "A taper of about fourteen days works across sports.",
                                     "where": "Abstract", "categories": ["taper"]}],
              sports=["general"], categories=["taper"]),
        paper("test-hidden-2019", [{"id": "c1", "text": "A taper study that is not recommended.",
                                    "where": "Results", "categories": ["taper"]}],
              recommended=False, categories=["taper"]),
    ], prune=False)
    # Fake embeddings: each claim on its own axis.
    for i, cid in enumerate(["test-taper-2020:c1", "test-taper-2020:c2", "test-load-2021:c1",
                             "test-climb-2022:c1", "test-general-2023:c1", "test-hidden-2019:c1"]):
        c.execute("update public.research_claims set embedding = %s::extensions.vector,"
                  " embedding_model = 'fake' where id = %s", (vec(one_hot(i)), cid))
    yield conn
    c.execute("delete from public.research_papers where key like 'test-%'")


def search(store, query, embedding=None, sports=("running",), categories=None, k=10) -> list[dict]:
    rows = store.search_research(query, embedding, list(sports) if sports else None,
                                 list(categories) if categories else None, k)
    return [r for r in rows if r["id"].startswith("test-")]  # the repo's own papers may be loaded


def ids(rows) -> list[str]:
    return [r["id"] for r in rows]


def test_full_text_only_without_an_embedding(lib):
    store = make_store(lib)
    rows = search(store, "taper race")
    assert set(ids(rows)) <= {"test-taper-2020:c1", "test-taper-2020:c2", "test-general-2023:c1"}
    assert "test-taper-2020:c1" in ids(rows)
    first = next(r for r in rows if r["id"] == "test-taper-2020:c1")
    assert first["cite"] == "Damsted 2019" and first["paper_key"] == "test-taper-2020"
    assert first["evidence"] == "moderate" and first["study_type"] == "prospective_cohort"
    assert first["population"] and first["text"] == TAPER["text"]
    assert first["limits"]  # what the study leaves open reaches the coach
    # Claims matching both words rank first.
    assert ids(rows)[0] == "test-taper-2020:c1"
    # A whole question: any word may match, so full text alone still finds claims.
    rows = search(store, "how long should I taper before a half marathon race")
    assert ids(rows)[0] == "test-taper-2020:c1" and "test-general-2023:c1" in ids(rows)
    assert search(store, "altitude hypoxia") == []


def test_filters_sport_plus_general_categories_and_recommended(lib):
    store = make_store(lib)
    # Climbing isn't running; general counts for every sport; not-recommended papers never show.
    everything = search(store, "taper OR distance OR hangboard OR study", embedding=one_hot(0))
    assert "test-climb-2022:c1" not in ids(everything)
    assert "test-hidden-2019:c1" not in ids(everything)
    assert "test-general-2023:c1" in ids(everything)
    climbing = search(store, "hangboard finger", sports=["climbing"])
    assert ids(climbing) == ["test-climb-2022:c1"]
    loads = search(store, "taper OR distance", embedding=one_hot(0), categories=["load"])
    assert ids(loads) == ["test-load-2021:c1"]


def test_a_draft_never_reaches_the_coach_even_in_the_database(lib):
    """The repo's own drafts, put in the tables just as their files are. The second
    half shows that the same searches find them once a person has recommended them."""
    c, store = lib[0], make_store(lib)
    papers = [rl.read_paper(p) for p in sorted(drafts.DRAFTS_DIR.glob("*/*.yaml"))]
    keys = [p["key"] for p in papers]

    def found(recommended: bool) -> set[str]:
        research_load.load(c, [{**p, "recommended": True} if recommended else p for p in papers], prune=False)
        out = set()
        for p in papers:
            for claim in p["claims"]:
                # The claim's own words, and an embedding that is exactly its own.
                c.execute("update public.research_claims set embedding = %s::extensions.vector, embedding_model = 'fake'"
                          " where id = %s", (vec(one_hot(900)), f"{p['key']}:{claim['id']}"))
                rows = store.search_research(claim["text"], one_hot(900), None, None, 30)
                out |= {r["paper_key"] for r in rows if r["paper_key"] in keys}
                c.execute("update public.research_claims set embedding = null, embedding_model = null where id = %s",
                          (f"{p['key']}:{claim['id']}",))
        return out

    try:
        assert found(recommended=False) == set()
        assert found(recommended=True) == set(keys)
    finally:
        c.execute("delete from public.research_papers where key = any(%s)", (keys,))


def test_hybrid_ranking_merges_text_and_vector_with_rrf(lib):
    store = make_store(lib)
    # Full text matches only the load claim; the vector points at the rest claim.
    # Each ranks first in one list, so both come back, the vector-only one included.
    rows = search(store, "weekly distance injuries", embedding=one_hot(1))
    assert ids(rows)[:2] in (["test-load-2021:c1", "test-taper-2020:c2"],
                             ["test-taper-2020:c2", "test-load-2021:c1"])
    # A claim first in both lists beats one first in only one.
    rows = search(store, "weekly distance injuries", embedding=one_hot(2, 1))
    assert ids(rows)[0] == "test-load-2021:c1"
    # A paraphrase with no shared words still finds the claim by vector alone.
    rows = search(store, "easing off ahead of competition", embedding=one_hot(0))
    assert ids(rows)[0] == "test-taper-2020:c1"


def test_k_limits_the_results(lib):
    store = make_store(lib)
    assert len(store.search_research("taper", one_hot(0), ["running"], None, 2)) == 2


def test_rule_source_lookup(lib):
    store = make_store(lib)
    [row] = store.research_claims(["test-load-2021:c1"])
    assert row["cite"] == "Damsted 2019" and row["evidence"] == "moderate"
    assert store.research_claims([]) == []


def test_paper_sheet_lookup(lib):
    store = make_store(lib)
    row = store.research_paper("test-load-2021:c1")
    assert row["claim"] == LOAD["text"] and row["paper_key"] == "test-load-2021"
    assert row["authors"][0].startswith("Damsted") and row["summary"] and row["limits"] and row["evidence_reason"]
    assert store.research_paper("test-nobody-2000:c1") is None


def test_citation_errors_are_logged_with_the_model_call(lib):
    store = make_store(lib)
    store.log_model_call({"conversation_id": "00000000-0000-0000-0000-0000000000ab", "model": "m",
                          "input_tokens": 1, "output_tokens": 1, "latency_ms": 1, "stop_reason": "end_turn",
                          "citation_errors": ["made-up-2020:c9"]})
    with store._as_user() as u:
        row = u.execute("select citation_errors from public.model_calls"
                        " where conversation_id = '00000000-0000-0000-0000-0000000000ab'").fetchone()
    lib[0].execute("delete from public.model_calls where conversation_id = '00000000-0000-0000-0000-0000000000ab'")
    assert row["citation_errors"] == ["made-up-2020:c9"]
