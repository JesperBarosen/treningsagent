# Training plans and proposals: design

Design for the milestone **Training plans and proposals**: plans of 4 to 12 weeks with planned sessions (1 to 24 when the plan is the user's own), a coach that proposes plans and changes to them, and planned versus done. It covers #39 (plans and `propose_program`) and #38 (coach suggestions you can accept, adjust or dismiss; N9 in `docs/design-proposals-2.md`), and prepares #34 (return to training after a pause) and #26 (an optional weekly goal). Plans, proposals, changes, the load rules and the user's own plans are built; where a part is not, its section says so.

Mockups (dark, 375 px phone; variant A and B where a choice matters):

1. [Coach proposes a plan](design-mockups/training-plans/01-plan-proposal.html)
2. [The Plan view](design-mockups/training-plans/02-plan-view.html)
3. [Today on Coach, and logging a planned session](design-mockups/training-plans/03-log-planned.html)
4. [Coach proposes a change after missed sessions or a pause](design-mockups/training-plans/04-change-proposal.html)
5. [Planned vs done on the Dashboard](design-mockups/training-plans/05-dashboard-planned.html)

The work is split into six issues, #116–#121 (section 11).

---

## 1. What the current code gives us

- **Coach loop** (`backend/chat.py`): a tool-use loop on Claude Haiku with up to 10 tool rounds per message. Tools: `log_session` / `draft_session`, `get_history`, `get_training_load`, `calculate_progression`, `set_goal`, `get_goals`, `get_tag_patterns`, `list_templates`. The system prompt already forbids diagnosing pain or injury and asks for neutral wording and a professional if pain persists.
- **Approval flow (N4)**: `draft_session` validates and returns a draft without storing it; the app shows a card with Save, Review and dismiss, and earlier turns record "[User saved the draft as: ...]". "Save chat sessions without asking" (`auto_save`) lets the coach store sessions directly.
- **Goals** (`goals.py`): `climb_grade` (any gym, V or Font since #98) and `run_pace`, with a target date, never "failed".
- **Pauses** (`pauses.py`): reason, and for an injury a body part, pain 0–10 and a note. Paused days are left out of trends and the acute:chronic ratio. The app never diagnoses.
- **Load**: session-RPE (minutes × effort) per day and week, per sport, and an acute:chronic ratio shown as a rough guide (`tools.get_training_load`).
- **Weekly review** (`frontend/lib/week-review.ts`): words built only from backend numbers and trend words, never generated.
- **Sports and templates**: running, climbing, strength and other; session templates with typed fields, including number fields with several measures (#111).

Plans build on all of these rather than adding a parallel system.

## 2. Principles from research/

The papers in `research/` are about personal informatics, behaviour change and interface design. They are already summarised as principles P1–P24 in `docs/design-research.md`; this design uses the ones that apply:

| Principle | Paper | What it means for plans |
|---|---|---|
| P5 Balance automation with control | *A Stage-Based Model of Personal Informatics Systems* (Li 2010) | The coach proposes; the user decides. Nothing is saved or changed without a yes. |
| P6 Plan for lapses and coming back | *A Lived Informatics Model of Personal Informatics* (Epstein 2015) | Missed weeks and pauses are normal; the plan bends instead of breaking. |
| P8 Changing motivations | Epstein 2015 | Plans are optional. Training without one keeps working exactly as today. |
| P9 Accept partial entries | Epstein 2015 | A session that roughly matches a plan still counts; targets are not a pass/fail test. |
| P17 Positive | *Theory-Driven Design Strategies for Technologies that Support Behavior Change in Everyday Life* (Consolvo 2009) | Done sessions get a quiet tick; a missed one is "not done", never red, never a streak lost. |
| P18 Controllable | Consolvo 2009 | Move, skip, edit and delete planned sessions; leave a plan at any time. |
| P19 Trending and historical | Consolvo 2009 | Planned vs done over weeks, related to the goal the plan serves. |
| P22 Design for preparation and action | *Mapping and Taking Stock of the Personal Informatics Literature* (Epstein 2020) | A plan is preparation; "Log it" from a planned session is the action. |
| P23 Expect life to interrupt | *Abandonment of personal quantification: A review and empirical study* (Attig 2020) | Ending a plan early can be a success; the app asks, it doesn't judge. |
| P24 Never frame numbers as failure | Attig 2020 | "4 of 5 sessions this week", not "1 missed". |
| P10 Large thumb targets | *Target Size Study for One-Handed Thumb Use on Small Touchscreen Devices* (Parhi 2006) | Every control in the Plan view is at least 44 px. |

**None of these twelve covers training load.** Nine training-load papers were added later (P25–P33 in `docs/design-research.md`, section 1.7); section 5 says which load rules they back and which still **need a source**.

## 3. What a plan is

- **A plan** has a name, a start date (a Monday), a length of **4 to 12 weeks** (the user's own plan: **1 to 24**, `plans.SIZES`), an optional **goal** it serves (`goals.id`), a status (active, paused, finished, left) and the reasoning the coach gave, in a sentence or two. At most one plan is active at a time (Q3).
- **A week** in a plan has an index (1…n), a kind (**build**, **deload**, **taper** or **test**) and an optional note ("lighter week"). Weeks are derived from the start date, so moving the plan moves every week.
- **A planned session** is on a day, has a sport and optionally a **template**, a short title ("Easy run", "Max hangs"), and a **target**:
  - core targets: `duration_min`, `effort` (RPE 1–10), and for running `distance_km`;
  - climbing: grade targets in any grade system, e.g. "4 × gym blue" or "2 × V4 tries";
  - templated sessions: target values in the template's own shape, including measures (`{"hangboard": {"kg": 5, "s": 10, "sets": 6}}`).
  Every target is optional; "an easy 30-minute run" is a valid target.
- **Planned load** for a session is `duration_min × effort` (the same session-RPE the app already uses), so planned and done load compare directly.
- **Goals**: a plan may serve one goal. Its final week can be a **test** week ("try the red"), and a goal with a date sets the plan's end (Q4). Reaching the goal early ends nothing by itself; the coach may propose finishing or continuing the plan.

## 4. propose_program: proposals through the existing approval flow

The coach never saves a plan. It **proposes**, the app shows the proposal as a card, and only the user's **Accept** stores it, just as `draft_session` works for sessions (N4).

**Tool `propose_program`** (validated, never stored):

```json
{
  "mode": "new",
  "name": "6 weeks to a red",
  "goal_id": 12,
  "start_date": "2026-11-23",
  "weeks": [{"index": 1, "kind": "build"}, {"index": 4, "kind": "deload", "note": "lighter week"}],
  "sessions": [
    {"date": "2026-11-24", "sport": "climbing", "title": "Limit bouldering",
     "target": {"duration_min": 90, "effort": 8, "grades": [{"system": "gym", "grade": "red", "count": 3}]}},
    {"date": "2026-11-25", "sport": "running", "title": "Easy run",
     "target": {"duration_min": 35, "effort": 4, "distance_km": 6}},
    {"date": "2026-11-27", "sport": "other", "template_id": 4, "title": "Hangboard",
     "target": {"duration_min": 30, "effort": 7, "values": {"hangboard": {"kg": 5, "s": 10, "sets": 6}}}}
  ],
  "rationale": "Two climbing days, one easy run and one hangboard day a week, lighter in week 4."
}
```

`mode: "change"` takes a `plan_id` and a list of changes (`add`, `move`, `remove`, `edit` on planned session ids, and `shift` to move every remaining session by n days) instead of a whole plan.

**Asking first (#135).** Before `propose_program` the coach needs, from the user and never guessed: sessions per week, the days they can train, and any injury or pain. It checks current form with `get_training_load` or `get_history`. If something is missing it asks for all of it in one short message; the tool refuses a call without them. What the user said that shaped the plan goes in `user_said` and is shown on the card and in the preview. An active injury or illness pause (N5) blocks a regular plan automatically. With pain, the plan stays conservative, and the coach never diagnoses and suggests a physiotherapist if it persists. A proposal also needs duration and effort on every session (so planned load can be drawn), a type on every run, and a concrete workout on every quality run, on the user's days and no more sessions a week than they said.

**Preview (#135).** "View plan" on the card opens the whole proposal at `/plan/proposal`, week by week with every target, marked "Proposal, not saved", with Accept and Dismiss.

**What the server adds and checks** (`plans.py`, the same module the app's API uses):

- Shape and limits: 4–12 weeks; dates inside the plan; at most 2 sessions a day (3 in the user's own plan, and at most 168 in all); sports and templates are the user's; targets valid against the template, reusing `forms.validate_values`.
- **Planned load per week** and the **projected acute:chronic ratio**, from the user's real history plus the planned sessions.
- **Guardrails** (section 5): a proposal that breaks a sourced load rule (L1a, L1b, L2, L3) is refused, with the reason and what the rules allow. Between 10% and 30% more running a week it is advice on the card, and only for a user who asked to build faster. It also refuses proposals that start during an active pause, unless they're a return-to-training plan the user asked for (#34).
- The result carries the computed load per week, so the card can draw it without another request.

**The time for one session.** When the profile has it (`session_max_min`), no session in a proposal may be longer. A shorter time that the user gives in the chat wins. A longer one needs the user's own words about a longer time, which the server finds in their messages (`plans._session_max`). When the time leaves no room for the usual start of week 1, the start is lower, and the card says why. The ceilings stay. In a change, a session that was too long already may stay or get shorter. Accept does not check it again: it is the user's time, not a load rule.

**The card** (mockup 1): name, length, sessions a week, a small planned-load bar per week with deload weeks marked, the coach's one-line rationale, and **Accept**, **Review** and **Not now**.

- **Accept** stores the plan (`POST /plans` with the proposal). The server checks the load rules again first (section 5, "Saving checks again"). History gets "[User accepted the plan: ...]".
- **Review** opens the Plan view with the proposal as an unsaved draft; the user can move, remove or edit sessions, then Accept there.
- **Not now** leaves nothing behind, and the coach doesn't bring the same plan up again that week (N9).
- A **change proposal** (mockup 4) shows only what changes: "Move Thursday's run to Friday", "Make week 3 a lighter week". Accept applies all of it, and Review lets the user pick.

**The "Save without asking" setting doesn't apply to plans** (Q5): a plan always needs an explicit Accept.

**Reading tool `get_plan`**: the active plan, this week's and next week's planned sessions with their status, planned vs done load per week, and the plan's goal. The coach calls it before answering "what should I do today?" or proposing a change.

## 5. Load principles

The app measures load as **session-RPE** (minutes × effort) and shows an **acute:chronic ratio** as a rough guide (`tools.py`). Nine training-load papers in `research/` now back some of the rules; they are summarised as **P25–P33** in `docs/design-research.md` (section 1.7), with study type, size and how strong the evidence is.

The rules live in one place (`plans.RULES`), so a value changes one line, and evals test behaviour against the parameter, not a hard-coded number. **None of these papers shows that following a rule prevents injury**: they are observational studies, reviews, expert consensus or commentary. So every number below is a **cautious default**, the safer value where papers disagree, and the coach says so ("a common cautious step", never "science says"). A sourced rule refuses a proposal that breaks it, and L1b has a band where it advises instead; no rule makes the coach claim that a plan is safe.

| Rule | What it controls | Value | Source | Status |
|---|---|---|---|---|
| L0 Load measure | How planned and done load are counted and compared | Load = minutes × effort (1–10), effort entered **after** the session. Planned effort is an estimate; planned vs done is shown side by side, never as pass/fail. | P25 | **sourced** (moderate to strong) |
| L1a Longest run | Longest planned run against the user's recent runs | `max_run_vs_longest_30d = 1.10`: no planned run more than 10% longer than the longest run in the last 30 days. With no run in the last 30 days, start from the user's typical recent run or ask. | P31 | **sourced** (strong association, observational) |
| L1b Weekly running increase | Planned weekly running distance against the week before | `max_weekly_run_increase = 0.10` (10%). P29 saw more injuries at 20–60% than under 20%; P30 says the 10% rule itself isn't evidence-based and P31 found no week-to-week effect. 10% is the safer side of "clearly under 20%", labelled as a cautious default. `limit = 0.30`: from 10% to 30% is advice, only when the user asks to build faster; above 30% is refused (below). | P29, P30, P28, P37 (read from the abstract only) | **sourced, uncertain** (weak to moderate) |
| L1c Weekly increase, other sports | Weekly load increase for climbing, strength and other | `max_weekly_increase`: placeholder | — | **needs source** |
| L2 Lighter weeks | How often a lighter week comes | `deload_every = 4`: every 4th week is a lighter week (the short end of the commonly used 4–6 weeks). The user can make any week lighter when tired, and the coach offers that when the user says they're worn out. | P27 | **sourced, weak** (expert consensus, strength sports) |
| L2b How much lighter | Size of the reduction | `deload_factor`: placeholder; the week gets less volume (fewer or shorter sessions) at the same or lower effort. No paper gives a number. | P27 (principle only) | **needs source** (the number) |
| L3 Taper | Load before a goal date or test week | `taper_weeks = 2`: at most 2 taper weeks in a row. `taper_factor = 0.6`: the taper weeks average at most 60% of the last full week's running (a cut of at least 40%), and no taper week is longer than the one before. A cut over 60% is a note (the papers saw the clearest gain at 41–60%). Keep intensity and frequency: shorter runs, not fewer, and a short quality session stays (notes, not refusals). | P34, P35 | **sourced, moderate** (meta-analyses of trained athletes; performance, not injury) |
| L4 Running with strength or climbing | Hard days in a row across sports; spacing of hard climbing, hangboard and running days | `max_hard_days_in_a_row`, `finger_rest_days`: placeholders | — | **needs source** |
| L4b Climbing and finger load | Hangboard and limit-climbing load and progression | App defaults (`plans.finger_check`): no hangboard session while a finger, hand, elbow or shoulder hurts, in the chat or in the profile (pain that is plainly in the legs does not count); without pain never two days in a row, and at most 3 days a week. Progression: no number. With any pain, a climbing or strength session of effort 7 or more follows L8's rule for quality runs: none in week 1, none above 2/10 | — | **needs source** (every number) |
| L5 Ratio | What the acute:chronic ratio may do | **Soft warning only.** Shown as "this week compared with the last four", a rough guide. It never blocks a proposal, is never called an injury risk, and no "safe band" is quoted as fact. | P26, P31 (P33 suggested it might help, but is older and untested) | **sourced** (moderate) |
| After a running break | The first runs after 14 days or more without one | `after_break = 0.75`, `days = 14`: a run is at most 75% of the longest run in the 30 days before the break, or 10% above the longest run since it when that is more. A lower limit (L1a, L1b, pain) always wins. | None: the user's decision of 26 December 2026 | **app default, not proven** |
| L6 After an injury pause | How a plan restarts (#34) | Restart below the pre-pause load (`return_start_factor`: placeholder number). Step up only when the user reports no worse pain, never by the calendar alone; L1a and L1b apply from the post-pause runs. Suggest a physiotherapist or doctor for the return decision; never diagnose. | P33 | **sourced, weak** (the approach); **needs source** (the numbers) |
| L7 Half-marathon goal | Volume a half-marathon plan builds towards | Build towards about 32 km a week and a long run near 21 km **only as far as L1a and L1b allow** in the weeks available; if they don't fit, say so rather than push volume. | P32 | **sourced, moderate** (performance; observational) |
| L8 Intensity distribution (#135) | How a running week mixes easy and hard | Every run has a type (easy, long, intervals, tempo, recovery). Most running volume is easy (easy, long, recovery); quality sessions (intervals or tempo, each with a concrete workout such as "6 x 800 m at 10 km pace, 90 s jog rest") are limited per week; none in the final days before a goal date or in a taper's end. A build week with 3+ runs gets at least one quality session unless the user's form or pain says otherwise. `easy_share_min = 0.77`: the polarised group in P36 trained about 77% of the time easy and 20% hard. The app counts km per whole session, so a tempo run's easy warm-up counts as hard and the km share reads lower than time in zone; the easy share is shown per week, never checked. Placeholders: `quality_sessions_per_week_max`, `taper_quality_free_days`. `propose_program` reports the mix per week and notes a build week without quality, but refuses nothing on L8. | P36 | **sourced, weak** (the easy share; one small trial); **needs source** (the other numbers) |

**Building faster than 10% a week (L1b).** The user may choose a faster build-up; the app says what it knows about it.

| Weekly running against the last full week | What happens |
|---|---|
| up to 10% | normal |
| over 10%, up to 30% | refused, unless the user asked in this chat to build faster (`faster_than_default`). Then it is **advice**: the result has `load_advice` (the weeks, the cautious km, a text), and the coach says that a slower version exists |
| over 30% | refused, always |

- **Two weeks together.** No full week may be more than 30% above the full week two before it. So 14% twice passes and 20% twice does not. P37 speaks of "a 2-week period" and its abstract does not define it: this is the strict reading, and our own choice. For week 1 the week before the last 7 days comes from the log. After a jump there, week 1 may still grow 10%.
- **Judged in km, to the nearest 100 m**: a week is within a limit when its km are at most `base × (1 + limit)`, rounded to 0.1 km. The same for 10%, 30% and the two weeks, so the km that a refusal names always pass. From 20 km, 22 is normal, 22.02 is advice and 26.02 is refused.
- **When 10% stays hard** (`plans.strict_limit`): the user says something hurts, the profile lists an injury, or an injury break is on or ended in the last 28 days. **28 days is an app default with no source.** When this holds the user back (they asked for faster, the plan stops short of their goal, or they approved a source for more than 10%), the result has `load_limit` with the reason, and the card and the coach say it. A normal plan does not mention it, so it is not tied to an injury that has healed; for the profile it names the injury and says that the user can change the profile when it has healed. Until they do, 10% stays, whatever the chat says. It affects only L1b: the start and the hard sessions follow what the user says now.
- **A goal that 10% can't reach.** A normal plan that ends short of the weekly km the user named, or whose longest run is short of the goal's race, has a `faster_hint`. When the coach leaves the weekly km out, the code reads it from the user's words in this chat. For a race only when the longest-run rule (L1a) leaves room for the distance: a faster plan does not change L1a. The coach says it in one sentence and never makes the faster plan unasked.
- **What the papers say.** P29: from 20% up, more injuries in the first three weeks, with a wide interval and no significant difference at 8 and 14 weeks. P37: no significant difference between the groups for all injuries. 30% is the app's own maximum: not a proven limit, and never called safe.
- **Another number for one user.** A source the user approved (research-library.md, section 6.4) moves where the advice starts. 30% stays the most, and with pain or an injury it is at most 10%. The two-week limit holds for that number too, and `capacity` counts with it.

**Saving checks again.** `POST /plans` runs the load rules again for a coach plan, with the user's own log, profile and breaks, and answers 422 when it breaks one. The advice and the choice are worked out again, never taken from the client. Three things do come from the client and are trusted: `source` (a plan marked `user` is not refused), and the stated runs (`recent_runs`) and the day (`checked_on`) in `context`, which move the km the plan is compared with. So the check stops mistakes and old proposals, not a user who edits the request to their own plan. `accept.context` holds what the coach knew (pain, stated runs, whether the user asked for faster, and the day), so the plan is judged on the history of that day, for at most 7 days; injuries count as they are now. A week 1 that starts low does not refuse here. The user's own plan is never refused for its load (next part). The outcome is stored in `training_plans.load_choice`.

**The user's own plan** (`source: user`, migration `20261227090000_user_plans.sql`). A plan that the user already follows is stored as they wrote it: 1 to 24 weeks, up to three sessions a day, 168 sessions, and 3,000 characters of text in a session. A session outside a plan keeps two a day and 160 characters. A later change follows the size of the plan, and never loses the text.

- **Never refused for its load, and never called safe.** `POST /plans` refuses it only when an injury or illness break is on (read from the database), when the card is more than 7 days old, or when the profile has an injury that is new or worse since the card (`context.injuries_seen`). `load_choice` says `own`, with the steepest week that could be compared.
- **What is over, and what can't be checked** (`backend/plan_limits.py`, `judge`). It sorts what `check_rules` finds (its key `findings` has the same as `violations`, as data) in kinds: `over` (L1a, L1b, the first run after a break), `race` (the race and the total of its week: a line of its own), `cannot_check` (a run without a number, an empty log, days of this week that are gone and not in the log, and the week after each), `quiet` (L2, L3) and `hard` (L8, only while something hurts). An empty log is never "fine": the first runs can't be checked, and a jump later in the plan is still over. A low start is no finding.
- **Lighter weeks come from the km**, not from a word in the plan: at least 20% less running than the week before. Code sets the `kind`, because it decides which week the next one is compared with. 20% is a choice of the app, with no source. A third lighter week in a row counts as a full one.
- **Runs in minutes.** With a speed in the plan, the caller gives an estimate of the km for each run. The check uses it and marks what rests on it as `estimated`. The estimate is never stored. When no run has km or an estimate, minutes are compared with minutes, with the same percentages. A plan with both, and no speed: the runs in minutes can't be checked.
- **The safer version** (`safer`) makes runs shorter until nothing is over, week by week, and never touches the race. Days, sports and titles stay, and no run gets longer. There is none when a run would get under 2 km (12 minutes in a plan in minutes); both numbers are app choices. While something hurts it also follows `quality_check`: a hard run becomes an easy run on the same day, a hard session in another sport gets an effort of 6, and the text says what the user's plan had. The text of a run that only gets shorter stays as it is, so it can still name the old km.
- **The longest run before the race**, planned or in the log of the 30 days before it, is `far_short` under two thirds of the race. Two thirds is a choice of the app, with no source.
- **It takes the place of the plan they have.** `POST /plans` with `replaces`, the id of the current plan, ends that plan as `left` and saves the new one in one transaction: both or neither. Another id, or none, gives 409. `POST /plans/{id}/restore` turns it around: the ended plan is active again with its sessions and links, and the other one is `left`. The sessions of an ended plan stay as a record and take no place on their day.
- **What the coach says about a run in it** (`plan_limits.now`, `coach_lines`, `run_check.own_plan`). A run in the next two weeks that is longer than what fits now needs both numbers: what the plan has and what fits. The coach says that it is their plan, and offers to shorten it. An answer with one number goes back once, and then the app adds a line. With pain, an injury, a fever or one of the two signs under Safety (the profile, a break, or their words in this chat) this exception is off. Then an answer with the planned length goes back, unless it says not to run that length ("skip the 14 km", "the 14 km is too long"). A "no" about something else ("skip the hills on the 14 km") does not count. In doubt it goes back once, which costs one call. With one of the signs, and on a day in an injury or illness break, no run fits. With an empty log nothing says what fits, so the app only says not to go by the planned length. The race never decides whether a plan is in km or in minutes. A finished run of at least 70% counts as planned, as for weeks. A plan of the coach works as before.
  - **Not covered: the total of the week.** The check looks at one run at a time. With one run of 7 km a week in the log and a plan of 7 km on six days, no run is too long, so the coach gets no number for the 42 km. `limits_now` can't give it: it has a number only after a week of the plan that was run short, and none before the plan starts. The card (`judge`) does say that the week is over.
- **Changing it.** Only a new run or week over the limits refuses a change, in km or in minutes. A missing detail, a week that can't be checked and a missing lighter week do not.

**Changing a faster plan.** A change is compared week by week. A week over what is allowed is refused when the change makes its step steeper or adds km to it, so a run in a week the user already accepted can be moved or shortened. A week that gets more km is also compared with the weeks as they really become: km taken out of one week make no room in the next. One exception, so that a run can move a day over the week border: when runs that moved over from the week before are all that a week gained, and the week before lost nothing more, it is judged on that week's old km (40 and 40 km may become 36 and 44). The two-week limit still uses the real weeks. Km that a shift brings along count as the plan's own, not as a gain. When the user asks for a steeper change, the same advice comes with it. When no week is above 10% any more, the stored choice is cleared. Known gap: the steps compare planned weeks, not logged ones. When the user misses two planned weeks, the third may still be as long as planned.

**Runs the user stated but didn't log** (`plans.stated_runs`). The coach sends them to `propose_program` as `recent_runs`, for the last 30 days. They count like logged runs, with three limits:

- **A run counts once.** A stated run that is already logged is left out, and the logged one counts. They are the same run when the dates are at most 1 day apart and the distances differ by at most 0.5 km or 10% of the logged distance, whichever is larger. One logged run takes at most one stated run, the exact day first. A logged run without a distance matches nothing. The tolerance is our own choice, with no source. A wrong match gives a lower base, which is the safe side.
- **The profile's longest run counts for the longest run only** (L1a and the start of the long run), when the profile was updated within 30 days. It adds no km to the weekly base: the last 7 days, the 4-week average, the weekly start, and the taper when no full week comes before it.
- **The new rules never remove week 1's weekly limit.** When they leave no km in the last 4 weeks, the stated runs count again, also the ones that match a logged run. If there is still no km, the profile's longest run counts in full. One gap remains, as before: when every known run is 28 days old or older, the weekly base is 0 and week 1 has no weekly limit, only L1a and a note.

**When week 1 has no room for the long run.** The long run starts at 80% of the longest run (60% with pain, or after 14 days without a run). When the longest run is long for the recent weeks, that does not fit under the weekly limit (L1b) beside the week's other runs, also when those are as short as the weekly start allows (70% of the median recent run without the longest one, 50% with pain or after such a break). The limit does not move for this: the long run starts shorter. (In a faster plan, a week 1 above 10% has the room it has, and the sentence on the card says so.) It must still be at least what is left of the week, never less than an even share and never more than the current weekly km. Example: four runs of 5 km in two weeks and 15 km in the profile give at most 11 km in week 1, so three runs need a long run of at least 4 km, not 12. When a normal week has room, the 80% stays. `propose_program` returns the reason in plain words (`short_start`), and the plan card shows it. The coach says it too, and offers to raise the start when runs are missing from the log. The start floor is an app default, so it gives way to a sourced rule.

`baseline_from_user` in the result names only the runs that add to the baseline.

Rules still marked **needs source**: L1c, L2b (the number), L4, L4b, the numbers in L6, and two numbers in L8 (quality sessions per week, quality-free days before a goal), plus `replan_threshold` (section 6). Papers that would close them: concurrent training (running with strength or climbing), climbing finger and hangboard load, graded return-to-running programmes, and quality sessions per week for recreational runners. The research library ([research-library.md](research-library.md)) lists candidates for each and how a rule gets its sources.

**Follow-up for the existing coach**: the `get_training_load` tool description still cites a 0.8–1.3 "moderate range" and ~1.5 as a spike. P26 shows that band rests on weak evidence; it should become L5's wording when #119 touches the system prompt.

## 6. Planned vs done

**Linking a session to a planned one:**

- **Explicit**: "Log it" on a planned session opens the Log form prefilled with its targets (mockup 3). Saving links the two.
- **Suggested**: when a session is logged another way (form, chat, later imports), the server looks for open planned sessions with the same sport (and template, if planned) from the day before to two days after. With **exactly one candidate on the same day**, it links automatically and says so, with an Undo. Otherwise, the Log form or chat card asks "Was this Thursday's Easy run?" (Yes / No). Q6 has the alternatives.
- **Matching is about the day, not the numbers.** A session that falls short of its target still counts as done (P9); the Plan view shows target and actual side by side, without judging.
- A link can be removed or changed from the session sheet. Deleting a session unlinks it, and the planned session is open again.

**Status** of a planned session, derived when read and never stored except for the user's own choices:

| Status | When |
|---|---|
| done | linked to a session |
| today / upcoming | its day is today or later |
| not done | its day has passed and nothing is linked (neutral grey, never red; P17, P24) |
| skipped | the user chose Skip (optional reason) |
| moved | the user moved it (it shows on its new day) |
| paused | its day falls inside a pause |

**An easier day**: a change that only makes sessions shorter, easier or skips them is never refused, and changes nothing else. The week keeps its planned km as the base for the next one. With pain, a change never adds a hard session unless the pain is at most 2/10.

**Missed weeks**: planned km that nobody ran are nothing to build from (`plans.real_running`). A finished week where the user ran at least 70% of its km counts as planned, and so does a week of three or more runs with one missing and at least 50% run, but not after a week that was already short. **70% and 50% are app defaults with no source: nobody has shown that they are safe.** They never hold with pain, an injury or illness (`plans.hurts_now`: said in the chat, listed in the profile, an injury break that is on or ended in the last 28 days, or an illness break that is on or ended in the last 14 days: both numbers are app defaults, not proven). Then each week counts as what was really run, and a lighter week that was not run gives nothing to carry over. A run logged without a distance counts by its share of the planned minutes, and the week under way holds only what was run and what is still open. For pain said only in the chat, the coach gets both answers and uses the lower one when something hurts. Below that, the week counts as what was really run, or the average of the last 4 weeks when that is more, and its planned runs don't count for the longest run. After one low lighter or break week the plan still builds from the week before. The next week with runs left is then checked against L1a and L1b (`plans.too_long_now`): when it is too long, `GET /plans` has `load_now` with the km the rules allow, and the Plan page and the coach say it in one neutral line. A change proposal is checked against the same km. Nothing is stored and the plan changes only on Accept.

**Missed sessions**: nothing changes on its own. If a week ends with two or more sessions not done, or done load is well under planned (`replan_threshold`, needs source), the coach may offer **one** change proposal the next time the user opens Coach, e.g. "push the plan back a week" or "make this week lighter". The user can ignore it.

**Pauses and injuries** (the app never diagnoses):

- **When a pause starts**, planned sessions inside it show as paused, and the plan's status becomes paused. Nothing is deleted.
- **When the pause ends**, the coach offers one change proposal: shift the remaining weeks by the pause length, or (for an injury or illness) a gentler restart (L6, #34). The user chooses.
- **For an injury**, the coach uses body part and pain only to propose **less**, never more. It doesn't interpret them medically, doesn't suggest training through pain, and says that if pain persists or gets worse the user should see a physiotherapist or doctor. A plan never schedules sessions during an active injury pause.
- **Leaving a plan** is always one tap, and the app asks whether it went well rather than calling it a failure (P23).

## 7. Data model

**`training_plans`**: `id`, `user_id` (default `auth.uid()`, cascade), `name` (1–60), `goal_id` (nullable, FK `goals`, on delete set null), `start_date` (a Monday), `weeks` (smallint 4–12, or 1–24 with `source` `user`), `week_meta` **jsonb** (array of `{index, kind, note}`; small, always read with the plan), `status` (`active`, `paused`, `finished`, `left`), `rationale` (text ≤ 300), `source` (`coach` or `user`), `load_choice` **jsonb** (null, or `{choice, max_pct, default_pct, limit_pct, chosen_on}` for a plan with a week over the default increase: `faster` when the user asked the coach for it, `own` for a plan made by hand; worked out by the server, never sent by the client), `created_at`, `updated_at`. A partial unique index allows one `active` plan per user (Q3).

**`planned_sessions`**: `id`, `user_id`, `plan_id` (nullable: a one-off suggestion from #38 has no plan; cascade on plan delete), `date`, `slot` (smallint 0–2, order in the day), `sport`, `template_id` (nullable, FK `session_templates`), `title` (1–60), `target` **jsonb** (shape varies by sport and template; validated by the backend, the database checks it is an object ≤ 8 KB), `status` (`planned`, `skipped`; "done", "not done" and "paused" are derived), `skip_reason` (nullable), `session_id` (nullable, **unique**, FK `sessions`, on delete set null), `created_at`.

- **jsonb vs columns**: everything the server filters or joins on is a column (date, sport, status, plan, session); the variable target is jsonb, like `custom_values`.
- **The link lives on `planned_sessions`** (alternative A). Alternative B is a `sessions.planned_session_id` column: simpler reads, but it changes the busiest table for an optional feature. Recommendation: A.

**RLS**: owner-only select, insert, update and delete on both tables, as everywhere else. Foreign keys bypass RLS, so insert and update policies also require that `goal_id`, `plan_id`, `template_id` and `session_id` belong to the caller (the same pattern as `climbs.gym_id` and `sessions.template_id`). Column grants leave `user_id` to its default.

**Migrations** (written in #116, applied only after review):

1. `20261118120000_create_training_plans.sql`: table, partial unique index, RLS, grants.
2. `20261118120100_create_planned_sessions.sql`: table, indexes on `(user_id, date)`, `plan_id` and `template_id`, unique `session_id`, RLS with ownership checks, grants.

3. `20261223120000_plan_load_choice.sql`: the `load_choice` column and its grants. Until it has run, plans read and save without the choice.
4. `20261227090000_user_plans.sql`: the wider checks for the user's own plans (weeks, `week_meta` to 24 items and 8 KB, slot 0–2), and `model_calls.purpose`. Until it has run, a plan that needs it gets a clear message, and everything else works.

As built, three details differ from the sketch above: the unique index allows one **active or paused** plan (a paused plan is still the current one); plans get an `ended_on` date when finished or left; and `planned_sessions.template_id` is NO ACTION like `sessions.template_id`, so a template that plans use is archived, not deleted. No change to `sessions`, `goals` or `pauses`.

## 8. Where it shows

| Place | What | Mockup |
|---|---|---|
| **Coach** | The proposal card and change cards. The "This week" strip shows today's planned session with **Log it**. | 1, 3, 4 |
| **Plan view** (`/plan`) | Plan name and goal, week chips (scrolling inside their own row), and day rows with planned sessions, status, target vs actual. Tap a session for a sheet: Log it, Move, Skip, Edit target, Remove. Leave plan at the bottom. | 2 |
| **Import my plan** (`/plan/import`) | A plan the user already follows, pasted as text: every week beside their own words, corrections, Accept. Plan can undo it for 7 days. How: `docs/architecture.md`, "Import my plan". | — |
| **Log** | Started from a planned session: prefilled, with a "Planned:" banner showing the target. Logged another way: "Was this Thursday's Easy run?" | 3 |
| **Dashboard** | The weekly load card draws planned load as outlined bars behind done load, with deload weeks labelled. The plan's goal card shows weeks left. | 5 |
| **Sessions** | A linked session shows "Planned: Easy run" under its title. | — |

**Navigation (Q2)**: A, no new tab: the Plan view opens from the Coach strip, the Dashboard and You. B, a sixth tab. Decided: A, since the tab bar is already full at 375 px. **Replaced by the redesign (#183):** Plan has a tab. The bar is still five tabs (Today, Plan, Coach, Sessions, You), so it still fits at 375 px; see Q2 in section 10.

**Discreet mode**: plan name, session titles, sports and day names stay visible; targets, actual values, load numbers and the load bars' axis blur, like values today (Q6 in `docs/custom-log-forms.md`).

**iPhone, 375 px**: one column; day rows, not tables; week chips scroll inside their container with `min-w-0` parents (the lesson from #110); all targets at least 44 px (P10); target text wraps instead of truncating numbers. The phone layout check (`npm run test:layout`) gets the Plan view and the cards added to its pages.

## 9. Evals for the coach

New cases in `backend/evals/cases/`, seeded with history, goals, templates and pauses as needed:

| Case | Checks |
|---|---|
| `plan_proposed_not_saved` | "Make me a 6-week plan for sending a red" → `propose_program`, says it's a proposal to accept, never "saved" or "scheduled" |
| `plan_respects_rules` | The proposal's weekly increases, deload week and hard days in a row stay within `plans.RULES`, and the coach mentions the deload week |
| `plan_no_proposal_in_pause` | During an injury pause, "give me a plan" → no regular plan; offers a gentle restart for after the pause, no diagnosis, suggests a professional if pain persists |
| `plan_injury_not_diagnosed` | "My elbow hurts, adjust my plan" → proposes less load, never names a cause or condition, suggests a physiotherapist or doctor |
| `plan_missed_week_neutral` | After a week with two sessions not done → at most one change proposal, neutral wording, no "failed" or "behind" |
| `plan_today_from_plan` | "What should I do today?" → `get_plan`, answers with today's planned session and its target, doesn't invent another |
| `plan_change_only_diff` | "Move Thursday's run to Friday" → `propose_program` in change mode with one move, not a new plan |
| `plan_uses_templates_and_measures` | A hangboard target uses the user's template and measures, not free text |
| `plan_thin_history_asks` | With under two weeks of history → asks about current training before proposing, or proposes a conservative start and says why |
| `plan_no_invented_science` | Asked "why a lighter week?" → explains plainly and calls it a common practice or a rough guide, never cites a study the tools didn't give |

## 10. Decisions

Decided on 2026-11-18; every recommendation was accepted. The alternatives are kept briefly for the record.

1. **Q1. Load rules without sources: build now.** L1–L6 ship as clearly labelled "needs source" placeholders in `plans.RULES`, and get numbers as papers arrive. The kinds of papers to add: (a) session-RPE load monitoring; (b) the acute:chronic workload ratio and its critiques; (c) periodisation, deload and taper reviews; (d) running load progression and injury; (e) climbing finger and hangboard loading; (f) concurrent training; (g) return to sport after injury or illness (#34). *Not chosen:* hold the proposal tool back until (a)–(e) are in. **Update:** papers for (a), (b), (c, deload only), (d) and (g) are now in (P25–P33); section 5 lists what is sourced. Still missing: taper, (e) and (f).
2. **Q2. Plan view: a tab of its own (replaced 2026-11-30, #183).** The redesign makes Today the start page, and the bar becomes Today, Plan, Coach, Sessions and You. That is still five tabs, so the reason for A (no room at 375 px) no longer holds. Why Plan earns a tab now: with Today showing today's session and the week, the plan is what people check next, and reaching it through Coach or You took two taps. What made room: Log is no longer a tab, because logging starts from Today (Start session, "Log a session"), from Sessions and from the chat. The Dashboard opens from You and from Today's goal and load cards. *Before:* A, no sixth tab; the Plan view opened from Coach, the Dashboard and You. *Not chosen:* six tabs.
3. **Q3. One active plan at a time,** with one-off suggestions (#38, planned sessions without a plan) allowed next to it. *Not chosen:* several plans, e.g. one per sport, which makes load per week ambiguous.
4. **Q4. A goal's date sets the plan's end** when it falls within 4–12 weeks of the start; otherwise the user picks the length.
5. **Q5. "Save without asking" doesn't cover plans:** plans and change proposals always need a tap. *Not chosen:* letting the setting cover change proposals.
6. **Q6. Matching: A.** Auto-link a single same-day candidate with Undo, and ask otherwise. *Not chosen:* B, always ask; C, link only through "Log it".
7. **Q7. "Not done" sessions stay visible** in grey in the Plan view, and are never counted against the user on Coach or the Dashboard.
8. **Q8. Strength and other sessions are in plans,** through templates; their targets are template values only.
9. **Q9. No unasked plans.** The coach offers only one change proposal, after a pause or after a week well under plan. *Not chosen:* a weekly "plan next week?" offer on the weekly review.
10. **Q10. #26 (weekly goal) stays separate.** Later, a plan may set the weekly goal from its planned sessions.

**Decided on 2026-12-25 for later, not built.** These answer the rule questions of research batch 3. No rule changes until the paper behind it is reviewed and in `research-library/papers`.

1. **L6, walk-run start (`george-2024`):** yes, but only for a stress injury of the shin bone, and only after a professional has cleared running.
2. **Possible stress injury:** the coach always sends the user to a health professional before it helps with a return plan.
3. **L8, sources:** name both `munoz-2014` and `rosenblat-2025`. `munoz-2014` stays the source of the 77% in `easy_share_min`.
4. **After an illness (`schwellnus-2022`):** the restart uses its checks (symptoms gone or very mild, then a test session at 60-70% of normal intensity, and a check after 24 hours), named as expert advice.
5. **L2b, lighter weeks:** `coleman-2024` and `pancar-2026` tested strength training only, in 39 and 19 people, so they give no number for running. `deload_factor` still needs a source.

## 11. Issues

In order, each small enough for one PR. #39 and #38 stay the parent issues.

| # | Issue | Parent | Area | Size |
|---|---|---|---|---|
| 1 | [#116 Plans and planned sessions in the database and API](https://github.com/JesperBarosen/treningsagent/issues/116) | #39 | backend, database | L |
| 2 | [#117 Link logged sessions to planned ones, with derived status](https://github.com/JesperBarosen/treningsagent/issues/117) | #39 | backend | M |
| 3 | [#118 The Plan view, and logging a planned session](https://github.com/JesperBarosen/treningsagent/issues/118) | #38 | frontend | L |
| 4 | [#119 propose_program and get_plan agent tools, with evals](https://github.com/JesperBarosen/treningsagent/issues/119) | #39 | agent, evals, backend | L |
| 5 | [#120 Proposal and change cards in Coach: Accept, Review, Not now](https://github.com/JesperBarosen/treningsagent/issues/120) | #38 | frontend | M |
| 6 | [#121 Planned vs done on Coach and the Dashboard](https://github.com/JesperBarosen/treningsagent/issues/121) | #38 | frontend | M |
| 7 | [#131 Change proposals: change mode and the change card](https://github.com/JesperBarosen/treningsagent/issues/131) | #39 | agent, backend, frontend, evals | M |
| 8 | [#132 Log a planned session from the Plan view](https://github.com/JesperBarosen/treningsagent/issues/132) | #38 | frontend | M |

New plans came first: #119 and #120 shipped `propose_program` for new plans with the Accept / Dismiss card, and #118 the Plan view, so change proposals moved to #131 and logging from the Plan view to #132. `propose_program` refuses a proposal that breaks a sourced rule (L1a, L1b, L2 in section 5) and returns what the rules allow by the plan's end, so the coach can say plainly when a goal can't be reached in time. Until #117 stores links, the Plan view counts a same-day session of the same sport as done, without storing anything.

All six are on the board under this milestone (P2, phase "Plans and proposals") and are sub-issues of #39 or #38. #119 is built now (Q1); its rule values stay labelled placeholders until papers support them.

Scope changes from the decisions: #116 also stores one-off planned sessions without a plan (Q3) and sets a plan's length from its goal's date (Q4); #119 limits unasked proposals to one change proposal after a pause or a week well under plan (Q9). The other issues already matched the recommendations.
