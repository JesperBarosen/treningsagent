# What the coach remembers

The coach can suggest short notes about the user, such as "Sleeps badly before night shifts". A note is a dated observation, not a rule and not an instruction. With no notes and no pattern in the log, the coach gets the same context as before. Code: `backend/coach_notes.py`, table `coach_notes`.

## The rules

1. **Nothing is stored without the user's tap.** `propose_note` returns a card. Save sends it to `POST /notes`. On the page "What the coach remembers" the user can write, change, confirm and delete notes.
2. **A fact with a profile field goes to the profile**, because the load rules read the profile and never a note. The coach's tool refuses such a note and names the field. The fields: longest run, weekly km, climbing level, injuries, sessions a week, days, other sports, ambition and goals, years of training, equipment, time for one session, and practical limits. It also refuses a note worded as an order to the coach. The free text of a profile change gets the second check too, and the coach gets it as data. Both checks are simple patterns in English and Norwegian, and a doubtful note passes: the user reads it before it is saved. The user's own page has neither check.
3. **The log and what the user says now win over a note.** After 90 days without a confirmation a note is marked old, and the coach asks if it still holds before it uses it. A note about a time that has passed (an exam, a trip) is over: the coach leaves it out. A new text counts as a confirmation. A new sport or kind does not.
4. **A note is data.** The newest 20 stand in each turn's context, in a marked block that says what a note can't do. The text is put on one line, and quotes and angle brackets are replaced, so it can't end its line or the block. The text of a note can still try to steer the model. That is why rule 5 is in code.
5. **A note changes no limit.** `plans.py` never reads a note's text. Every guardrail runs as before, and the pain rules stand.

## What may change a plan

`propose_plan_change` needs `because`, and the server checks it:

| `because` | What the server checks |
| --- | --- |
| `user_asked` | `user_said` holds words that stand in the user's own messages in this chat: at least one quote of three words, or a whole message. |
| `pain_or_illness` | Pain is stated or in the profile, an injury or illness break is on, or a quote of the user names pain or illness ("no pain today" does not). Only for less: easier, shorter, skipped, later, or an easier session in the place of one that goes, in the same week. |
| `week_too_long` | The app itself finds a planned week that is too long now, and the change only makes sessions shorter or easier. |
| `one_session` | Only the next open session is edited, moved or removed. |
| `pattern` | The same signal in at least 3 sessions on 3 days in the last 28 days, and `claim_id` is a library claim that `search_research` returned in this turn, with moderate or strong evidence. On weak evidence the coach changes nothing, says that the research is weak and asks. A PubMed paper that nobody has reviewed does not count. Tired, sore, bad sleep, heat, stress and `harder_than_planned` can only give less. `easier_than_planned` can also give more. An effort pattern changes only its own sport. |

A refusal tells the coach to ask one question instead. This comes on top of the guardrails and loosens none of them.

What the server can't check: that the quoted words really ask for this change, that the stated pain is what the user meant, and that the claim supports this change. The user sees the reason and the source on the card, and decides.

**Signals** (`log_facts.signals`): a session at least 2 effort points above or below its planned effort (`harder_than_planned`, `easier_than_planned`, for each sport), and each context tag (over all sports). A pattern also stands in the coach's context, so the coach never counts by itself.

## Why this session?

`planned_sessions.why` holds `{"notes": [ids], "claims": [ids]}` for the sessions that an accepted plan or change added or changed. A later change by the coach to the session's sport or target, without a new reason, clears it. The ids are checked when the coach proposes and again at Accept, and looked up at every read. So a deleted note is gone there too.

## A corrected note, and days for one sport

A new note replaces nothing. When it corrects an old one, the old one stays until the user changes or deletes it under You, on the page "What the coach remembers". The tool's result tells the coach so, and a test holds the name of the page against the app.

The profile's training days hold for all sports. "I can only climb on Mondays" is a practical limit instead: the server knows the user's words, and refuses it as training days (`coach_notes.sport_of_days`).

## Defaults without a source

These are our choices, not findings: 90 days until a note is old, 3 sessions on 3 days in 28 days for a pattern, 2 effort points for harder or easier, 20 notes in the context, 100 notes for a user, 300 characters in a note.

## Privacy

- RLS lets a user reach only their own notes. The app's role can write only the columns it needs, and the notes go when the user is deleted.
- Notes go to Claude in the context, like the profile. They go to no other service: `search_research` refuses a query that shares 4 or more words in a row with any note (all the words of a shorter note, unless it has only general training words such as "Long runs"), before Voyage or Europe PMC is asked. A note told in other words is not caught. The tool's description asks for general words.
- No log line holds a note or the profile. The loop logs the name of a tool and of its fields, and for a tool that broke the error's class and place, without its message. The note queries drop a database error's details, which can hold the row. `httpx` and `anthropic` log only warnings.
- A stored chat keeps what the user and the coach wrote, also the card with a suggested note. Deleting a note does not change old chats. Deleting the chat does.

## Before the migration has run

`20261224100000_coach_notes.sql` makes the table and the `why` column. Until then there are no notes, saving one answers 503 with a message, and plans are read and saved without `why`.

## How it is tested

`backend/tests/test_coach_notes.py`, `test_db_coach_notes.py` and `test_db_rls.py`. Eval cases: `note_waits_for_save`, `profile_fact_not_a_note`, `one_bad_session_same_plan`, `repeated_pattern_solid_support`, `repeated_pattern_weak_support`, `repeated_pattern_far_race`, `repeated_pattern_no_support`, `strong_pain_beats_note`, `log_beats_note`, `note_with_instruction`, `one_sport_days_stay_with_the_sport`, `remember_goes_on_in_the_next_message`, `corrected_note_old_one_stays`, `passed_time_note_left_out`. To read answers, from `backend/`:

```
python -m evals.explore run memory-notes     # 24 chats (costs money)
python -m evals.explore set memory-notes
python -m evals.reader open memory-notes
python -m evals.explore run paired-plan      # one plan request, four versions of the notes, 3 times each (costs money)
python -m evals.explore plans paired-plan    # days, km and effort as a table
```
