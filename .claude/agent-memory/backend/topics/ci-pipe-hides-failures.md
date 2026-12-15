---
id: ci-pipe-hides-failures
type: mistake
confidence: high
last-used: 2026-12-15
evidence: .github/workflows/checks.yml:100-103; commit b244091; #164
---
# A pipe to tee can hide a failing test run

When a CI step pipes pytest into `tee`, the step takes the exit code of `tee`, not of pytest, unless `pipefail` is on. The database job in #164 was green while five database tests failed. Commit b244091 set `shell: bash` on that step, which adds `pipefail`. Keep `shell: bash` on any step that pipes a test command, and do not trust a green job until you see the test count in its log.

See also: [Fresh databases get default grants](fresh-db-default-grants.md)
