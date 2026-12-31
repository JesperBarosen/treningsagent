# treningsagent design

Mist: a blue-grey sky over quiet pages, and the number is the design. Each page
opens with one large, thin number or sentence. Under it come sections divided by
thin lines, never a stack of boxes. The colours mean something: blue is a run,
teal is a climb, and everything else is ink on the ground.

All tokens live in `app/globals.css` (`:root` variables, mapped into Tailwind
with `@theme`). The default Tailwind palette is switched off
(`--color-*: initial`), so components can only use these tokens: a class like
`bg-blue-500` does not exist here. Never put a hex value in a component.

This file holds the rules. [`docs/design/reference.md`](../docs/design/reference.md)
describes what exists: the components, the colours' values, how the theme is
stored and the workout's timings. If the two disagree, this file wins.

## Defaults we avoid

The defaults that make an interface look generated: violet and glow and glass,
a card for every item, icons in tinted squares, capsule buttons, a "Hi <name>"
greeting above a summary card, and decorative entrance animations. Every screen
keeps them out; a change that breaks one of these rules says why in its PR.

- **The number leads.** A page has one element that is clearly the biggest: a
  large thin number (`BigNumber`), or a sentence (`BigTitle`) when there is no
  number to show. The page's name is small, in the header.
- **Lines, not boxes.** Sections and list rows are divided by thin lines and
  whitespace (`LineSection`, `DayLine`). No card per item, no card in a card, and
  no two equal boxes side by side to fill a row. A box is for something that
  waits for an answer, such as a proposal. Two things are pictures of the app and
  have an edge of their own: the palettes on Colours and the cards of the intro.
- **No glass, no glow, no shadow for looks.** Every surface is solid, also the
  menu and the sheet. The one gradient of a page is the light at its top
  (`page-ground`); a dark moment has its level (`Moment`), and a two-sport day in
  the calendar is split in two colours (`tests/no-glow.test.ts`).
- **No violet as decoration.** `tests/no-purple.test.ts` fails on any purple hue
  in `globals.css` (hue 240–320°) except the gym's purple grade, which is a real
  hold colour, and on `#8F86EC` anywhere in the code.
- **Plain icons.** Icons in lists are line icons in `--ink-muted`, with no
  tinted square or circle behind them. Every line icon is drawn 1.75px wide at
  every size (`Icon` in `components/icons.tsx`); one that looks weak gets
  bigger, never heavier (`tests/icons.test.tsx`).
- **Icons, not typed symbols.** A symbol that works as a button or marks a row
  (−, +, ✓, ×, ☰) is an icon from `icons.tsx`. Symbols in running text stay:
  "Minutes × effort", "−15" (`tests/icons.test.tsx`).
- **Rounded rectangles, not capsules:** 8px for buttons, fields, chips and
  boxes. Only dots, knobs and a run's mark are round.
- **Motion only when it means something.** See "Motion" for the few things that
  move.
- **Copy says something about training.** No em dashes, no
  "unlock/boost/supercharge", no three-word slogans, no rhetorical questions.
  Concrete words from the data ("How did the 8 km easy run feel?", "3
  sessions · load 900"). No "Hi <name>" greeting on Today or Coach. No emoji
  and no exclamation marks (`tests/copy.test.ts`), which the coach's prompt
  asks for too. What the user types is theirs. A code from the plan rules never
  shows: say the rule in words.
- **Edge cases are part of the design.** Every list handles long names (two or
  three lines, then an ellipsis), zero items (a calm line and one action),
  loading (skeletons in the real row shape, not spinners), an API error (with a
  retry button), and many items on one day.

## Colour

Light and dark follow the system setting (`prefers-color-scheme`) until the
user picks Light or Dark on You → Colours. How the choice is stored:
[Theme](../docs/design/reference.md#theme). Each colour is written once, as
`light-dark(light, dark)`, and `color-scheme` picks the half. An element that
sets its own `color-scheme` must also get the palette's tokens again, as
`[data-moment]` does: the build turns `light-dark()` into variables that are
worked out where the token is set.

| Token | Tailwind | Use |
| --- | --- | --- |
| `--canvas` | `bg-canvas` | page background, the phone menu |
| `--top` | `page-ground` | the light at the top of a page, and the browser's own bar |
| `--surface` | `bg-surface` | the box of something that waits for an answer, and a new chat's two starters |
| `--elevated` | `bg-elevated` | sheets and popovers |
| `--sunken` | `bg-sunken` | skeletons, source chips, a disabled main button |
| `--line` | `border-line` | dividers between rows, decorative hairlines (never a control's only edge) |
| `--line-strong` | `border-line-strong` | the line that opens a section, today's row, the menu's edge |
| `--control` | `border-control` | edges of fields, options and outlined buttons |
| `--ink` | `text-ink` | primary text |
| `--ink-muted` | `text-ink-muted` | secondary text and list icons |
| `--accent`, `--on-accent` | `bg-accent`, `text-on-accent` | the main button and a chosen option, and the text on them |
| `--accent-soft` | `bg-accent-soft` | what the user wrote in the chat, the discreet eye when on, the marked number in a study's quote |
| `--run`, `--run-soft` | `bg-run`, `bg-run-soft` | running: marks, the chosen bar; the soft step is the halo round a slider's knob |
| `--climb` | `bg-climb` | climbing |
| `--bar` | `bg-bar` | the bars that are not chosen |
| `--level`, `--level-deep` | `from-level`, `to-level-deep` | the level that rises in a dark moment |
| `--danger`, `--danger-soft` | `text-danger`, `bg-danger-soft` | errors (raspberry) and their banners |
| `--grade-ring` | `ring-grade-ring` | the ring round every grade dot |
| `--focus` | `outline-focus` | the focus ring, in the running colour |
| `--faint` | `text-faint` | quiet numbers that carry no information on their own: a disabled button's text |
| `--day-run`, `--day-climb` | (via `SPORT_TEXT`) | what a calendar day came to, on a sport's tint |

The values: [Colour tokens](../docs/design/reference.md#colour-tokens).

Running and climbing each have one colour. Strength and other training have
none: their marks are `--ink-muted` and their shape tells them apart. As text, a
sport's colour goes on canvas, surface or elevated only.

### Contrast

The minimums, in every theme and palette:

| What | At least |
| --- | --- |
| ink, on every ground | 7:1 |
| muted, accent, climb and danger text; text on the accent; what a calendar day came to on its sport tint | 4.5:1 |
| control edges, sport marks, grade rings, chart series | 3:1 |

The grounds are canvas, the top of the gradient, surface, elevated and sunken.
In a dark moment all text is ink, an error too, because the level can be behind
any of it.
Bars that are not chosen are below 3:1 on purpose: the number above, the label
and the line under the chosen bar say the same, and a planned bar has a dashed
control edge.

`tests/token-contrast.test.ts` and `tests/palettes.test.ts` check the tokens, and
`e2e/layout/sweep.layout.ts` measures the rendered pages. With the system's
Increase Contrast setting (`prefers-contrast: more`), lines, control edges and
muted text become ink (`tests/contrast-more.test.ts`).

### Palettes

Eight palettes, picked on You → Colours from tiles that each stand on their own
palette's ground with its accent, under a piece of a page in the chosen one. Mist
is the default. In the seven older
ones running is the accent; Mist's accent is ink-blue and its running is blue.
The gym's grades are the same in every palette. A new colour token is added to
every palette (`tests/palettes.test.ts`), and a token that nothing uses is
removed (`tests/design-base.test.ts`).

### Charts

- The series order is fixed: running, climbing, strength, other. Series use the
  `--chart-*` tokens, and a filter that hides a sport never recolours the rest.
- Sports and grades never share a chart. Grade charts use the grade colours for
  their dots.
- Two or more series need a legend. A single series has none, because the title
  names it.
- Text in charts uses the text tokens, never a series colour.
- Every chart has a tooltip and a "Show the numbers" table. The bars have the table too.
- A chart is drawn when it has a width, never on a folded card.

### Grade colours

The gym's grades, easiest to hardest, are part of the identity. They are the
same in both themes (they are physical holds), shown as a dot inside a chip,
always next to the grade's name, so colour is never the only signal. The
purple grade is the one purple in the app, because the holds are purple.

Every dot gets a 1px `--grade-ring`, which keeps white visible on white and
black on the dark ground without changing the hold's colour.

Climb outcome is shown on the chip, not by colour. Chips stay small and solid. A
climb that was tried but not sent is grey, never red. Each chip has an
`aria-label` such as "blue boulder, flashed".

The order, the values and the chips: [Grade colours](../docs/design/reference.md#grade-colours).

## Type

One family, **Figtree**, from Google Fonts via `next/font` (weights 300 to 700),
for the whole app. It is free, stays readable when it is thin and large, and has
æ, ø and å in its latin set. While it loads, or if it never does, the system
font stands in.

Figtree's figures are proportional, which suits one large number. Digits that
count on screen or line up in a column (a clock, the calendar's days) take
`tabular-nums` (`ticking` on `BigNumber`). Nothing else does: not `<body>`, not
inputs, not running text. A big time or decimal that is tabular goes through
`<Figures>` (`components/figures.tsx`), which keeps `:` and `.` at their own
width. The body sets `font-synthesis: none`, so a missing weight is never faked.
`tests/style-guard.test.tsx` checks all three.

| Step | How | Size | Use |
| --- | --- | --- | --- |
| number | `BigNumber` | 176, 148, 72, 44 or 28px (on a wide screen 290, 148, 72, 48 or 34px); 112 to 250px on the landing page | the page's number, a section's number, a stat. It gets smaller only when the value would not fit |
| title | `BigTitle`, `text-title` | 44px, less at 320px; up to 88px on the landing page | a page's own sentence |
| page name | `PageHeader` | 17px, 500 | the small title in the header |
| label | `section-label` | 14px, 600, ink | section, field and stat labels |
| lead | `text-lg` | 18px | the caption under a number, the name on a day line, the main button |
| body | `text-base` | 16px | text, chat messages (16px or more in inputs stops iOS zoom) |
| meta | `text-meta` | 15px | captions that carry information: dates, units, notes, form hints |
| small | `text-sm` | 14px | bar labels, quick replies |
| tick | `text-xs` | 12px | chart ticks, legends, weekday initials, grade chips and badges |

Weights: **300** for large numbers and titles, 400 for text, 500 for names and
quiet buttons, 600 for labels, the main button and today. Nothing is heavier
(`tests/weights.test.ts`), and 300 is for 28px and up only. A heading (`h1`–`h6`)
names its weight: large and thin (300), a name (500) or a label (600)
(`tests/headings.test.ts`). The smallest sizes allowed are under "Accessibility".

An answer of the coach starts large when it can (`lib/answer-lead.ts`): a number
that opens it, with the rest of its sentence as the caption, or else a first
sentence of at most 60 characters. Only the size changes, never a word or the
order, and a number from inside the text is never picked: it could be the wrong
one. Nor is a part of a number ("1 h 45 min", "9 in 10", "10 % more"), and an
answer that opens with a number about pain or an injury stays normal text. A message with a card starts in normal text, because the card leads it.

When the app adds its limit for running to an answer, the limit leads
(`components/app-limit.tsx`): above the advice, as the only large text, in ink
with a line under it, never in the colour of an error. The advice under it is
all normal text, and a long answer opens at the limit, not at its end. With
several days, only the first has a number: a later one depends on it.

## Spacing

Tailwind's 4px scale, used in a small set: 1 (4), 2 (8), 3 (12), 4 (16),
5 (20), 6 (24), 8 (32), 12 (48). No half steps (`gap-1.5`), no steps in
between (`mt-7`) and no pixel values: `tests/spacing.test.ts` fails on them.
An offset that has to match another element, such as a checkbox centred on its
label's first line, goes on that test's list with its reason. Page gutter is 20px on mobile, 24px from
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

8px (`rounded-md`, `rounded-lg`) for everything: buttons, fields, options, chips
and boxes. 4px (`rounded-sm`) for the top of a bar and small badges, 16px
(`rounded-bubble`) for a chat bubble and the top of a sheet, and round for dots.
The phone on the landing page has a phone's corners.

## Elevation

Flat. Separation comes from lines and whitespace, and in dark mode a sheet or a
popover is a lighter grey than the page. One shadow, `shadow-sheet`, for the
bottom sheet and popovers.

## Shared parts

One of each. Use these before making a new one; what each is for and its props
are in the component's own comment.

- **Page header** (`components/page-header.tsx`): back button, the page's small
  name, the eye, and the page's own action right of the eye. The arrow goes back to
  the page the user came from (`back-link.tsx`); `back` is where it goes when there is
  none. The menu's own pages have no arrow.
- **Sheets and dialogs**: `bottom-sheet.tsx`, or a native `<dialog>` with
  `SheetHeader` and `useModal` (`lib/use-modal.ts`). Never call `showModal` yourself:
  Next keeps the page that was left, and a dialog still open there makes every other
  page dead. A link or a button that leaves the page closes its sheet.
- **Questions and forms**: what deletes or removes something asks with `ConfirmDelete`
  (Keep, then the red button). A form ends with its main button, then Cancel as text.
  What went wrong stands in `FormError`. A button that waits says so with “Saving…”.
  A form in the place of its page (a gym, a log form) uses `useFormBack`
  (`lib/form-back.ts`): the phone's Back closes the form, not the page. With something
  not saved, Back and Cancel ask with `LeaveQuestion` first, never without a change.
- **An empty page** (`EmptyState` in `states.tsx`): the large title, one line and one
  button, from the left, with no icon. A second way (Import my plan) is text beside it.
  A load that failed is `ErrorState`, in the middle.
- **A session that was started** and is not over goes before a new one: Today and the
  sheet of today's session say "Carry on", with the name of the session, and open it
  (`lib/live-session.ts`). Only its own screen ends it.
- **Menu** (`components/nav.tsx`): five words with a line over the current one,
  fixed at the bottom of a phone, and at the top beside the logo from 768px.
  Privacy has it for who is signed in, and not for a visitor.
  Pages stay one column on a wide screen, except the two below.
- **Two columns** (`two-columns.tsx`): Today, Plan and a proposed plan, from 1024px.
  What leads, and the actions, on the left; the list of days on the right.
- **Avatar** (`avatar.tsx`): the way from Today to You, with the first letter of the
  name, or a person when there is none. Not in the demo, which has no You.
- **Big number and big title** (`components/big-number.tsx`), **section**
  (`line-section.tsx`: label left of short content, above wide content) and **day
  line** (`day-line.tsx`). A day without a session is a line too, and says "Rest".
  Only today's line is taller.
- **The line about pain** (`pain-line.tsx`): always above the message field in Coach, and
  on Today and Plan when the day or the week has a run. Two lines at 375px in 13px, muted,
  no icon, no button. No code decides if it shows, and nothing takes it away. In Coach
  its text stops at 20px, so that the message field stays on the screen.
- **Coach's place in the chat** (`lib/chat-scroll.ts`): a message stands right above the
  field, but an answer taller than the room opens where it starts. The keyboard never moves
  the reader: only someone who is at the end follows the end. Quick replies go when a
  small phone's keyboard leaves under 28rem.
- **A planned session's sheet** (`planned-sheet.tsx`): Start (or Carry on), Log this, Why this
  session and Ask the coach. A day line and Coming up open it, so a line has no
  buttons of its own.
- **Words for the plan rules** (`lib/rule-words.ts`): all text from the server that
  can name a rule goes through `plainRules` or `ruleName`
  (`tests/rule-codes.test.tsx`). A line on a plan change card goes through
  `plainLine`: one sentence that starts with its verb, and dates like "Sunday 3
  January" (`tests/server-texts.test.tsx`).
- **Import my plan** (`app/plan/import/`): two columns also on a phone, the user's words
  left in `meta` and muted, the session right with its day in 500. They stack when the
  column gets under 15rem (large text). "Not used" and "Rest" have a dashed outline, and
  what needs a look says "Look:" with an icon, never by colour. No row is left out and
  none is folded away. A number or a day in the user's words that the session does not have
  stands under it as "Not used as a number" or "Not used as a day". A week that the text
  names and the reading does not have is there too, empty, and named at the top. "New and
  being tested" stands on the page and above Accept, two lines in `meta`, with Send feedback.
- **Sport marks** (`sport-mark.tsx`): circle run, square climb, diamond strength,
  small dot other. Filled is done, an outline is planned.
- **Bars** (`bars.tsx`): only the chosen bar has a colour, with its number above:
  the sport's, or ink for all sports together.
  A dashed outline is what the plan has. Without `onChoose` they are a picture
  beside a number. With more than twelve on a phone, every other label goes.
- **The calendar** (`sessions-view.tsx`): a day's number, and under it what the day came
  to ("8 km", "95 min") on a tint of its sport, grey for strength and the rest. Two or
  more sessions say how many ("2 done"). A planned one is a dashed outline with its
  amount. Today's number is on a solid accent square. The chosen day is a lighter cell
  with a line over it, like the current page in the menu. The filled + in the header
  is Log a session.
- **A session's line** (`SessionRow` in `session-card.tsx`): mark, name and weekday,
  with a thin number at the right. Under a title that names the day, the name and
  the number are large. Today's name is 600, on no fill of its own. Its climbs are on
  the session's page, not on the line.
- **A session** (`session-sheet.tsx`): a page over the page on a phone, with a back
  button, and a dialog from 640px. Each climb is a circle in its grade's colour with
  the number of tries in it, and an open ring when it was not sent, with those
  words under them.
- **Dashboard and Your week:** the number is the chosen bar's. The Dashboard opens on
  the last finished week, because this one is still going, and Your week on its
  hardest day. "Your most" says in how many weeks. The title of
  Your week names the week ("Your week, 14–20 December"). A pace goal leads with the pace
  now, and the goal stands at the right, smaller.
- **You and its pages:** You leads with the days to the next goal, and its pages with a
  number or a sentence, never only a name. A form for the whole page (profile, gym)
  has its main button last, and a list has "Add a gym", "Add an exercise" or "Make
  your own form" last. A page that turns into its editor starts at the top, with the
  focus on it (`lib/page-swap.ts`).
- **A setting's row** (`setting-row.tsx`): the name, what it is now, and a chevron. It
  leads to a page or opens its own part under it. You is only such rows: what ends a
  session or deletes something is on Account, and light or dark is on Colours.
- **A gym's colours** (`gyms-view.tsx`): bands in the holds' real colours, from edge to
  edge on a phone, easiest first and taller the harder they are, so the order shows
  without colour. A tap changes a band's grade.
- **Plan rules** (`rules-view.tsx`): each rule has its number at the left and the
  server's own words beside it. The number is read from those words, so it can't say
  something else; a rule without one shows only the words.
- **Before the first message** (`data-step.tsx`): Coach is its own step once: what
  happens with what the user writes, in short sentences. No message box, one button
  ("I understand") held in view at the bottom, and a link to the whole text
  (`/privacy`). The words are in `app/privacy/words.ts`.
- **The intro** (`intro.tsx`): three steps over Today, once on a device, for someone who
  has logged nothing. Skip and Escape end it too. It waits until everything has
  loaded, so it never flashes and never covers an error, and it says only what the
  app does today.
- **Dark moments** (`moment.tsx`): Live, Effort and Summary are dark in both
  modes, with a level in the palette's running colour. The level only repeats
  what a number on the page says, so with nothing planned there is no level. The
  three are scenes of one page: the page stays, the content changes, and the
  focus goes to the new heading. A new scene takes no finger or mouse for its
  first 500ms, so a double tap never answers the next screen. The same holds
  for a question that takes the place of its button, and for the main button
  after a step of a workout. They cover the menu, and text on the level passes
  4.5:1 at every height (`e2e/layout/session.layout.ts`). A page you leave stays in
  the document, hidden, so what a page does to the rest of the document must end in
  an effect's cleanup.
- **A number to type** (`number-field.tsx`): Log's largest number and the one
  under it, each typed or changed with + and −. Not for a number the user only
  reads: that is a big number.
- **Labels of the Log form:** "Time (min)", "How hard was it?", "Anything to
  remember?", and a button that says what it saves: "Save the run", "Save the
  climb", "Save the workout" or "Save the session".
- **A card in the chat** (`chat-card.tsx`): a dashed box while it waits for an
  answer, a section with a line once it is answered or logged. A plan and a plan
  change have their answer in a bar that sticks to the end of the messages.
- **Where it comes from** (`answer-sources.tsx`): under an answer with sources, one
  row a paper, which opens the same sheet as the chip in the text.
- **A page for someone who is not in the app** (`entry-page.tsx`): sign-in and closed
  beta. The logo, one sentence, and what to do at the bottom, near the thumb.
  Sign-in has email and password only, and says to ask the person who invited you
  for a new password: a friend gets no email from Supabase. The maintainer's link by
  email is at `/sign-in?link`, and no page leads to it. "Privacy" and "Try the demo"
  (`demo/try-demo.tsx`) share the bottom row; "Try the demo" is the main button only
  where nothing else leads on.
- **Logo** (`logo.tsx`): Lap, in the text colour, thicker below 48px.

## The landing page

What a stranger gets at `/` (`app/welcome`). It is the one page that is not a
screen of the app, so it has rules of its own.

- Always dark, also in light mode, in each palette, and all its text is ink,
  because the blue level can be behind any of it.
- Three steps: what it is, one number behind a limit, one number behind an answer.
  Each number and each sentence has a test that reads its source
  (`tests/landing-claims.test.tsx`), and claims no more than the source does. The page
  never shows what the app does not have, and never sounds like open sign-up.
- The phone is the app's own parts with the demo's data, not a picture file, and it is
  `aria-hidden`. It has a phone's corners (43px), which nothing else has. It has an ink
  edge and no shadow.
- "Try the demo" is the main button and is in view all the time. "Sign in" is quiet.
- With reduced motion, without scripts, on a low screen or with text too large for one
  screen, it is a plain page: the three steps under each other, each with its own
  piece of the app. No text lies over other text, the phone or the button in either
  (`e2e/layout/landing.layout.ts`).
- It loads neither the menu, the sign-in library, the charts nor the chat, and its links
  are plain anchors (`tests/landing-page.test.tsx`).

## Motion

No staggered pop-ins, no replays on a tab re-tap, no hover growth, no
scroll-triggered animation (the landing page follows the scroll), no blinking dots or pulsing skeletons. Only these
move:

- the bottom sheet's slide, with transform only, and its backdrop and the
  page behind it (fading to 0.4 and shrinking to 0.96, `sheetBehind`, no
  blur) in step: 340ms to open, 220ms to close, all on `ease-drawer`
  (`cubic-bezier(0.32, 0.72, 0, 1)`). A sheet that mounts already open
  slides in with `starting:` (@starting-style); one that unmounts on close
  waits `SHEET_CLOSE_MS` first (`usePresence`, `lib/presence.ts`);
- the level of a dark moment, when what it shows changes (600ms);
- one thing becomes the next (`lib/grow.ts`): the Start button grows until it is
  the run's page (600ms), and each scene fades over the one that follows it. What
  moves is a copy that takes no touch and no focus: the real page is there at once;
- in a workout: the Undo bar and rest timer rise and fade in and out; the rest
  timer's slot grows and closes with it; a swiped set follows the finger and
  slides out while its gap closes; the rest bar shrinks. Timings:
  [Workout motion](../docs/design/reference.md#workout-motion);
- the pull up for a new chat on Coach (`lib/pull.ts`): the messages follow the
  finger by at most 104px and a ring round a pencil fills; let go early and they
  slide back (400ms). The line at the end of the messages says what letting go
  does, also with reduced motion, where nothing else shows the pull. The pencil in
  the header does the same with a tap;
- the cards of an intro step, which come in one after the other (500ms each, 160ms
  apart) in the order things happen. It is the only place where cards do;
- `animate-check` (280ms) on the tick of a session marked done;
- Today's 150ms fade on first load;
- the landing page's phone, level and text, which follow the scroll
  (`lib/landing-motion.ts`): the phone turns, opens in its layers at the second step
  and closes on an answer. The page's own scroll is never held or changed, and each
  step stands still for a while, so a press on Page Down ends where it can be read.

Only transform and opacity move, except the level's height and the swiped row's
gap (grid rows 1fr to 0fr). With reduced motion nothing moves and every screen
ends in the same state. What has `motion-fade` (the sheet, its backdrop, the page
behind, Undo and the rest timer) keeps a 150ms opacity fade without moving, and a
removed set fades where the finger left it.

## Accessibility

- Every tap target is at least 44x44px (`min-h-11`). Chips that are 40px tall
  (Coach's quick replies, the filter chips) grow their hit area to 48px with
  `HIT_AREA_Y` (`components/states.tsx`). The icon buttons in a header, a workout
  and the list of climbs are 44px at every text size: a finger does not grow with
  the text. A source chip in the
  text of an answer may share its room with the chip on the next line, down to
  24px, because its paper has a row of its own under the answer. A chip in a card
  has no such exception.
- Focus: a 3px `--focus` outline with 2px offset; a field shows a 2px accent ring.
  Never remove an outline without replacing it.
- Text: information is at least 13px, because small characters lose the most
  legibility, especially light on dark (Piepenbrock et al. 2013/2014). 12px is
  only for labels (names, never the numbers they name), chart ticks, legends,
  weekday initials, and chips and badges. Nothing goes below 12px
  (`tests/text-size.test.ts`).
- Sheets close with the X, a tap on the backdrop or Escape, and return focus to
  what opened them.
- The logo, the sport marks and the level are `aria-hidden`: words beside them
  carry the meaning.
- A slider and the bars are a real range input, so the arrow keys and a screen
  reader work, and a tap anywhere on them chooses. A finger on a range input
  sends no click, so they also listen for the finger itself.
- When a button goes away with what it did, the focus goes to what came instead
  (a heading, a status or the group), never to the page's body.
- The page scrolls a focused field clear of the phone menu (`pb-tab-bar` holds
  the scroll padding, in one place).
- Everything fits at 320px and with text at 200%. `e2e/layout/sweep.layout.ts`
  opens the pages and measures contrast, hit areas, sideways scroll and what the
  menu covers. A page a branch restyles joins its list, and its limits are never
  lowered.
- Icons that carry meaning have labels; decorative ones are `aria-hidden`.
- Live regions: new chat replies are announced (`aria-live="polite"`).
- Discreet mode (`lib/discreet.ts`): the eye is a 44px button in every page's
  header (`components/page-header.tsx`), left of the page's own action, at every
  width. Anything
  that shows personal numbers or notes gets `{...SENSITIVE}`; spread
  `{...REVEAL_UNIT}` on a row or card that one tap should reveal as a whole.
  Blurred content reveals on the first tap; the next tap acts as usual. The blur
  is 0.4 of the text's size and at least 6px. A number that is larger than the
  `SENSITIVE` element around it gets `data-large`, or it can still be read. A
  slider with a blurred number hides its knob (`personal`). It is visual only,
  so screen readers still read everything.

## Inputs and controls

- **Fields** (`components/field.ts`): `FIELD`, `TEXTAREA`, and `FIELD_BOX` with
  `FIELD_BARE` for a field that holds a unit or buttons. 54px tall, a 1px control
  edge, no fill; focus draws a 2px accent ring. A field is named by its label
  (`LABEL`); help text (`HELP`) is one or two short sentences. No page sets its
  own border colour on an input (`tests/style-guard.test.tsx`). `FIELD_LEAD` is a
  search that leads its page: title size, with a line under it.
- **Buttons** (`Button` in `components/states.tsx`): one main action on a screen
  (filled, 56px, full width in a form), an outlined second one (48px), and the
  rest as underlined text. Deleting is a text button in red. A disabled main
  button is sunken with `--faint` text, never a faded accent.
- **One choice of a few** (`components/segmented.tsx`): outlined options with the
  chosen one filled, for an answer in a form. `look="tabs"` is words with a line
  under the chosen one, for which view of a page to show. The outlined options
  wrap when large text leaves a word too little room.
- **Switch** (`components/switch.tsx`): a setting that is on or off and takes effect at
  once. In a form that is saved with a button it is a checkbox.
- **Filter chips** (`components/chip-row.tsx`): outlined, the chosen one filled, in
  a row that scrolls sideways.
- **Slider** (`components/dot-slider.tsx`): 1 to 10 on ten dots for effort, 0 to 10
  for pain. It has no knob until it is answered.
- **Stepper** (`components/stepper.tsx`): 56px − and + around a number, for a small
  number, instead of a native select.
- **Row menu** (`components/row-menu.tsx`): a row's "⋯" with its less frequent
  actions. One row never carries several outlined buttons.
- **Bottom sheet** (`components/bottom-sheet.tsx`): solid, from the bottom edge.

## Status and data

- An answer to a proposal stays in view: Accept stands in a bar at the bottom of
  the page while the plan scrolls (`e2e/layout/every-day.layout.ts`), and at the
  bottom of its card in the chat (`e2e/layout/coach.layout.ts`).
- Missed, skipped or paused training, and climbs that were not sent, are grey,
  never red.
- A dashed edge means not done or not decided yet: a planned session in the
  calendar, an empty day, a coach proposal. Nothing the coach proposes is stored
  until the user accepts it.
- Plan progress only counts up ("2 of 4 this week"), never what is missing.
- A missing value says why in words, never a lone dash.
- A screen shows the saved copy at once, and new numbers replace it without a word. It says
  "Saved yesterday 21:40. It may be old." (`SavedNote`, under the header, muted) only when the
  copy is from another day, the network failed or 4 s passed. After a change on the open
  screen the same line says "Updating…" until the new numbers are there. Placeholders are for a
  first visit, and for the moment after a write.
- A button that needs the network says why it can't be used, next to it.
- Deleting a session, a note or all chats, and pausing, finishing or leaving a plan, always asks
  first.
