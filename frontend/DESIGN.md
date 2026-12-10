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
- **Motion only when it means something.** The orb, the bottom sheet's slide,
  a short tick when a session is marked done (`animate-check`), and in a
  workout the Undo bar and rest timer rising in and a swiped set sliding
  away. Today
  fades in once, 150 ms, on first load. No staggered pop-ins, no replays on a
  tab re-tap, no hover growth, no scroll-triggered animation, no blinking
  dots or pulsing skeletons.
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
a dark OS; a test keeps the two in step. Contrast is checked against the
background each token sits on (WCAG AA: 4.5:1 for body text, 3:1 for large
text and UI outlines; `tests/token-contrast.test.ts`).

With the system's Increase Contrast setting (`prefers-contrast: more`),
`--line` and `--control` become `#5E554E` light / `#A89E95` dark (5.9:1 or more
on every background), and `--ink-muted` takes the ink colour. The block comes
after the dark tokens; `tests/contrast-more.test.ts` measures it.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--canvas` | `bg-canvas` | `#F6F3EF` warm off-white | `#121010` warm near-black | page background |
| `--surface` | `bg-surface` | `#FFFFFF` | `#1A1716` | the one card on a screen, the Log form |
| `--elevated` | `bg-elevated` | `#FFFFFF` | `#231F1D` | the hero card, inputs, chips, sheets: one step above the page, since dark mode cannot use shadows for depth |
| `--sunken` | `bg-sunken` | `#ECE7E1` | `#231F1D` | user bubbles, skeletons, grey timeline blocks |
| `--line` | `border-line` | `#DDD5CC` | `#332D2A` | dividers between rows, decorative hairlines (never a control's only edge) |
| `--control` | `border-control` | `#847A71` | `#857A72` | edges of text fields, segmented toggles and outlined buttons (3.4:1 or more light, 3.9:1 or more dark, WCAG 1.4.11) |
| `--ink` | `text-ink` | `#1C1714` | `#F2EDE7` | primary text (16.1:1 light; 16.3:1 on dark canvas, 14:1 on elevated) |
| `--ink-muted` | `text-ink-muted` | `#4D443D` | `#B3AAA2` | secondary text and list icons, at least 7:1 on canvas, surface, sunken and elevated in both themes (7.7 / 7.1) |
| `--accent` | `bg-accent`, `text-accent` | `#9A4D14` copper | `#FF9B7A` apricot | the one accent: primary actions, focus, today, running |
| `--on-accent` | `text-on-accent` | `#FFFFFF` | `#2A0D04` | text on accent (6.1:1 / 8.8:1) |
| `--accent-soft` | `bg-accent-soft` | `#FBE7D9` | `#3B241C` | selected chips, the discreet eye when on |
| `--climb` | `text-climb` | `#006E78` glacier | `#5FD4D6` | climbing (sport colour) |
| `--climb-soft` | `bg-climb-soft` | `#DCF1F1` | `#10302F` | climbing icon backgrounds |
| `--danger` | `text-danger` | `#A3133F` raspberry | `#FF7A9A` | errors (raspberry, so they never read as the copper accent) |
| `--danger-soft` | `bg-danger-soft` | `#FDE8EE` | `#3A1A22` | error banners |
| `--grade-ring` | `ring-grade-ring` | `#847A71` | `#857A72` | the ring round every grade dot |
| `--focus` | `ring-focus` | = accent | = accent | 2px focus ring, 2px offset |
| `--faint` | `text-faint` | `#847A71` | `#7D746D` | quiet numbers that carry no information on their own: future days in the calendar, a disabled button's text |
| `--day-run` | (via `SPORT_TEXT`) | `#7D3D0F` | `#FF9B7A` | a calendar day's number on a running tint (4.5:1 or more on every 22 % sport tint) |
| `--day-climb` | (via `SPORT_TEXT`) | `#005860` | `#5FD4D6` | the same for climbing |

Two sport colours, copper/apricot for running and glacier teal for climbing,
are used for icons and chart series. Neither is a gym grade colour, and the
grade's name is always next to its dot.

### Palettes

Seven palettes, chosen on You → Colours (`app/you/colours`, `lib/palettes.ts`)
and saved per device in localStorage (there is no backend store for
preferences). The choice is `data-palette` on `<html>`, set by an inline script
before the first paint, so a saved palette never flashes Alpenglød first.
Alpenglød is the default and sets nothing; the tokens above are its values.

Each palette sets every colour token in `app/globals.css`, in a block per
theme (Light, Dark, and System when the OS is dark), from a short spec: bg,
surface, elevated, line, ink, muted, faint, accent, accent-ink, climb,
strength and the orb's three colours. Running uses the accent; Other and the
gym grades stay the same in every palette. The light variant of a dark palette
keeps Alpenglød's warm off-white neutrals and steps the palette's accent, climb
and strength darker (same hue) until they pass. Papir is a light palette only:
with Dark, or System on a dark phone, the app shows Alpenglød dark.

Where a spec value failed a check, it was stepped in lightness (hue kept)
until it passed, and the generator reports every step. Muted text needs 7:1,
the accent and climb 4.5:1 on every ground, text on the accent 4.5:1, controls
3:1, the calendar's day numbers 4.5:1 on every sport tint, and the four sport
colours ΔE 15 apart (8 for protan and deutan vision). No palette has purple.
Chart colours sit in their own blocks that the colour-blind chart palette
(Account → Charts) skips, so that choice still wins. The orb reads `--orb`,
`--orb-hi` and `--orb-ember` (the spec's orb-core), so it changes with the
palette with no code. `tests/palettes.test.ts` checks every palette and theme.

| Palette | `data-palette` | Dark: bg · surface · ink | Dark: accent (running) · climb · strength | Light: accent · climb · strength | Orb |
| --- | --- | --- | --- | --- | --- |
| Alpenglød (default) | none | `#121010` · `#1A1716` · `#F2EDE7` | `#FF9B7A` · `#5FD4D6` · `#B8C3D6` | `#9A4D14` · `#006E78` · `#3C4D7C` | `#FF8A5C` |
| Fjord | `fjord` | `#0A0E16` · `#111826` · `#EEF2F8` | `#5B9BFF` · `#F2B366` · `#C6D1E0` | `#005CEC` · `#98590D` · `#7E96B8` | `#3D7BFF` |
| Gran | `gran` | `#0A0F0C` · `#111A15` · `#EEF4EF` | `#4FD18B` · `#F0A74F` · `#C3CEDE` | `#1F7748` · `#72430A` · `#7E96B8` | `#2FBF74` |
| Myr | `myr` | `#12130D` · `#1A1B14` · `#F1EFE2` | `#E3B23C` · `#8CC0E0` · `#D38B8B` | `#856313` · `#296E98` · `#CF7E7E` | `#D9A42C` |
| Tjære og rosa | `tjaere` | `#15100F` · `#1E1716` · `#F5ECEA` | `#F39AA8` · `#BADDC5` · `#C5A045` | `#CC1835` · `#377149` · `#B39038` | `#EC7F92` |
| Is og kobber | `kobber` | `#111315` · `#181B1E` · `#EEF2F4` | `#B9E2F0` · `#D38450` · `#CCC476` | `#1E708C` · `#9D5627` · `#9F953B` | `#8FD0E8` |
| Papir (light only) | `papir` | Alpenglød dark | Alpenglød dark | `#B5381A` · `#1D6B74` · `#868A37` on `#F2EEE5` | `#FF6A3D` |

### Chart colours

Chart series use their own, brighter steps of the sport colours, so bars read
as filled shapes rather than text colours. The same steps colour the sport bar
on a Sessions row, the dots under a calendar day and the plan timeline's
blocks. They pass every check in the dataviz validator: colour-blind
separation, normal-vision separation and 3:1 contrast with the surface.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--chart-run` | `bg-chart-run` | `#B8581C` | `#F08060` | running |
| `--chart-climb` | `bg-chart-climb` | `#00808A` | `#2FB3B6` | climbing |
| `--chart-strength` | `bg-chart-strength` | `#3C4D7C` steel navy | `#B8C3D6` steel | strength (steel blue-grey since the polish; it was violet) |
| `--chart-other` | `bg-chart-other` | `#1B1918` | `#6A6562` warm grey | other training, a warm neutral |

The order is fixed: running, climbing, strength, other. A filter that hides a
sport never repaints the others. All four pass in both themes (worst normal ΔE
15.0 light / 15.1 dark, worst protan/deutan 12.8 / 8.1, OKLab ×100;
`tests/sport-colours.test.ts`). The dark steel and warm grey were searched
for, not picked: a lighter "other" brought steel and other too close for
deutans. Sports and grades never share a chart; strength is ΔE 15.8 from grade
blue in light mode.

People can switch charts to a **colour-blind friendly** palette on the Account
page (`lib/chart-prefs.ts`, saved per device and set as
`data-chart-palette="cvd"` on `<html>` before the first paint; design-visual
V-L1). Only the chart tokens change; sport icons keep copper and teal.

| Token | Light | Dark |
| --- | --- | --- |
| `--chart-run` | `#E5753C` orange | `#F25A00` |
| `--chart-climb` | `#0046EE` blue | `#616EFF` (blue; was the violet `#6446FF`) |
| `--chart-strength` | `#96285A` plum | `#924F70` rose (was the purple `#A85E9C`) |
| `--chart-other` | `#36332E` near-black | `#CFC9BD` |

Every pair passes for protan, deutan **and tritan**, clearly further apart than
the standard palette, with 15+ for normal vision and 3:1 on the surface
(`tests/chart-prefs.test.tsx`). The Account page's swatches use the same values,
and its standard swatches follow the palette picked on You → Colours.
The same page sets the Dashboard on a phone to "Summary first" (default) or
"Everything open".

Chart rules: bars at most 24px wide with a rounded 4px top and a square
baseline, a 2px surface gap between stacked segments, 2px lines, dots of at
least 8px with a 2px surface ring, and solid hairline gridlines in `--line`.
Text in charts uses the text tokens, never a series colour. A chart with two
or more series has a legend. A single series has none, because the title
names it. Every chart has a tooltip and a "Show the numbers" table. Grade
charts use the grade colours for their dots and always print the grade name.

### Grade colours

The gym's grades, easiest to hardest, are part of the identity. They are the
same in both themes (they are physical holds), shown as a dot inside a chip,
always next to the grade's name, so colour is never the only signal. The
purple grade is the one purple in the app, because the holds are purple.

| Grade | Token | Hex | Dot ring |
| --- | --- | --- | --- |
| yellow | `--grade-yellow` | `#F2C230` | `--grade-ring` |
| green | `--grade-green` | `#3FAE5F` | none |
| blue | `--grade-blue` | `#2F6FD6` | none |
| purple | `--grade-purple` | `#9440B8` | none |
| red | `--grade-red` | `#C0302F` | none |
| black | `--grade-black` | `#1A1A1A` | `--grade-ring` (visible in dark) |
| white | `--grade-white` | `#FFFFFF` | `--grade-ring` (visible in light) |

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
| caption | `text-xs` | 12 / 16 | chart ticks, chips, legends, weekday initials |
| meta | `text-meta` | 13 / 18 | captions that carry information: dates, weekly totals, trend lines, form hints |
| small | `text-sm` | 14 / 20 | secondary text, chips, buttons |
| body | `text-base` | 16 / 24 | chat messages, inputs (16px stops iOS zoom) |
| lead | `text-lg` | 18 / 26 | the calendar's month |
| title | `text-xl` | 22 / 28 | a quiet page title (Coach, where the question is the hero) |
| display | `text-2xl` … `text-[2rem]` | 28–32 | big stats, page titles, Today's date, the hero's session |

Weights: 400 body, 500 labels and list rows, 700 headings and buttons, 800
page titles and the hero. A heading (`h1`–`h6`) is one of three: a section label
(`label-caps`, 500), a heading (700, `font-bold`) or a page title or hero (800,
`font-extrabold`). Never `font-semibold`: Schibsted's 600 falls to 700. The one
exception is the muted 500 line above the running timer, where the time is the
hero. Small characters lose the most legibility, especially light on
dark (Piepenbrock et al. 2013/2014), so information never goes below 13 px;
the 12 px label style is for names, never for the numbers they name. Nothing
goes below 12 px (`tests/text-size.test.ts`), except the week labels under a
proposed plan's bars, where twelve have to share a phone's width.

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

Text on glass, as the colour it makes over the canvas, stays at 7:1 or more
for ink and muted text and 4.5:1 or more for the accent, in every theme.

### The coach orb

The coach's sign (`components/coach-orb.tsx`, ported from
`docs/design/redesign-2026-11-30/coach-orb-standalone.html`), and the one
place with a glow. Its colours are the same in both themes, since it is a lit
object, like the grades are physical holds. They are set once in `:root`:

| Token | Value | Use |
| --- | --- | --- |
| `--orb` | `#FF8A5C` apricot | body towards the edge, outer glow, contour lines, patches |
| `--orb-hi` | `#FFD2BD` peach | the rim (apricot mixed 35 % with white), every third contour |
| `--orb-ember` | `#3A1A10` deep ember | the centre at 0.35 opacity (it was violet) |
| `--orb-deep` | `#0E0A08` | the dark drifting patches, including the one that was violet |

- **`CoachOrb`**: an SVG animated with `requestAnimationFrame` at about 30
  frames a second. The silhouette is a closed path of 120 points at
  `R × (1 + amp × n)`, where `n` is four sines (3θ, 5θ, 8θ, 11θ) moving at
  different speeds (`lib/orb.ts`). Inside, clipped to it, are 16 contour lines
  and 6 blurred patches. Outside are a blurred glow and a sharp rim. The box
  is the blob itself (288 of 400 units) and the glow spills over its edge, so
  `size` is the orb's size. Props: `size`, `active` (false eases the wobble to
  0.4), `reducedMotion` (one still frame; by default the system setting). The
  loop stops while the orb is off screen or the tab is hidden. It is
  `aria-hidden`: whatever sits on it carries the meaning.
- **`CoachOrbMark`**: the orb as a small still mark (32 px; 30 in the tab bar)
  for the Coach tab and the coach's suggestions. Its lines use `currentColor`,
  so it follows the tab's state.

## Inputs and controls

One of each, shared by every page (fix/you-subpages-style):

- **Fields** (`components/field.ts`): `FIELD` for text, number, date and
  select fields (48px, 12px radius, elevated, no border, a 2px accent ring on
  focus), `TEXTAREA`, and `FIELD_BOX` with `FIELD_BARE` for a field that holds
  a unit or buttons inside. Labels use `LABEL` (`label-caps`); helper text
  `HELP`, muted, one or two short sentences. A field is named by its label and
  shown by its fill; with Increase Contrast every field gets a 1px `--control`
  edge (`globals.css`).
- **Segmented control** (`components/segmented.tsx`): a 12px track on elevated
  with 4px padding and `overflow: hidden`, equal segments at least 44px tall,
  and the selected one filled with `--accent-soft` at 8px, so the inner
  corners follow the outer ones. The selected text is ink at 600, the rest
  muted. The fill slides in 150ms, instantly with reduced motion. A radio
  group: the arrow keys choose. A segment can carry a small colour mark (the
  template editor's sport). Used by sign in, the Plan's Days/Weeks, the
  template editor's sport, the goal type, the grade system and style, and
  the gym's range scale.
- **Filter chips** (`components/chip-row.tsx`): the only round controls, 40px
  with a 48px hit area, in a row that scrolls sideways and fades its right
  edge. Sessions and the Dashboard.
- **Stepper** (`components/stepper.tsx`): − and + (44px) around a big tabular
  number, "Not set" below the minimum. A spin button; the arrow keys step it.
  Sessions a week and pain 0 to 10, instead of a native select.
- **Row menu** (`components/row-menu.tsx`): a row's "⋯" (44px) with its less
  frequent actions in a small glass menu: a goal's Pause, date and Remove, a
  template's Duplicate. One row never carries several outlined buttons.
- **Buttons** (`Button` in `components/states.tsx`): 12px radius. A disabled
  primary button is elevated with `--faint` text, never a faded accent. Main
  actions on a form are full width and 52px.

## Interaction and accessibility

- Every tap target is at least 44x44px (`min-h-11`). Chips that are 40px tall
  (Coach's quick replies, Sessions' filter) grow their hit area to 48px with
  `HIT_AREA_Y` (`components/states.tsx`).
- Focus: `focus-visible` ring, 2px `--focus` with 2px offset in the canvas
  colour. Never remove an outline without replacing it.
- Motion: see "Defaults we avoid". What is left:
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
- Icons that carry meaning have labels; decorative ones are `aria-hidden`.
- Live regions: new chat replies are announced (`aria-live="polite"`).
- Discreet mode (`lib/discreet.ts`): the eye is a 44px button in every page's
  header (`components/page-header.tsx`), top right, at every width. It is the
  same `DiscreetToggle` everywhere. Spread
  `{...SENSITIVE}` on any element that shows personal numbers or notes, and
  `{...REVEAL_UNIT}` on a row or card that one tap should reveal as a whole.
  Blurred content reveals on the first tap; the next tap acts as usual. It is
  visual only, so screen readers still read everything.

## Components

| Component | File | Notes |
| --- | --- | --- |
| AppShell / NavBar | `components/nav.tsx` | the tab bar on glass at every width: Today, Plan, Coach (the orb mark), Sessions, You; the current tab is coloured, with no capsule behind it. There is no top bar on any page: theme, Account and Sign out are on You |
| PageHeader | `components/page-header.tsx` | every page's header: a back button (`back`) where there is a way back, a big 32px title (800), optional small text above and muted text under it, actions such as "+ New", and the discreet eye top right. Titles are plain text: no shadow or glow |
| Today | `app/today/today-view.tsx` | the start page. The small muted wordmark, the weekday, then the date big ("30 November"), no greeting. The hero card (`rounded-xl`, `bg-elevated`, flat) with today's planned session: title, workout, only the numbers its target has, Start session and a 56px done button (logs it from the target when it has a duration and effort, with Undo; the tick animates once). Instead of a session it says rest day, done for today, paused, not started yet, or "No plan for today" with Open the coach. Then "This week" (seven day chips: today ringed, planned days tinted by sport, done days filled with a tick, empty days dashed), then rows: the goal and the week load as one line of two stats with a divider, last week's review, and the coach's suggestion when a proposal waits. Fades in once on first load. Rules in `lib/today.ts` |
| WeeklyReviewRow | `components/weekly-review-row.tsx` | "Your week, 23–29 Nov · 4 sessions · load 1,240" with Look back and Skip, on Today (it was a card on Coach), until last week is reviewed or skipped |
| BottomSheet | `components/bottom-sheet.tsx` | a rounded glass sheet (`glass-sheet`, `rounded-xl`) that slides up; closes with its X, a tap on the dimmed background or Escape; Tab stays inside while open, and focus goes back to the opener. Its quick links are plain rows with dividers |
| CoachHome | `app/chat.tsx` | a new chat shows only, from the top: the "Change waiting" chip (if any), one specific question from today's plan ("How do you feel before the 8 km easy run?", "How did the 8 km easy run feel?" once something is logged today, else "What should we work on today?"), the orb with a 64px mic button, "Talk to your coach" (solid accent, 12px), two quick replies and the composer. The orb takes the room left, 160–260px (`orbSize`), so it is always whole above the composer. No voice: the mic and the button focus the message field, where the keyboard's own dictation works |
| WaitingChip | `app/chat.tsx` | "Change waiting: …" in a flat elevated chip with a count, when an earlier chat left a plan or a change undecided. New chat carries those proposals over (`waiting` in the saved chat, `lib/coach-pending.ts`). The chip opens their cards in place |
| QuickReplies | `app/chat.tsx` | solid elevated chips, 40px with a 48px hit area: two, wrapped and centred, in a new chat; all four in a row that scrolls sideways once there are messages |
| Composer | `app/chat.tsx` | one glass bar, 56px, 16px radius, with the auto-growing textarea and a solid accent send button inside it (dimmed until there is text). The last child of Coach's column, so nothing scrolls behind it |
| MessageBubble | `app/chat.tsx` | user (sunken, right) and agent (plain, left). While the coach writes: "Writing a reply", no blinking dots |
| Sessions | `app/sessions/sessions-view.tsx` | a calendar on top, the day below. Header: "Sessions", "+ Log" and the eye. The month grid (`lib/calendar.ts`) has the month centred with a muted summary under it from the data ("4 sessions · 3 climbing, 1 running", only the filtered sport when the filter is on), small previous and next labels, and 44px day cells. A day with sessions has its number on a 36px square (10px radius) tinted 22 % with the sport, the number in the sport's text colour at 700 (`SPORT_TEXT`, 4.5:1 or more); two sports split it diagonally, three or more show the first plus a "+". A day without sessions is a plain muted number, faint in the future. Today is a solid accent square. A planned session from the active plan that isn't done is a dashed outline in its sport colour, never red. The selected day has a 2px ink ring around the cell. Each cell is labelled "15 November, 1 running session" or "13 November, no sessions". Swipe or tap the arrows to change month, back to the oldest month the sessions endpoint returns (366 days). The shared filter chips apply to the squares and the list. Under it the selected day's sessions (without a date on each row, since the header names the day), or its week with the dates and "n sessions · load N" |
| SessionRow | `components/session-card.tsx` | a 4px bar in the sport's colour, the title (two lines, then an ellipsis), the day and the key numbers in tabular figures, and the climbs. Today's session is filled apricot with dark text. Sessions have no time of day, so there is no time column |
| SessionSheet | `app/sessions/session-sheet.tsx` | details as a bottom sheet (mobile) / dialog (desktop), with Edit and a two-tap Delete |
| SessionForm | `components/session-form.tsx` | the Log page (one flat card) and the sheet's edit mode: sport first (radio cards), then date, duration, distance with live pace (runs, shown big in tabular figures), effort slider, climbs (style toggle, grade chips to add, tap a row to cycle not sent / sent / flash, +/- attempts), "How did it feel?" (solid chips, apricot-tinted with a check when picked) and notes. Inputs 48px on elevated, `label-caps` labels. The save button is full width and 56px; on the Log page it sticks above the tab bar and above the keyboard (`lib/keyboard-inset.ts`) |
| You | `app/you/you-view.tsx` | a big "You" with the first name under it when the account has one; plain 56px rows (muted line icon, label, chevron) with dividers under two labels, Training and Account (with Light or dark); "A break from training" (the only place to start or end one) with a plain explanation and a full-width 48px "Take a break"; Sign out alone at the bottom in muted text |
| GradeDot | `components/grade.tsx` | ringed dot in a grade colour |
| ClimbChip | `components/grade.tsx` | grade dot + name + outcome icon (flash/sent/tried) |
| SportIcon | `components/icons.tsx` | running shoe / carabiner on its soft sport colour (in chat cards; list rows use the sport bar instead) |
| LoggedSessionCard | `components/session-card.tsx` | in-chat confirmation, "Run · 10 km · 50 min · effort 6" |
| App icon | `scripts/icon.svg` | "Fremgang": two upward chevrons, white and light glacier teal, on glacier teal `#006E78`, full bleed with the art inside the maskable safe zone; `node scripts/make-icons.mjs` renders the PNGs, and `app/manifest.ts` uses the canvas colour |
| States | `components/states.tsx` | Skeleton (still, no pulse), EmptyState (a plain muted icon, no circle behind it), ErrorState (with retry), Button (12px) |
| Dashboard charts | `app/dashboard/charts.tsx` | weekly load (stacked columns), pace per band (line), hardest send / flash (grade dots on a grade axis) |
| PlanProposalCard | `components/plan-proposal-card.tsx` | a plan the coach proposed (#119): dashed like a draft, weeks and dates, sessions a week, planned load per week as outlined bars, the reason, Accept and Dismiss. Only Accept stores it |
| PlanView | `app/plan/plan-view.tsx` | `/plan`, the Plan tab: the plan's name as the header with the eye, goal and weeks left, "n of m this week" (counts up only), then a Days / Weeks switch (Days by default). Weeks: week chips (round filter chips) scrolling in their own row, Monday-to-Sunday day rows, done sessions linked to what was logged, "Not done" grey (never red). Pause, Finish and Leave each ask first |
| PlanDays | `app/plan/plan-days.tsx` | the Days mode: a timeline from yesterday to Sunday, then next week as one dashed row that opens. Planned blocks are flat in the sport's colour (`sport-block`, no glow; the canvas-coloured icon stays 3:1 or more). Done: grey block, struck-through title, ticked box. Not done, skipped and paused: grey, never red. Rest days: dashed block with a moon, "Rest · Recovery counts". Today: an elevated card with an accent edge under a thin apricot TODAY line, with Start |
| ProfileForm | `components/profile-form.tsx` | the training profile (#137), all optional, in three sections with labels and dividers: Training (sessions a week as a stepper, the days as seven 44px squares M T W T F S S, filled with the accent when chosen and named in full for screen readers, climbing level, other sports, goals), Running, and Injuries or pain (one row each: body part and pain on one line, the note under it in muted, two lines at most, and a remove button; the form opens only to add or edit). Values blur in discreet mode |
| ProfileStep | `components/profile-step.tsx` | the optional first-login step on Today (it was on Coach): a plain section under the date, shown until saved or skipped once |
| ProfileUpdateCard | `components/profile-update-card.tsx` | a profile change the coach proposed: "field: before → after", Save and Dismiss |
| TrendChip | `app/dashboard/dashboard-view.tsx` | the backend's trend word; accent-soft only for "improving"; may wrap |
| Dashboard summary | `app/dashboard/dashboard-view.tsx` | phones only: the stat line, as on Today (this week's load first and biggest, then sessions and the ratio smaller, with thin dividers; a missing value says why in words, never a lone dash) and one sentence from the backend's words; the charts are sections with a label and the chart right on the page, no card; below 768 px each starts as a row and opens in place |
| Dashboard | `app/dashboard/dashboard-view.tsx` | back to You, the shared filter chips, the break as a muted line with a small icon, then the goals (`components/goals-panel.tsx`: one row per goal with its name, progress, with the gym's grade dots for climbing, and progress text; Pause, the date and Remove in its "⋯" menu) |
| Account | `app/account/page.tsx` | back to You; sections with labels and dividers: Set password (two fields and a full-width 52px button), a link to the break on You, Coach, Charts and Dashboard |
| Log forms | `app/templates/templates-view.tsx` | back to You and "+ New" (44px, accent text on elevated); templates in plain lists under the sport labels, each row with a 4px sport bar, the name ("Built-in" small and muted), its fields in muted with an ellipsis, and Duplicate in a "⋯" menu. The editor has a sticky header (Cancel, the title, Save) on the page colour with a hairline only after scrolling; the sport is the segmented control with a colour mark per segment; "Always included: date, duration, effort, notes and tags" is a muted line; fields are rows (name, type in muted, up and down, the first's up and the last's down left out); the name counter shows only with 5 or fewer characters left |
| Gyms | `app/gyms/gyms-view.tsx` | back to You and "+ Add"; gyms as rows with a muted pin; the editor's range scale is the segmented control and its colours are rows with dividers |
| Sign in | `app/sign-in/sign-in-form.tsx` | the wordmark small above "Sign in", the segmented control (Email link / Password), borderless fields and a 52px primary button |
| Review, Log, plan proposal | `app/review`, `app/log`, `app/plan/proposal` | the page header with a back button; Review's numbers as a stat line and its highlights as a section with dividers |
| Colours | `app/you/colours/colours-view.tsx` | back to You; the seven palettes as a radio group of 64px rows, each with a 32px orb, the name (Papir with "Light only" under it), three dots (accent, climb, strength) and a check on the chosen one. A tap applies at once; the arrow keys move the choice |
