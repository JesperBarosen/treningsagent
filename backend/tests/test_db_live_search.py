"""The live search cap and paper suggestions against a real database (#173).

Needs migration 20261206120000_research_live_search.sql. Skipped unless
TEST_DATABASE_URL is set, like test_db.py.
"""

from datetime import UTC, datetime, timedelta

import pytest
from test_db import URL, conn, make_store  # noqa: F401

pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL not set")


def test_live_searches_are_capped_per_user_per_day(conn):  # noqa: F811
    me, other = make_store(conn), make_store(conn)
    since = datetime.now(UTC) - timedelta(hours=1)
    assert [me.claim_live_search(2, since) for _ in range(3)] == [True, True, False]
    # Another user has their own count; a higher limit lets one more through.
    assert other.claim_live_search(2, since)
    assert not me.claim_live_search(2, since)
    assert me.claim_live_search(3, since)
    assert not me.claim_live_search(3, since)


def test_suggestions_are_kept_once_per_paper_and_only_seen_by_their_owner(conn):  # noqa: F811
    me, other = make_store(conn), make_store(conn)
    me.suggest_paper("12345678", "Altitude training and sea-level performance")
    me.suggest_paper("12345678", "Altitude training and sea-level performance")
    other.suggest_paper("12345678", "Altitude training and sea-level performance")
    with me._as_user() as c:
        rows = c.execute("select pmid, user_id::text as user_id from public.research_suggestions").fetchall()
    assert rows == [{"pmid": "12345678", "user_id": me.user_id}]
