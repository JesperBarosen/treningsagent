-- #173: live search in Europe PMC (docs/research-library.md 6.3).
--
-- research_live_searches: one row per live search, for the per-user daily
-- cap (limits.live_searches_per_day), like chat_requests for messages.
-- research_suggestions: papers a user suggested for the library from a live
-- result's sheet. They wait here for review; a paper joins the library only
-- through a PR (section 9). Users read and add their own rows; nobody changes
-- or deletes them through the API.

create table public.research_live_searches (
    id         bigint generated always as identity primary key,
    user_id    uuid        not null default auth.uid()
               references auth.users (id) on delete cascade,
    created_at timestamptz not null default now()
);

create index research_live_searches_user_id_created_at_idx
    on public.research_live_searches (user_id, created_at);

alter table public.research_live_searches enable row level security;

create policy "Users can read their own live searches"
    on public.research_live_searches for select to authenticated
    using (user_id = (select auth.uid()));

create policy "Users can record their own live searches"
    on public.research_live_searches for insert to authenticated
    with check (user_id = (select auth.uid()));

grant select, insert on public.research_live_searches to authenticated;

create table public.research_suggestions (
    id         bigint      generated always as identity primary key,
    user_id    uuid        not null default auth.uid()
               references auth.users (id) on delete cascade,
    pmid       text        not null check (pmid ~ '^[0-9]{1,10}$'),
    title      text        not null check (char_length(title) between 1 and 400),
    created_at timestamptz not null default now(),
    unique (user_id, pmid)
);

alter table public.research_suggestions enable row level security;

create policy "Users can read their own suggestions"
    on public.research_suggestions for select to authenticated
    using (user_id = (select auth.uid()));

create policy "Users can suggest papers"
    on public.research_suggestions for insert to authenticated
    with check (user_id = (select auth.uid()));

grant select, insert on public.research_suggestions to authenticated;
