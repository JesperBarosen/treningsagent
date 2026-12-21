"""The research_intake queue against a real database (docs/research-library.md 9).

Needs migration 20261221120000_research_intake.sql. Skipped unless
TEST_DATABASE_URL is set, like test_db.py. The migration's text is checked by
test_research_intake.py, which runs everywhere.
"""

import psycopg
import pytest
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")

PMID = "98765431"
CALL = "select private.queue_research_intake(%s::text[], %s::double precision[], %s)"


@pytest.fixture(autouse=True)
def clean(conn):  # noqa: F811
    conn[0].execute("delete from public.research_intake where pmid like '9876543%'")
    yield
    conn[0].execute("delete from public.research_intake where pmid like '9876543%'")


def rows(c) -> list[dict]:
    return c.execute("select * from public.research_intake where pmid like '9876543%' order by pmid").fetchall()


def test_users_cannot_read_the_queue_but_the_backend_can(conn):  # noqa: F811
    store = make_store(conn)
    store.queue_research_intake([PMID], [0.8], "running: load")
    for role in ("authenticated", "anon"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with conn[0].transaction():
                conn[0].execute(f"set local role {role}")
                conn[0].execute("select * from public.research_intake")
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with conn[0].transaction():
                conn[0].execute(f"set local role {role}")
                conn[0].execute("insert into public.research_intake (pmid, score, topic) values ('98765439', 0.9, 'x')")
    assert [r["pmid"] for r in rows(conn[0])] == [PMID]


@pytest.mark.parametrize("role", ["authenticated", "anon"])
def test_no_client_role_can_call_the_function_or_use_its_schema(conn, role):  # noqa: F811
    """L7: neither role may execute it, in `private` or by the old name in `public`."""
    c = conn[0]
    for target in ("private", "public"):
        with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.UndefinedFunction)):
            with c.transaction():
                c.execute(f"set local role {role}")
                c.execute(CALL.replace("private.", f"{target}."), ([PMID], [0.99], "running"))
    assert rows(c) == []
    for who in ("public", "anon", "authenticated"):
        assert c.execute("select has_function_privilege(%s, 'private.queue_research_intake(text[],"
                         " double precision[], text)'::regprocedure, 'execute') as ok",
                         (who,)).fetchone()["ok"] is False
        assert c.execute("select has_schema_privilege(%s, 'private', 'usage') as ok", (who,)).fetchone()["ok"] is False


def test_the_function_upserts_counts_and_keeps_the_highest_score(conn):  # noqa: F811
    me, other = make_store(conn), make_store(conn)
    me.queue_research_intake([PMID], [0.8], "running: load")
    other.queue_research_intake([PMID], [0.75], "running: load")
    me.queue_research_intake([PMID], [0.9], "climbing")
    [row] = rows(conn[0])
    assert row["times_seen"] == 3 and row["score"] == 0.9 and row["topic"] == "running: load"
    assert row["first_seen"] <= row["last_seen"]


def test_one_call_queues_several_papers(conn):  # noqa: F811
    make_store(conn).queue_research_intake([PMID, "98765432"], [0.8, 0.71], "running")
    assert [(r["pmid"], r["score"]) for r in rows(conn[0])] == [(PMID, 0.8), ("98765432", 0.71)]


def test_the_table_has_no_column_for_query_text_or_a_user(conn):  # noqa: F811
    cols = {r["column_name"] for r in conn[0].execute(
        "select column_name from information_schema.columns where table_name = 'research_intake'"
        " and table_schema = 'public'")}
    assert cols == {"pmid", "score", "times_seen", "first_seen", "last_seen", "topic"}


@pytest.mark.parametrize("args", [
    (["12ab"], [0.8], "running"), (["123; drop"], [0.8], "running"), ([""], [0.8], "running"),
    ([PMID], [1.5], "running"), ([PMID], [-0.1], "running"),
    ([PMID], [0.8], "calf pain"), ([PMID], [0.8], "running: knee"), ([PMID], [0.8], "cooking"),
    ([PMID], [0.8], "x" * 81), ([PMID, "98765432"], [0.8], "running"), ([], [], "running"),
    ([PMID] * 11, [0.8] * 11, "running"),
])
def test_the_function_refuses_bad_arguments(conn, args):  # noqa: F811
    store = make_store(conn)
    with pytest.raises(psycopg.errors.RaiseException):
        store.queue_research_intake(*args)
    assert rows(conn[0]) == []


def test_after_a_failed_queue_call_the_connection_is_clean_and_the_next_call_works(conn):  # noqa: F811
    store = make_store(conn)
    with pytest.raises(psycopg.errors.RaiseException):
        store.queue_research_intake(["12ab"], [0.8], "running")
    c = conn[0]
    assert c.info.transaction_status == psycopg.pq.TransactionStatus.IDLE
    # `set local` ended with the rolled-back transaction: no 1 s timeout, no user role.
    assert c.execute("select current_setting('statement_timeout') as t").fetchone()["t"] != "1s"
    assert c.execute("select current_user as u").fetchone()["u"] != "authenticated"
    store.queue_research_intake([PMID], [0.8], "running")
    assert [r["pmid"] for r in rows(c)] == [PMID]


def test_a_paper_in_the_library_is_not_queued(conn):  # noqa: F811
    c = conn[0]
    c.execute("insert into public.research_papers (key, title, authors, year, journal, url, pmid, study_type,"
              " evidence, evidence_reason, sports, categories, recommended, summary, why_recommended, limits,"
              " content_hash) values ('test-intake-2020', 't', array['A B'], 2020, 'j', 'https://example.org/p', %s, 'rct',"
              " 'weak', 'r', array['running'], array['load'], true, 's', 'w', 'l', 'h')", (PMID,))
    try:
        make_store(conn).queue_research_intake([PMID, "98765432"], [0.9, 0.8], "running")
        assert [r["pmid"] for r in rows(c)] == ["98765432"]
    finally:
        c.execute("delete from public.research_papers where key = 'test-intake-2020'")
