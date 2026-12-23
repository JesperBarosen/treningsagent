---
id: hit-test-sheet-end
type: pattern
confidence: high
last-used: 2026-12-23
evidence: frontend/app/chat.tsx:895,906; frontend/e2e/layout/demo.layout.ts:89-101
scope: general
---
# Hit test the end of every sheet

A sheet can open and look right while a fixed bar covers its last control. A scroll-into-view call does not show this. Open each sheet, scroll its inner scroller to the end, and hit test the last link or button near its bottom edge with `elementFromPoint`.

When a form has a sticky submit bar, also submit with a failing API from the top of the form, and Tab through the controls. The error text or the focused field can be off screen while the check on the button passes.

See also: [Find the right page and element in a flow](flow-navigation.md)
