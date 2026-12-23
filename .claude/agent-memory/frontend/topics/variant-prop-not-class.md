---
id: variant-prop-not-class
type: mistake
confidence: high
last-used: 2026-12-23
evidence: frontend/components/states.tsx:5-14,84-101; frontend/app/plan/plan-view.tsx:287; #217; fix #218 (commit 313b34e)
scope: general
---
# Give a shared component a variant prop

Do not pass a class to a shared component when the component already sets a class for the same property. The order in the compiled CSS decides which one wins, not the order in the class list. A skeleton that got a larger radius kept its default radius this way. A ghost button that sets its own text colour can ignore an accent colour from the caller in the same way, so do not copy that pattern from an existing screen. When a caller needs another value, add a prop or a variant to the component.

See also: [Find elements in tests by role or test id](test-selectors.md), [A caller's class does not beat a component's default class](../../reviewer/topics/tailwind-class-conflict.md)
