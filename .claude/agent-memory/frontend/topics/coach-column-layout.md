---
id: coach-column-layout
type: pattern
confidence: high
last-used: 2026-12-23
evidence: frontend/app/chat.tsx:895,906,1053; frontend/e2e/layout/demo.layout.ts:89-101
scope: project
---
# Coach's fixed column traps sheets and can lose a tap

The Coach column in `frontend/app/chat.tsx` is fixed with `z-10`. A sheet rendered inside it stays under the tab bar, whatever its own z-index is. Render the sheet as a sibling of the column, and check its last control with `elementFromPoint` at 375 px.

A button inside the composer box can lose its first tap on a phone: focus starts keyboard mode and moves the button before the click lands. Call `preventDefault` on mousedown to keep focus away, and test the tap on a fresh page, not after you fill the field.

See also: [A sticky bar in a scrolling sheet hides focus and errors](sticky-bar-hides-focus.md), [Hit test the end of every sheet](../../qa/topics/hit-test-sheet-end.md)
