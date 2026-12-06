-- The user's exercise library (the workout screen). An exercise is made once
-- and linked to the log forms it belongs in: an Exercises field in a template
-- lists it as an option whose value is 'ex_<id>' (backend/exercises.py), and
-- logged sets name it by that value, so its history follows it across forms
-- and a new name shows everywhere. Exercises are archived, never deleted, so
-- old sessions keep their names.

create table public.exercises (
    id          bigint generated always as identity primary key,
    user_id     uuid        not null default auth.uid()
                references auth.users (id) on delete cascade,
    name        text        not null check (char_length(btrim(name)) between 1 and 40),
    archived_at timestamptz,
    created_at  timestamptz not null default now()
);

-- One live exercise per name, ignoring case.
create unique index exercises_user_name_idx
    on public.exercises (user_id, lower(name)) where archived_at is null;

-- Row Level Security: owner only, as for every other table.
alter table public.exercises enable row level security;

create policy "Users can read their own exercises"
    on public.exercises for select to authenticated
    using (user_id = (select auth.uid()));
create policy "Users can add their own exercises"
    on public.exercises for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "Users can change their own exercises"
    on public.exercises for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

-- user_id comes from the default. No delete: sessions name exercises by id.
grant select on public.exercises to authenticated;
grant insert (name) on public.exercises to authenticated;
grant update (name, archived_at) on public.exercises to authenticated;
