-- Search the research library (#170, docs/research-library.md section 6.2).
--
-- search_research_claims filters claims to recommended papers, the sport
-- (plus 'general') and, if given, the categories, then ranks them two ways:
-- full-text rank on tsv, and cosine distance on the embedding when a query
-- embedding is given. The two rankings are merged with reciprocal rank fusion
-- (score = sum of 1 / (60 + rank)). Without an embedding it is full text only.
--
-- security invoker and stable: it runs with the caller's rights (RLS on the
-- library lets authenticated read it) and writes nothing.

create or replace function public.search_research_claims(
    query_text      text,
    query_embedding extensions.vector(1024) default null,
    sports          text[] default null,
    categories      text[] default null,
    k               integer default 5
)
returns table (
    claim_id    text,
    paper_key   text,
    cite        text,
    evidence    text,
    study_type  text,
    population  text,
    claim_text  text,
    score       double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
    with q as (
        -- websearch_to_tsquery ANDs every word, so a question like "how long
        -- should I taper before a half marathon" would rarely match. Any word
        -- may match (phrases in quotes and -exclusions stay as written), and
        -- ts_rank_cd puts claims that match more words first.
        select replace(websearch_to_tsquery('english', coalesce(query_text, ''))::text,
                       ' & ', ' | ')::tsquery as tsq
    ),
    candidates as (
        select c.id, c.paper_key, c.evidence, c.text, c.tsv, c.embedding,
               p.study_type, p.population, p.year, p.authors
        from public.research_claims c
        join public.research_papers p on p.key = c.paper_key
        where p.recommended
          -- #37 adds per-user choices; until then every recommended paper is on.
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
           -- "Damsted C" -> "Damsted", so the cite reads "Damsted 2019".
           regexp_replace(c.authors[1], '\s+\S+$', '') || ' ' || c.year,
           c.evidence, c.study_type, c.population, c.text, f.score
    from fused f
    join candidates c on c.id = f.id
    order by f.score desc, c.id
    limit greatest(least(coalesce(k, 5), 20), 1)
$$;

revoke all on function public.search_research_claims(text, extensions.vector, text[], text[], integer) from public;
grant execute on function public.search_research_claims(text, extensions.vector, text[], text[], integer)
    to authenticated;

-- Citation errors (#170, section 7.2): markers in an answer that point at a
-- claim no tool returned in that turn. Logged with the model call, so evals
-- and monitoring can count them.
alter table public.model_calls add column citation_errors text[] not null default '{}';
