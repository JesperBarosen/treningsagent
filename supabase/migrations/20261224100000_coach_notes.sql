-- What the coach remembers (docs/coach-memory.md): short, dated observations
-- about the user. The coach only proposes one (backend/coach_notes.py); a row
-- is written by the user's tap on Save, or on the page "What the coach
-- remembers". The coach reads the notes in every turn as data, never as
-- instructions, and no note changes a load rule.
--
-- Until this has run, there are no notes, saving one fails with a clear
-- message, and plans read and save without a reason ("why").

create table public.coach_notes (
    id            bigint generated always as identity primary key,
    user_id       uuid        not null default auth.uid()
                  references auth.users (id) on delete cascade,
    text          text        not null check (char_length(text) between 1 and 300),
    -- Null: about no sport in particular.
    sport         text        check (sport in ('running', 'climbing', 'strength', 'other')),
    kind          text        not null
                  check (kind in ('preference', 'reaction', 'circumstance', 'research')),
    -- When it was seen or said, and when the user last said that it still holds.
    observed_on   date        not null,
    confirmed_on  date        not null,
    -- "coach": saved from a card in the chat. "user": written on the page.
    source        text        not null check (source in ('coach', 'user')),
    -- The research that helped: a library claim or a PubMed paper ("pmid:N").
    -- No foreign key: a claim can leave the library, and the note stays.
    claim_id      text        check (claim_id ~ '^[a-z0-9-]+:[a-z0-9_-]+$' and char_length(claim_id) <= 80),
    created_at    timestamptz not null default now(),
    constraint coach_notes_claim_is_research check (claim_id is null or kind = 'research')
);

create index coach_notes_user_id_idx on public.coach_notes (user_id, confirmed_on desc);

alter table public.coach_notes enable row level security;

create policy "Users can read their own notes"
    on public.coach_notes for select to authenticated
    using (user_id = (select auth.uid()));

create policy "Users can add their own notes"
    on public.coach_notes for insert to authenticated
    with check (user_id = (select auth.uid()));

create policy "Users can change their own notes"
    on public.coach_notes for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

create policy "Users can delete their own notes"
    on public.coach_notes for delete to authenticated
    using (user_id = (select auth.uid()));

-- user_id comes from the default and never changes. Where a note came from and
-- when it was observed don't change either. claim_id: only cleared, when the
-- note stops being about research.
grant select, delete on public.coach_notes to authenticated;
grant insert (text, sport, kind, observed_on, confirmed_on, source, claim_id)
    on public.coach_notes to authenticated;
grant update (text, sport, kind, confirmed_on, claim_id) on public.coach_notes to authenticated;

-- "Why this session?": the notes and the research claims behind a session that
-- the coach proposed and the user accepted: {"notes": [12], "claims":
-- ["bosquet-2007:c2"]}. Ids only, never a note's text, so a deleted note is
-- gone here too. The backend checks the ids at Accept and again at every read.
alter table public.planned_sessions
    add column why jsonb
    constraint planned_sessions_why_check
    check (jsonb_typeof(why) = 'object' and pg_column_size(why) <= 1024);

-- Select is already granted on the whole table.
grant insert (why), update (why) on public.planned_sessions to authenticated;
