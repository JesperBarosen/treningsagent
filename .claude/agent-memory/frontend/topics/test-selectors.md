---
id: test-selectors
type: pattern
confidence: med
last-used: 2026-12-15
evidence: frontend/tests/session-summary.test.tsx:141 (commit 523c732); commit bc68f86; review of #217
---
# Find elements in tests by role or test id

The radius change in #217 touched tests that found the Log form with `closest(".rounded-xl")` and counted cards by a radius class. Each style change then forces a test change, and a new wrapper with the same class can make a test pass by mistake. Find an element by role and name, or add a `data-testid` (commit 523c732 added `log-form`). Assert a style class only in a test whose job is that style.

See also: [Wait for effects in tests](waitfor-effects.md), [Tests that find elements by a style class](../../reviewer/topics/style-class-selectors.md)
