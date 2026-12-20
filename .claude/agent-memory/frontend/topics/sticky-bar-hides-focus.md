---
id: sticky-bar-hides-focus
type: pattern
confidence: med
last-used: 2026-12-20
evidence: commit ade8549; frontend/components/session-form.tsx; test:scrolls a whole text box into view in the sheet, not only its caret
---
# A sticky bar in a scrolling sheet hides focus and errors

A sticky Save bar covered focused controls and pushed the form error off screen (ade8549). Do this:

- Set `scroll-padding-bottom` on the scroller to the bar's measured height.
- On focus, scroll a textarea fully into view; the browser shows only the caret.
- Put the form error inside the bar.

jsdom cannot show this. Check in a real browser: submit with a failing API from the top of a long form, and Tab through every control.

See also: [Wait for effects and timers in tests](waitfor-effects.md)
