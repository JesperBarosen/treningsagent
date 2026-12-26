-- A plan that the user already follows (session 10, docs/training-plans.md section 5). It keeps the size it has:
-- 1 to 24 weeks and up to three sessions a day. A coach plan stays at 4 to 12 weeks. `source` can't be changed after
-- the plan is saved (no update grant), so the limit of a plan never changes.
--
-- The checks get wider, so no row that is there now breaks them. The app works before this has run: a plan that needs
-- it gets a clear message. No new grants or policies: the ones on these tables cover the new values and the new column.

alter table public.training_plans drop constraint training_plans_weeks_check;
alter table public.training_plans add constraint training_plans_weeks_check
    check (weeks between 1 and 24 and (source = 'user' or weeks between 4 and 12));

-- 24 weeks with a note of 60 characters each.
alter table public.training_plans drop constraint training_plans_week_meta_check;
alter table public.training_plans add constraint training_plans_week_meta_check
    check (jsonb_typeof(week_meta) = 'array' and jsonb_array_length(week_meta) <= 24 and pg_column_size(week_meta) <= 8192);

-- Order within the day; at most 3 planned sessions a day (plans.py: 2 in a coach plan and for a one-off).
alter table public.planned_sessions drop constraint planned_sessions_slot_check;
alter table public.planned_sessions add constraint planned_sessions_slot_check check (slot between 0 and 2);

-- What a call was for, when it was not the chat: reading a pasted plan (limits.PLAN_READING). It counts in the app's
-- budget, and not in the user's tokens of the day.
alter table public.model_calls add column purpose text check (char_length(purpose) between 1 and 40);
