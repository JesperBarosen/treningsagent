---
id: postgres-column-choices
type: pattern
confidence: high
last-used: 2026-12-23
evidence: supabase/migrations/20261222100000_conversations.sql:27; backend/tests/test_db_conversations.py:133; backend/db.py:36-38; backend/tests/test_db_rule_proposals.py:62; supabase/migrations/20261221120000_research_intake.sql:18-98
scope: general
---
# Postgres: json for API messages, late columns, private functions

- Store model API messages in `json`, not `jsonb`. `jsonb` sorts object keys, so a rebuilt request is different text and misses the prompt cache. Compare the dumped strings in the test, because equal dicts hide the difference.
- Code can go live before its migration. Read a new nullable column with `to_jsonb(table) ->> 'column'`: a missing column gives null, not an error. Test it with the column dropped inside a rolled-back transaction.
- A security definer function that only the backend calls goes in a private schema, with rights revoked from public, anon and authenticated. In `public` with a grant, any signed-in user can call it through PostgREST.

See also: [Fresh databases get default grants](fresh-db-default-grants.md)
