---
id: style-class-selectors
type: pattern
confidence: med
last-used: 2026-12-15
evidence: frontend/tests/session-summary.test.tsx:141 (commit 523c732); commit bc68f86; review of #217
---
# Tests that find elements by a style class

The review of #217 found tests that located an element with `closest(".rounded-...")` or counted elements by a radius class. A style change then breaks the test, or a new wrapper with the same class makes it pass by mistake. Flag such a selector as **consider** and suggest a role query or a `data-testid`. Commit 523c732 made this fix for the Log form.

See also: [A caller's class does not beat a component's default class](tailwind-class-conflict.md), [Find elements in tests by role or test id](../../frontend/topics/test-selectors.md)
