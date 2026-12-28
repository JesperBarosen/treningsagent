-- What users write to the maintainer (You → Send feedback, and the error page). backend/feedback.py checks and saves it;
-- the maintainer reads it in Supabase (Table Editor → feedback), and an email from Sentry says only that there is a new one.
--
-- Until this has run, sending says that feedback can't be saved yet, and the text stays in the form.

create table public.feedback (
    -- Random: this id is in the email, and a number would say how many there are.
    id            uuid        primary key default gen_random_uuid(),
    user_id       uuid        not null default auth.uid()
                  references auth.users (id) on delete cascade,
    kind          text        not null check (kind in ('wrong', 'idea', 'other')),
    text          text        not null check (char_length(text) between 1 and 2000),
    created_at    timestamptz not null default now()
);

create index feedback_user_id_idx on public.feedback (user_id, created_at desc);

alter table public.feedback enable row level security;

create policy "Users can read their own feedback"
    on public.feedback for select to authenticated
    using (user_id = (select auth.uid()));

create policy "Users can add their own feedback"
    on public.feedback for insert to authenticated
    with check (user_id = (select auth.uid()));

-- Sent is sent: no update and no delete. It goes when the account goes. user_id, id and created_at come from the defaults.
grant select on public.feedback to authenticated;
grant insert (kind, text) on public.feedback to authenticated;
