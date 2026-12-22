-- The Coach chat, stored (#220): each conversation is an append-only log of
-- the messages Claude reads, in order. The browser keeps only a cache. A chat
-- can hold injury details, so only its owner reaches it, and the owner can
-- delete it. Nothing can be changed afterwards: no update policy or grant.
--
-- There is no title and no updated_at: the latest chat is the one with the
-- newest message from the user (conversation_events_user_messages_idx).

create table public.conversations (
    id          uuid        primary key,
    user_id     uuid        not null default auth.uid()
                references auth.users (id) on delete cascade,
    created_at  timestamptz not null default now(),
    -- What conversation_events points at, so an event always has its conversation's owner.
    unique (id, user_id)
);

create index conversations_user_id_idx on public.conversations (user_id);

create table public.conversation_events (
    conversation_id uuid        not null,
    -- 0, 1, 2, ... in the order Claude reads them. Two devices that write at
    -- the same seq clash on the primary key, so no message is overwritten.
    seq             integer     not null check (seq >= 0),
    user_id         uuid        not null default auth.uid(),
    role            text        not null check (role in ('user', 'assistant')),
    -- The message as the Claude API returned it. json, not jsonb: jsonb sorts
    -- the keys and rewrites the text, and the request built from the log must be
    -- the same as the one the turn itself sent (also for the prompt cache).
    content         json        not null,
    -- What the screen shows for it, or null: the user's message (kind "user",
    -- with the client's message_id), a reply with its cards and citations
    -- ("agent"), or a tap on a card ("note"). See backend/conversations.py.
    ui              jsonb       check (ui is null or jsonb_typeof(ui) = 'object'),
    created_at      timestamptz not null default now(),
    primary key (conversation_id, seq),
    foreign key (conversation_id, user_id)
        references public.conversations (id, user_id) on delete cascade
);

-- The latest chat: the user's newest message.
create index conversation_events_user_messages_idx
    on public.conversation_events (user_id, created_at desc) where ui ->> 'kind' = 'user';
-- A message the app sends twice (after a timeout) is stored once.
create unique index conversation_events_message_id_idx
    on public.conversation_events (user_id, (ui ->> 'message_id')) where ui ->> 'message_id' is not null;

alter table public.conversations enable row level security;
alter table public.conversation_events enable row level security;

create policy "Users can read their own conversations"
    on public.conversations for select to authenticated
    using (user_id = (select auth.uid()));
create policy "Users can add their own conversations"
    on public.conversations for insert to authenticated
    with check (user_id = (select auth.uid()));
create policy "Users can delete their own conversations"
    on public.conversations for delete to authenticated
    using (user_id = (select auth.uid()));

create policy "Users can read their own conversation events"
    on public.conversation_events for select to authenticated
    using (user_id = (select auth.uid()));
create policy "Users can add their own conversation events"
    on public.conversation_events for insert to authenticated
    with check (user_id = (select auth.uid()));

-- user_id and created_at come from the defaults. Events go only with their
-- conversation (the cascade), so there is no delete on them.
grant select, delete on public.conversations to authenticated;
grant insert (id) on public.conversations to authenticated;
grant select on public.conversation_events to authenticated;
grant insert (conversation_id, seq, role, content, ui) on public.conversation_events to authenticated;
