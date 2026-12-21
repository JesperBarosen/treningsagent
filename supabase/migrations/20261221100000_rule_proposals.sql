-- Rule proposals: a source and a number for a plan rule, found by the live
-- Europe PMC search (#173) and proposed by the coach, waiting for the user.
-- A rule uses a proposal only after the user has read it and approved it,
-- and only for that user's own plans (backend/rule_proposals.py). The
-- backend checks the number against the rule's allowed range again every
-- time it reads an approved row, so a row written outside the app can't
-- push a plan past it.
--
-- status: pending (in the inbox), approved (in use), rejected (not used, or
-- no longer used), or replaced (a newer approval for the same rule took
-- over). One approved row per rule and user.

create table public.rule_proposals (
    id          bigint generated always as identity primary key,
    user_id     uuid        not null default auth.uid()
                references auth.users (id) on delete cascade,
    rule        text        not null check (rule ~ '^[a-z][a-z0-9_]{0,40}$'),
    value       numeric(6, 3) not null,
    pmid        text        not null check (pmid ~ '^[0-9]{1,10}$'),
    cite        text        not null check (char_length(cite) between 1 and 80),
    title       text        not null check (char_length(title) between 1 and 400),
    journal     text        check (char_length(journal) <= 200),
    year        smallint    check (year between 1900 and 2100),
    grade       text        not null check (grade in ('review', 'single trial')),
    -- The sentence from the abstract that gives the number, word for word.
    quote       text        not null check (char_length(quote) between 20 and 600),
    -- The coach's reason, in its own words.
    reason      text        not null check (char_length(reason) between 1 and 400),
    status      text        not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'replaced')),
    created_at  timestamptz not null default now(),
    decided_at  timestamptz
);

create index rule_proposals_user_id_idx on public.rule_proposals (user_id, created_at desc);
create unique index rule_proposals_one_approved_idx
    on public.rule_proposals (user_id, rule) where status = 'approved';

alter table public.rule_proposals enable row level security;

create policy "Users can read their own rule proposals"
    on public.rule_proposals for select to authenticated
    using (user_id = (select auth.uid()));
create policy "Users can add their own rule proposals"
    on public.rule_proposals for insert to authenticated
    with check (user_id = (select auth.uid()) and status = 'pending');
create policy "Users can decide their own rule proposals"
    on public.rule_proposals for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));

-- user_id and status come from the defaults: a new row is always pending.
-- Only the decision can change later; the proposal itself can't. No delete.
grant select on public.rule_proposals to authenticated;
grant insert (rule, value, pmid, cite, title, journal, year, grade, quote, reason)
    on public.rule_proposals to authenticated;
grant update (status, decided_at) on public.rule_proposals to authenticated;
