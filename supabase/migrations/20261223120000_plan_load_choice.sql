-- What the user chose when a plan builds faster than the cautious default (L1b,
-- docs/training-plans.md section 5): {"choice": "faster" | "own", "max_pct",
-- "default_pct", "limit_pct", "chosen_on"}. "faster": they asked the coach for
-- it. "own": they made the plan by hand. Null for every other plan, also the
-- ones from before this column.
--
-- The backend (plans.py, load_choice) works it out from the user's own log
-- each time a plan is saved, and never takes it from the client.
-- Until this has run, plans read and save without it.

alter table public.training_plans
    add column load_choice jsonb
    constraint training_plans_load_choice_check
    check (jsonb_typeof(load_choice) = 'object' and pg_column_size(load_choice) <= 1024);

-- Select is already granted on the whole table. Update: an accepted change can
-- make a plan faster, or slower again.
grant insert (load_choice), update (load_choice) on public.training_plans to authenticated;
