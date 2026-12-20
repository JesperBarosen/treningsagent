"""Voyage embeddings for the research library (#170, docs/research-library.md 6.1).

Anthropic has no embeddings endpoint, so claims and search queries are
embedded with Voyage AI. The model is pinned in one place; each stored
embedding records the model that made it (research_claims.embedding_model),
and the loader re-embeds when the name changes.

VOYAGE_API_KEY comes from the environment (Vercel's backend settings and the
local .env), never from the repo.
"""

import os
from typing import Protocol

import httpx

# Checked on docs.voyageai.com on 2026-11-29: voyage-4-lite is the smallest
# current general model ("optimized for latency and cost"), 1024 dimensions by
# default (2048, 512 and 256 also offered), USD 0.02 per million tokens (the
# first 200 million tokens per account are free). The dimension must match
# research_claims.embedding (vector(1024)).
MODEL = "voyage-4-lite"
DIMENSION = 1024
PRICE_USD_PER_MILLION_TOKENS = 0.02

URL = "https://api.voyageai.com/v1/embeddings"
TIMEOUT_S = 2.0  # a query embedding slower than this falls back to full text (6.2)
BATCH = 128      # texts per request when loading (the API allows up to 1,000)


CONNECT_TIMEOUT_S = 1.0  # a host that doesn't answer fast is treated as down
_clients: dict[float, httpx.Client] = {}


def shared_client(timeout: float) -> httpx.Client:
    """One client per timeout for the whole process: searches reuse its
    connection (no new TLS handshake each time). `timeout` caps each phase
    (write, read, pool); connecting gets a shorter limit."""
    if timeout not in _clients:
        _clients[timeout] = httpx.Client(timeout=httpx.Timeout(timeout, connect=min(CONNECT_TIMEOUT_S, timeout)))
    return _clients[timeout]


class EmbeddingError(Exception):
    """No key, a timeout or a bad response: the caller falls back or skips."""


class Embedder(Protocol):
    model: str

    def embed(self, texts: list[str], input_type: str) -> list[list[float]]: ...


class VoyageClient:
    """A small client for Voyage's embeddings endpoint."""

    model = MODEL

    def __init__(self, api_key: str, timeout: float = TIMEOUT_S, http: httpx.Client | None = None):
        self._key = api_key
        self._http = http or shared_client(timeout)

    def embed(self, texts: list[str], input_type: str) -> list[list[float]]:
        """One vector per text, in order. input_type is "query" or "document"."""
        if not texts:
            return []
        try:
            response = self._http.post(URL, headers={"Authorization": f"Bearer {self._key}"},
                                       json={"model": MODEL, "input": texts, "input_type": input_type,
                                             "output_dimension": DIMENSION})
            response.raise_for_status()
            data = sorted(response.json()["data"], key=lambda d: d["index"])
        except httpx.TimeoutException as e:
            raise EmbeddingError("Voyage timed out") from e
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as e:
            # Never include the request (it carries the key) in the message.
            raise EmbeddingError(f"Voyage request failed: {type(e).__name__}") from None
        vectors = [d["embedding"] for d in data]
        if len(vectors) != len(texts) or any(len(v) != DIMENSION for v in vectors):
            raise EmbeddingError("Voyage returned the wrong number or size of vectors")
        return vectors


def from_env() -> VoyageClient | None:
    """A client with VOYAGE_API_KEY, or None when the key isn't set."""
    key = os.environ.get("VOYAGE_API_KEY", "").strip()
    return VoyageClient(key) if key else None


# --- Rerank (docs/research-library.md 6.2) -----------------------------------
# Checked on docs.voyageai.com on 2026-12-20: rerank-3 and rerank-3-lite are
# current (32k context) and the first 200 million tokens per account are free
# for both (rerank-2.5 and 2.5-lite have none). rerank-3-lite is USD 0.02 per
# million tokens, rerank-3 USD 0.05. rerank-3 won on the retrieval eval's tune
# split (evals/retrieval/README.md). A search of 30 claims is about 3,000
# tokens, so the free tokens cover ~65,000 searches.
RERANK_MODEL = "rerank-3"
RERANK_PRICE_USD_PER_MILLION_TOKENS = 0.05
RERANK_URL = "https://api.voyageai.com/v1/rerank"
RERANK_TIMEOUT_S = 3.0  # the coach waits for it; slower falls back to the RRF order


class RerankError(Exception):
    """No key, a timeout or a bad response: the caller keeps the RRF order."""


class Reranker(Protocol):
    model: str

    def rerank(self, query: str, documents: list[str]) -> list[float]: ...


class VoyageReranker:
    """A small client for Voyage's rerank endpoint."""

    def __init__(self, api_key: str, timeout: float = RERANK_TIMEOUT_S, http: httpx.Client | None = None,
                 model: str = RERANK_MODEL):
        self._key = api_key
        self.model = model  # the retrieval eval compares models; the app uses RERANK_MODEL
        self._http = http or shared_client(timeout)

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        """One relevance score (0 to 1) per document, in the documents' order."""
        if not documents:
            return []
        try:
            response = self._http.post(RERANK_URL, headers={"Authorization": f"Bearer {self._key}"},
                                       json={"model": self.model, "query": query, "documents": documents,
                                             "truncation": True})
            response.raise_for_status()
            data = response.json()["data"]
            scores: dict[int, float] = {int(d["index"]): float(d["relevance_score"]) for d in data}
        except httpx.TimeoutException as e:
            raise RerankError("Voyage rerank timed out") from e
        except (httpx.HTTPError, KeyError, ValueError, TypeError) as e:
            # Never include the request (it carries the key) in the message.
            raise RerankError(f"Voyage rerank failed: {type(e).__name__}") from None
        if sorted(scores) != list(range(len(documents))):
            raise RerankError("Voyage rerank returned the wrong number of scores")
        return [scores[i] for i in range(len(documents))]


def reranker_from_env(model: str = RERANK_MODEL) -> VoyageReranker | None:
    """A reranker with VOYAGE_API_KEY, or None when the key isn't set."""
    key = os.environ.get("VOYAGE_API_KEY", "").strip()
    return VoyageReranker(key, model=model) if key else None
