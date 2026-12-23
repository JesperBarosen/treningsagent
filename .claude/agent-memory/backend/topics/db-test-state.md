---
id: db-test-state
type: mistake
confidence: high
last-used: 2026-12-23
evidence: backend/tests/test_db.py:20-29; backend/tests/test_db_research_search.py:84,101
scope: project
---
# DB tests commit, and the search tests expect an empty library

The `conn` fixture in `backend/tests/test_db.py` yields a `(connection, user_ids)` tuple. It deletes its test users at the end but does not roll back, so any other delete or change through it stays. Wrap such a statement in `connection.transaction(force_rollback=True)`.

The search tests in `backend/tests/test_db_research_search.py` fail when the local database holds the real research library, because real claims fill the top results. The qa server and the retrieval eval load that library. Use an empty local database for the test run, as CI does, and load the library again afterwards.

See also: [Postgres: json for API messages, late columns, private functions](postgres-column-choices.md)
