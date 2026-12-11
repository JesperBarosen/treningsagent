# Design reference

What exists in the app's design today. The rules are in
[`frontend/DESIGN.md`](../../frontend/DESIGN.md), which wins if the two disagree.
Paths are from `frontend/`.

## Components

Shared controls (fields, segmented control, chips, stepper, row menu, buttons)
are in `DESIGN.md`, "Inputs and controls".

| Component | File | What it is for |
| --- | --- | --- |
| AppShell / NavBar | `components/nav.tsx` | the tab bar on every page: Today, Plan, Coach, Sessions, You |
| PageHeader | `components/page-header.tsx` | every page's header: back button, title, actions and the discreet eye |
| Today | `app/today/today-view.tsx` | the start page: today's session, the week and what is waiting |
| WeeklyReviewRow | `components/weekly-review-row.tsx` | last week's review on Today, until reviewed or skipped |
| BottomSheet | `components/bottom-sheet.tsx` | the glass sheet that slides up |
| CoachHome | `app/chat.tsx` | a new chat: one question, the orb, quick replies and the composer |
| WaitingChip | `app/chat.tsx` | "Change waiting", when an earlier chat left a proposal undecided |
| QuickReplies | `app/chat.tsx` | the suggested replies in Coach |
| Composer | `app/chat.tsx` | Coach's message field and send button |
| MessageBubble | `app/chat.tsx` | one chat message, from the user or the coach |
| Sessions | `app/sessions/sessions-view.tsx` | the calendar, with the chosen day's or week's sessions under it |
| SessionRow | `components/session-card.tsx` | one session in a list |
| SessionSheet | `app/sessions/session-sheet.tsx` | a session's details, with Edit and Delete |
| SessionForm | `components/session-form.tsx` | the Log page and the sheet's edit mode |
| You | `app/you/you-view.tsx` | the You tab: links to training and account pages, a break, sign out |
| GradeDot | `components/grade.tsx` | a ringed dot in a grade colour |
| ClimbChip | `components/grade.tsx` | a climb: grade dot, name and outcome icon |
| SportIcon | `components/icons.tsx` | a sport's icon |
| LoggedSessionCard | `components/session-card.tsx` | the chat's confirmation of a logged session |
| App icon | `scripts/icon.svg` | the app's icon; `node scripts/make-icons.mjs` renders the PNGs |
| States | `components/states.tsx` | Skeleton, EmptyState, ErrorState and Button |
| Dashboard charts | `app/dashboard/charts.tsx` | weekly load, pace and hardest climbs |
| PlanProposalCard | `components/plan-proposal-card.tsx` | a plan the coach proposed, with Accept and Dismiss |
| PlanView | `app/plan/plan-view.tsx` | the Plan tab, with the Days / Weeks switch |
| PlanDays | `app/plan/plan-days.tsx` | the Days mode: a timeline of this week |
| ProfileForm | `components/profile-form.tsx` | the training profile |
| ProfileStep | `components/profile-step.tsx` | the optional first-login step on Today |
| ProfileUpdateCard | `components/profile-update-card.tsx` | a profile change the coach proposed |
| TrendChip | `app/dashboard/dashboard-view.tsx` | a trend in one word |
| Dashboard summary | `app/dashboard/dashboard-view.tsx` | the phone's stat line and summary sentence |
| Dashboard | `app/dashboard/dashboard-view.tsx` | the filter, goals and charts (goals: `components/goals-panel.tsx`) |
| Account | `app/account/page.tsx` | password, coach, chart and dashboard settings |
| Log forms | `app/templates/templates-view.tsx` | the list of log forms and their editor |
| Gyms | `app/gyms/gyms-view.tsx` | the list of gyms and their editor |
| Sign in | `app/sign-in/sign-in-form.tsx` | sign in by email link or password |
| Review | `app/review` | last week's numbers and highlights |
| Log | `app/log` | the page around SessionForm |
| Plan proposal | `app/plan/proposal` | a proposed plan before it is accepted |
| Colours | `app/you/colours/colours-view.tsx` | the palette picker |

## Theme

An explicit choice is saved in
localStorage and set as `data-theme` on `<html>` by an inline script before the
first paint (`lib/theme.ts`), and it also sets the browser's `theme-color`.

## Colour tokens

Alpenglød's values. What each token is for is in `DESIGN.md`, "Colour".

| Token | Light | Dark |
| --- | --- | --- |
| `--canvas` | `#F6F3EF` warm off-white | `#121010` warm near-black |
| `--surface` | `#FFFFFF` | `#1A1716` |
| `--elevated` | `#FFFFFF` | `#231F1D` |
| `--sunken` | `#ECE7E1` | `#231F1D` |
| `--line` | `#DDD5CC` | `#332D2A` |
| `--control` | `#847A71` | `#857A72` |
| `--ink` | `#1C1714` | `#F2EDE7` |
| `--ink-muted` | `#4D443D` | `#B3AAA2` |
| `--accent` | `#9A4D14` copper | `#FF9B7A` apricot |
| `--on-accent` | `#FFFFFF` | `#2A0D04` |
| `--accent-soft` | `#FBE7D9` | `#3B241C` |
| `--climb` | `#006E78` glacier | `#5FD4D6` |
| `--climb-soft` | `#DCF1F1` | `#10302F` |
| `--danger` | `#A3133F` raspberry | `#FF7A9A` |
| `--danger-soft` | `#FDE8EE` | `#3A1A22` |
| `--grade-ring` | `#847A71` | `#857A72` |
| `--focus` | = accent | = accent |
| `--faint` | `#847A71` | `#7D746D` |
| `--day-run` | `#7D3D0F` | `#FF9B7A` |
| `--day-climb` | `#005860` | `#5FD4D6` |

## Palettes

The palettes are chosen on You → Colours (`app/you/colours`, `lib/palettes.ts`)
and saved per device in localStorage (there is no backend store for
preferences). The choice is `data-palette` on `<html>`, set by an inline script
before the first paint, so a saved palette never flashes Alpenglød first.
Alpenglød sets nothing.

Each palette sets every colour token in `app/globals.css`, in a block per
theme (Light, Dark, and System when the OS is dark), from a short spec: bg,
surface, elevated, line, ink, muted, faint, accent, accent-ink, climb,
strength and the orb's three colours. The light variant of a dark palette
keeps Alpenglød's warm off-white neutrals and steps the palette's accent, climb
and strength darker (same hue) until they pass. Papir is a light palette only:
with Dark, or System on a dark phone, the app shows Alpenglød dark.

Where a spec value failed a check, it was stepped in lightness (hue kept)
until it passed the contrast minimums in `DESIGN.md`, and the generator reports
every step. The four sport colours are ΔE 15 apart (8 for protan and deutan
vision). Chart colours sit in their own blocks that the colour-blind chart palette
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

## Chart colours

Chart series use their own, brighter steps of the sport colours, so bars read
as filled shapes rather than text colours. The same steps colour the sport bar
on a Sessions row, the dots under a calendar day and the plan timeline's
blocks. They pass every check in the dataviz validator: colour-blind
separation, normal-vision separation and contrast with the surface.

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `--chart-run` | `bg-chart-run` | `#B8581C` | `#F08060` | running |
| `--chart-climb` | `bg-chart-climb` | `#00808A` | `#2FB3B6` | climbing |
| `--chart-strength` | `bg-chart-strength` | `#3C4D7C` steel navy | `#B8C3D6` steel | strength |
| `--chart-other` | `bg-chart-other` | `#1B1918` | `#6A6562` warm grey | other training, a warm neutral |

All four pass in both themes (worst normal ΔE 15.0 light / 15.1 dark, worst protan/deutan 12.8 / 8.1, OKLab ×100;
`tests/sport-colours.test.ts`). The dark steel and warm grey were searched
for, not picked: a lighter "other" brought steel and other too close for
deutans. Strength is ΔE 15.8 from grade blue in light mode.

People can switch charts to a **colour-blind friendly** palette on the Account
page (`lib/chart-prefs.ts`, saved per device and set as
`data-chart-palette="cvd"` on `<html>` before the first paint; design-visual
V-L1). Only the chart tokens change; sport icons keep copper and teal.

| Token | Light | Dark |
| --- | --- | --- |
| `--chart-run` | `#E5753C` orange | `#F25A00` |
| `--chart-climb` | `#0046EE` blue | `#616EFF` |
| `--chart-strength` | `#96285A` plum | `#924F70` rose |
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

On Sessions the legend sits behind a small info button, in a popover.

## The coach orb

The coach's sign (`components/coach-orb.tsx`, ported from
`docs/design/redesign-2026-11-30/coach-orb-standalone.html`).
Its colours are the same in both themes, since it is a lit object, like the grades are physical holds. They are set once in `:root`:

| Token | Value | Use |
| --- | --- | --- |
| `--orb` | `#FF8A5C` apricot | body towards the edge, outer glow, contour lines, patches |
| `--orb-hi` | `#FFD2BD` peach | the rim (apricot mixed 35 % with white), every third contour |
| `--orb-ember` | `#3A1A10` deep ember | the centre at 0.35 opacity |
| `--orb-deep` | `#0E0A08` | the dark drifting patches |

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
