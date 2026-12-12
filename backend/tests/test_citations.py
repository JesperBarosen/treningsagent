"""Citation markers (#170, docs/research-library.md 7.2): validated against this
turn's tool results, unknown ones stripped and logged, a citations list
returned. Offline, with a fake Anthropic client and the in-memory library."""

import json

import pytest

import chat
import citations
import research
from conftest import FakeClient, make_message

SEARCH = {"type": "tool_use", "id": "toolu_s", "name": "search_research",
          "input": {"query": "taper before a race", "sport": "running", "categories": ["taper"]}}


@pytest.fixture
def lib_store(store, monkeypatch):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    store.library = research.MemoryLibrary.from_keys(["bosquet-2007", "wang-2023", "bell-2023"])
    return store


def turn(store, final_text: str, *tool_uses, question="Why taper?"):
    steps = [make_message("tool_use", [t]) for t in tool_uses]
    client = FakeClient(*steps, make_message("end_turn", [{"type": "text", "text": final_text}]))
    messages = [{"role": "user", "content": question}]
    return chat.run_turn_full(client, store, messages, "c1"), messages


def returned_ids(messages) -> list[str]:
    result = next(b for m in messages if isinstance(m["content"], list) for b in m["content"]
                  if b.get("type") == "tool_result")
    return [c["id"] for c in json.loads(result["content"])["claims"]]


def test_valid_markers_stay_and_come_back_as_citations(lib_store):
    # Which claims the search returns depends on the ranking; cite the first one it gives.
    probe, messages = turn(lib_store, "x", SEARCH)
    first = returned_ids(messages)[0]
    out, messages = turn(lib_store, f"A short taper helps. [[{first}]]", SEARCH)
    assert out.reply == f"A short taper helps. [[{first}]]"
    assert out.citations == [{"claim_id": first, "cite": "Bosquet 2007" if first.startswith("bosquet") else "Wang 2023",
                              "paper_key": first.split(":")[0], "evidence": "moderate"}]
    assert out.citation_errors == []
    assert "citation_errors" not in lib_store.model_calls[-1]


def test_unknown_markers_are_stripped_and_logged(lib_store):
    out, messages = turn(lib_store, "Tapering helps [[made-up-2020:c1]]. Rest too [[bell-2023:c9]].", SEARCH)
    assert out.reply == "Tapering helps. Rest too."
    assert out.citations == [] and out.citation_errors == ["made-up-2020:c1", "bell-2023:c9"]
    # Logged with the final model call only. The history keeps Claude's text
    # as returned: it is an append-only log, and only the reply is cleaned.
    assert lib_store.model_calls[-1]["citation_errors"] == ["made-up-2020:c1", "bell-2023:c9"]
    assert "citation_errors" not in lib_store.model_calls[0]
    assert messages[-1]["content"][0]["text"] == "Tapering helps [[made-up-2020:c1]]. Rest too [[bell-2023:c9]]."


def test_a_removed_marker_left_in_the_history_is_removed_again_next_turn(lib_store):
    _, earlier = turn(lib_store, "Tapering helps [[made-up-2020:c1]].", SEARCH)
    client = FakeClient(make_message("end_turn", [{"type": "text", "text": "Yes [[made-up-2020:c1]]."}]))
    messages = [*earlier, {"role": "user", "content": "Sure?"}]
    out = chat.run_turn_full(client, lib_store, messages, "c1")
    assert out.reply == "Yes." and out.citation_errors == ["made-up-2020:c1"]


def test_a_claim_cited_twice_is_listed_once(lib_store):
    _, messages = turn(lib_store, "x", SEARCH)
    a = returned_ids(messages)[0]
    out, _ = turn(lib_store, f"One [[{a}]]. Two [[{a}]]. Bad [[nope-2000:c1]] [[nope-2000:c1]].", SEARCH)
    assert [c["claim_id"] for c in out.citations] == [a]
    assert out.citation_errors == ["nope-2000:c1"]
    assert out.reply == f"One [[{a}]]. Two [[{a}]]. Bad."


def test_no_tool_results_means_every_marker_is_unknown(store):
    out, _ = turn(store, "Studies show tapering works [[bosquet-2007:c1]].")
    assert out.reply == "Studies show tapering works."
    assert out.citations == [] and out.citation_errors == ["bosquet-2007:c1"]
    assert store.model_calls[-1]["citation_errors"] == ["bosquet-2007:c1"]


def test_a_reply_without_markers_is_unchanged(store):
    out, _ = turn(store, "Logged your run. [not a marker] [[]]")
    assert out.reply == "Logged your run. [not a marker] [[]]"
    assert out.citations == [] and out.citation_errors == []


def test_markers_from_an_earlier_turn_do_not_count(lib_store):
    _, earlier = turn(lib_store, "x", SEARCH)
    a = returned_ids(earlier)[0]
    client = FakeClient(make_message("end_turn", [{"type": "text", "text": f"As before [[{a}]]."}]))
    messages = [*earlier, {"role": "user", "content": "And again?"}]
    out = chat.run_turn_full(client, lib_store, messages, "c1")
    assert out.citation_errors == [a] and out.reply == "As before."


def test_rule_sources_on_a_plan_result_are_valid_and_looked_up(lib_store):
    known = citations.turn_claims([{"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "t", "is_error": False,
         "content": json.dumps({"proposal": True, "rule_sources": {"L2": ["bell-2023:c1"],
                                                                   "L1a": ["frandsen-2025:c1"]}})}]}])
    text, cited, errors = citations.clean("Every 4th week is lighter [[bell-2023:c1]][[frandsen-2025:c1]].", known)
    assert errors == [] and cited == ["bell-2023:c1", "frandsen-2025:c1"]
    out = citations.resolve(lib_store, known, cited)
    # Bell is in the in-memory library; Frandsen isn't, so its cite comes from the key.
    assert out == [{"claim_id": "bell-2023:c1", "cite": "Bell 2023", "paper_key": "bell-2023", "evidence": "weak"},
                   {"claim_id": "frandsen-2025:c1", "cite": "Frandsen 2025", "paper_key": "frandsen-2025",
                    "evidence": None}]


def test_error_results_carry_no_valid_claims():
    known = citations.turn_claims([{"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "t", "is_error": True,
         "content": json.dumps({"claims": [{"id": "bell-2023:c1"}]})},
        {"type": "tool_result", "tool_use_id": "u", "content": "not json"}]}])
    assert known == {}


def test_a_failed_lookup_still_gives_a_chip():
    class Broken:
        def research_claims(self, ids):
            raise RuntimeError("database down")
    known = {"damsted-2019:c1": {"id": "damsted-2019:c1"}}
    assert citations.resolve(Broken(), known, ["damsted-2019:c1"]) == [
        {"claim_id": "damsted-2019:c1", "cite": "Damsted 2019", "paper_key": "damsted-2019", "evidence": None}]
