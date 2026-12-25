# What the coach can do

The coach's tools, and how load and progress are calculated. The code is in `backend/tools.py`. How the loop uses the tools: [architecture.md](architecture.md).

## Tools

| Tool | Use |
| --- | --- |
| `log_session` | Only when the user turned on "Save chat sessions without asking". Store a run or a climbing session. A climbing session can include its individual climbs in the same call. |
| `get_history` | Sessions from the last N days (at most 90), with load, running pace, number sent and hardest sent grade. Concise by default: the single climbs come only with `detail: "detailed"`, while `GET /sessions` keeps the full shape. |
| `get_training_load` | Load per day and per week across sports, plus the acute:chronic workload ratio. |
| `calculate_progression` | "Am I improving?" Weekly running and climbing numbers with a trend per metric. |
| `get_goals`, `set_goal` | Read the user's goals, and add one. The user changes a goal on the Dashboard. |
| `get_plan`, `link_planned_session` | Read the active plan, and tie a logged session to a planned one. |
| `get_tag_patterns` | Which context tags (tired, slept badly) often go with the weakest sessions, as counts and never as a cause. |
| `list_templates` | The user's own log forms. |
| `search_research` | Claims from the research library, and live papers from Europe PMC when the library has too little. |
| `draft_session` | A filled-in card for a session. The user taps Save. |
| `propose_program`, `propose_plan_change` | A new plan, or a change to one, checked by the load rules in code. More than 10% extra running a week, up to 30%, only when the user asks to build faster, and never with pain or a recent injury. The user taps Accept. |
| `propose_profile_update` | A change to the training profile: level and form, injuries, days, time for one session, years of training, equipment, limits, ambition. The user taps Save. |
| `propose_note` | Something to remember about the user (`docs/coach-memory.md`). The user taps Save. |
| `propose_rule_source` | A paper as the source for a rule's number. It waits until the user approves it. |

**Climbs.** Each climb has a colour grade on the gym's scale, from easiest to
hardest: yellow, green, blue, purple, red, black, white. It also has a style
(`boulder`, `kilter` or `rope`), whether it was sent, and optionally the number
of attempts and notes. The grade is stored with its position on the scale
(`grade_ordinal`, 1-7) so progression is a plain SQL query:

```sql
select s.date, max(c.grade_ordinal) filter (where c.sent) as hardest_sent
from climbs c join sessions s on s.id = c.session_id
group by s.date order by s.date;
```

**Training load** uses session-RPE (Foster et al. 2001): load = duration in
minutes x perceived effort (1-10), so runs and climbing sessions add up on one
scale. The acute:chronic ratio is the average daily load over the last 7 days
divided by the average over the last 28. It is a rough guide and means little
until about four weeks are logged. Load and the other derived values are
computed when read and never stored.

**Progression** (`calculate_progression`, default 8 calendar weeks) gives per week:

- Running: runs, distance, duration, pace (min/km), and pace per distance band
  (`under_7km`, `7_to_15km`, `over_15km`), so a slow long run isn't read as
  getting slower. Pace is total minutes / total km over runs with a distance.
- Climbing: climbs, hardest sent grade, flash grade (hardest sent with
  `attempts` = 1), and send rate per grade (sent / tried). Unsent climbs never
  count as the hardest sent; climbs with no attempt count are tried but never
  flashes.

Each sport also has `last_session` (its latest session date) and
`days_since_last_session`, so the agent can say when the user last trained
without reading dates off the weekly rows.

Every metric also has a trend: `improving`, `flat`, `declining` or
`not enough data`. The rule compares the last 14 days (today included) with
the 28 days before:

- Each side needs at least 3 sessions that have the metric, else
  `not enough data`.
- Volumes (distance, duration, climbs) compare weekly averages; pace compares
  minutes per km (lower is better); grades compare the average over sessions
  of each session's hardest send (or flash) as a grade ordinal; send rate is
  compared per grade.
- A change is `flat` if under 10% for volume, 2% for pace, half a grade for
  grades, or 10 percentage points for send rate. For volume, `improving` only
  means more.

The trend comes with the recent and baseline values and how many sessions each
rests on, and the agent is told to quote those numbers and to say so when
there isn't enough data. Each sport is one function in
`progression.SPORT_MODULES`; strength can be added as another.
