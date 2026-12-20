"""The claim_context migration, read as text (never applied here; DB tests run in CI)."""

import re
from pathlib import Path

SQL = (Path(__file__).resolve().parents[2] / "supabase" / "migrations" / "20261207120000_claim_context.sql"
       ).read_text(encoding="utf-8")
CODE = re.sub(r"--[^\n]*", "", SQL)  # without comments


def test_context_column_is_not_null_with_an_empty_default():
    assert re.search(r"add column context text not null default ''", CODE)


def test_tsv_covers_context_and_text_and_is_indexed_again():
    assert "drop column tsv" in CODE
    assert re.search(r"to_tsvector\('english', context \|\| ' ' \|\| text\)", CODE)
    assert "create index research_claims_tsv on public.research_claims using gin (tsv)" in CODE


def test_search_function_returns_the_context_and_allows_30_rows():
    assert re.search(r"drop function public\.search_research_claims\(", CODE)
    returns = CODE[CODE.index("returns table"):CODE.index("language sql")]
    assert re.search(r"claim_context\s+text", returns) and re.search(r"claim_text\s+text", returns)
    assert "c.context" in CODE
    assert "least(coalesce(k, 5), 30)" in CODE


def test_the_function_keeps_its_grants():
    assert "revoke all on function public.search_research_claims" in CODE
    assert re.search(r"grant execute on function public\.search_research_claims\([^)]*\)\s+to authenticated", CODE)
    assert "grant select" not in CODE.lower().replace("grant execute", "")  # no table grants change
