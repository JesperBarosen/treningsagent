"""Run research.search on every query in queries.json against the database.

It is the path users get: the real SQL ranking (search_research_claims) with
Voyage embeddings and the Voyage rerank when VOYAGE_API_KEY is set, and full
text only when it is not (the mode is written next to every number). It reads only the library: a
throwaway user (made and deleted as in evals/run.py) is the identity RLS sees,
and Europe PMC is never searched.

Stops with an error when the database library has other claim ids than
research-library/papers: the gold labels would not mean what they say. With
--drafts <batch> the papers, the questions and the changed labels of that batch
count too (evals/drafts.py; load it first with `python -m evals.drafts load`).
"""

import argparse
import json
import time
import uuid
from datetime import date
from pathlib import Path

import db
import env
import research
import research_embed
import research_library as rl

from evals import drafts, local_db
from evals import results as results_file
from evals.retrieval import metrics

QUERIES_FILE = Path(__file__).parent / "queries.json"
SPLITS = ("tune", "check")
RETRIES = 2
RETRY_WAIT_S = 21  # Voyage's free tier allows 3 requests a minute


class LibraryMismatch(Exception):
    pass


class VoyageFailed(Exception):
    """A key is set but a query still ran without embeddings after the retries."""


class RecordingStore(db.PostgresStore):
    """The real store; remembers the last search's rows, which carry the score
    that research.search leaves out of what the coach sees."""

    last_rows: list[dict] = []

    def __init__(self, conn, user_id: str):
        super().__init__(conn, user_id)
        self.live_used = True  # no Europe PMC search, and no row written for it

    def search_research(self, *args, **kwargs) -> list[dict]:
        self.last_rows = super().search_research(*args, **kwargs)
        return self.last_rows

    def library_state(self) -> dict:
        """Claim ids of recommended papers in the database, and how many lack an embedding."""
        with self._as_user() as conn:
            rows = conn.execute(
                "select c.id, c.embedding is not null as embedded from public.research_claims c"
                " join public.research_papers p on p.key = c.paper_key where p.recommended").fetchall()
        return {"ids": sorted(r["id"] for r in rows),
                "without_embedding": sum(not r["embedded"] for r in rows)}


def load_queries(path: Path = QUERIES_FILE) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))["queries"]


def with_batch(old: list[dict], batch: str) -> list[dict]:
    """The questions with a batch in the library: the old ones, some with other
    labels now, and the batch's own, marked `new`."""
    new, changed = drafts.queries(batch)
    unknown = set(changed) - {q["id"] for q in old}
    if unknown:
        raise SystemExit(f"error: relabel.json names unknown questions: {sorted(unknown)}")
    return [{**q, **changed.get(q["id"], {})} for q in old] + [{**q, "new": True} for q in new]


def papers_claim_ids(extra: list[dict] | None = None) -> list[str]:
    """Claim ids of the recommended papers in research-library/papers, and of `extra` papers."""
    papers = [rl.read_paper(p) for p in sorted(rl.PAPERS_DIR.glob("*.yaml"))] + (extra or [])
    return sorted(c["id"] for c in research.MemoryLibrary(papers).claims)


def library_diff(state: dict, extra: list[dict] | None = None) -> dict:
    files, database = set(papers_claim_ids(extra)), set(state["ids"])
    return {"only_in_files": sorted(files - database), "only_in_database": sorted(database - files)}


def check_library(state: dict, has_key: bool = False, extra: list[dict] | None = None) -> dict:
    """The difference between the database library and the papers; raises
    when there is one (the gold labels would not mean what they say), and,
    with a Voyage key, when claims lack an embedding (the run would say
    hybrid while the vector half ranks nothing)."""
    diff = library_diff(state, extra)
    if diff["only_in_files"] or diff["only_in_database"]:
        raise LibraryMismatch(
            f"the database library differs from research-library/papers: "
            f"only in files {diff['only_in_files']}, only in database {diff['only_in_database']}. "
            "Load the library (research_load) first, or pass --allow-partial to run anyway "
            "(the numbers are then not the baseline).")
    if has_key and state["without_embedding"]:
        raise LibraryMismatch(
            f"{state['without_embedding']} claims have no embedding, so a hybrid run would rank "
            "by full text only. Load the library with --embed first, or pass --allow-partial.")
    return diff


class RecordingReranker:
    """Wraps the real reranker: keeps each call's scores and latency, and waits
    and asks again on a Voyage error (the free tier's rate limit). `failed` is
    set when the retries ran out, so the run stops instead of writing a mixed
    baseline."""

    def __init__(self, inner, retry_wait: float = RETRY_WAIT_S):
        self.inner, self.retry_wait = inner, retry_wait
        self.model = inner.model
        self.calls: list[dict] = []
        self.failed: str | None = None

    def rerank(self, query: str, documents: list[str]) -> list[float]:
        for attempt in range(RETRIES + 1):
            started = time.perf_counter()
            try:
                scores = self.inner.rerank(query, documents)
            except research_embed.RerankError as e:
                if attempt == RETRIES:
                    self.failed = str(e)
                    raise
                time.sleep(self.retry_wait)
                continue
            self.calls.append({"query": query, "scores": scores,
                               "latency_ms": round((time.perf_counter() - started) * 1000)})
            return scores


def run_query(store: RecordingStore, q: dict, retry_wait: float = RETRY_WAIT_S, threshold: float | None = None,
              model: str | None = None) -> dict:
    """One query through research.search: ids, scores, good_match and the mode
    it ran in. Also every rerank candidate with its score, so a sweep can
    apply other thresholds without asking Voyage again."""
    has_key = _has_key()
    inner = research_embed.reranker_from_env(model or research_embed.RERANK_MODEL)
    for attempt in range(RETRIES + 1):
        reranker = RecordingReranker(inner, retry_wait) if inner else None
        result = research.search(store, q["query"], sport=q["sport"], k=metrics.K, reranker=reranker,
                                 threshold=threshold, use_env=True)
        if reranker and reranker.failed:
            raise VoyageFailed(f"query {q['id']}: Voyage rerank still failed after {RETRIES} retries "
                               f"({reranker.failed}); no mixed-mode numbers are written")
        fell_back = has_key and "mode_note" in result
        if not fell_back:
            break
        # A key was set but Voyage failed (rate limit, timeout): wait and ask again.
        if attempt == RETRIES:
            raise VoyageFailed(f"query {q['id']}: Voyage still failed after {RETRIES} retries "
                               f"({result['mode_note']}); no mixed-mode numbers are written")
        time.sleep(retry_wait)
    scores = {r["id"]: r.get("score") for r in store.last_rows}
    texts = {r["id"]: r["text"] for r in store.last_rows}
    returned = [c["id"] for c in result["claims"]]
    row = {
        "id": q["id"], "lang": q["lang"], "split": q["split"], "tags": q["tags"],
        "query": q["query"], "sport": q["sport"], "gold": q["gold"], "bait": q.get("bait", []),
        "returned": returned, "scores": [scores[i] for i in returned],
        "good_match": [i for i in returned if research.good_match(q["query"], texts[i])],
        "mode": result["mode"], **({"new": True} if q.get("new") else {}),
    }
    if result["mode"] == "rerank":
        rerank_scores = reranker.calls[-1]["scores"] if reranker.calls else []
        row["candidates"] = [{"id": r["id"], "paper_key": r.get("paper_key"), "rerank": s,
                              "good_match": research.good_match(q["query"], r["text"])}
                             for r, s in zip(store.last_rows, rerank_scores)]
        by_id = {c["id"]: c["rerank"] for c in row["candidates"]}
        row["rerank_scores"] = [by_id[i] for i in returned]
        row["left_out"] = result["left_out"]
        if reranker.calls:
            row["rerank_ms"] = reranker.calls[-1]["latency_ms"]
    return row


def at_threshold(row: dict, threshold: float) -> dict:
    """The row as it would have come back with another threshold (from the
    recorded candidates; the same cap and per-paper rules as research.search)."""
    if "candidates" not in row:  # no candidate came back: nothing to rank
        return row
    kept, left_out = research.select(row["candidates"], [c["rerank"] for c in row["candidates"]], threshold)
    returned = [c["id"] for c in kept]
    return {**row, "returned": returned, "left_out": left_out,
            "good_match": [c["id"] for c in kept if c["good_match"]],
            "rerank_scores": [c["rerank"] for c in kept]}


def sweep_table(rows: list[dict], thresholds: list[float]) -> str:
    """Metrics per threshold for rows that ran through the rerank."""
    lines = ["| T | queries | precision@5 | recall@5 | nDCG@5 | empty: nothing | bait in top 5 | avg claims |",
             "|---|---|---|---|---|---|---|---|"]
    for t in thresholds:
        s = metrics.summarize([at_threshold(r, t) for r in rows])
        avg = sum(len(at_threshold(r, t)["returned"]) for r in rows) / len(rows)
        lines.append(f"| {t:g} | {s['queries']} | {fmt(s['precision_at_5'])} | {fmt(s['recall_at_5'])} "
                     f"| {fmt(s['ndcg_at_5'])} | {fmt(s['empty_returns_nothing'])} "
                     f"| {fmt(s['bait_in_top_5'])} | {avg:.1f} |")
    return "\n".join(lines)


def _has_key() -> bool:
    return research_embed.from_env() is not None


def overall_mode(rows: list[dict]) -> str:
    modes = {r["mode"] for r in rows}
    return modes.pop() if len(modes) == 1 else "mixed"


def build(rows: list[dict], library: dict, today: date | None = None, partial: bool = False,
          extra: list[dict] | None = None) -> dict:
    new = [r for r in rows if r.get("new")]
    apart = {"old questions": metrics.summarize([r for r in rows if not r.get("new")]),
             "new questions": metrics.summarize(new)} if new else {}
    return {
        "date": (today or date.today()).isoformat(),
        "mode": overall_mode(rows),
        "k": metrics.K,
        "library": {"claims": len(library["ids"]), "without_embedding": library["without_embedding"],
                    "matches_papers": not partial and not extra, **library_diff(library, extra)},
        "splits": {**{s: metrics.summarize([r for r in rows if r["split"] == s]) for s in SPLITS},
                   **apart, "all": metrics.summarize(rows)},
        "queries": rows,
    }


def fmt(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f}"


def report(data: dict) -> str:
    notes = {"hybrid": "", "rerank": f"  (Voyage {research_embed.RERANK_MODEL}, threshold "
                                     f"{research.RERANK_THRESHOLD:g})",
             "full_text": "  (no VOYAGE_API_KEY: full text only, so paraphrases and Norwegian "
                          "queries are not matched)"}
    lines = [f"mode: {data['mode']}"
             + notes.get(data["mode"], "  (queries ran in different modes: do not compare these numbers)"),
             f"library: {data['library']['claims']} claims, "
             f"{data['library']['without_embedding']} without embedding", "",
             "| split | queries | precision@5 | recall@5 | nDCG@5 | empty: nothing | empty: no good match "
             "| bait in top 5 |",
             "|---|---|---|---|---|---|---|---|"]
    for name, s in data["splits"].items():
        lines.append(f"| {name} | {s['queries']} | {fmt(s['precision_at_5'])} | {fmt(s['recall_at_5'])} "
                     f"| {fmt(s['ndcg_at_5'])} | {fmt(s['empty_returns_nothing'])} "
                     f"| {fmt(s['empty_no_good_match'])} | {fmt(s['bait_in_top_5'])} |")
    return "\n".join(lines)


def latency_line(rows: list[dict]) -> str:
    """Rerank latency over the queries that called Voyage."""
    ms = sorted(r["rerank_ms"] for r in rows if "rerank_ms" in r)
    if not ms:
        return "rerank latency: no rerank call"
    return (f"rerank latency over {len(ms)} calls: median {ms[len(ms) // 2]} ms, "
            f"p90 {ms[int(len(ms) * 0.9)]} ms, max {ms[-1]} ms")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.retrieval", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("label", nargs="?", help="added to the results file name")
    parser.add_argument("--sweep", help="comma-separated thresholds: print the metrics for each, from one "
                                        "set of rerank calls, and write no file")
    parser.add_argument("--model", help="a Voyage rerank model to compare (default: the app's, "
                                        "research_embed.RERANK_MODEL)")
    parser.add_argument("--split", choices=SPLITS, help="with --sweep: only this split (default: all)")
    parser.add_argument("--threshold", type=float, help="run with this threshold instead of "
                                                         "research.RERANK_THRESHOLD")
    parser.add_argument("--allow-partial", action="store_true",
                        help="run although the database library differs from the papers "
                             "(the file is marked matches_papers: false)")
    parser.add_argument("--drafts", metavar="BATCH", help="a batch of backend/research_drafts/ is in the library too")
    local_db.add_flag(parser)
    args = parser.parse_args(argv)
    drafts.refuse_remote(parser, args)
    partial, label = args.allow_partial, args.label
    extra = drafts.papers(args.drafts) if args.drafts else []
    env.load()
    try:
        local_db.require_local(args.allow_remote)
    except local_db.NotLocal as e:
        print(f"error: {e}")
        return 2
    conn = db.connect()
    user_id = str(uuid.uuid4())
    try:
        db.ensure_auth_user(conn, user_id)
        store = RecordingStore(conn, user_id)
        library = store.library_state()
        try:
            check_library(library, _has_key(), extra)
            partial = False
        except LibraryMismatch as e:
            print(f"{'warning' if partial else 'error'}: {e}")
            if not partial:
                return 2
        try:
            queries = [q for q in (with_batch(load_queries(), args.drafts) if args.drafts else load_queries())
                       if not (args.sweep and args.split) or q["split"] == args.split]
            rows = [run_query(store, q, threshold=args.threshold, model=args.model) for q in queries]
        except VoyageFailed as e:
            print(f"error: {e}")
            return 1
    finally:
        db.delete_auth_user(conn, user_id)
        conn.close()
    if args.sweep:
        if any(r["mode"] != "rerank" for r in rows):
            print("error: a sweep needs the rerank path (VOYAGE_API_KEY)")
            return 2
        print(f"split: {args.split or 'all'}, {len(rows)} queries\n")
        print(sweep_table(rows, [float(t) for t in args.sweep.split(",")]))
        print(latency_line(rows))
        return 0
    data = build(rows, library, partial=partial, extra=extra)
    data["drafts"] = args.drafts
    data["threshold"] = args.threshold if args.threshold is not None else research.RERANK_THRESHOLD
    data["rerank_model"] = args.model or research_embed.RERANK_MODEL
    print(report(data))
    print(latency_line(rows))
    name = f"retrieval-{data['mode']}" + ("-partial" if partial else "") + (f"-{label}" if label else "")
    path = results_file.path_for(name)
    try:
        results_file.write(data, path)
    except FileExistsError:
        print(f"error: {path} exists and is never overwritten; pass another label")
        return 2
    print(f"results: {path}")
    return 0
