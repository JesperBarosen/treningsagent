---
id: variant-prop-not-class
type: mistake
confidence: high
last-used: 2026-12-15
evidence: frontend/components/states.tsx:5-14; frontend/app/today/today-view.tsx:157; #217; fix #218 (commit 313b34e)
---
# Give a shared component a variant prop

Do not pass a class to a shared component when the component already sets a class for the same property. In #217 the hero skeleton got `rounded-lg`, but `Skeleton` set `rounded-md`, and the compiled CSS order made `rounded-md` win. The fix in #218 added a `radius` prop with `md` as the default. When a caller needs another value, add a prop or a variant map to the component.

See also: [Find elements in tests by role or test id](test-selectors.md), [A caller's class does not beat a component's default class](../../reviewer/topics/tailwind-class-conflict.md)
