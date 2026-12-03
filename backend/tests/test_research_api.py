"""GET /research/claims/{id} and GET /research/rules (#171): the paper sheet
behind a citation chip, and the sources behind plan rules."""

import pytest
from fastapi.testclient import TestClient

import api
import plans

BOSQUET = {
    "claim_id": "bosquet-2007:c2", "claim": "A taper of 8 to 14 days improved performance.",
    "claim_evidence": "strong", "paper_key": "bosquet-2007", "title": "Effects of tapering on performance",
    "authors": ["Bosquet L", "Montpetit J"], "year": 2007, "journal": "Med Sci Sports Exerc",
    "doi": "10.1249/mss.0b013e318060a5ba", "pmid": "17762369", "url": "https://example.org/bosquet",
    "study_type": "meta_analysis", "sample_size": 182, "population": "trained athletes",
    "evidence": "strong", "evidence_reason": "A meta-analysis of 27 studies.",
    "summary": "Pooled taper studies.", "limits": "Mostly small studies.",
}


class Library:
    def __init__(self, *rows):
        self.rows = {r["claim_id"]: r for r in rows}

    def research_paper(self, claim_id):
        return self.rows.get(claim_id)


@pytest.fixture
def http(store):
    api.app.dependency_overrides[api.get_store] = lambda: store
    yield TestClient(api.app)
    api.app.dependency_overrides.clear()


def test_claim_returns_the_paper_with_a_cite_and_a_pubmed_link(http, store):
    store.library = Library(BOSQUET)

    res = http.get("/research/claims/bosquet-2007:c2")

    assert res.status_code == 200
    body = res.json()
    assert body["cite"] == "Bosquet 2007"
    assert body["link"] == "https://pubmed.ncbi.nlm.nih.gov/17762369/"
    assert body["claim"].startswith("A taper")
    assert body["evidence_reason"] == "A meta-analysis of 27 studies."


def test_link_falls_back_to_the_doi_then_the_url(http, store):
    store.library = Library({**BOSQUET, "pmid": None}, {**BOSQUET, "claim_id": "bosquet-2007:c3", "pmid": None, "doi": None})

    assert http.get("/research/claims/bosquet-2007:c2").json()["link"] == "https://doi.org/10.1249/mss.0b013e318060a5ba"
    assert http.get("/research/claims/bosquet-2007:c3").json()["link"] == "https://example.org/bosquet"


def test_cite_keeps_a_surname_of_several_words(http, store):
    store.library = Library({**BOSQUET, "authors": ["Van der Berg J"]})

    assert http.get("/research/claims/bosquet-2007:c2").json()["cite"] == "Van der Berg 2007"


def test_unknown_claim_is_404_and_a_malformed_id_is_422(http, store):
    store.library = Library(BOSQUET)

    assert http.get("/research/claims/nobody-2000:c1").status_code == 404
    assert http.get("/research/claims/DROP TABLE").status_code == 422


def test_rules_list_only_sourced_rules_with_their_claims(http):
    rules = http.get("/research/rules").json()["rules"]

    assert set(rules) == set(plans.rule_sources())
    assert rules["L1a"]["sources"] == ["frandsen-2025:c1"]
    assert "10%" in rules["L1a"]["text"]
    # L3 has two entries (length and size of the taper): one rule, both texts, no repeated claims.
    assert "2 weeks" in rules["L3"]["text"] and "60%" in rules["L3"]["text"]
    assert len(rules["L3"]["sources"]) == len(set(rules["L3"]["sources"]))
    assert "max_hard_days_in_a_row" not in rules
