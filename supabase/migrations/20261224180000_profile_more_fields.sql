-- More of what the user tells the app about themselves: years of training,
-- equipment, the time for one session, and practical limits. Every column is
-- nullable and new, so nothing changes for a profile that has none of them.
-- "Ambition" is the old column goals_note, only with a clearer label in the app.
--
-- Until this has run, the four fields read as empty, the rest of the profile
-- saves as before, and saving one of the four fails with a clear message.

alter table public.training_profiles
    -- {"running": 4, "climbing": 1.5}: years of regular training, per sport.
    add column years_training  jsonb
        constraint training_profiles_years_training_check
        check (jsonb_typeof(years_training) = 'object' and pg_column_size(years_training) <= 256),
    add column equipment       text
        constraint training_profiles_equipment_check check (char_length(equipment) <= 300),
    -- The most time for one session. The coach's plans stay within it.
    add column session_max_min smallint
        constraint training_profiles_session_max_min_check check (session_max_min between 10 and 600),
    add column limits_note     text
        constraint training_profiles_limits_note_check check (char_length(limits_note) <= 300),
    -- The day longest_run_km was given. The load rules count that run for 30 days, and
    -- until now every save of any field made an old one count as new (updated_at).
    add column longest_run_on  date;

update public.training_profiles set longest_run_on = (updated_at at time zone 'utc')::date
    where longest_run_km is not null;

-- Select and delete are already granted on the whole table, and RLS covers every column.
grant insert (years_training, equipment, session_max_min, limits_note, longest_run_on),
      update (years_training, equipment, session_max_min, limits_note, longest_run_on)
    on public.training_profiles to authenticated;
