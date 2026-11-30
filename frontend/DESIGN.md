# treningsagent design

Calm, sporty, outdoors. The palette is "Alpenglød", the mountains at dusk:
neutrals with a cool blue-violet cast (snow in light mode, blue night in dark
mode), deep night-indigo ink, apricot/copper alpenglow for actions and running,
and glacier teal for climbing. A warm accent on a cool ground stands out
without shouting. The gym's grades stay the loudest colours on a climbing
card. There are no heat maps. Gradients belong to the glow look only (the
soft glow behind a screen, glass, and the coach orb; see "Glow and glass"),
never to data.

All tokens live in `app/globals.css` (`:root` variables, mapped into Tailwind
with `@theme`). The default Tailwind palette is switched off
(`--color-*: initial`), so components can only use these tokens: a class like
`bg-blue-500` does not exist here. Never put a hex value in a component.

## Colour

Light and dark follow the system setting (`prefers-color-scheme`) until the
user taps the theme switch in the top bar (`components/theme-toggle.tsx`). It
toggles Light and Dark only: a moon in light mode, a sun in dark mode, with the
icon picked by CSS so it is right on the first paint. An explicit choice is saved in
localStorage and set as `data-theme` on `<html>` by an inline script before the
first paint (`lib/theme.ts`), and it also sets the browser's `theme-color`.
The dark tokens appear twice in `globals.css`, for `data-theme="dark"` and for
a dark OS; a test keeps the two in step. Contrast is
checked against the background each token sits on (WCAG AA: 4.5:1 for body
text, 3:1 for large text and UI outlines).

With the system's Increase Contrast setting (`prefers-contrast: more`),
`--line` and `--control` become `#575D75` light / `#9AA0BB` dark (5.2:1 or more on
every background; Apple HIG asks for a higher-contrast scheme, WCAG 1.4.11),
and `--ink-muted` takes the ink colour. The block comes after the dark tokens;
`tests/contrast-more.test.ts` measures it.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--canvas` | `bg-canvas` | `#F2F3F8` snow | `#0E1020` blue night | page background |
| `--surface` | `bg-surface` | `#FFFFFF` | `#161A2E` | cards, inputs |
| `--elevated` | `bg-elevated` | `#FFFFFF` | `#20253C` | sheets, dialogs, chart tooltips, the chat composer: one step above the page, since dark mode cannot use shadows for depth |
| `--sunken` | `bg-sunken` | `#E6E8F1` | `#20253C` | user bubbles, chips, skeletons |
| `--line` | `border-line` | `#D2D6E3` | `#2F3550` | decorative hairlines, card borders, dividers (never a control's only edge) |
| `--control` | `border-control` | `#787F95` | `#6D7593` | edges of text fields, chips, segmented toggles and outlined buttons (≥ 3:1 on surface, canvas and sunken, WCAG 1.4.11) |
| `--ink` | `text-ink` | `#11142A` night indigo | `#ECEEF7` | primary text (16.4:1 light; 16.3:1 on dark canvas, 13:1 on elevated) |
| `--ink-muted` | `text-ink-muted` | `#434862` | `#B4B9CF` | secondary text, at least 7:1 on canvas, surface and sunken in both themes (Apple's aim for small text; `tests/token-contrast.test.ts`) |
| `--accent` | `bg-accent`, `text-accent` | `#9A4D14` copper | `#FF9B7A` apricot | primary actions, focus, running |
| `--on-accent` | `text-on-accent` | `#FFFFFF` | `#2A0D04` | text on accent (6.1:1 / 8.8:1) |
| `--accent-soft` | `bg-accent-soft` | `#FBE7D9` | `#3A2220` | selected states, logged-session card |
| `--climb` | `text-climb` | `#006E78` glacier | `#5FD4D6` | climbing (sport colour) |
| `--climb-soft` | `bg-climb-soft` | `#DCF1F1` | `#12303A` | climbing icon backgrounds |
| `--danger` | `text-danger` | `#A3133F` raspberry | `#FF7A9A` | errors (raspberry, so they never read as the copper accent) |
| `--danger-soft` | `bg-danger-soft` | `#FDE8EE` | `#3A1726` | error banners |
| `--focus` | `ring-focus` | = accent | = accent | 2px focus ring, 2px offset |

Two sport colours, copper/apricot for running and glacier teal for climbing,
are used for icons and chart series (ΔE 14.7 apart under deuteranopia in light,
12.8 in dark). Neither is a gym grade colour: the light copper is ΔE 9.2 from
grade red (25.8 in dark), and the teal is 15.4 or more from grade blue and
green. The grade's name is always next to its dot.

### Chart colours

Chart series use their own, brighter steps of the sport colours, so bars read
as filled shapes rather than text colours. They pass every check in the
dataviz validator: colour-blind separation, normal-vision separation and 3:1
contrast with the surface.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--chart-run` | `bg-chart-run` | `#B8581C` | `#F08060` | running series |
| `--chart-climb` | `bg-chart-climb` | `#00808A` | `#2FB3B6` | climbing series |
| `--chart-strength` | `bg-chart-strength` | `#5B4FC4` | `#8F86EC` | strength series, violet (#58, #100) |
| `--chart-other` | `bg-chart-other` | `#3C4057` | `#CDD0E0` | other training series, a cool neutral (#100) |

The order is fixed: running, climbing, strength, other. A filter that hides a sport
never repaints the others. All four pass the checks in both themes (worst
protan/deutan ΔE 14.0 light / 11.1 dark, worst normal 18.6 / 18.3;
`tests/sport-colours.test.ts`). Two limits:

- Strength is ΔE 8.7 from grade blue in light mode, so sports and grades never
  share a chart. If they ever must, the strength series takes a 45° hatch
  texture.
- Under simulated tritanopia the light series come within ΔE 8.4, so a chart
  with all three keeps its legend and gaps between segments.

People can switch charts to a **colour-blind friendly** palette on the Account
page (`lib/chart-prefs.ts`, saved per device and set as
`data-chart-palette="cvd"` on `<html>` before the first paint; design-visual
V-L1). Only the chart tokens change; sport icons keep copper and teal.

| Token | Light | Dark |
| --- | --- | --- |
| `--chart-run` | `#E5753C` orange | `#F25A00` |
| `--chart-climb` | `#0046EE` blue | `#6446FF` |
| `--chart-strength` | `#96285A` plum | `#A85E9C` |
| `--chart-other` | `#36332E` near-black | `#CFC9BD` |

Other is a neutral in both palettes: next to the three hues it stays apart by
lightness, which colour-blind viewers see most reliably. Every pair with it
passes the same checks (`tests/sport-colours.test.ts` checks all four in the
standard palette).

Every pair passes for protan, deutan **and tritan** (worst ΔE 22.3 light / 15.7
dark, against 7.5 / 5.7 for the standard palette), with 15+ for normal vision
and 3:1 on the surface (`tests/chart-prefs.test.tsx`). The same page sets the
Dashboard on a phone to "Summary first" (default) or "Everything open".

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
always next to the grade's name, so colour is never the only signal.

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
(`docs/design-visual.md` V-S3): green↔red is ΔE 12.3 under simulated
deuteranopia (was 4.7) and blue↔purple ΔE 16.8 for normal vision (was 11.9,
OKLab ×100). Blue↔purple is still close for deutans, so the name stays the
signal. `tests/grade-colours.test.ts` checks these.

`--grade-ring` is `#7D8399` in light (3.8:1 on white) and `#6D7593` in dark (4.6:1 on black): every dot gets a
1px ring in that colour, which keeps white visible on white and black on
blue night without changing the hold's colour.

Climb outcome is shown on the chip, not by colour:

- **flash** (sent, 1 attempt): solid chip with a bolt icon.
- **sent**: solid chip with a check icon.
- **tried** (not sent): dashed outline, muted text, no icon.

Each chip has an `aria-label` such as "blue boulder, flashed".

## Type

One family, **Inter Tight**, from Google Fonts via `next/font` (weights 400,
500, 600 and 700), for the whole app (redesign 2026-11-30,
`docs/design/redesign-2026-11-30/`). It is narrower than Inter, so big
numbers and headings fit a phone without wrapping. `font-sans` and
`font-display` both point to it; `font-display` stays as the name for
headings, numbers and the wordmark. While the font loads, or if it never does,
the system font stands in (`ui-sans-serif, system-ui, -apple-system, "Segoe
UI", sans-serif`).

All numbers use `tabular-nums` so stats line up: it is set on `<body>`, so
every number, big stats included, gets it without a class
(`tests/glow-glass.test.ts`).

| Step | Tailwind | Size / line | Use |
| --- | --- | --- | --- |
| caption | `text-xs` | 12 / 16 | chart ticks, chips, legends, table headers, footnotes |
| meta | `text-meta` | 13 / 18 | captions that carry information: dates, weekly totals and headings, trend lines, stat labels, form hints |
| small | `text-sm` | 14 / 20 | secondary text, chips |
| body | `text-base` | 16 / 24 | chat messages, inputs (16px stops iOS zoom) |
| lead | `text-lg` | 18 / 26 | card titles |
| title | `text-xl` | 22 / 28 | page titles |
| display | `text-2xl` | 28 / 34 | big stats |

Weights: 400 body, 500 labels, 600 headings. Week headings are sentence-case
meta at 600. Small characters lose the most legibility, especially light on
dark (Piepenbrock et al. 2013/2014), so information never goes below 13 px.

## Spacing

Tailwind's 4px scale, used in a small set: 1 (4), 2 (8), 3 (12), 4 (16),
6 (24), 8 (32), 12 (48). Page gutter is 16px on mobile, 24px from `sm`.
Content is capped at 42rem (`max-w-content`) so chat lines stay readable on
desktop.

## Radius

| Token | Tailwind | Value | Use |
| --- | --- | --- | --- |
| `--radius-sm` | `rounded-sm` | 8px | chips' inner parts, small buttons |
| `--radius-md` | `rounded-md` | 12px | inputs, list rows |
| `--radius-lg` | `rounded-lg` | 18px | cards, chat bubbles, sheets |
| `--radius-xl` | `rounded-xl` | 24px | Today's cards and hero (#183) |
| `--radius-2xl` | `rounded-2xl` | 32px | the glass bottom sheet |
| `--radius-full` | `rounded-full` | pill | chips, quick replies, icon buttons |

## Elevation

Flat by default; separation comes from `--line` borders. Dark mode lifts
its greys off near-black (canvas `#0E1020`) so layers read by lightness:
canvas, then surface, then elevated (Apple's base and elevated backgrounds,
Material 3 tonal elevation; design-visual V-M1). One shadow,
`shadow-sheet`, for the bottom sheet and the fixed chat composer.

## Glow and glass

The redesign (`docs/design/redesign-2026-11-30/`) adds a soft "glow" look,
mainly for dark mode. Screens opt in; nothing glows by default.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--glow` | `rgb(255 138 92 / 0.16)` | `rgb(255 138 92 / 0.18)` | apricot glow at low opacity, behind a screen's content |
| `--glass-fill` | `rgb(255 255 255 / 0.66)` | `rgb(255 255 255 / 0.07)` | translucent fill for pills and chips |
| `--glass-line` | `rgb(17 20 42 / 0.12)` | `rgb(255 255 255 / 0.16)` | thin edge of a glass pill (a light edge in dark mode) |

Two utilities use them (`app/globals.css`):

- **`glow-bg`**: a radial glow in `--glow` from the top right corner that
  fades to transparent. Put it on a screen's outer element; content sits on
  top as usual.
- **`glass`**: `--glass-fill`, a 1px `--glass-line` border and a 12px
  backdrop blur, for pills and chips (the coach's "Change waiting" chip, the
  plan's week pill). Add `rounded-full` and padding yourself. With Increase
  Contrast the edge becomes `--control`.

The glass edge is decorative: a glass control is still named by its text or
icon, like any chip. `tests/glow-glass.test.ts` measures text on both at their
strongest, as the colour they make over the canvas: ink and muted text stay
at 7:1 or more and the accent at 4.5:1 or more, in every theme. The dark glow
is 0.18 rather than the mockups' 0.22 for that reason.

### The coach orb

The coach's sign (`components/coach-orb.tsx`, ported from
`docs/design/redesign-2026-11-30/coach-orb-standalone.html`). Its colours are
the same in both themes, since it is a lit object, like the grades are
physical holds. They are set once in `:root`:

| Token | Value | Use |
| --- | --- | --- |
| `--orb` | `#FF8A5C` apricot | body towards the edge, outer glow, contour lines, patches |
| `--orb-hi` | `#FFD2BD` peach | the rim (apricot mixed 35 % with white), every third contour |
| `--orb-tint` | `#8F86EC` violet | faint centre (0.3 opacity) and one patch |
| `--orb-deep` | `#08080D` | the dark drifting patches |
| `--orb-ring` | `rgb(255 138 92 / 0.4)` | the pulse ring on the orb's button, the pill's shadow |
| `--on-orb` | `#2A0D04` | text on the orb pill (4.5:1 or more on both ends, every theme) |
| `--orb-heading-end` | `#FFE6DA` | end of the Coach question's dark-mode gradient |

- **`CoachOrb`**: an SVG in a 400 × 400 box, animated with
  `requestAnimationFrame` at about 30 frames a second. The silhouette is a closed
  path of 120 points at `R × (1 + amp × n)`, where `n` is four sines (3θ, 5θ,
  8θ, 11θ) moving at different speeds (`lib/orb.ts`). Inside, clipped to it, are
  16 contour lines and 6 blurred patches. Outside are a blurred glow and a sharp
  rim. Props: `size` (px or any CSS length), `active` (false eases the wobble to
  0.4), `reducedMotion` (one still frame; by default the system setting). The
  loop stops while the orb is off screen or the tab is hidden. It is
  `aria-hidden`: whatever sits on it carries the meaning.
- **`CoachOrbMark`**: the orb as a small still mark (32 px; 30 in the tab bar)
  for the Coach tab and the coach's suggestion cards. Its lines use
  `currentColor`, so it follows the tab's state.
- **`orb-pill`**: the "Talk to your coach" pill, apricot to peach with
  `--on-orb` text and a soft apricot shadow.
- **`orb-heading`**: the Coach question. In dark mode it is a light gradient
  from ink to `--orb-heading-end`; in light mode, and with Increase Contrast,
  it is plain ink.
- **`animate-orb-ring`**: the ring that pulses out from the orb's button. Pair
  it with `motion-reduce:animate-none`.

## Interaction and accessibility

- Every tap target is at least 44x44px (`min-h-11`).
- Focus: `focus-visible` ring, 2px `--focus` with 2px offset in the canvas
  colour. Never remove an outline without replacing it.
- Motion: short fades and slides (150-200ms); all disabled under
  `prefers-reduced-motion`. Two longer ones belong to the glow look: Today's
  pop-in (`animate-pop`: fade in, rise 22px and grow from 0.94, 620ms,
  `cubic-bezier(.2,.9,.25,1.15)`, staggered 90ms; pair it with
  `motion-reduce:animate-none`) and the bottom sheet's slide (460ms). The page
  behind an open sheet fades to 0.4, blurs 3px and shrinks to 0.96
  (`sheetBehind`). With reduced motion all of these are instant.
- Icons that carry meaning have labels; decorative ones are `aria-hidden`.
- Live regions: new chat replies are announced (`aria-live="polite"`).
- Discreet mode (eye button in the top bar, `lib/discreet.ts`): spread
  `{...SENSITIVE}` on any element that shows personal numbers or notes, and
  `{...REVEAL_UNIT}` on a row or card that one tap should reveal as a whole.
  Blurred content reveals on the first tap; the next tap acts as usual. It is
  visual only, so screen readers still read everything.

## Components

| Component | File | Notes |
| --- | --- | --- |
| AppShell / NavBar | `components/nav.tsx` | bottom tab bar on mobile: Today, Plan, Coach (the orb mark), Sessions, You (#183; Log and the Dashboard left the bar, see `docs/training-plans.md` Q2). The top bar from `md` adds Log and Dashboard. A tab is current on its pages and the ones under it (`aria-current`). Tapping Today on Today replays its pop-in |
| Today | `app/today/today-view.tsx` | the start page (#183, `Home.dc.html`), on `glow-bg`: the date and a greeting; the hero (`today-hero`) with today's planned session (title, workout, only the numbers its target has), Start session (the Log form, prefilled and linked) and a 56px done button (logs it from the target when it has a duration and effort, with Undo; else opens the form). Instead of a session it says rest day, done for today, paused, not started yet, or "No plan for today" with Open the coach. Then "This week" (seven day chips: today ringed, planned days tinted by sport at 18 %, done days at 40 % with a tick, empty days dashed); goal countdown and week load (done / planned, from `/training-load` and the plan); the coach's suggestion when a proposal waits (`lib/coach-pending.ts`); "Log a session". Rules in `lib/today.ts` |
| BottomSheet | `components/bottom-sheet.tsx` | a rounded glass sheet (`glass-sheet`, `rounded-2xl`) that slides up; closes with its X, a tap on the dimmed background or Escape; Tab stays inside while open, and focus goes back to the opener. Today's hero, goal and load open one, each with two real numbers, quick links and one main action |
| GradeDot | `components/grade.tsx` | ringed dot in a grade colour |
| ClimbChip | `components/grade.tsx` | grade dot + name + outcome icon (flash/sent/tried) |
| SportIcon | `components/icons.tsx` | running shoe / carabiner on its soft sport colour |
| SessionCard | `components/session-card.tsx` | compact row: sport, date, key stats, climbs |
| LoggedSessionCard | `components/session-card.tsx` | in-chat confirmation, "Run · 10 km · 50 min · effort 6" |
| MessageBubble | `app/chat.tsx` | user (sunken, right) and agent (plain, left) |
| CoachHome | `app/chat.tsx` | a new chat (#182): "Hi" and the account's first name if it has one, else "Hi there"; one question ("How did today's session feel?" when a session is logged today, else "What should we work on today?"); the orb with a 64 px glass mic button; the "Talk to your coach" pill; the normal composer below. There is no voice yet: the mic and the pill focus the message field, where the keyboard's own dictation works, and nothing says it is listening. The orb moves more while you type |
| WaitingChip | `app/chat.tsx` | "Change waiting: …" in a glass chip with a count, when an earlier chat left a plan or a change undecided. New chat carries those proposals over (`waiting` in the saved chat, `lib/coach-pending.ts`). The chip opens their cards in place |
| QuickReplies | `app/chat.tsx` | horizontally scrolling pill buttons |
| Composer | `app/chat.tsx` | auto-growing textarea + send button, fixed to the bottom |
| SessionSheet | `app/sessions/session-sheet.tsx` | details as a bottom sheet (mobile) / dialog (desktop), with Edit and a two-tap Delete |
| SessionForm | `components/session-form.tsx` | the Log tab and the sheet's edit mode: sport first (radio cards), then date, duration, distance with live pace (runs), effort slider, climbs (style toggle, grade chips to add, tap a row to cycle not sent / sent / flash, +/- attempts) and notes; today's date is read only after mount |
| App icon | `scripts/icon.svg` | "Fremgang": two upward chevrons, white and light glacier teal, on glacier teal `#006E78`, full bleed with the art inside the maskable safe zone; `node scripts/make-icons.mjs` renders the PNGs, and `app/manifest.ts` uses the canvas colour |
| States | `components/states.tsx` | Skeleton, EmptyState, ErrorState (with retry) |
| Dashboard charts | `app/dashboard/charts.tsx` | weekly load (stacked columns), pace per band (line), hardest send / flash (grade dots on a grade axis) |
| PlanProposalCard | `components/plan-proposal-card.tsx` | a plan the coach proposed (#119): dashed like a draft, weeks and dates, sessions a week, planned load per week as outlined bars (lighter weeks dashed in accent, numbers blurred in discreet mode), the reason, Accept and Dismiss. Only Accept stores it, whatever "Save without asking" says |
| PlanView | `app/plan/plan-view.tsx` | `/plan`, the Plan tab (#183; before, linked from Coach, the Dashboard and You): goal and weeks left, "n of m this week" (counts up only), then a Days / Weeks switch (Days by default, #184). Weeks: week chips scrolling in their own row, Monday-to-Sunday day rows with today highlighted, done sessions linked to what was logged, "Not done" grey (never red). Pause, Finish and Leave each ask first |
| PlanDays | `app/plan/plan-days.tsx` | the Plan view's Days mode (#184, `Plan.dc.html`): a timeline from yesterday to Sunday, then next week as one dashed row that opens (`aria-expanded`). Each row has the date (30px number, weekday), a 30px block on a thin `--line` rail, and a card. Planned blocks use `sport-block` (the sport's chart colour going darker towards the bottom, with a glow; the canvas-coloured icon stays 3:1 or more). Done: grey block, struck-through title, ticked box (accent). Not done, skipped and paused: grey block and a grey word, never red. Rest days: dashed block with a moon, "Rest · Recovery counts". Today: a `today-hero` card under a thin apricot line marked TODAY, with Start (the Log form). The box on a session that can still be logged is "Log this" (44px). Rules in `lib/plan-days.ts` |
| ProfileForm | `components/profile-form.tsx` | the training profile (#137), all optional: sessions a week, day chips, longest run and typical week, climbing level, injuries or pain (body part, pain 0–10, note; "never diagnoses"), other sports, goals. Values blur in discreet mode |
| ProfileStep | `components/profile-step.tsx` | the optional first-login step on Coach: shown until saved or skipped once (`onboarding`), never in the way when it can't load |
| ProfileUpdateCard | `components/profile-update-card.tsx` | a profile change the coach proposed: "field: before → after", Save and Dismiss; only Save stores it, whatever "Save without asking" says |
| TrendChip | `app/dashboard/dashboard-view.tsx` | the backend's trend word; accent-soft only for "improving". Without a word yet it says what's missing (`trendGap` in `lib/dashboard.ts`: "No runs in the 4 weeks before to compare with", "Trend after 3 recent runs · 1 so far", "Too early for a trend") and may wrap |
| Dashboard summary | `app/dashboard/dashboard-view.tsx` | phones only: three headline numbers (sessions, load, ratio) and one sentence from the backend's ratio zone and trend words (`lib/dashboard.ts`); below 768 px each chart card starts as a row with its trend chip and opens in place, from `md` the grid shows everything (design-visual V-M3) |
