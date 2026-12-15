---
id: tailwind-class-conflict
type: mistake
confidence: high
last-used: 2026-12-15
evidence: frontend/app/today/today-view.tsx:157; frontend/components/states.tsx:5-14; #217; fix #218 (commit 313b34e); commit 3443fd0
---
# A caller's class does not beat a component's default class

In PR #217 the hero card skeleton got `rounded-lg` through `className`, but `Skeleton` already set `rounded-md`. Two Tailwind classes for the same property: the order in the compiled CSS wins, not the order in the string. The skeleton stayed at 12 px under a 14 px card. A review on Sonnet missed this twice; a review on Opus found it. When a diff passes a class to a shared component, open the component and check for a default on the same property. The fix is a prop (here `radius`).

See also: [Tests that find elements by a style class](style-class-selectors.md), [Give a shared component a variant prop](../../frontend/topics/variant-prop-not-class.md)
