# Frontend memory

## Components

- [Give a shared component a variant prop](topics/variant-prop-not-class.md) — a passed class can lose to the component's own class
- [A sticky bar in a scrolling sheet hides focus and errors](topics/sticky-bar-hides-focus.md) — scroll-padding, full textarea scroll, error in the bar; check in a real browser
- [Coach's fixed column traps sheets and can lose a tap](topics/coach-column-layout.md) — render sheets outside the z-10 column; preventDefault on mousedown

## Chat state

- [Merge the server's chat without losing a local change](topics/merge-server-copy.md) — check unsent notes on every path; the server stores a repeated note once

## Tests

- [Find elements in tests by role or test id](topics/test-selectors.md) — style classes change; roles and test ids do not
- [Wait for effects and timers in tests](topics/waitfor-effects.md) — use waitFor or findBy after an effect; advance timers before a "did not happen" check

## Shell on this PC

- [Never pipe a script into Python here](topics/no-stdin-python.md) — write a file or use node; stdin hangs the shell
