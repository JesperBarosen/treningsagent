---
id: fresh-db-default-grants
type: source
confidence: high
last-used: 2026-12-15
evidence: supabase/migrations/20261110000000_no_default_grants.sql:1-17; commit 64d6eac; #163; #164
---
# Fresh databases get default grants

A fresh Supabase database gives `anon` and `authenticated` all rights on new tables by default, and production does not. On such a database, the column-level grants in the migrations restrict nothing, so RLS and grant tests can pass or fail for the wrong reason. The migration `20261110000000_no_default_grants.sql` sorts first and revokes these defaults, so each table gets only the grants its migration asks for. When you add a table, grant only the columns the client needs, and add a database test that a forbidden read or update fails.

See also: [A pipe to tee can hide a failing test run](ci-pipe-hides-failures.md)
