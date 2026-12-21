-- Library intake queue (docs/research-library.md 9): a live paper that scored
-- high in the rerank, and is a review, meta-analysis, RCT or guideline, waits
-- here until a script drafts it for a PR. Nothing joins the library on its own.
--
-- App-wide, keyed by pmid. It holds no user id and no query text: a question
-- can hold health details, and this table is shared. The topic comes only from
-- fixed values (a sport and library categories), never from the user's words.
--
-- Nobody reaches it through the API. The table has no grant and no policy for
-- `anon` or `authenticated`. The function lives in the `private` schema, which
-- PostgREST does not serve (Supabase exposes `public` and `graphql_public` by
-- default; `private` is not in that list and must never be added), and `public`,
-- `anon` and `authenticated` have no execute on it. The backend calls it on its
-- own connection, as the connection's own role, not as the signed-in user. The
-- function cannot check that a score is the one the backend computed; it only
-- caps it between 0 and 1.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.research_intake (
    pmid       text             primary key check (pmid ~ '^[0-9]{1,10}$'),
    score      double precision not null check (score between 0 and 1),
    times_seen integer          not null default 1 check (times_seen >= 1),
    first_seen timestamptz      not null default now(),
    last_seen  timestamptz      not null default now(),
    topic      text             not null check (char_length(topic) between 1 and 80)
);

alter table public.research_intake enable row level security;

-- A fresh database grants new tables to anon and authenticated by default.
revoke all on public.research_intake from public, anon, authenticated;

-- One call for a whole search: pmids and scores line up by position.
create function private.queue_research_intake(p_pmids text[], p_scores double precision[], p_topic text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    sport text;
    cats  text[];
    cat   text;
    i     integer;
begin
    if p_pmids is null or p_scores is null or coalesce(array_length(p_pmids, 1), 0) not between 1 and 10
       or array_length(p_pmids, 1) <> array_length(p_scores, 1) then
        raise exception 'pmids and scores must be two lists of the same length, 1 to 10';
    end if;
    -- The topic: "<sport>" or "<sport>: <category>, <category>", from the
    -- library's own values (research_library.SPORTS and CATEGORIES), max 80.
    if p_topic is null or char_length(p_topic) > 80
       or p_topic !~ '^[a-z]+(: [a-z_]+(, [a-z_]+)*)?$' then
        raise exception 'topic must be a sport and library categories';
    end if;
    sport := split_part(p_topic, ':', 1);
    if sport <> all (array['running', 'climbing', 'strength', 'general']) then
        -- (<> all means "none of")
        raise exception 'unknown sport in topic';
    end if;
    if position(':' in p_topic) > 0 then
        cats := string_to_array(substr(p_topic, position(': ' in p_topic) + 2), ', ');
        foreach cat in array cats loop
            if cat <> all (array['load', 'progression', 'rest_recovery', 'taper', 'intensity',
                                 'concurrent', 'injury', 'return_to_training']) then
                raise exception 'unknown category in topic';
            end if;
        end loop;
    end if;
    for i in 1 .. array_length(p_pmids, 1) loop
        if p_pmids[i] is null or p_pmids[i] !~ '^[0-9]{1,10}$' then
            raise exception 'pmid must be digits only';
        end if;
        if p_scores[i] is null or p_scores[i] < 0 or p_scores[i] > 1 then
            raise exception 'score must be between 0 and 1';
        end if;
    end loop;

    -- A paper that is already in the library needs no queue entry.
    for i in 1 .. array_length(p_pmids, 1) loop
        if exists (select 1 from public.research_papers where pmid = p_pmids[i]) then
            continue;
        end if;
        insert into public.research_intake (pmid, score, topic)
        values (p_pmids[i], p_scores[i], p_topic)
        on conflict (pmid) do update
            set times_seen = public.research_intake.times_seen + 1,
                score      = greatest(public.research_intake.score, excluded.score),
                last_seen  = now();
    end loop;
end;
$$;

-- Postgres grants execute to public on a new function: take it away. No grant
-- to anon or authenticated, so even a schema that became exposed would refuse them.
revoke all on function private.queue_research_intake(text[], double precision[], text) from public, anon, authenticated;
