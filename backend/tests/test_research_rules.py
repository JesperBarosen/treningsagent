"""Batch 1 of the research library and the rules it backs (#169,
docs/research-library.md sections 3.3 and 7.1).

P25-P33 from docs/design-research.md section 1.7 are library papers, every
rule marked sourced in docs/training-plans.md section 5 has at least one claim
behind it, and plans.RULES names the same claims, so they can't drift apart.
"""

import re

import plans
import research_library as rl
import research_load

# P25-P33, docs/design-research.md section 1.7.
BATCH_1 = {"haddad-2017", "impellizzeri-2020", "bell-2023", "damsted-2018", "damsted-2019",
           "fredette-2022", "frandsen-2025", "fokkema-2020", "ardern-2016"}
# docs/training-plans.md section 5: the Status column.
# L3 and L8 got their sources in batch 2 (#172).
SOURCED = {"L0", "L1a", "L1b", "L2", "L3", "L5", "L6", "L7", "L8"}
NEEDS_SOURCE = {"L1c", "L2b", "L4", "L4b"}


def library() -> list[dict]:
    papers, errors = research_load.read_all()
    assert errors == []
    return papers


def small_library() -> list[dict]:
    claim = lambda cid, rules: {"id": cid, "text": "T.", "where": "R", "supports_rules": rules}
    return [
        {"key": "b-2020", "claims": [claim("c1", ["L1b"]), claim("c2", ["L1b", "L5"])]},
        {"key": "a-2019", "claims": [claim("c1", ["L1b"]), claim("c2", [])]},
        {"key": "c-2021", "claims": [claim("c1", [])]},
    ]


# --- rule_sources: which claims back each rule ---------------------------------------

def test_rule_sources_maps_each_rule_to_its_claims():
    assert rl.rule_sources(small_library()) == {
        "L1b": ["a-2019:c1", "b-2020:c1", "b-2020:c2"],
        "L5": ["b-2020:c2"],
    }


def test_rule_sources_leaves_out_rules_nobody_supports():
    assert rl.rule_sources([]) == {}
    assert "L4" not in rl.rule_sources(small_library())


def test_rule_sources_matches_what_the_loader_writes():
    """The same pairs go into the rule_sources table (research_load.paper_rows)."""
    from_loader: dict[str, list[str]] = {}
    for paper in library():
        for s in research_load.paper_rows(paper)[2]:
            from_loader.setdefault(s["rule_key"], []).append(s["claim_id"])
    assert rl.rule_sources(library()) == {k: sorted(v) for k, v in from_loader.items()}


# --- The papers in batch 1 -------------------------------------------------------------

def test_batch_1_is_in_the_library():
    assert BATCH_1 <= {p["key"] for p in library()}


def test_batch_1_papers_are_complete_and_reviewed():
    for p in (p for p in library() if p["key"] in BATCH_1):
        assert isinstance(p.get("pmid"), str) and re.fullmatch(r"[0-9]+", p["pmid"]), p["key"]
        assert p.get("doi"), p["key"]
        assert p.get("reviewed_by") and p.get("reviewed_on"), p["key"]


def test_frandsen_backs_the_single_run_rule():
    [frandsen] = [p for p in library() if p["key"] == "frandsen-2025"]
    assert frandsen["study_type"] == "prospective_cohort" and frandsen["evidence"] == "strong"
    assert frandsen["sample_size"] == 5205 and "running" in frandsen["sports"]
    rules = {r for c in frandsen["claims"] for r in c.get("supports_rules", [])}
    assert {"L1a", "L5"} <= rules


def test_every_sourced_rule_has_a_claim_and_no_open_rule_has_one():
    sources = rl.rule_sources(library())
    assert SOURCED <= set(sources), f"no claim for {sorted(SOURCED - set(sources))}"
    assert not NEEDS_SOURCE & set(sources), "a rule marked needs source has a claim"


# --- plans.RULES names its sources -----------------------------------------------------

def test_every_rule_has_a_sources_list():
    for key, rule in plans.RULES.items():
        assert isinstance(rule.get("sources"), list), key


def test_sourced_rules_name_the_same_claims_as_the_library():
    sources = rl.rule_sources(library())
    for key, rule in plans.RULES.items():
        if rule["status"] == "sourced":
            assert rule["sources"] == sources[rule["rule"]], key


def test_rules_without_a_source_cite_nothing():
    for key, rule in plans.RULES.items():
        if rule["status"] != "sourced":
            assert rule["sources"] == [], key


def test_every_cited_claim_exists():
    claim_ids = {f"{p['key']}:{c['id']}" for p in library() for c in p["claims"]}
    for key, rule in plans.RULES.items():
        assert set(rule["sources"]) <= claim_ids, key


# --- Batch 2: taper and intensity (#172) -----------------------------------------------

BATCH_2 = {"bosquet-2007", "wang-2023", "munoz-2014"}


def paper(key: str) -> dict:
    [p] = [p for p in library() if p["key"] == key]
    return p


def rules_of(p: dict) -> set[str]:
    return {r for c in p["claims"] for r in c.get("supports_rules", [])}


def test_batch_2_is_in_the_library_complete_and_reviewed():
    assert BATCH_2 <= {p["key"] for p in library()}
    for key in BATCH_2:
        p = paper(key)
        assert isinstance(p.get("pmid"), str) and re.fullmatch(r"[0-9]+", p["pmid"]), key
        assert p.get("doi") and p.get("reviewed_by") and p.get("reviewed_on"), key
        assert "running" in p["sports"], key


def test_the_taper_papers_back_l3():
    for key in ("bosquet-2007", "wang-2023"):
        p = paper(key)
        assert p["study_type"] == "meta_analysis" and "taper" in p["categories"], key
        assert rules_of(p) == {"L3"}, key
    assert paper("bosquet-2007")["sample_size"] == 27  # studies
    assert paper("wang-2023")["sample_size"] == 14
    assert paper("wang-2023")["open_access"] is True


def test_the_intensity_paper_backs_l8():
    p = paper("munoz-2014")
    assert p["study_type"] == "rct" and p["sample_size"] == 30 and p["evidence"] == "weak"
    assert "intensity" in p["categories"] and rules_of(p) == {"L8"}


def test_every_sourced_rule_names_a_principle():
    """docs/design-research.md: P34-P36 for the batch 2 papers."""
    for key, rule in plans.RULES.items():
        if rule["status"] == "sourced":
            assert re.search(r"P\d+", rule["source"]), key
    assert "P34" in plans.RULES["taper_weeks"]["source"] and "P35" in plans.RULES["taper_factor"]["source"]
    assert "P36" in plans.RULES["easy_share_min"]["source"]
