"""Voyage embeddings (#170, docs/research-library.md 6.1), offline: the client
against a mocked transport and the loader's --embed with a fake database. No
real Voyage calls. Embedding claims in a real database is in
test_db_research_search.py."""

import json
from contextlib import contextmanager

import httpx
import pytest

import research_embed as re_
import research_load


def client(handler) -> re_.VoyageClient:
    return re_.VoyageClient("test-key", http=httpx.Client(transport=httpx.MockTransport(handler)))


def vectors(n: int) -> list[list[float]]:
    return [[float(i)] * re_.DIMENSION for i in range(n)]


def test_the_model_is_pinned_with_its_dimension():
    assert re_.MODEL == "voyage-4-lite" and re_.DIMENSION == 1024
    assert re_.TIMEOUT_S == 2.0


def test_embed_sends_the_model_and_returns_vectors_in_input_order():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["body"] = json.loads(request.content)
        seen["auth"] = request.headers["authorization"]
        v = vectors(2)
        # Out of order on purpose: the client sorts by index.
        return httpx.Response(200, json={"data": [{"index": 1, "embedding": v[1]},
                                                  {"index": 0, "embedding": v[0]}]})

    out = client(handler).embed(["a", "b"], "query")
    assert out == vectors(2)
    assert seen["body"] == {"model": "voyage-4-lite", "input": ["a", "b"], "input_type": "query",
                            "output_dimension": 1024}
    assert seen["auth"] == "Bearer test-key"


@pytest.mark.parametrize("handler", [
    lambda r: httpx.Response(401, json={"detail": "bad key"}),
    lambda r: httpx.Response(200, json={"nope": []}),
    lambda r: httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0, 2.0]}]}),  # wrong size
])
def test_bad_responses_raise_embedding_error_without_the_key(handler):
    with pytest.raises(re_.EmbeddingError) as e:
        client(handler).embed(["a"], "query")
    assert "test-key" not in str(e.value)


def test_a_timeout_raises_embedding_error():
    def handler(request):
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(re_.EmbeddingError, match="timed out"):
        client(handler).embed(["a"], "query")


def test_from_env_needs_the_key(monkeypatch):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    assert re_.from_env() is None
    monkeypatch.setenv("VOYAGE_API_KEY", "  ")
    assert re_.from_env() is None
    monkeypatch.setenv("VOYAGE_API_KEY", "k")
    assert isinstance(re_.from_env(), re_.VoyageClient)


class FakeConn:
    """Just enough of a psycopg connection for embed_missing."""

    def __init__(self, claims: list[dict]):
        self.claims = claims  # id, text, embedding_model
        self.statements: list[str] = []

    @contextmanager
    def transaction(self):
        yield

    def execute(self, query: str, params=()):
        self.statements.append(query)
        if query.startswith("select id, context, text"):
            model = params[0]
            rows = [{"id": c["id"], "context": c.get("context", ""), "text": c["text"]} for c in self.claims
                    if c.get("embedding_model") != model]
            return _Rows(rows)
        if query.startswith("update public.research_claims"):
            vector, model, claim_id = params
            claim = next(c for c in self.claims if c["id"] == claim_id)
            claim["embedding_model"], claim["embedding"] = model, vector
        return _Rows([])

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class _Rows:
    def __init__(self, rows):
        self.rows = rows

    def fetchall(self):
        return self.rows


class FakeEmbedder:
    model = re_.MODEL

    def __init__(self):
        self.calls: list[tuple[list[str], str]] = []

    def embed(self, texts, input_type):
        self.calls.append((texts, input_type))
        return vectors(len(texts))


def test_embed_missing_fills_missing_and_stale_embeddings_only(monkeypatch):
    monkeypatch.setattr(re_, "BATCH", 2)
    conn = FakeConn([{"id": "a:c1", "text": "one", "embedding_model": None},
                     {"id": "a:c2", "text": "two", "embedding_model": "voyage-3-lite"},  # stale model
                     {"id": "a:c3", "text": "three", "embedding_model": re_.MODEL},     # up to date
                     {"id": "b:c1", "text": "four", "embedding_model": None}])
    embedder = FakeEmbedder()
    assert research_load.embed_missing(conn, embedder) == 3
    assert embedder.calls == [(["one", "two"], "document"), (["four"], "document")]  # in batches
    assert all(c["embedding_model"] == re_.MODEL for c in conn.claims)
    # Every transaction sets the 15 s timeout before it does anything else.
    assert sum("statement_timeout = '15s'" in s for s in conn.statements) == 3


def _main_with_fakes(monkeypatch, conn):
    import db
    import env
    monkeypatch.setattr(env, "load", lambda: None)
    monkeypatch.setattr(db, "connect", lambda *a: conn)
    monkeypatch.setattr(research_load, "load", lambda c, papers: {"written": 0, "unchanged": 1, "deleted": 0})


def test_embed_without_a_key_is_skipped_with_a_message(monkeypatch, capsys):
    monkeypatch.delenv("VOYAGE_API_KEY", raising=False)
    conn = FakeConn([{"id": "a:c1", "text": "one"}])
    _main_with_fakes(monkeypatch, conn)
    assert research_load.main(["--embed"]) == 0
    assert "VOYAGE_API_KEY is not set: embeddings skipped" in capsys.readouterr().out
    assert not any(s.startswith("update") for s in conn.statements)


def test_embed_failure_is_reported(monkeypatch, capsys):
    class Failing(FakeEmbedder):
        def embed(self, texts, input_type):
            raise re_.EmbeddingError("Voyage timed out")

    conn = FakeConn([{"id": "a:c1", "text": "one"}])
    _main_with_fakes(monkeypatch, conn)
    monkeypatch.setattr(re_, "from_env", lambda: Failing())
    assert research_load.main(["--embed"]) == 1
    assert "Embedding stopped: Voyage timed out" in capsys.readouterr().out


def test_embed_missing_embeds_context_and_text():
    conn = FakeConn([{"id": "a:c1", "context": "From a cohort.", "text": "one", "embedding_model": None},
                     {"id": "a:c2", "text": "two", "embedding_model": None}])  # no context yet
    embedder = FakeEmbedder()
    assert research_load.embed_missing(conn, embedder) == 2
    assert embedder.calls == [(["From a cohort.\none", "two"], "document")]
