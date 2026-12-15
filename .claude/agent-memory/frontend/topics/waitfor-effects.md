---
id: waitfor-effects
type: pattern
confidence: med
last-used: 2026-12-15
evidence: frontend/tests/coach-goal.test.tsx:81; frontend/components/goals-panel.tsx (scroll effect); #222 (commit f2a88b9)
---
# Wait for effects in tests

A test that checks the result of a `useEffect` that runs after data loads is a race. The goal anchor test asserted the `scrollIntoView` call at once and failed now and then. PR #222 wrapped the assertion in `await waitFor(...)` and the test passed 20 runs in a row. Use `waitFor` or a `findBy` query for anything that happens after a fetch or an effect. To prove a flaky fix, run the test many times in a loop.

See also: [Find elements in tests by role or test id](test-selectors.md)
