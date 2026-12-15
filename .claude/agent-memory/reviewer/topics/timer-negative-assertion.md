---
id: timer-negative-assertion
type: mistake
confidence: high
last-used: 2026-12-15
evidence: frontend/tests/workout.test.tsx:549-553 (test "doesn't count a twitch as a flick"); frontend/components/workout-screen.tsx:909 (set removed at 280 ms)
---
# A negative assertion before a timer cannot fail

When a test asserts that something did not happen, check if the action runs on a timer. The swipe test for a short twitch expects three set rows right after the swipe. The workout screen removes a swiped set only after 280 ms, so the assertion passes if the twitch counted as a flick or not. Ask for a check of an immediate side effect (for example no Undo bar), or advance the fake timers past the delay before the assertion. This is a test that cannot fail.

See also: [Tests that find elements by a style class](style-class-selectors.md), [Wait for effects in tests](../../frontend/topics/waitfor-effects.md)
