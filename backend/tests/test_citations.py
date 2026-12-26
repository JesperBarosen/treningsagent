"""Citations (#170, docs/research-library.md 7.2): the API's citations of this
turn's search results become [[id]] markers in the reply and a citations
list; citations of anything else are dropped and logged. Offline, with a fake
Anthropic client and the in-memory library."""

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


def cites(source: str) -> list[dict]:
    """One search_result_location citation, as the API returns it."""
    return [{"type": "search_result_location", "source": source, "title": "t", "cited_text": "c",
             "search_result_index": 0, "start_block_index": 1, "end_block_index": 2}]


def text(t: str, source: str | None = None) -> dict:
    return {"type": "text", "text": t, **({"citations": cites(source)} if source else {})}


def turn(store, final: list[dict] | str, *tool_uses, question="Why taper?"):
    steps = [make_message("tool_use", [t]) for t in tool_uses]
    blocks = [text(final)] if isinstance(final, str) else final
    client = FakeClient(*steps, make_message("end_turn", blocks))
    messages = [{"role": "user", "content": question}]
    return chat.run_turn_full(client, store, messages, "c1"), messages


def returned_ids(messages) -> list[str]:
    result = next(b for m in messages if isinstance(m["content"], list) for b in m["content"]
                  if b.get("type") == "tool_result")
    return [b["source"] for b in result["content"]]


def first_source(store) -> str:
    # Which claims the search returns depends on the ranking; cite the first one it gives.
    _, messages = turn(store, "x", SEARCH)
    return returned_ids(messages)[0]


def test_the_search_result_holds_only_search_results_and_its_notes_come_after(lib_store):
    _, messages = turn(lib_store, "x", SEARCH)
    results = messages[2]["content"]
    assert results[0]["type"] == "tool_result"
    assert results[0]["content"] and all(b["type"] == "search_result" for b in results[0]["content"])
    # The search's facts (keyword search here: no Voyage key) follow the tool results.
    assert [b["type"] for b in results[1:]] == ["text"]
    assert research.NOTE_FULL_TEXT in results[1]["text"]


def test_searches_next_to_another_tool_keep_a_valid_order_and_the_cached_prefix(lib_store):
    other = {"type": "tool_use", "id": "toolu_h", "name": "get_history", "input": {}}
    second = {**SEARCH, "id": "toolu_s2", "input": {"query": "deload every few weeks", "sport": "running"}}
    client = FakeClient(make_message("tool_use", [SEARCH, other, second]),
                        make_message("end_turn", [text("Done.")]))
    messages = [{"role": "user", "content": "Why taper, and what did I run?"}]
    chat.run_turn_full(client, lib_store, messages, "c1")
    step = messages[2]["content"]
    # Every tool_result first, in the order of the calls, then the notes as text.
    assert [b["type"] for b in step] == ["tool_result", "tool_result", "tool_result", "text", "text"]
    assert [b["tool_use_id"] for b in step[:3]] == ["toolu_s", "toolu_h", "toolu_s2"]
    assert isinstance(step[1]["content"], str)  # get_history keeps its JSON text
    # Each note names its search by position, never by the query.
    assert step[3]["text"].startswith("[Notes from the app on the 1st search_research result above: ")
    assert step[4]["text"].startswith("[Notes from the app on the 2nd search_research result above: ")
    assert not any(q in b["text"] for b in step[3:] for q in ("taper before a race", "deload every"))
    # The second request starts with the first one's messages, unchanged.
    first, then = client.requests
    assert then[:len(first)] == first


def test_the_over_cap_note_states_the_cap_used():
    result = {"claims": [{}], "cap": 3, "left_out": {"below_threshold": 0, "over_cap": 2}}
    assert research.search_notes(result)[0].startswith("Left out to keep this short (at most 3, and 2 per paper)")


def test_an_api_citation_becomes_a_marker_after_the_cited_block_and_a_citation(lib_store):
    first = first_source(lib_store)
    out, messages = turn(lib_store, [text("One review found "), text("a short taper helps", first),
                                     text(". Take it as a guide.")], SEARCH)
    assert out.reply == f"One review found a short taper helps [[{first}]]. Take it as a guide."
    assert out.citations == [{"claim_id": first, "cite": "Bosquet 2007" if first.startswith("bosquet") else "Wang 2023",
                              "paper_key": first.split(":")[0], "evidence": "moderate"}]
    assert out.citation_errors == [] and "citation_errors" not in lib_store.model_calls[-1]
    # The history keeps Claude's blocks as returned, citations included.
    assert messages[-1]["content"][1]["citations"][0]["source"] == first


def test_the_marker_goes_before_the_sentence_end_of_a_block_that_ends_one(lib_store):
    first = first_source(lib_store)
    out, _ = turn(lib_store, [text("A short taper helps.\n\n", first), text("Next.")], SEARCH)
    assert out.reply == f"A short taper helps [[{first}]].\n\nNext."


def test_a_block_ending_mid_sentence_gets_its_marker_at_the_sentence_end(lib_store):
    a = first_source(lib_store)
    out, _ = turn(lib_store, [text("Keep "), text("intensity and frequency", a),
                              text(" the same while cutting volume by 1.3% or so. Then race.")], SEARCH)
    assert out.reply == f"Keep intensity and frequency the same while cutting volume by 1.3% or so [[{a}]]. Then race."
    # A line break ends a sentence too (a list item without a full stop).
    out, _ = turn(lib_store, [text("- "), text("two weeks", a), text(" of taper\n- rest")], SEARCH)
    assert out.reply == f"- two weeks of taper [[{a}]]\n- rest"
    # No sentence end after it: the marker goes at the end of the reply.
    out, _ = turn(lib_store, [text("Taper "), text("two weeks", a), text(" before it  ")], SEARCH)
    assert out.reply == f"Taper two weeks before it [[{a}]]  "
    # A sentence that ends inside Markdown bold or a curly quote still ends there.
    out, _ = turn(lib_store, [text("**"), text("Taper two weeks", a), text(".** Then race.")], SEARCH)
    assert out.reply == f"**Taper two weeks [[{a}]].** Then race."
    out, _ = turn(lib_store, [text("\u201c"), text("Taper two weeks", a), text(".\u201d Then race.")], SEARCH)
    assert out.reply == f"\u201cTaper two weeks [[{a}]].\u201d Then race."
    # An abbreviation is not a sentence end; a unit at the end of a sentence is.
    out, _ = turn(lib_store, [text("Keep "), text("intensity", a), text(" the same, e.g. intervals at race pace. Rest.")],
                  SEARCH)
    assert out.reply == f"Keep intensity the same, e.g. intervals at race pace [[{a}]]. Rest."
    out, _ = turn(lib_store, [text("Bosquet et al. found "), text("a two-week taper", a), text(" works. Rest.")], SEARCH)
    assert out.reply == f"Bosquet et al. found a two-week taper works [[{a}]]. Rest."
    out, _ = turn(lib_store, [text("Grow "), text("the long run", a), text(" to about 15 km. Rest.")], SEARCH)
    assert out.reply == f"Grow the long run to about 15 km [[{a}]]. Rest."


def test_two_cited_blocks_in_one_sentence_share_its_end_once_each(lib_store):
    _, messages = turn(lib_store, "x", SEARCH)
    a, b = returned_ids(messages)[:2]
    out, _ = turn(lib_store, [text("Cut volume", a), text(" but keep intensity", b), text(" and volume", a),
                              text(". Done.")], SEARCH)
    assert out.reply == f"Cut volume but keep intensity and volume [[{a}]] [[{b}]]. Done."
    assert [c["claim_id"] for c in out.citations] == [a, b]


def test_a_citation_of_a_source_no_tool_returned_is_dropped_and_logged(lib_store):
    out, messages = turn(lib_store, [text("Tapering helps", "made-up-2020:c1"), text(".")], SEARCH)
    assert out.reply == "Tapering helps."
    assert out.citations == [] and out.citation_errors == ["made-up-2020:c1"]
    # Logged with the final model call only.
    assert lib_store.model_calls[-1]["citation_errors"] == ["made-up-2020:c1"]
    assert "citation_errors" not in lib_store.model_calls[0]


def test_a_source_cited_twice_is_listed_once(lib_store):
    a = first_source(lib_store)
    out, _ = turn(lib_store, [text("One", a), text(". Two", a), text(".")], SEARCH)
    assert out.reply == f"One [[{a}]]. Two [[{a}]]."
    assert [c["claim_id"] for c in out.citations] == [a]


def test_sources_from_an_earlier_turn_do_not_count(lib_store):
    a = first_source(lib_store)
    _, earlier = turn(lib_store, [text("Yes", a)], SEARCH)
    client = FakeClient(make_message("end_turn", [text("As before", a), text(".")]))
    messages = [*earlier, {"role": "user", "content": "And again?"}]
    out = chat.run_turn_full(client, lib_store, messages, "c1")
    assert out.citation_errors == [a] and out.reply == "As before." and out.citations == []


def test_a_marker_the_coach_writes_itself_for_an_unknown_id_is_removed(lib_store):
    out, messages = turn(lib_store, "Tapering helps [[made-up-2020:c1]]. Rest too [[bell-2023:c9]].", SEARCH)
    assert out.reply == "Tapering helps. Rest too."
    assert out.citation_errors == ["made-up-2020:c1", "bell-2023:c9"]
    assert messages[-1]["content"][0]["text"] == "Tapering helps [[made-up-2020:c1]]. Rest too [[bell-2023:c9]]."


def test_a_marker_the_coach_writes_for_a_returned_source_is_removed_too(lib_store):
    # Chips come only from the API's citations: a marker the coach writes
    # itself, even for a claim the search returned, is no chip and no error.
    a = first_source(lib_store)
    out, _ = turn(lib_store, f"Tapering helps [[{a}]].", SEARCH)
    assert out.reply == "Tapering helps." and out.citations == [] and out.citation_errors == []
    # Next to an API citation of the same source it gives no second chip.
    out, _ = turn(lib_store, [text(f"Tapering [[{a}]] helps", a), text(".")], SEARCH)
    assert out.reply == f"Tapering helps [[{a}]]." and [c["claim_id"] for c in out.citations] == [a]


def test_a_marker_split_across_blocks_is_removed_and_never_crashes(lib_store):
    a = first_source(lib_store)
    # The coach's own marker for an unknown id, split by a citation edge.
    out, _ = turn(lib_store, [text("Tapering helps [[made-up"), text("-2020:c1]]", a), text(". Rest.")], SEARCH)
    assert out.reply == f"Tapering helps [[{a}]]. Rest."
    assert [c["claim_id"] for c in out.citations] == [a] and out.citation_errors == ["made-up-2020:c1"]
    # A cited block that ends inside the split marker.
    out, _ = turn(lib_store, [text("Tapering helps [[made", a), text("-up-2020:c1]]. Rest.")], SEARCH)
    assert out.reply == f"Tapering helps [[{a}]]. Rest."


def test_no_tool_results_means_every_marker_is_unknown(store):
    out, _ = turn(store, "Studies show tapering works [[bosquet-2007:c1]].")
    assert out.reply == "Studies show tapering works."
    assert out.citations == [] and out.citation_errors == ["bosquet-2007:c1"]
    assert store.model_calls[-1]["citation_errors"] == ["bosquet-2007:c1"]


def test_a_reply_without_markers_is_unchanged(store):
    out, _ = turn(store, "Logged your run. [not a marker] [[]]")
    assert out.reply == "Logged your run. [not a marker] [[]]"
    assert out.citations == [] and out.citation_errors == []


def test_a_cited_claim_gets_its_chip_from_the_search_even_without_a_lookup(lib_store):
    a = first_source(lib_store)
    lib_store.library.research_claims = lambda ids: pytest.fail("the search already said what the chip needs")
    out, _ = turn(lib_store, [text("Yes", a)], SEARCH)
    assert out.citations[0]["cite"] and out.citations[0]["evidence"] == "moderate"


def test_a_cited_live_paper_becomes_a_live_chip_through_the_loop(store, monkeypatch):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    paper = {"id": "pmid:90000004", "cite": "Metason 2019", "title": "Altitude and running economy",
             "journal": "Test Journal", "year": 2019, "publication_type": "meta-analysis", "grade": "review",
             "doi": None, "link": "https://pubmed.ncbi.nlm.nih.gov/90000004/",
             "abstract": "<untrusted_abstract>Runners improved.</untrusted_abstract>"}
    store.library = research.MemoryLibrary([])
    store.live_search = lambda q: [paper]
    store.claim_live_search = lambda limit, since: True
    altitude = {**SEARCH, "input": {"query": "altitude training"}}
    out, messages = turn(store, [text("A 2019 review I found, not yet checked by us, says "),
                                 text("runners improved", "pmid:90000004"), text(".")], altitude)
    [result] = [b for b in messages[2]["content"] if b["type"] == "tool_result"]
    assert [b["source"] for b in result["content"]] == ["pmid:90000004"]
    assert out.reply.endswith("runners improved [[pmid:90000004]].")
    assert out.citations == [{"claim_id": "pmid:90000004", "cite": "Metason 2019", "paper_key": "pmid:90000004",
                              "evidence": None, "live": True, "title": "Altitude and running economy",
                              "journal": "Test Journal", "year": 2019, "publication_type": "meta-analysis",
                              "grade": "review", "link": "https://pubmed.ncbi.nlm.nih.gov/90000004/"}]


def test_rule_sources_on_a_plan_result_are_no_error_and_looked_up(lib_store):
    known = citations.turn_claims([{"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "t", "is_error": False,
         "content": json.dumps({"proposal": True, "rule_sources": {"L2": ["bell-2023:c1"],
                                                                   "L1a": ["frandsen-2025:c1"]}})}]}])
    # The plan card shows these chips (from rule_sources); a marker the coach
    # writes for one is removed from the reply, and is no citation error.
    reply, cited, errors = citations.reply_text([text("Every 4th week is lighter [[bell-2023:c1]][[frandsen-2025:c1]].")],
                                                known)
    assert reply == "Every 4th week is lighter." and errors == [] and cited == []
    cited = ["bell-2023:c1", "frandsen-2025:c1"]
    out = citations.resolve(lib_store, known, cited)
    # Bell is in the in-memory library; Frandsen isn't, so its cite comes from the key.
    assert out == [{"claim_id": "bell-2023:c1", "cite": "Bell 2023", "paper_key": "bell-2023", "evidence": "weak"},
                   {"claim_id": "frandsen-2025:c1", "cite": "Frandsen 2025", "paper_key": "frandsen-2025",
                    "evidence": None}]


def test_error_results_carry_no_valid_claims():
    found = [{"type": "search_result", "source": "bell-2023:c1", "title": "Bell 2023",
              "content": [{"type": "text", "text": "x"}], "citations": {"enabled": True}}]
    known = citations.turn_claims([{"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "t", "is_error": True, "content": found},
        {"type": "tool_result", "tool_use_id": "u", "content": "not json"},
        {"type": "text", "text": "[Notes from the app]"}]}])
    assert known == {}


def test_a_failed_lookup_still_gives_a_chip():
    class Broken:
        def research_claims(self, ids):
            raise RuntimeError("database down")
    known = {"damsted-2019:c1": {"id": "damsted-2019:c1"}}
    assert citations.resolve(Broken(), known, ["damsted-2019:c1"]) == [
        {"claim_id": "damsted-2019:c1", "cite": "Damsted 2019", "paper_key": "damsted-2019", "evidence": None}]


# --- A pasted source sentence -------------------------------------------------------------------

CLAIM = "In the first two days after a leg session, runners had sorer and weaker legs and runs felt harder. Easy running was barely affected."
CID = "carvalho-silva-2022:c1"


def cited(text):
    return {"type": "text", "text": text, "citations": [{"source": CID, "cited_text": CLAIM}]}


def plain(text):
    return {"type": "text", "text": text}


PASTE = "In the first two days after a leg session, runners had sorer and weaker legs and runs felt harder"


@pytest.mark.parametrize("blocks, reply", [
    # A whole sentence after a whole sentence, with the full stop after it, inside it, or in brackets.
    ([plain("Beina er ofte sårere i to dager "), cited(PASTE), plain(". Løp rolig.")], "Beina er ofte sårere i to dager [[X]]. Løp rolig."),
    ([plain("Beina er ofte sårere i to dager "), cited(PASTE + "."), plain(" Løp rolig.")], "Beina er ofte sårere i to dager [[X]]. Løp rolig."),
    ([plain("Beina er ofte sårere i to dager ("), cited(PASTE + "."), plain("). Løp rolig.")], "Beina er ofte sårere i to dager [[X]]. Løp rolig."),
    ([plain("Beina er ofte sårere i to dager "), cited(PASTE)], "Beina er ofte sårere i to dager [[X]]"),
    ([plain("Løping blir ofte litt tyngre etter styrke "), cited("runs felt harder. Easy running was barely affected."), plain(" Løp rolig.")],
     "Løping blir ofte litt tyngre etter styrke [[X]]. Løp rolig."),
    # Part of the coach's own sentence, the only sentence, or the coach's own words: nothing changes.
    ([plain("One review found that "), cited(PASTE[0].lower() + PASTE[1:]), plain(".")],
     "One review found that " + PASTE[0].lower() + PASTE[1:] + " [[X]]."),
    ([plain("One review found that "), cited("Easy running was barely affected"), plain(".")],
     "One review found that Easy running was barely affected [[X]]."),
    ([plain("One review looked at this. "), cited(PASTE + "."), plain(" Run easy.")], "One review looked at this. " + PASTE + " [[X]]. Run easy."),
    ([plain("What it says:\n- "), cited(PASTE), plain(".")], "What it says:\n- " + PASTE + " [[X]]."),
    ([plain("Husk dette "), cited("Beina blir sårere i to dager etter en tung økt"), plain(".")],
     "Husk dette Beina blir sårere i to dager etter en tung økt [[X]]."),
    ([plain("One review of 19 small studies shows "), cited(PASTE), plain(".")], "One review of 19 small studies shows " + PASTE + " [[X]]."),
    ([plain("Forskningen på dette tyder på at "), cited(PASTE), plain(".")], "Forskningen på dette tyder på at " + PASTE + " [[X]]."),
    ([plain("Easy runs help. ("), cited(PASTE + "."), plain(") So run easy.")], "Easy runs help [[X]]. So run easy."),
    ([plain("In male runners "), cited("runs felt harder. Easy running was barely affected."), plain(" Run easy.")],
     "In male runners runs felt harder. Easy running was barely affected [[X]]. Run easy."),
    ([cited("Beina er sårere i to dager"), plain(" ("), cited(PASTE + "."), plain(") Løp rolig.")], "Beina er sårere i to dager [[X]]. Løp rolig."),
    # A longer sentence that is not complete either.
    ([plain("One review of 19 small studies indicates "), cited(PASTE), plain(".")], "One review of 19 small studies indicates " + PASTE + " [[X]]."),
    ([plain("In a study of male runners with little experience "), cited("runs felt harder. Easy running was barely affected."), plain(" Run easy.")],
     "In a study of male runners with little experience runs felt harder. Easy running was barely affected [[X]]. Run easy."),
    # The space that a cited block leaves out.
    ([cited(PASTE + "."), plain("Run easy.")], PASTE + " [[X]]. Run easy."),
])
def test_a_source_sentence_pasted_after_the_coachs_own_is_left_out(blocks, reply):
    before = json.dumps(blocks)
    text, ids, errors = citations.reply_text(blocks, {CID: {"id": CID}})
    assert text == reply.replace("X", CID) and ids == [CID] and errors == []
    assert json.dumps(blocks) == before  # the history keeps what Claude sent
