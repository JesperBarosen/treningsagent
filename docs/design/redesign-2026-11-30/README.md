# Redesign mockups, 30 November 2026

Mockups for the visual redesign: the Alpenglød palette with a soft glow,
glass pills, the font Inter Tight and an animated coach orb. They are a visual
spec, not code to copy.

The `.dc.html` files are plain HTML with inline styles, plus a small
`class Component` script at the bottom that holds the sample data and the
maths. They load a `support.js` that is not in this folder, so they don't run
on their own; read them as source. Several files offer other palettes: only the
Alpenglød values apply. The numbers and names in them are sample data; the app
shows only what the API returns.

## Screens

| File | Screen | Status |
| --- | --- | --- |
| `Coach.dc.html` | Coach, empty state with the orb | Built in Part 2 (#186) |
| `coach-orb-standalone.html` | The Alpenglød orb in plain JS and SVG | Part 2, ported to `CoachOrb` |
| `alpenglod-kula.png` | Still image of the orb | Reference for Part 2 |
| `Home.dc.html` | Today: hero card, week strip, goal and load cards, bottom sheet, new bottom nav | Built in Part 3 (#187) |
| `Plan.dc.html` | Plan, day by day timeline | Built in Part 4 (this PR) |
| `Streak.dc.html` | Plan streak | Not built yet |
| `Active.dc.html` | Active session | Not built yet |
| `Summary.dc.html` | Session summary | Not built yet |
| `Widgets.dc.html` | Home-screen widgets | Not built yet |
| `Main.dc.html` | Overview of the screens | Not built yet |
| `Palettes.dc.html` | Palette comparison (only Alpenglød applies) | Not built |

## Parts

1. **Foundation** (`feat/redesign-foundation`): these files, Inter Tight for
   the whole app, the `--glow`, `--glass-fill` and `--glass-line` tokens with
   the `glow-bg` and `glass` utilities, and tabular numbers everywhere. See
   `frontend/DESIGN.md`, "Glow and glass".
2. **Coach orb** (`feat/coach-orb`): the `CoachOrb` component and the new
   Coach empty state.
3. **Today screen and new nav** (`feat/today-screen`): Today as the start
   page, five tabs (Today, Plan, Coach, Sessions, You).
4. **Plan day by day** (`feat/plan-day-timeline`): a Days mode next to Weeks
   in the Plan view.

Parts 1 to 4 merged as #185, #186, #187 and #188; the screens marked "Not
built yet" come later.

## After the mockups: the polish

Testing on an iPhone showed the built look leaning on generic defaults (an
indigo-dark ground with violet, glow and glass everywhere, a card for every
item, pill buttons, a greeting above a summary card, decorative entrances).
The polish (`fix/redesign-polish`) overrides the mockups where they disagree:
a warm near-black instead of blue night, no violet (the orb's heart is a deep
ember), glow only around the orb, glass only on things that float, Schibsted
Grotesk instead of Inter Tight, rounded rectangles instead of capsules, no
"Hi <name>" greeting, and Sessions as a month calendar. The rules are in
`frontend/DESIGN.md`, "Defaults we avoid".
