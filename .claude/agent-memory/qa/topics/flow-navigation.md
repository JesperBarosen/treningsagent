---
id: flow-navigation
type: pattern
confidence: med
last-used: 2026-12-23
evidence: frontend/app/coach/page.tsx; frontend/app/page.tsx; frontend/next.config.ts:5; frontend/e2e/layout/mock-auth.ts:8
scope: project
---
# Find the right page and element in a flow

- The Coach chat is at `/coach`. `/` is Today and has no Message field, so a wrong `goto` costs a full test timeout.
- After a client-side navigation, Next can keep the old page hidden in the DOM. A test id then matches two elements. Add `.filter({ visible: true })`.
- The mock auth server uses port 54329. When Playwright gets `listen EACCES` and nothing listens there, Windows has reserved the port. Do not edit code: write a config in the evidence folder that extends `frontend/playwright.qa.config.ts`, use another port for the mock and for `NEXT_PUBLIC_SUPABASE_URL`, and build again.

See also: [Hit test the end of every sheet](hit-test-sheet-end.md)
