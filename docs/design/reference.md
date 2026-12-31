# Design reference

What exists in the app's design today. The rules are in
[`frontend/DESIGN.md`](../../frontend/DESIGN.md), which wins if the two disagree.
Paths are from `frontend/`.

## Components

Shared controls (fields, options, chips, slider, stepper, row menu, buttons)
and the parts of a page (header, big number, section, day line, bars, sport marks, dark moment, logo)
are in `DESIGN.md`, "Shared parts" and "Inputs and controls".

| Component | File | What it is for |
| --- | --- | --- |
| AppShell / NavBar | `components/nav.tsx` | the menu on every page: Today, Plan, Coach, Sessions, You (in the demo Dashboard instead of You) |
| PageHeader | `components/page-header.tsx` | every page's header: back button, small title, the discreet eye and the page's action |
| BackLink | `components/back-link.tsx` | the header's arrow: back to the page the user came from, else to its fixed page |
| Today | `app/today/today-view.tsx` | the start page: today's number, Start, Coming up, the week, running this week and what is waiting |
| Avatar | `components/avatar.tsx` | Today's link to You |
| PlannedSheet | `components/planned-sheet.tsx` | a planned session and what can be done with it, from Today and Plan |
| TwoColumns | `components/two-columns.tsx` | Today, Plan and a proposed plan from 1024px |
| WeeklyReviewRow | `components/weekly-review-row.tsx` | last week's review on Today, until reviewed or skipped |
| BottomSheet | `components/bottom-sheet.tsx` | the sheet that slides up |
| CoachHome | `app/chat.tsx` | a new chat: the logo (64px, still and dim) and the day's question under it |
| WaitingChip | `app/chat.tsx` | "Change waiting", when an earlier chat left a proposal undecided |
| QuickReplies | `app/chat.tsx` | two starters in a new chat (Log a session, Am I improving?), a row of four chips in a conversation; the demo shows its recorded questions |
| PullNewChat | `components/pull-new-chat.tsx`, `lib/pull.ts` | the messages area, and the pull up past its end that starts a new chat |
| PastChatsView | `app/coach/chats/past-chats-view.tsx` | the user's chats by week and month; a row hands its chat to Coach (`lib/past-chats.ts`) |
| AnswerSources | `components/answer-sources.tsx` | "Where it comes from" under an answer |
| ChatCard, AnswerBar | `components/chat-card.tsx` | the frame of the chat's cards, and the bar with Accept and Dismiss |
| Composer | `app/chat.tsx` | Coach's message field and send button |
| MessageBubble | `app/chat.tsx` | one chat message, from the user or the coach |
| Sessions | `app/sessions/sessions-view.tsx` | the calendar with the chosen day's or week's sessions under it, the list by week, and the start with no sessions |
| SessionRow | `components/session-card.tsx` | one session on a line: `look="week"` or `look="day"` (large) |
| SessionSheet | `app/sessions/session-sheet.tsx` | a session's page over the page, with Edit and Delete |
| ClimbMark | `components/grade.tsx` | one climb in a session: a circle with its tries, or an open ring |
| Session numbers | `lib/session-numbers.ts` | a logged session's number and line, a week's sum, climbs by grade, the comparison and the effort of each day |
| SessionForm | `components/session-form.tsx` | the Log page and the sheet's edit mode |
| Live | `app/session/live-view.tsx` | the run or the step that goes, then "How hard was it?" |
| Moment, Scene | `components/moment.tsx` | the dark page with the level, and what stands on it |
| SummaryScene, SessionSummary | `components/session-summary.tsx` | the saved session, the week and the wins, after a run and after Log |
| LeadField, SideField | `components/number-field.tsx` | the numbers in Log that are typed or changed with + and − |
| WorkoutScreen | `components/workout-screen.tsx` | a strength session, set by set |
| You | `app/you/you-view.tsx` | the You tab: the days to the next goal, and a row for each page under Training, Logging and App |
| SettingRow | `components/setting-row.tsx` | a row with a name, its value and a chevron: a link, or a button that opens its part |
| Switch | `components/switch.tsx` | a setting that is on or off at once |
| Intro | `components/intro.tsx`, `lib/intro.ts` | the first visit's three steps over Today, and the mark that they were seen |
| Notes | `app/you/notes/notes-view.tsx` | what the coach remembers: how many, add, edit, still true and delete |
| Plan rules | `app/you/rules/rules-view.tsx`, `ruleNumber` in `lib/rule-words.ts` | each rule's number, words and studies, and the sources that wait for an answer |
| GradeDot | `components/grade.tsx` | a ringed dot in a grade colour |
| ClimbChip | `components/grade.tsx` | a climb: grade dot, name and outcome icon |
| SportIcon | `components/icons.tsx` | a sport's icon |
| LoggedSessionCard | `components/session-card.tsx` | the chat's confirmation of a logged session |
| Logo, Wordmark | `components/logo.tsx` | the logo Lap, alone or with the app's name |
| App icon | `scripts/icon.svg` | Lap as the app's icon; `node scripts/make-icons.mjs` renders the PNGs and the favicon |
| States | `components/states.tsx` | Skeleton, EmptyState, ErrorState and Button |
| Dashboard charts | `app/dashboard/charts.tsx` | weekly load, pace and hardest climbs |
| PlanProposalCard | `components/plan-proposal-card.tsx` | a plan the coach proposed: week 1's number over a bar a week, the reason, Accept and Dismiss |
| PlanView | `app/plan/plan-view.tsx` | the Plan tab: the week's number, the weeks as bars, one line per day and the plan's actions |
| WeekLead, WeekDays | `app/plan/plan-weeks.tsx` | a week's number with the bars, and its days; Plan and the proposal share them |
| Take a break | `app/you/break/break-view.tsx` | starts, changes and ends a break; the form is in `components/pause-panel.tsx` |
| ProfileForm | `components/profile-form.tsx` | the training profile |
| ProfileStep | `components/profile-step.tsx` | the optional first-login step on Today |
| ProfileUpdateCard | `components/profile-update-card.tsx` | a profile change the coach proposed |
| TrendChip | `app/dashboard/dashboard-view.tsx` | a trend in one word |
| Dashboard's lead | `app/dashboard/dashboard-view.tsx`, `leadWeeks` in `lib/dashboard.ts` | the chosen week's number and its bars: kilometres, climbs sent or load |
| Dashboard summary | `app/dashboard/dashboard-view.tsx` | the phone's three numbers and summary sentence |
| Dashboard | `app/dashboard/dashboard-view.tsx` | the filter, the lead, goals and charts, in one column (goals: `components/goals-panel.tsx`) |
| Account | `app/account/account-view.tsx` | the coach's auto-save, chart and dashboard settings, password, delete all chats, sign out |
| Log forms | `app/templates/templates-view.tsx` | the log forms (built-in and own), the ready ones, and the editor |
| Exercises | `app/exercises/exercises-view.tsx` | the search, the exercises with the best set of the last time, and their sheet |
| Gyms | `app/gyms/gyms-view.tsx` | the last gym's colours as bands, the other gyms, a colour's grade and the editor |
| Sign in | `app/sign-in/sign-in-form.tsx` | sign in with a password, or with a link by email |
| Closed beta | `app/closed-beta/closed-beta-view.tsx` | what an account that is not invited gets: the demo, and Sign out |
| EntryPage | `components/entry-page.tsx` | the frame of the two above |
| TryDemo | `components/demo/try-demo.tsx` | the way into the demo, as the main button or as text |
| Landing page | `app/welcome` | what a signed-out visitor gets at `/`: the words (`words.ts`), the phone (`phone.tsx`, with the demo's Thursday from `sample.ts`), the layout (`landing.css`) and the script (`landing.tsx`) |
| Menu | `components/menu.tsx` | loads the menu on every page but the landing page |
| Review | `app/review` | last week's number, how hard each day was, what it means, highlights and the note |
| Log | `app/log` | the page around SessionForm |
| Past chats | `app/coach/chats` | the list of earlier chats |
| Plan proposal | `app/plan/proposal` | a proposed plan before it is accepted |
| Import my plan | `app/plan/import` | the pasted text, when it starts, and each week as two columns: the user's words and the session (`import-weeks.tsx`), with one session's form in a sheet (`session-sheet.tsx`) |
| Colours | `app/you/colours/colours-view.tsx` | the palettes as tiles under a preview, and Auto, Light or Dark |

## Theme

An explicit choice is saved in localStorage and set as `data-theme` on `<html>`
by an inline script before the first paint (`lib/theme.ts`). `data-theme` sets
`color-scheme`, and every token is a `light-dark()` pair. The browser's
`theme-color` takes the palette's `--top` (`PALETTE_TOP` in `lib/palettes.ts`). Auto, on You → Colours,
removes the choice, and the system decides again.

## Colour tokens

Mist's values. What each token is for is in `DESIGN.md`, "Colour".

| Token | Light | Dark |
| --- | --- | --- |
| `--canvas` | `#eceff4` | `#12161e` |
| `--top` | `#d5dbe5` | `#222a37` |
| `--surface` | `#ffffff` | `#1d2430` |
| `--elevated` | `#ffffff` | `#2b3444` |
| `--sunken` | `#dfe4ec` | `#1d2430` |
| `--line` | `#b4bdcb` | `#3b4659` |
| `--control` | `#707b95` | `#8592a8` |
| `--ink` | `#1f2633` | `#eef2f8` |
| `--ink-muted` | `#475063` | `#a9b4c6` |
| `--faint` | `#707b95` | `#8592a8` |
| `--accent` | `#2b3a55` | `#dbe5f5` |
| `--on-accent` | `#f7f9fc` | `#12161e` |
| `--run` | `#2f5fb3` | `#8db4f5` |
| `--run-soft` | `#d3e0f7` | `#24395c` |
| `--climb` | `#0b7285` | `#6fd0d8` |
| `--danger` | `#a3133f` | `#ff7a9a` |
| `--danger-soft` | `#fde8ee` | `#3a1a22` |
| `--grade-ring` | `#707b95` | `#8592a8` |
| `--bar` | `#bcc5d2` | `#3b4659` |
| `--level` | `#2f5fb3` | `#2f5fb3` |
| `--level-deep` | `#1c3766` | `#1c3766` |
| `--day-run` | `#234887` | `#a9c7f8` |
| `--day-climb` | `#084f5c` | `#8adbe1` |
| `--line-strong` | = ink | = ink |
| `--accent-soft` | = run-soft | = run-soft |
| `--focus` | = run | = run |

The values are the approved design's, except where they were stepped to pass the
minimums: light `--control` (3:1 on the top of the gradient) and the calendar's
two day numbers.

## Palettes

The palettes are chosen on You → Colours (`app/you/colours`, `lib/palettes.ts`)
and saved per device in localStorage (there is no backend store for
preferences). The choice is `data-palette` on `<html>`, set by an inline script
before the first paint, so a saved palette never flashes Mist first. Mist sets
nothing.

Each palette sets every colour token in `app/globals.css`, in one block that also
serves the dark moments inside the page and the palette's swatch in the picker.
The seven older palettes keep the colours they had. Their newer tokens come from
those: `--top` is a step of their own ground, `--run` is the accent, and
`--level` is the running colour stepped dark enough for ink on it. Papir is a
light palette only: in dark mode it shows Alpenglød. The four sport colours in
charts are ΔE 15 apart (8 for protan and deutan vision). Chart colours give way
to the colour-blind chart palette (Account → Charts). `tests/palettes.test.ts`
checks every palette and theme.

| Palette | `data-palette` | Light: canvas · accent · run · climb | Dark: canvas · accent · run · climb |
| --- | --- | --- | --- |
| Mist (default) | none | `#eceff4` · `#2b3a55` · `#2f5fb3` · `#0b7285` | `#12161e` · `#dbe5f5` · `#8db4f5` · `#6fd0d8` |
| Alpenglød | `alpenglod` | `#f6f3ef` · `#9a4d14` · `#9a4d14` · `#006e78` | `#121010` · `#ff9b7a` · `#ff9b7a` · `#5fd4d6` |
| Fjord | `fjord` | `#f6f3ef` · `#005cec` · `#005cec` · `#98590d` | `#0a0e16` · `#5b9bff` · `#5b9bff` · `#f2b366` |
| Gran | `gran` | `#f6f3ef` · `#1f7748` · `#1f7748` · `#72430a` | `#0a0f0c` · `#4fd18b` · `#4fd18b` · `#f0a74f` |
| Myr | `myr` | `#f6f3ef` · `#856313` · `#856313` · `#296e98` | `#12130d` · `#e3b23c` · `#e3b23c` · `#8cc0e0` |
| Tjære og rosa | `tjaere` | `#f6f3ef` · `#cc1835` · `#cc1835` · `#377149` | `#15100f` · `#f39aa8` · `#f39aa8` · `#baddc5` |
| Is og kobber | `kobber` | `#f6f3ef` · `#1e708c` · `#1e708c` · `#9d5627` | `#111315` · `#b9e2f0` · `#b9e2f0` · `#d38450` |
| Papir (light only) | `papir` | `#f2eee5` · `#b5381a` · `#b5381a` · `#1d6b74` | Alpenglød's |

## Chart colours

Chart series use their own steps of the sport colours, so bars read as filled
shapes rather than text colours. The same steps colour
the calendar's tints for running and climbing. In Mist the
design's blue and teal are too alike for a colour-blind reader, so the chart
steps are further apart than `--run` and `--climb`.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--chart-run` | `bg-chart-run` | `#2d5eb4` | `#8bacf9` | running |
| `--chart-climb` | `bg-chart-climb` | `#15796f` | `#64d8cd` | climbing |
| `--chart-strength` | `bg-chart-strength` | `#40464f` | `#848a90` | strength |
| `--chart-other` | `bg-chart-other` | `#1a1a19` | `#ebebea` | other training |

Every pair is ΔE 15 or more for normal vision and 8 or more for protan and deutan
(OKLab ×100; `tests/sport-colours.test.ts`).

People can switch charts to a **colour-blind friendly** palette on the Account
page (`lib/chart-prefs.ts`, saved per device and set as
`data-chart-palette="cvd"` on `<html>` before the first paint; design-visual
V-L1). Only the chart tokens change; sport marks keep their colours.

| Token | Light | Dark |
| --- | --- | --- |
| `--chart-run` | `#E5753C` orange | `#F25A00` |
| `--chart-climb` | `#0046EE` blue | `#616EFF` |
| `--chart-strength` | `#96285A` plum | `#985A80` rose |
| `--chart-other` | `#36332E` near-black | `#CFC9BD` |

Every pair passes for protan, deutan **and tritan**, clearly further apart than
the standard palette, with 15+ for normal vision (`tests/chart-prefs.test.tsx`).
The Account page's swatches use the same values, and its standard swatches follow the palette picked on You → Colours.
The same page sets the Dashboard on a phone to "Summary first" (default) or
"Everything open".

Marks: bars at most 24px wide with a rounded 4px top and a square baseline, a
2px surface gap between stacked segments, 2px lines, dots of at least 8px with a
2px surface ring, and solid hairline gridlines in `--line`.

## Grade colours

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

On the climb chip:

- **flash** (sent, 1 attempt): solid chip with a bolt icon.
- **sent**: solid chip with a check icon.
- **tried** (not sent): dashed outline, muted text, no icon. Grey, never red.

A session's page shows circles instead (`ClimbMark`), with their legend in words under them.

## Workout motion

In a workout: the Undo bar and rest timer rise 8px and fade in and out
(200ms, `ease-out-strong`, `cubic-bezier(0.23, 1, 0.32, 1)`), as
transitions so a quick second Undo retargets; the rest timer's slot
grows and closes with it (200ms, gap included), so the Undo bar above
moves instead of jumping; a swiped set follows the finger 1:1, springs
back (200ms), or past a third of the row or on a flick (over 0.11 px/ms)
shows Undo at once and slides out (200ms) while its gap closes (from
120ms, 160ms), gone at 280ms; the rest bar shrinks with `scaleX`,
linear, a step a second.
