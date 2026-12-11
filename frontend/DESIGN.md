# treningsagent design

Calm, sporty, outdoors. The palette is still "Alpenglød", the mountains at
dusk, but warmer since the redesign polish (fix/redesign-polish): a warm
near-black in dark mode and a warm off-white in light mode, warm ink,
apricot/copper as the one accent (actions and running), and glacier teal for
climbing. The gym's grades stay the loudest colours on a climbing card. There
are no heat maps, and no gradients on data or on screens: the coach orb is the
only object with a gradient and a glow.

All tokens live in `app/globals.css` (`:root` variables, mapped into Tailwind
with `@theme`). The default Tailwind palette is switched off
(`--color-*: initial`), so components can only use these tokens: a class like
`bg-blue-500` does not exist here. Never put a hex value in a component.

This file holds the rules. [`docs/design/reference.md`](../docs/design/reference.md)
describes what exists: the components, the palettes' values, the chart colours
and how the orb is drawn. If the two disagree, this file wins.

## Defaults we avoid

The first redesign leaned on the defaults that make an interface look
generated: an indigo-dark background with violet, glow and glass on
everything, a card for every item, icons in tinted squares, pill buttons, a
"Hi <name>" greeting above a summary card, and decorative entrance animations.
These rules keep them out. Every screen follows them; a change that breaks one
says why in its PR.

- **Warm black, one accent.** Dark mode is a warm near-black (`#121010`),
  light mode a warm off-white (`#F6F3EF`). Apricot/copper is the only accent.
  No violet as decoration anywhere: `tests/no-purple.test.ts` fails on any
  purple hue in `globals.css` (hue 240–320°) except the gym's purple grade,
  which is a real hold colour, and on `#8F86EC` anywhere in the code.
- **Glow in one place only:** around the orb on Coach. No radial glow behind a
  screen (`tests/glow-glass.test.ts`).
- **Glass only on things that float:** the tab bar, the bottom sheet, the
  Coach composer and popovers. Cards, chips and list rows are flat and solid
  (`surface` or `elevated`), with no blur and no glowing borders.
- **Fewer cards.** A card is for the one thing that matters on a screen
  (today's session on Today, the form on Log). Lists are rows separated by
  thin `--line` dividers or by whitespace, never one card per item, and never
  a card inside a card.
- **Plain icons.** Icons in lists are line icons in `--ink-muted`, with no
  tinted square or circle behind them. Every line icon is drawn 1.75px wide at
  every size (`Icon` in `components/icons.tsx`); one that looks weak gets
  bigger, never heavier (`tests/icons.test.tsx`).
- **Icons, not typed symbols.** A symbol that works as a button or marks a row
  (−, +, ✓, ×, ☰) is an icon from `icons.tsx`. Symbols in running text stay:
  "Minutes × effort", "−15" (`tests/icons.test.tsx`).
- **Buttons are rounded rectangles, not capsules:** 12px (`rounded-md`) for
  buttons and inputs, 16px (`rounded-xl`) for the composer, sheets and the one
  hero card. Only filter chips are fully round (Sessions' sport filter, the
  Plan's week chips, the Dashboard's sport filter).
- **One clear hierarchy per screen.** One element is clearly the biggest; the
  rest are visibly smaller. No two or more equal boxes side by side just to
  fill a row (Today's goal and load are one line of two stats with a divider).
- **No app bar.** Every page has its own header (`PageHeader`): a back button
  where there is a way back, a big title, and the discreet eye top right. The
  tab bar is the navigation at every width (`tests/style-guard.test.tsx`).
- **Borderless inputs.** Every field is a 48px fill on elevated with a 12px
  radius and no border; focus draws a 2px accent ring (`components/field.ts`).
  No page sets its own border colour on an input.
- **Shared controls, not one-offs:** one segmented control, one filter chip
  row, one stepper, one "⋯" row menu (see "Inputs and controls").
- **Type with weight, not thinness.** Schibsted Grotesk; headlines 700/800,
  never below 500, and every heading names its weight
  (`tests/headings.test.ts`). Tabular figures on numbers only, never on the body, inputs
  or running text.
- **Motion only when it means something.** See "Motion" for the few things that
  move.
- **Copy says something about training.** No em dashes, no
  "unlock/boost/supercharge", no three-word slogans, no rhetorical questions.
  Concrete words from the data ("How did the 8 km easy run feel?", "3
  sessions · load 900"). No "Hi <name>" greeting on Today or Coach. No emoji
  and no exclamation marks (`tests/copy.test.ts`), which the coach's prompt
  asks for too. What the user types is theirs.
- **Edge cases are part of the design.** Every list handles long names (two
  lines, then an ellipsis: `line-clamp-2`), zero items (a calm line and one
  action), loading (skeletons in the real row shape, not spinners), an API
  error (with a retry button), and many items on one day.

## Colour

Light and dark follow the system setting (`prefers-color-scheme`) until the
user picks Light or Dark on the You tab (or the theme switch in the desktop top
bar, `components/theme-toggle.tsx`). An explicit choice is saved in
localStorage and set as `data-theme` on `<html>` by an inline script before the
first paint (`lib/theme.ts`), and it also sets the browser's `theme-color`.
The dark tokens appear twice in `globals.css`, for `data-theme="dark"` and for
a dark OS; a test keeps the two in step.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--canvas` | `bg-canvas` | `#F6F3EF` warm off-white | `#121010` warm near-black | page background |
| `--surface` | `bg-surface` | `#FFFFFF` | `#1A1716` | the one card on a screen, the Log form |
| `--elevated` | `bg-elevated` | `#FFFFFF` | `#231F1D` | the hero card, inputs, chips, sheets: one step above the page, since dark mode cannot use shadows for depth |
| `--sunken` | `bg-sunken` | `#ECE7E1` | `#231F1D` | user bubbles, skeletons, grey timeline blocks |
| `--line` | `border-line` | `#DDD5CC` | `#332D2A` | dividers between rows, decorative hairlines (never a control's only edge) |
| `--control` | `border-control` | `#847A71` | `#857A72` | edges of text fields, segmented toggles and outlined buttons |
| `--ink` | `text-ink` | `#1C1714` | `#F2EDE7` | primary text |
| `--ink-muted` | `text-ink-muted` | `#4D443D` | `#B3AAA2` | secondary text and list icons |
| `--accent` | `bg-accent`, `text-accent` | `#9A4D14` copper | `#FF9B7A` apricot | the one accent: primary actions, focus, today, running |
| `--on-accent` | `text-on-accent` | `#FFFFFF` | `#2A0D04` | text on accent |
| `--accent-soft` | `bg-accent-soft` | `#FBE7D9` | `#3B241C` | selected chips, the discreet eye when on |
| `--climb` | `text-climb` | `#006E78` glacier | `#5FD4D6` | climbing (sport colour) |
| `--climb-soft` | `bg-climb-soft` | `#DCF1F1` | `#10302F` | climbing icon backgrounds |
| `--danger` | `text-danger` | `#A3133F` raspberry | `#FF7A9A` | errors (raspberry, so they never read as the copper accent) |
| `--danger-soft` | `bg-danger-soft` | `#FDE8EE` | `#3A1A22` | error banners |
| `--grade-ring` | `ring-grade-ring` | `#847A71` | `#857A72` | the ring round every grade dot |
| `--focus` | `ring-focus` | = accent | = accent | 2px focus ring, 2px offset |
| `--faint` | `text-faint` | `#847A71` | `#7D746D` | quiet numbers that carry no information on their own: future days in the calendar, a disabled button's text |
| `--day-run` | (via `SPORT_TEXT`) | `#7D3D0F` | `#FF9B7A` | a calendar day's number on a running tint |
| `--day-climb` | (via `SPORT_TEXT`) | `#005860` | `#5FD4D6` | the same for climbing |

Two sport colours, copper/apricot for running and glacier teal for climbing,
are used for icons and chart series. Neither is a gym grade colour, and the
grade's name is always next to its dot.

### Contrast

The minimums, in every theme and palette:

| What | At least |
| --- | --- |
| ink and muted text, on canvas, surface, sunken, elevated and glass | 7:1 |
| accent, climb and danger text; text on the accent; muted text on a soft tint; a calendar day's number on its sport tint | 4.5:1 |
| control edges, grade rings, chart series | 3:1 |

`tests/token-contrast.test.ts` and `tests/palettes.test.ts` check them. With the
system's Increase Contrast setting (`prefers-contrast: more`), `--line` and
`--control` get stronger and `--ink-muted` takes the ink colour
(`tests/contrast-more.test.ts`).

### Palettes

Seven palettes, picked on You → Colours. Alpenglød is the default; the tokens
above are its values. Running always uses the accent. The gym's grades and
"other" training are the same in every palette. A new colour token is added to
every palette (`tests/palettes.test.ts`).

### Charts

- The series order is fixed: running, climbing, strength, other. Series use the
  `--chart-*` tokens, and a filter that hides a sport never recolours the rest.
- Sports and grades never share a chart. Grade charts use the grade colours for
  their dots.
- Two or more series need a legend. A single series has none, because the title
  names it.
- Text in charts uses the text tokens, never a series colour.
- Every chart has a tooltip and a "Show the numbers" table.

### Grade colours

The gym's grades, easiest to hardest, are part of the identity. They are the
same in both themes (they are physical holds), shown as a dot inside a chip,
always next to the grade's name, so colour is never the only signal. The
purple grade is the one purple in the app, because the holds are purple.

| Grade | Token | Hex |
| --- | --- | --- |
| yellow | `--grade-yellow` | `#F2C230` |
| green | `--grade-green` | `#3FAE5F` |
| blue | `--grade-blue` | `#2F6FD6` |
| purple | `--grade-purple` | `#9440B8` |
| red | `--grade-red` | `#C0302F` |
| black | `--grade-black` | `#1A1A1A` |
| white | `--grade-white` | `#FFFFFF` |

Green, purple and red are re-stepped from the gym's paint for the screen
(`docs/design-visual.md` V-S3), and `tests/grade-colours.test.ts` checks them.
Every dot gets a 1px `--grade-ring`, which keeps white visible on white and
black on the warm black without changing the hold's colour.

Climb outcome is shown on the chip, not by colour. Chips stay small and solid:

- **flash** (sent, 1 attempt): solid chip with a bolt icon.
- **sent**: solid chip with a check icon.
- **tried** (not sent): dashed outline, muted text, no icon. Grey, never red.

Each chip has an `aria-label` such as "blue boulder, flashed". On Sessions the
legend sits behind a small info button, in a popover.

## Type

One family, **Schibsted Grotesk**, from Google Fonts via `next/font` (weights
400, 500, 700 and 800), for the whole app. It is free and made in Norway, and
it reads less generic than the grotesks every template uses. It has tabular
figures (`tnum`), so numbers need no second font. `font-sans` and
`font-display` both point to it. While the font loads, or if it never does,
the system font stands in (`ui-sans-serif, system-ui, -apple-system, "Segoe
UI", sans-serif`).

Numbers that line up (stats, the calendar's days, a stepper's value) take the
`tabular-nums` class. Nothing else does: not `<body>`, not inputs, not running
text. Schibsted Grotesk's tabular forms widen `.`, `:` and `@` too, which read
as "link ." and "you@example . com" in prose and "5 : 31" in a pace. A big
time or decimal goes through `<Figures>` (`components/figures.tsx`), which keeps
the digits tabular and sets `:` and `.` at their own width. The body sets
`font-synthesis: none`, so a missing weight is never faked (a faked bold
smears big titles on iOS). `tests/style-guard.test.tsx` checks all three.

| Step | Tailwind | Size / line | Use |
| --- | --- | --- | --- |
| label | `label-caps` | 12 / 16, 500, uppercase, tracked, muted | section and stat labels on every page and inside sheets: the one small label style |
| caption | `text-xs` | 12 / 16 | chart ticks, legends, weekday initials, grade chips and badges |
| meta | `text-meta` | 13 / 18 | captions that carry information: dates, weekly totals, trend lines, form hints; also filter chips |
| small | `text-sm` | 14 / 20 | secondary text, quick replies, buttons |
| body | `text-base` | 16 / 24 | chat messages, inputs (16px stops iOS zoom) |
| lead | `text-lg` | 18 / 26 | the calendar's month |
| title | `text-xl` | 22 / 28 | a quiet page title (Coach, where the question is the hero) |
| display | `text-2xl` … `text-[2rem]` | 28–32 | big stats, page titles, Today's date, the hero's session |

Weights: 400 body, 500 labels and list rows, 700 headings and buttons, 800
page titles and the hero. A heading (`h1`–`h6`) is one of three: a section label
(`label-caps`, 500), a heading (700, `font-bold`) or a page title or hero (800,
`font-extrabold`). Never `font-semibold`: Schibsted's 600 falls to 700. The one
exception is the muted 500 line above the running timer, where the time is the
hero. The smallest sizes allowed are under "Accessibility".

## Spacing

Tailwind's 4px scale, used in a small set: 1 (4), 2 (8), 3 (12), 4 (16),
5 (20), 6 (24), 8 (32), 12 (48). No half steps (`gap-1.5`), no steps in
between (`mt-7`) and no pixel values: `tests/spacing.test.ts` fails on them.
An offset that has to match another element, such as a checkbox centred on its
label's first line, goes on that test's list with its reason. Page gutter is 16px on mobile, 24px from
`sm`. Content is capped at 42rem (`max-w-content`) so chat lines stay readable
on desktop.

Space shows what belongs together. **The gap around a group is at least twice
the gap inside it**, so gaps climb a ladder that doubles at each step:

| Gap | Tailwind | Between |
| --- | --- | --- |
| 4px | `gap-1`, `mt-1` | two lines of one thing: a title and its subtitle, a label and its field, an icon and its word |
| 8px | `gap-2`, `mt-2` | items in one group: chips, buttons side by side, a section label and its content |
| 16px | `gap-4`, `mt-4` | groups in a section: form fields, or the content above and below a button |
| 32px | `gap-8`, `mt-8` | sections |

A divider between two sections sits in the middle of their gap: 16px above it
and 16px below. The other steps (12, 20, 24, 48) are for padding inside a
control, a card or a row, and for the gap between an icon or bar and a row's
text.

## Radius

| Token | Tailwind | Value | Use |
| --- | --- | --- | --- |
| `--radius-sm` | `rounded-sm` | 8px | segment options inside a segmented control, small badges |
| `--radius-md` | `rounded-md` | 12px | buttons, inputs, chips, icon buttons |
| `--radius-lg` | `rounded-lg` | 18px | chat cards and bubbles |
| `--radius-xl` | `rounded-xl` | 16px | the composer, the bottom sheet, the one hero card |
| `--radius-full` | `rounded-full` | round | filter chips only; also dots, and today's circle in the calendar |

## Elevation

Flat by default; separation comes from `--line` dividers and whitespace. Dark
mode lifts its warm greys off the near-black (canvas `#121010`) so layers read
by lightness: canvas, then surface, then elevated (Apple's base and elevated
backgrounds, Material 3 tonal elevation; design-visual V-M1). One shadow,
`shadow-sheet`, for the bottom sheet and popovers.

## Glass

Only for things that float over the page: the tab bar, the bottom sheet
(`glass-sheet`), the Coach composer and popovers (Sessions' climb legend).
`tests/glow-glass.test.ts` checks that nothing else uses it.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--glass-fill` | `rgb(255 255 255 / 0.72)` | `rgb(255 255 255 / 0.07)` | translucent fill |
| `--glass-line` | `rgb(28 23 20 / 0.12)` | `rgb(255 255 255 / 0.16)` | thin edge |

- **`glass`**: `--glass-fill`, a 1px `--glass-line` border and a 16px
  backdrop blur. With Increase Contrast the edge becomes `--control`.
- **`glass-sheet`**: the elevated colour at 94 %, the glass edge and a 24px
  blur, for the bottom sheet.

## Motion

No staggered pop-ins, no replays on a tab re-tap, no hover growth, no
scroll-triggered animation, no blinking dots or pulsing skeletons. Only these
move:

- the orb;
- the bottom sheet's slide, with transform only, and its backdrop and the
  page behind it (fading to 0.4 and shrinking to 0.96, `sheetBehind`, no
  blur) in step: 340ms to open, 220ms to close, all on `ease-drawer`
  (`cubic-bezier(0.32, 0.72, 0, 1)`). A sheet that mounts already open
  slides in with `starting:` (@starting-style); one that unmounts on close
  waits `SHEET_CLOSE_MS` first (`usePresence`, `lib/presence.ts`);
- in a workout: the Undo bar and rest timer rise 8px and fade in and out
  (200ms, `ease-out-strong`, `cubic-bezier(0.23, 1, 0.32, 1)`), as
  transitions so a quick second Undo retargets; the rest timer's slot
  grows and closes with it (200ms, gap included), so the Undo bar above
  moves instead of jumping; a swiped set follows the finger 1:1, springs
  back (200ms), or past a third of the row or on a flick (over 0.11 px/ms)
  shows Undo at once and slides out (200ms) while its gap closes (from
  120ms, 160ms), gone at 280ms; the rest bar shrinks with `scaleX`,
  linear, a step a second;
- `animate-check` (280ms) on the tick of a session marked done;
- Today's 150ms fade on first load.

Only transform and opacity move, except the swiped row's gap (grid rows
1fr to 0fr). With reduced motion everything is instant and the orb is
still, except what has `motion-fade`: the sheet, its backdrop, the page
behind, Undo and the rest timer keep a 150ms opacity fade without moving,
and a removed set fades where the finger left it.

## Accessibility

- Every tap target is at least 44x44px (`min-h-11`). Chips that are 40px tall
  (Coach's quick replies, Sessions' filter) grow their hit area to 48px with
  `HIT_AREA_Y` (`components/states.tsx`).
- Focus: `focus-visible` ring, 2px `--focus` with 2px offset in the canvas
  colour. Never remove an outline without replacing it.
- Text: information is at least 13px, because small characters lose the most
  legibility, especially light on dark (Piepenbrock et al. 2013/2014). 12px is
  only for labels (names, never the numbers they name), chart ticks, legends,
  weekday initials, and chips and badges. Nothing goes below 12px
  (`tests/text-size.test.ts`), except the week labels under a proposed plan's
  bars, where twelve have to share a phone's width.
- Sheets close with the X, a tap on the backdrop or Escape, and return focus to
  what opened them.
- The orb is `aria-hidden`: whatever sits on it carries the meaning.
- Icons that carry meaning have labels; decorative ones are `aria-hidden`.
- Live regions: new chat replies are announced (`aria-live="polite"`).
- Discreet mode (`lib/discreet.ts`): the eye is a 44px button in every page's
  header (`components/page-header.tsx`), top right, at every width. It is the
  same `DiscreetToggle` everywhere. Anything
  that shows personal numbers or notes gets `{...SENSITIVE}`; spread
  `{...REVEAL_UNIT}` on a row or card that one tap should reveal as a whole.
  Blurred content reveals on the first tap; the next tap acts as usual. It is
  visual only, so screen readers still read everything.

## Inputs and controls

One of each, shared by every page. Use these before making a new one:

- **Fields** (`components/field.ts`): `FIELD`, `TEXTAREA`, and `FIELD_BOX` with
  `FIELD_BARE` for a field that holds a unit or buttons. A field is named by its
  label (`LABEL`); help text (`HELP`) is one or two short sentences.
- **Segmented control** (`components/segmented.tsx`): for a choice between a few
  options. The selected segment is filled with `--accent-soft`, its text ink at
  700; the rest are muted.
- **Filter chips** (`components/chip-row.tsx`): the only round controls, in a row
  that scrolls sideways.
- **Stepper** (`components/stepper.tsx`): for a small number, instead of a native
  select.
- **Row menu** (`components/row-menu.tsx`): a row's "⋯" with its less frequent
  actions. One row never carries several outlined buttons.
- **Buttons** (`Button` in `components/states.tsx`): a disabled primary button is
  elevated with `--faint` text, never a faded accent. A form's main action is
  full width and 52px or taller.

## Status and data

- Missed, skipped or paused training, and climbs that were not sent, are grey,
  never red.
- A dashed edge means not done or not decided yet: a planned session in the
  calendar, an empty day, a coach proposal. Nothing the coach proposes is stored
  until the user accepts it.
- Plan progress only counts up ("2 of 4 this week"), never what is missing.
- A missing value says why in words, never a lone dash.
- Deleting a session, and pausing, finishing or leaving a plan, always asks
  first.
