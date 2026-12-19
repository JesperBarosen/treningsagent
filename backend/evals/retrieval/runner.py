"""Run research.search on every query in queries.json against the database.

It is the path users get: the real SQL ranking (search_research_claims) with
Voyage embeddings when VOYAGE_API_KEY is set, and full text only when it is
not (the mode is written next to every number). It reads only the library: a
throwaway user (made and deleted as in evals/run.py) is the identity RLS sees,
and Europe PMC is never searched.

Stops with an error when the database library has other claim ids than
research-library/papers: the gold labels would not mean what they say.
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
import research_library as rl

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


def papers_claim_ids() -> list[str]:
    """Claim ids of the recommended papers in research-library/papers."""
    papers = [rl.read_paper(p) for p in sorted(rl.PAPERS_DIR.glob("*.yaml"))]
    return sorted(c["id"] for c in research.MemoryLibrary(papers).claims)


def library_diff(state: dict) -> dict:
    files, database = set(papers_claim_ids()), set(state["ids"])
    return {"only_in_files": sorted(files - database), "only_in_database": sorted(database - files)}


def check_library(state: dict, has_key: bool = False) -> dict:
    """The difference between the database library and the papers; raises
    when there is one (the gold labels would not mean what they say), and,
    with a Voyage key, when claims lack an embedding (the run would say
    hybrid while the vector half ranks nothing)."""
    diff = library_diff(state)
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


def run_query(store: RecordingStore, q: dict, retry_wait: float = RETRY_WAIT_S) -> dict:
    """One query through research.search: ids, scores, good_match and the mode it ran in."""
    has_key = _has_key()
    for attempt in range(RETRIES + 1):
        result = research.search(store, q["query"], sport=q["sport"], k=metrics.K)
        fell_back = has_key and result["mode"] != "hybrid" and "mode_note" in result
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
    return {
        "id": q["id"], "lang": q["lang"], "split": q["split"], "tags": q["tags"],
        "query": q["query"], "sport": q["sport"], "gold": q["gold"], "bait": q.get("bait", []),
        "returned": returned, "scores": [scores[i] for i in returned],
        "good_match": [i for i in returned if research.good_match(q["query"], texts[i])],
        "mode": result["mode"],
    }


def _has_key() -> bool:
    import research_embed
    return research_embed.from_env() is not None


def overall_mode(rows: list[dict]) -> str:
    modes = {r["mode"] for r in rows}
    return modes.pop() if len(modes) == 1 else "mixed"


def build(rows: list[dict], library: dict, today: date | None = None, partial: bool = False) -> dict:
    return {
        "date": (today or date.today()).isoformat(),
        "mode": overall_mode(rows),
        "k": metrics.K,
        "library": {"claims": len(library["ids"]), "without_embedding": library["without_embedding"],
                    "matches_papers": not partial, **library_diff(library)},
        "splits": {**{s: metrics.summarize([r for r in rows if r["split"] == s]) for s in SPLITS},
                   "all": metrics.summarize(rows)},
        "queries": rows,
    }


def fmt(value: float | None) -> str:
    return "-" if value is None else f"{value:.2f}"


def report(data: dict) -> str:
    notes = {"hybrid": "",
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


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.retrieval", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("label", nargs="?", help="added to the results file name")
    parser.add_argument("--allow-partial", action="store_true",
                        help="run although the database library differs from the papers "
                             "(the file is marked matches_papers: false)")
    args = parser.parse_args(argv)
    partial, label = args.allow_partial, args.label
    env.load()
    conn = db.connect()
    user_id = str(uuid.uuid4())
    try:
        db.ensure_auth_user(conn, user_id)
        store = RecordingStore(conn, user_id)
        library = store.library_state()
        try:
            check_library(library, _has_key())
            partial = False
        except LibraryMismatch as e:
            print(f"{'warning' if partial else 'error'}: {e}")
            if not partial:
                return 2
        try:
            rows = [run_query(store, q) for q in load_queries()]
        except VoyageFailed as e:
            print(f"error: {e}")
            return 1
    finally:
        db.delete_auth_user(conn, user_id)
        conn.close()
    data = build(rows, library, partial=partial)
    print(report(data))
    name = f"retrieval-{data['mode']}" + ("-partial" if partial else "") + (f"-{label}" if label else "")
    path = results_file.path_for(name)
    try:
        results_file.write(data, path)
    except FileExistsError:
        print(f"error: {path} exists and is never overwritten; pass another label")
        return 2
    print(f"results: {path}")
    return 0
