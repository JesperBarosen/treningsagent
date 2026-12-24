-- One run at a time per chat message (backend/api.py, _only_run). "Send again"
-- can come while the first run still asks the coach, and then both would save
-- the same session. A run claims the message with one short statement, and
-- deletes its claim when it is done. A run that was killed leaves its claim,
-- which ends at expires_at: when Vercel would have stopped that run.
--
-- A row and not a lock: a lock would hold a database connection during the
-- whole turn, and the transaction pooler has few.

create table public.chat_runs (
    user_id     uuid        not null default auth.uid()
                references auth.users (id) on delete cascade,
    message_id  uuid        not null,  -- the app's id for the message
    run_id      uuid        not null,  -- the run that has it, so another run can't release it
    expires_at  timestamptz not null,
    primary key (user_id, message_id)
);

alter table public.chat_runs enable row level security;

create policy "Users can read their own chat runs"
    on public.chat_runs for select to authenticated
    using (user_id = (select auth.uid()));
create policy "Users can add their own chat runs"
    on public.chat_runs for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "Users can take over their own chat runs"
    on public.chat_runs for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
create policy "Users can delete their own chat runs"
    on public.chat_runs for delete to authenticated
    using (user_id = (select auth.uid()));

-- user_id comes from the default.
grant select, delete on public.chat_runs to authenticated;
grant insert (message_id, run_id, expires_at) on public.chat_runs to authenticated;
grant update (run_id, expires_at) on public.chat_runs to authenticated;
