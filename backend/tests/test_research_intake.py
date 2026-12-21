"""The library intake queue and the draft script (docs/research-library.md 9), offline:
a fake reranker, Europe PMC through a fake transport, a fake store and a fake Claude."""

import contextlib
import json
import re
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

import db
import europepmc
import research
import research_intake as ri
import research_library as rl
import research_load
from evals.retrieval import runner

FIXTURES = Path(__file__).parent / "fixtures" / "europepmc"


def recorded(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def http(reply: dict) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200, json=reply)))


class Reranker:
    """Scores the live papers by position: the first call's documents get `scores` in order."""
    model = "fake"

    def __init__(self, scores):
        self.scores = scores

    def rerank(self, query, documents):
        return list(self.scores[:len(documents)])


class IntakeStore:
    """A store with no library claims, live papers from a recorded Europe PMC
    reply, and an in-memory intake queue like the SQL function's."""

    def __init__(self, fixture="altitude", library_pmids=(), fail=False):
        self.reply, self.library, self.fail = recorded(fixture), set(library_pmids), fail
        self.queue: dict[str, dict] = {}
        self.writes = []
        self.calls = 0

    def search_research(self, query, embedding, sports, categories, k):
        return []

    def get_profile(self):
        return None

    def claim_live_search(self, limit, since):
        return True

    def live_search(self, query):
        return europepmc.search(query, http=http(self.reply))

    def queue_research_intake(self, pmids, scores, topic):
        """One call per search, like the SQL function: it skips library papers itself."""
        if self.fail:
            raise RuntimeError("database is down")
        self.calls += 1
        for pmid, score in zip(pmids, scores):
            if pmid in self.library:
                continue
            self.writes.append((pmid, score, topic))
            row = self.queue.setdefault(pmid, {"score": 0.0, "times_seen": 0, "topic": topic})
            row["score"] = max(row["score"], score)
            row["times_seen"] += 1


def run(store, scores, query="altitude training", sport="running", categories=None):
    return research.search(store, query, sport, categories, reranker=Reranker(scores), use_env=False)


def ids(result) -> list[str]:
    return [p["id"] for p in result["live"]]


# --- L1: what is queued ------------------------------------------------------------

def test_a_paper_is_queued_at_the_intake_threshold_and_not_just_under_it():
    store = IntakeStore()
    # The search returns pmid:90000004 (meta-analysis), 90000003 (systematic review), 90000002 (RCT).
    run(store, [0.7, 0.69, 0.5])
    assert [w[0] for w in store.writes] == ["90000004"] and store.queue["90000004"]["score"] == 0.7


def test_the_coach_gets_the_same_live_papers_as_before():
    queued, plain = IntakeStore(), IntakeStore()
    plain.queue_research_intake = None  # a store without a queue: the old behaviour
    a, b = run(queued, [0.9, 0.6, 0.4]), run(plain, [0.9, 0.6, 0.4])
    assert ids(a) == ids(b) == ["pmid:90000004", "pmid:90000003"]
    assert a == b and queued.writes and a["live"][0]["id"] == "pmid:90000004"


def test_a_narrative_paper_is_not_queued_and_nor_is_a_retracted_one():
    # only-weak holds papers that are not a review, trial or guideline.
    weak = IntakeStore("only-weak")
    run(weak, [0.95, 0.95, 0.95])
    assert weak.writes == []
    # Europe PMC drops the retracted papers (90000005 retracted, 90000006 retracted later) before the rerank.
    store = IntakeStore()
    run(store, [0.9, 0.9, 0.9])
    assert {w[0] for w in store.writes} == {"90000004", "90000003", "90000002"}
    assert not {"90000005", "90000006"} & {w[0] for w in store.writes}
    retracted = ri.eligible({"publication_type": "narrative review"}, 0.99)
    assert retracted is False


def test_a_paper_already_in_the_library_is_not_queued():
    store = IntakeStore(library_pmids={"90000004"})
    run(store, [0.9, 0.8, 0.1])
    assert [w[0] for w in store.writes] == ["90000003"]


def test_a_second_sighting_counts_and_keeps_the_highest_score():
    store = IntakeStore()
    run(store, [0.8, 0.1, 0.1])
    store.live_used = False  # the next message
    run(store, [0.75, 0.1, 0.1])
    store.live_used = False
    run(store, [0.9, 0.1, 0.1])
    assert store.queue["90000004"]["times_seen"] == 3 and store.queue["90000004"]["score"] == 0.9


def test_a_database_error_leaves_the_search_result_unchanged(caplog):
    broken, fine = IntakeStore(fail=True), IntakeStore()
    out = run(broken, [0.9, 0.9, 0.9])
    assert out == run(fine, [0.9, 0.9, 0.9]) and ids(out)
    assert "could not queue" in caplog.text


def test_a_store_without_the_queue_changes_nothing():
    class Bare(IntakeStore):
        queue_research_intake = None

    assert ids(run(Bare(), [0.9, 0.9, 0.9]))


# --- L8: one batched call, and a slow database cannot hold up the reply ----------------

def test_the_whole_search_is_one_queue_call():
    store = IntakeStore()
    run(store, [0.9, 0.8, 0.7])
    assert store.calls == 1 and len(store.writes) == 3


def test_the_queue_runs_inline_with_no_thread_and_the_pmids_sorted(monkeypatch):
    import threading
    monkeypatch.setattr(threading.Thread, "start", lambda self: pytest.fail("the queue must not start a thread"))
    store = IntakeStore()
    run(store, [0.9, 0.8, 0.7])
    pmids = [w[0] for w in store.writes]
    assert pmids == sorted(pmids) and len(pmids) == 3
    assert not hasattr(ri, "QUEUE_DEADLINE_S") and "threading" not in Path(ri.__file__).read_text("utf-8")


class TxConn:
    """A fake connection that models what psycopg does with a transaction: `set local`
    values end with it, and an error inside it rolls it back before the next statement."""

    def __init__(self, fail_on=None):
        self.in_tx, self.role, self.timeout, self.sent = False, None, None, []
        self.fail_on = fail_on

    @contextlib.contextmanager
    def transaction(self):
        assert not self.in_tx, "a transaction was left open"
        self.in_tx = True
        try:
            yield
        finally:
            self.in_tx, self.role, self.timeout = False, None, None  # commit or rollback: local settings end

    def execute(self, sql, params=None):
        assert self.in_tx, "a statement outside a transaction"
        self.sent.append(sql)
        if self.fail_on and self.fail_on in sql:
            raise db.psycopg.errors.QueryCanceled("canceling statement due to statement timeout")
        if sql.startswith("set local statement_timeout"):
            self.timeout = sql.split("'")[1]
        if sql.startswith("set local role"):
            self.role = "authenticated"
        return SimpleNamespace(fetchone=lambda: {}, fetchall=lambda: [])


def test_the_queue_sets_a_1_second_timeout_and_never_the_users_role():
    conn = TxConn()
    db.PostgresStore(conn, "u").queue_research_intake(["1"], [0.8], "running")
    assert db.PostgresStore.QUEUE_TIMEOUT == "1s"
    assert conn.sent[0] == "set local statement_timeout = '1s'"
    assert "private.queue_research_intake" in conn.sent[1] and "set local role" not in " ".join(conn.sent)


def test_a_timeout_in_the_queue_rolls_back_and_the_next_store_call_works():
    conn = TxConn(fail_on="private.queue_research_intake")
    store = db.PostgresStore(conn, "u")
    with pytest.raises(db.psycopg.errors.QueryCanceled):
        store.queue_research_intake(["1"], [0.8], "running")
    # The transaction is closed and nothing local lingers: no 1 s timeout, no role.
    assert (conn.in_tx, conn.role, conn.timeout) == (False, None, None)
    store.suggest_paper("90000001", "A title")  # the next call on the same connection, as the user
    assert conn.sent[-1].startswith("insert into public.research_suggestions") and conn.role is None


def test_search_logs_a_queue_timeout_without_query_text_and_the_next_call_works(caplog):
    conn = TxConn(fail_on="private.queue_research_intake")
    real = db.PostgresStore(conn, "u")

    class Store(IntakeStore):
        def queue_research_intake(self, pmids, scores, topic):
            real.queue_research_intake(pmids, scores, topic)

    store = Store()
    out = run(store, [0.9, 0.9, 0.9], query="my calf pain after altitude training")
    assert ids(out) and "could not queue" in caplog.text and "QueryCanceled" in caplog.text
    assert "calf" not in caplog.text and "select private" not in caplog.text
    assert not conn.in_tx and conn.role is None
    real.suggest_paper("90000001", "A title")
    assert conn.sent[-1].startswith("insert into public.research_suggestions")


# --- L7: no client can call the queue function (the DB version runs in CI) ------------

MIGRATION = Path(__file__).parents[2] / "supabase" / "migrations" / "20261221120000_research_intake.sql"


def test_the_migration_puts_the_function_where_no_client_can_call_it():
    sql = MIGRATION.read_text("utf-8")
    code = "\n".join(line.split("--")[0] for line in sql.splitlines())
    assert "create function private.queue_research_intake(" in code
    assert "public.queue_research_intake" not in code
    assert re.search(r"revoke all on function private\.queue_research_intake\([^)]*\)\s+from public, anon, authenticated;", code)
    assert not re.search(r"grant\s+(execute|usage|all)[^;]*(private|queue_research_intake)", code)
    assert "revoke all on schema private from public, anon, authenticated" in code
    assert not re.search(r"grant\s+(select|insert|update|delete|all)[^;]*research_intake", code)
    assert "set search_path = ''" in code and "security definer" in code


def test_the_migration_lists_match_the_library():
    code = MIGRATION.read_text("utf-8")
    sports = re.search(r"sport <> all \(array\[([^\]]*)\]", code).group(1)
    cats = re.search(r"cat <> all \(array\[([^\]]*)\]", code, re.S).group(1)
    quoted = lambda s: re.findall(r"'([a-z_]+)'", s)  # noqa: E731
    assert set(quoted(sports)) == set(rl.SPORTS) and set(quoted(cats)) == set(rl.CATEGORIES)


def test_the_backend_never_asks_the_signed_in_role_for_the_queue():
    source = (Path(db.__file__)).read_text("utf-8")
    body = source.split("def queue_research_intake", 1)[1].split("def research_paper", 1)[0]
    assert "_as_user" not in body and "public.queue_research_intake" not in body


def test_papers_that_were_not_reranked_are_not_queued():
    class Failing:
        model = "fake"

        def rerank(self, query, documents):
            raise research.research_embed.RerankError("down")

    store = IntakeStore()
    out = research.search(store, "altitude training", "running", reranker=Failing(), use_env=False)
    assert out["rerank_note"] == research.NOTE_LIVE_NOT_RANKED and store.writes == []


# --- L6: the query never reaches the table -------------------------------------------

def test_no_stored_value_holds_a_word_from_the_query():
    store = IntakeStore()
    query = "calf pain after altitude camp marathon"
    run(store, [0.9, 0.9, 0.9], query=query, sport="running", categories=["injury", "load"])
    assert store.writes
    stored = " ".join(str(v).lower() for write in store.writes for v in write)
    for word in query.split():
        assert word not in stored
    assert store.writes[0][2] == "running: injury, load"


def test_the_topic_is_only_fixed_values_and_at_most_80_characters():
    assert ri.topic_for(None, None) == "general"
    assert ri.topic_for("climbing", []) == "climbing"
    assert ri.topic_for("calf pain", ["my knee"]) == "general"  # not enumerated: dropped
    everything = ri.topic_for("running", list(rl.CATEGORIES))
    assert len(everything) <= ri.TOPIC_MAX and everything.startswith("running: load, progression")


# --- L2: the draft script --------------------------------------------------------------

ABSTRACT = ("Background: Interval training is common. Methods: We pooled 14 trials of 612 runners. "
            "Results: Eight weeks of high-intensity intervals improved 5 km time by 3% compared with easy running.")

MODEL_REPLY = {
    "sample_size": 14, "population": "14 trials of 612 recreational runners",
    "evidence": "moderate", "evidence_reason": "A meta-analysis of small trials of recreational runners.",
    "sports": ["running"], "categories": ["intensity"],
    "summary": "Pooling 14 trials, eight weeks of hard intervals beat easy running for 5 km time.",
    "why_recommended": "It tells a coach whether hard intervals pay off for recreational runners.",
    "limits": "Small trials; short follow-up.",
    "claims": [{"id": "c1", "text": "High-intensity intervals for eight weeks improved 5 km time by about 3% over easy running.",
                "numbers": {"improvement_pct": 3, "weeks": 8},
                "context": "From a meta-analysis of 14 trials with 612 runners; about eight weeks of interval training and 5 km time.",
                "where": "Abstract", "categories": ["intensity"], "supports_rules": ["L5"]}],
    "queries": {"finds": "do hard intervals improve my 5 km time",
                "wrong": "do hard intervals help climbers send harder routes"},
}


class FakeClaude:
    def __init__(self, reply=MODEL_REPLY, stop="end_turn"):
        self.reply, self.stop, self.calls = reply, stop, []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        text = self.reply if isinstance(self.reply, str) else "```json\n" + json.dumps(self.reply) + "\n```"
        return SimpleNamespace(stop_reason=self.stop, content=[SimpleNamespace(type="text", text=text)])


def europepmc_reply():
    return {"resultList": {"result": [{
        "source": "MED", "pmid": "90000100", "doi": "10.0000/x", "pubYear": "2024",
        "title": "Intervals and 5 km time: a meta-analysis.", "journalTitle": "Test Journal",
        "authorList": {"author": [{"lastName": "Sørensen", "initials": "H"}, {"lastName": "Lee", "initials": "K"}]},
        "pubTypeList": {"pubType": ["Meta-Analysis", "Journal Article"]},
        "abstractText": f"<h4>Background</h4>{ABSTRACT}", "language": "eng"}]}}


def test_the_draft_passes_research_load_check_and_its_queries_load(tmp_path):
    meta = ri.fetch_paper("90000100", http(europepmc_reply()))
    assert meta["authors"] == ["Sørensen H", "Lee K"] and "<h4>" not in meta["abstract"]
    claude = FakeClaude()
    result = ri.draft(claude, meta, model="fake")
    assert "Interval training is common" in claude.calls[0]["messages"][0]["content"]
    path = ri.write_draft(result, tmp_path)
    assert path.name == "sorensen-2024.yaml"
    assert research_load.main(["--check"], papers_dir=tmp_path) == 0
    paper = rl.read_paper(path)
    assert paper["recommended"] is False and paper["study_type"] == "meta_analysis"
    assert paper["claims"][0]["supports_rules"] == ["L5"] and paper["pmid"] == "90000100"
    queries = runner.load_queries(tmp_path / "sorensen-2024.queries.json")
    finds, wrong = queries
    assert finds["gold"] == {"sorensen-2024:c1": 2} and finds["sport"] == "running"
    assert wrong["gold"] == {} and wrong["bait"] == ["sorensen-2024:c1"] and "distractor" in wrong["tags"]
    assert {"id", "lang", "split", "sport", "tags", "query", "gold"} <= set(finds)


def test_a_number_the_abstract_does_not_hold_is_flagged_in_the_draft(tmp_path):
    reply = json.loads(json.dumps(MODEL_REPLY))
    reply["claims"][0]["text"] = "Intervals improved 5 km time by about 9%."
    result = ri.draft(FakeClaude(reply), ri.fetch_paper("90000100", http(europepmc_reply())), model="fake")
    # 8 is in the claim's numbers ("eight weeks" in the abstract is a word, not a digit).
    assert result["notes"][0] == "claim c1 has numbers not in the abstract: 8, 9"
    assert "# CHECK: claim c1 has numbers not in the abstract: 8, 9" in ri.write_draft(result, tmp_path).read_text("utf-8")


def test_every_number_in_every_field_is_checked_not_only_claim_text(tmp_path):
    """L9: a draft whose claim text and context hold no number still gets a CHECK line
    for a number in the claim's numbers, sample_size, evidence_reason, limits or summary."""
    reply = json.loads(json.dumps(MODEL_REPLY))
    reply["claims"][0].update(text="Hard intervals beat easy running.", context="From a meta-analysis of runners.",
                              numbers={"improvement_pct": 3, "CI": "1.1 to 4.7"})
    reply.update(sample_size=15, evidence_reason="Pools 13 small trials.", limits="Only 4% were women.",
                 summary="A pooled analysis of 14 trials found about 21 more seconds.", population="612 runners")
    result = ri.draft(FakeClaude(reply), ri.fetch_paper("90000100", http(europepmc_reply())), model="fake")
    assert result["notes"] == [
        "claim c1 has numbers not in the abstract: 1.1, 4.7",
        RULES_NOTE,
        "sample_size has numbers not in the abstract: 15",
        "evidence_reason has numbers not in the abstract: 13",
        "summary has numbers not in the abstract: 21",
        "limits has numbers not in the abstract: 4"]
    text = ri.write_draft(result, tmp_path).read_text("utf-8")
    assert text.count("# CHECK:") == 6 and "# CHECK: limits has numbers" in text


RULES_NOTE = "claim c1 says it supports the plan rule(s) L5: check that the abstract backs each rule"


def test_a_claim_with_supports_rules_gets_a_check_line_that_names_the_rules(tmp_path):
    reply = json.loads(json.dumps(MODEL_REPLY))
    reply["claims"][0].update(numbers={"improvement_pct": 3}, supports_rules=["L5", "L4"])
    result = ri.draft(FakeClaude(reply), ri.fetch_paper("90000100", http(europepmc_reply())), model="fake")
    note = "claim c1 says it supports the plan rule(s) L5, L4: check that the abstract backs each rule"
    assert result["notes"] == [note]
    assert f"# CHECK: {note}" in ri.write_draft(result, tmp_path).read_text("utf-8")


def test_a_draft_whose_numbers_are_all_in_the_abstract_and_no_rules_has_no_check_line():
    reply = json.loads(json.dumps(MODEL_REPLY))
    reply["claims"][0].update(numbers={"improvement_pct": 3}, supports_rules=[])
    result = ri.draft(FakeClaude(reply), ri.fetch_paper("90000100", http(europepmc_reply())), model="fake")
    assert result["notes"] == []


def test_the_number_check_keeps_the_sign():
    assert ri.numbers_in("SMD: -0.2; CI -0.58-0.19") == {"-0.2", "-0.58", "0.19"}
    assert ri.numbers_in("SMD \u22120.34, CI \u22120.80 to 0.13") == {"-0.34", "-0.80", "0.13"}
    assert ri.numbers_in("weeks 12-16 and 0.12-1.66") == {"12", "16", "0.12", "1.66"}
    paper = {"claims": [{"id": "c1", "text": "SMD 0.2", "context": "", "numbers": {}, "supports_rules": []}]}
    assert ri.number_notes(paper, "SMD: -0.2") == ["claim c1 has numbers not in the abstract: 0.2"]
    paper["claims"][0]["text"] = "SMD -0.2"
    assert ri.number_notes(paper, "SMD: -0.2") == []


def test_names_with_digits_are_not_numbers_and_a_missing_year_is_a_lookup_error():
    assert ri.numbers_in("I² = 82% and VO2max rose; I2 was 33") == {"82", "33"}
    reply = europepmc_reply()
    del reply["resultList"]["result"][0]["pubYear"]
    with pytest.raises(LookupError):
        ri.fetch_paper("90000100", http(reply))


@pytest.mark.parametrize("change", [
    lambda r: r.update(evidence="great"),
    lambda r: r["claims"][0].update(supports_rules=["L99"]),
    lambda r: r["claims"][0].update(context="x" * 401),
    lambda r: r.pop("queries"),
    lambda r: r.update(claims=[]),
])
def test_an_invalid_draft_is_refused_and_nothing_is_written(change, tmp_path):
    reply = json.loads(json.dumps(MODEL_REPLY))
    change(reply)
    with pytest.raises(ValueError):
        ri.draft(FakeClaude(reply), ri.fetch_paper("90000100", http(europepmc_reply())), model="fake")
    assert list(tmp_path.iterdir()) == []


def test_a_cut_off_or_unreadable_reply_is_refused():
    meta = ri.fetch_paper("90000100", http(europepmc_reply()))
    with pytest.raises(ValueError, match="stopped early"):
        ri.draft(FakeClaude(stop="max_tokens"), meta, model="fake")
    with pytest.raises(ValueError, match="not JSON"):
        ri.draft(FakeClaude("sorry, no"), meta, model="fake")


def test_fetch_refuses_a_pmid_that_is_not_digits_and_a_paper_that_is_missing():
    with pytest.raises(ValueError):
        ri.fetch_paper("1; drop", http(europepmc_reply()))
    with pytest.raises(LookupError):
        ri.fetch_paper("5", http({"resultList": {"result": []}}))


def test_the_draft_folder_is_not_the_library():
    assert ri.DRAFTS_DIR != rl.PAPERS_DIR and rl.PAPERS_DIR not in ri.DRAFTS_DIR.parents
