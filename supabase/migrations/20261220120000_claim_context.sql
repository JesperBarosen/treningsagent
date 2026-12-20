-- A context per claim (session 3, docs/research-library.md section 5.2 and 6.2).
--
-- context says who was studied, what, and in which sport. It is embedded and
-- full-text searched together with the claim text, so a claim like "a taper of
-- two weeks went with the clearest gain" is not mixed up with one from a
-- different population. Run in the Supabase SQL Editor, then `research_load`
-- (it fills context) and `research_load --embed`.
--
-- Additive for the app: the search function keeps its columns and gains one,
-- and a column with default '' leaves old rows valid until the loader runs.
-- No grant changes: authenticated already has select on the whole table, and
-- the library stays read-only for the app.

alter table public.research_claims
    add column context text not null default '' check (char_length(context) <= 600);

-- tsv is a generated column, so changing it needs a drop and re-add (which
-- drops its index; both are rebuilt here). Fine at this size.
alter table public.research_claims drop column tsv;
alter table public.research_claims
    add column tsv tsvector generated always as (to_tsvector('english', context || ' ' || text)) stored;
create index research_claims_tsv on public.research_claims using gin (tsv);

-- A changed return type needs a drop first. It returns claim_context too and
-- allows up to 30 rows: the reranker (feat/rerank-threshold) reads 30 candidates.
drop function public.search_research_claims(text, extensions.vector, text[], text[], integer);

create function public.search_research_claims(
    query_text      text,
    query_embedding extensions.vector(1024) default null,
    sports          text[] default null,
    categories      text[] default null,
    k               integer default 5
)
returns table (
    claim_id      text,
    paper_key     text,
    cite          text,
    evidence      text,
    study_type    text,
    population    text,
    claim_context text,
    claim_text    text,
    score         double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
    with q as (
        -- Any query word may match (see 20261129120000_search_research_claims.sql).
        select replace(websearch_to_tsquery('english', coalesce(query_text, ''))::text,
                       ' & ', ' | ')::tsquery as tsq
    ),
    candidates as (
        select c.id, c.paper_key, c.evidence, c.context, c.text, c.tsv, c.embedding,
               p.study_type, p.population, p.year, p.authors
        from public.research_claims c
        join public.research_papers p on p.key = c.paper_key
        where p.recommended
          and (search_research_claims.sports is null
               or c.sports && (search_research_claims.sports || array['general']))
          and (search_research_claims.categories is null
               or cardinality(search_research_claims.categories) = 0
               or c.categories && search_research_claims.categories)
    ),
    by_text as (
        select c.id, row_number() over (order by ts_rank_cd(c.tsv, q.tsq) desc, c.id) as rank
        from candidates c, q
        where c.tsv @@ q.tsq
    ),
    by_vector as (
        select c.id,
               row_number() over (order by c.embedding operator(extensions.<=>) query_embedding, c.id) as rank
        from candidates c
        where query_embedding is not null and c.embedding is not null
    ),
    fused as (
        select id, sum(1.0 / (60 + rank))::double precision as score
        from (select id, rank from by_text union all select id, rank from by_vector) r
        group by id
    )
    select c.id, c.paper_key,
           regexp_replace(c.authors[1], '\s+\S+$', '') || ' ' || c.year,
           c.evidence, c.study_type, c.population, c.context, c.text, f.score
    from fused f
    join candidates c on c.id = f.id
    order by f.score desc, c.id
    limit greatest(least(coalesce(k, 5), 30), 1)
$$;

revoke all on function public.search_research_claims(text, extensions.vector, text[], text[], integer) from public;
grant execute on function public.search_research_claims(text, extensions.vector, text[], text[], integer)
    to authenticated;
