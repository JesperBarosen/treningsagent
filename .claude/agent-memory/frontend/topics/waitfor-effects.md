---
id: waitfor-effects
type: pattern
confidence: med
last-used: 2026-12-23
evidence: frontend/tests/coach-goal.test.tsx:81; #222 (commit f2a88b9); frontend/tests/workout.test.tsx:549-553 with frontend/components/workout-screen.tsx:909
---
# Wait for effects and timers in tests

A test that checks the result of a `useEffect` that runs after data loads is a race. The goal anchor test asserted the `scrollIntoView` call at once and failed now and then. PR #222 wrapped the assertion in `await waitFor(...)`. Use `waitFor` or a `findBy` query for anything after a fetch or an effect. The reverse case is a trap too: an assertion that something did not happen, made at once, passes even when the action runs later on a timer (a swiped set is removed at 280 ms). Advance the fake timers first, or check an immediate side effect. To prove a flaky fix, run the test many times in a loop.

See also: [Find elements in tests by role or test id](test-selectors.md), [A negative assertion before a timer cannot fail](../../reviewer/topics/timer-negative-assertion.md)
