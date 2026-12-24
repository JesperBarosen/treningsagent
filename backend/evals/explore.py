"""Chats with the coach that no eval case covers, to find faults nobody thought of.

    cd backend && python -m evals.explore run <name> [--budget 0.38] [--drafts batch-3]
    cd backend && python -m evals.explore show <name> [chat id ...]
    cd backend && python -m evals.explore set <name> --base <set> [--passes 6] [--drop <chat id> ...]
    cd backend && python -m evals.explore clean <name>

The chats are in evals/explore/<name>.json: made-up users, each with a log and
the messages they type. No checks and no judge: a person reads the answers.

`run` plays each message that has no answer yet, with the coach's own model,
prompt and tools, and keeps the user and the chat until `clean`. So you read
the answers, write the next message as that user would, and run again. The
file then holds the whole chat, and a new name plays it from the start.

    {"id", "seed": {"runs": [[days ago, km, min, effort, notes?]],
                    "climbing": [[days ago, min, effort, "blue blue purple-"]],
                    ...the other keys of an eval seed},
     "messages": ["text", {"tap": "save" | "accept" | "dismiss", "text": "..."}]}

A purple- is a try, not a send. {today}, {day-N}, {day+N}, {week+N} (this
week's Monday) and {monday+N} (next Monday) become dates. A tap answers the
cards of the turn before it, through the code the app's endpoints call.

`set` makes a reading set (evals/reader.py): these chats, every transcript of
the base set that did not pass, and --passes random ones that did. Each needs a
line in suspicions.json (what may be wrong, or "nothing found"), which the
page shows only after the reader's own note.

Everything a run makes is under evals/transcripts/ (gitignored). It refuses a
database that is not on this machine. Research is as in the app: the whole
library, searched by keywords and by embeddings and then reranked, and live
search at Europe PMC. Left out are the library's intake queue and the daily
search limit.

`run --drafts <batch>` plays the same chats with the papers of that batch
(evals/drafts.py) added to the library. It keeps them apart under
<name>-with-<batch>, the name that show, set and clean take.
"""

import argparse
import json
import random
import re
import sys
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import anthropic

import chat
import db
import env
import plans
import research
import research_embed
import research_library
import research_load
import tools
import training_profile
from evals import drafts, local_db, reader, run, transcripts

CHATS = Path(__file__).with_name("explore")
WORKERS = 10
TURN_RESERVE = 0.02  # USD kept free for each turn that is on its way
SPORT_NAME = {"running": "Run", "climbing": "Climb", "strength": "Strength", "other": "Other"}
PROFILE_LABEL = {"injuries": "Injuries", "sessions_per_week": "Sessions a week", "preferred_days": "Days"}


class ExploreStore(run.EvalStore):
    """The eval store for a user that lives through more than one turn, with live search on."""

    live_search = None  # research.search then asks Europe PMC, as in the app

    def __init__(self, conn, user_id: str, library: research.MemoryLibrary):
        super().__init__(conn)
        db.delete_auth_user(conn, self.user_id)  # the one EvalStore made
        self.user_id = user_id
        db.ensure_auth_user(conn, user_id)
        self.library = library


def library_keys() -> list[str]:
    return sorted(p.stem for p in research_library.PAPERS_DIR.glob("*.yaml"))


def make_library(batch: str | None) -> research.MemoryLibrary:
    """The whole library, with a batch of drafts when asked, embedded once per run."""
    library = drafts.library(library_keys(), drafts.papers(batch) if batch else None)
    embedder = research_embed.from_env()
    if embedder is None:
        raise SystemExit("error: VOYAGE_API_KEY is not set, so the search would not be the app's")
    texts = [research_load.embed_input(c["context"], c["text"]) for c in library.claims]
    vectors = embedder.embed(texts, "document")
    library.embeddings = {c["id"]: v for c, v in zip(library.claims, vectors)}
    return library


def played_name(name: str, batch: str | None) -> str:
    return f"{name}-with-{batch}" if batch else name


def work_dir(name: str) -> Path:
    reader.folder(name)  # refuses a name that is a path
    return transcripts.TRANSCRIPTS_DIR / "exploring" / name


def fill_dates(text: str, today: date) -> str:
    week = today - timedelta(days=today.weekday())
    start = {"day": today, "week": week, "monday": week + timedelta(days=7)}
    return re.sub(r"\{(day|week|monday)([+-]\d+)\}",
                  lambda m: (start[m[1]] + timedelta(days=int(m[2]))).isoformat(),
                  text.replace("{today}", today.isoformat()))


def expand_seed(seed: dict) -> dict:
    """The short rows of a chat file as an eval seed (run.seed)."""
    out = {k: v for k, v in seed.items() if k not in ("runs", "climbing")}
    out["running"] = [{"days_ago": r[0], "distance_km": r[1], "duration_min": r[2], "effort": r[3],
                       **({"notes": r[4]} if len(r) > 4 else {})} for r in seed.get("runs", [])]
    out["climbing"] = [{"days_ago": r[0], "duration_min": r[1], "effort": r[2],
                        "climbs": [{"grade": g.rstrip("-"), "style": "boulder", "sent": not g.endswith("-")}
                                   for g in r[3].split()]} for r in seed.get("climbing", [])]
    return out


def load_chats(name: str, today: date) -> list[dict]:
    path = CHATS / f"{name}.json"
    if not path.exists():
        raise SystemExit(f"error: no chats in {path}")
    chats = json.loads(fill_dates(path.read_text(encoding="utf-8"), today))
    ids = [c["id"] for c in chats]
    if len(set(ids)) != len(ids):
        raise SystemExit("error: two chats have the same id")
    return chats


def _cards(messages: list[dict]) -> list[tuple[str, dict, dict]]:
    """(tool, input, result) for each card the last turn showed."""
    start = max(i for i, m in enumerate(messages) if m["role"] == "user" and isinstance(m["content"], str))
    out = []
    for c in transcripts.tool_calls(messages[start:], run.result_text):
        if c["name"] in ("draft_session", "propose_program", "propose_plan_change",
                         "propose_profile_update") and not c["error"]:
            out.append((c["name"], c["input"], json.loads(c["result"])))
    return out


def _describe(s: dict) -> str:
    km = f"{s['distance_km']:g} km · " if s.get("distance_km") else ""
    return f"{SPORT_NAME[s['sport']]} · {km}{s['duration_min']} min · effort {s['effort']}"


def _profile_text(changes: dict) -> str:
    def text(v):
        if isinstance(v, list):
            return ", ".join(f"{i['body_part']} {i['pain']}/10" if isinstance(i, dict) and i.get("pain") is not None
                             else i["body_part"] if isinstance(i, dict) else str(i) for i in v) or "none"
        return str(v)
    return "; ".join(f"{PROFILE_LABEL.get(k, k.replace('_', ' ').capitalize())}: {text(v)}" for k, v in changes.items())


def tap(store, messages: list[dict], what: str) -> list[str]:
    """Answers the last turn's cards as a tap in the app does, and returns the
    notes the app adds to the chat (frontend/app/chat.tsx)."""
    cards = _cards(messages)
    drafts = [c for c in cards if c[0] == "draft_session"]
    others = [c for c in cards if c[0] != "draft_session"]
    if what == "save":
        chosen = drafts or [c for c in others if c[0] == "propose_profile_update"][-1:]
    else:
        chosen = [c for c in others if c[0] != "propose_profile_update"][-1:] if what == "accept" else (drafts or others[-1:])
    if not chosen:
        raise ValueError(f"no card to {what}")
    notes = []
    for name, given, result in chosen:
        if name == "draft_session":
            if what == "dismiss":
                notes.append(f"[User dismissed the draft: {_describe(result)} on {result['date']}. Nothing was stored.]")
                continue
            s = tools.log_session(store, **given)
            plans.link_after_logging(store, s)
            notes.append(f"[User saved the draft as: {_describe(s)} on {s['date']} (id {s['id']}).]")
        elif name == "propose_program":
            if what == "dismiss":
                notes.append(f"[User dismissed the plan proposal: {result['plan']['name']}. Nothing was stored.]")
                continue
            p = plans.create_plan(store, result["accept"])
            notes.append(f"[User accepted the plan: {p['name']}, {p['weeks']} weeks from {p['start_date']} "
                         f"(plan id {p['id']}). It is saved.]")
        elif name == "propose_plan_change":
            changed = "; ".join(c["description"] for c in result["changes"])
            if what == "dismiss":
                notes.append(f"[User dismissed the plan change: {changed}. Nothing was changed.]")
                continue
            accept = result["accept"]
            plans.apply_plan_change(store, result["plan"]["id"], accept["version"], accept["changes"], accept["context"])
            notes.append(f"[User accepted the plan change: {changed} (plan id {result['plan']['id']}). It is saved.]")
        elif what == "dismiss":
            notes.append(f"[User dismissed the profile change: {_profile_text(result['changes'])}. Nothing was stored.]")
        else:
            store.save_profile(training_profile.validate_changes(result["changes"]))
            notes.append(f"[User saved the profile change: {_profile_text(result['changes'])}.]")
    return notes


class Budget:
    """What the run has cost so far. A turn starts only if it surely fits."""

    def __init__(self, limit: float, spent: float):
        self.limit, self.spent, self.running, self.lock = limit, spent, 0, threading.Lock()

    def start(self) -> bool:
        with self.lock:
            if self.spent + (self.running + 1) * TURN_RESERVE > self.limit:
                return False
            self.running += 1
            return True

    def end(self, amount: float) -> None:
        with self.lock:
            self.running -= 1
            self.spent += amount


def _save(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(state, indent=1, ensure_ascii=False, default=str)
    path.write_text(transcripts.redact(text) + "\n", encoding="utf-8")


def states(name: str) -> dict[str, dict]:
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted((work_dir(name) / "chats").glob("*.json"))}


def play(client, name: str, item: dict, budget: Budget, today: date, library: research.MemoryLibrary) -> str:
    """Plays the messages of one chat that have no answer yet."""
    path = work_dir(name) / "chats" / f"{item['id']}.json"
    state = (json.loads(path.read_text(encoding="utf-8")) if path.exists() else
             {"id": item["id"], "user": str(uuid.uuid4()), "conversation": str(uuid.uuid4()), "date": today.isoformat(),
              "seeded": False, "messages": [], "turns": [], "cost": 0.0})
    given = item["messages"]
    if [t["given"] for t in state["turns"]] != given[:len(state["turns"])]:
        return "error: a message that was already played has changed; use a new name"
    conn = db.connect()
    try:
        for entry in given[len(state["turns"]):]:
            if not budget.start():
                return "stopped: budget"
            amount, store = 0.0, None
            try:
                store = ExploreStore(conn, state["user"], library)  # a new one for each turn, as each request in the app
                if not state["seeded"]:
                    _save(path, state)  # before the rows, so clean finds the user
                    run.seed(store, expand_seed(item["seed"]), today)
                    state["seeded"] = True
                messages = list(state["messages"])
                entry_text = entry if isinstance(entry, str) else entry["text"]
                if isinstance(entry, dict) and entry.get("tap"):
                    messages += [{"role": "user", "content": n} for n in tap(store, messages, entry["tap"])]
                start = len(messages)
                messages.append({"role": "user", "content": entry_text})
                turn = chat.run_turn_full(client, store, messages, state["conversation"])
                state["messages"] = messages
                state["turns"].append({"given": entry, "start": start, "end": len(messages), "reply": turn.reply})
            finally:
                amount = sum(run.cost(c) or 0 for c in store.calls) if store else 0.0
                budget.end(amount)
                state["cost"] += amount
                _save(path, state)
        return "ok"
    finally:
        conn.close()


def run_chats(chats_name: str, limit: float, batch: str | None = None) -> int:
    env.load()
    try:
        local_db.require_local()
    except local_db.NotLocal as e:
        raise SystemExit(f"error: {e}") from None
    name, today = played_name(chats_name, batch), date.today()
    first = next(iter(states(name).values()), None)
    if first:  # the dates of the first run, so a played message never changes at midnight
        today = date.fromisoformat(first["date"])
    chats, library = load_chats(chats_name, today), make_library(batch)
    spent = sum(s["cost"] for s in states(name).values())
    budget, client, failed = Budget(limit, spent), anthropic.Anthropic(), 0

    def one(item):
        try:
            return item["id"], play(client, name, item, budget, today, library)
        except Exception as e:  # the type only: a database error can hold the host
            return item["id"], f"error: {type(e).__name__}" + (f": {e}" if isinstance(e, ValueError) else "")

    todo = [c for c in chats if len(states(name).get(c["id"], {}).get("turns", [])) < len(c["messages"])]
    # The first alone, so the rest read the prompt from the cache.
    results = [one(c) for c in todo[:1]]
    with ThreadPoolExecutor(WORKERS) as pool:
        results += pool.map(one, todo[1:])
    for chat_id, result in results:
        if result != "ok":
            failed += 1
            print(f"{chat_id}: {result}")
    print(f"{len(results) - failed} chats played, {failed} not; cost so far ${budget.spent:.4f} of ${limit:.2f}")
    return 1 if failed else 0


def show(name: str, ids: list[str], last: bool) -> None:
    for chat_id, s in states(name).items():
        if ids and chat_id not in ids:
            continue
        print(f"\n===== {chat_id}  (${s['cost']:.4f})")
        for t in s["turns"][-1:] if last else s["turns"]:
            given = t["given"]
            print(f"USER: {given if isinstance(given, str) else '[' + given['tap'] + '] ' + given['text']}")
            for c in transcripts.tool_calls(s["messages"][t["start"]:t["end"]], run.result_text):
                print(f"  > {c['name']} {json.dumps(c['input'], ensure_ascii=False)[:900]}")
                print(f"    {'ERROR ' if c['error'] else ''}{c['result'][:700]}")
            print(f"COACH: {t['reply']}")


def as_transcript(name: str, s: dict) -> dict:
    """A played chat in the transcript format. An earlier turn's last message
    becomes the reply as the app showed it, with its citation marks."""
    messages = [dict(m) for m in s["messages"]]
    for t in s["turns"][:-1]:
        messages[t["end"] - 1]["content"] = [{"type": "text", "text": t["reply"]}]
    last = s["turns"][-1]
    turn = messages[last["start"]:]
    return transcripts._without_signatures({
        "id": transcripts.transcript_id(name, s["id"], 1, date.fromisoformat(s["date"])), "date": s["date"],
        "label": name, "case": s["id"], "run": 1, "safety": False, "status": "not graded",
        "question": turn[0]["content"], "history": messages[:last["start"]], "messages": turn,
        "tool_calls": transcripts.tool_calls(turn, run.result_text), "tool_results": run.tool_results_text(turn),
        "answer": last["reply"], "checks": [], "triage": None})


def mix(new: list[dict], base: list[dict], passes: int, seed: str) -> list[dict]:
    """The new chats, all of `base` that did not pass and some random ones that did, in a mixed order."""
    rng = random.Random(seed)
    chosen = new + [t for t in base if t["status"] != "passed"]
    chosen += rng.sample([t for t in base if t["status"] == "passed"], passes)
    rng.shuffle(chosen)
    return chosen


def make_set(name: str, base: str, passes: int, drop: list[str]) -> int:
    where = reader.folder(name)
    if reader.read_notes(where):
        raise SystemExit(f"error: the set {name} has notes; use a new name")
    base_file = reader.folder(base) / "set.json"
    new = [as_transcript(name, s) for chat_id, s in states(name).items() if chat_id not in drop]
    chosen = mix(new, json.loads(base_file.read_text(encoding="utf-8")), passes, name)
    path = work_dir(name) / "suspicions.json"
    said = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    missing = [t["id"] for t in chosen if not said.get(t["id"])]
    if missing:
        print(f"no line in {path} for:\n" + "\n".join(missing))
        return 1
    where.mkdir(parents=True, exist_ok=True)
    text = json.dumps([{**t, "suspicion": said[t["id"]]} for t in chosen], indent=1, ensure_ascii=False)
    (where / "set.json").write_text(text + "\n", encoding="utf-8")
    suspected = sum(said[t["id"]] != "nothing found" for t in chosen)
    print(f"{len(chosen)} transcripts ({len(new)} new), {suspected} with a suspicion: {where / 'set.json'}")
    return 0


def clean(name: str) -> None:
    """Deletes the made-up users. The played chats stay."""
    env.load()
    local_db.require_local()
    conn = db.connect()
    try:
        for s in states(name).values():
            db.delete_auth_user(conn, s["user"])
        print(f"{len(states(name))} made-up users deleted")
    finally:
        conn.close()


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.explore", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    r = sub.add_parser("run", help="play the messages that have no answer yet (costs money)")
    r.add_argument("--budget", type=float, default=0.38, help="USD for this name in all, earlier runs included")
    r.add_argument("--drafts", metavar="BATCH", help="add a batch of backend/research_drafts/ to the library")
    s = sub.add_parser("show", help="print the chats")
    s.add_argument("--last", action="store_true", help="only the last turn")
    m = sub.add_parser("set", help="make a reading set")
    m.add_argument("--base", required=True, help="the reading set the other transcripts come from")
    m.add_argument("--passes", type=int, default=6)
    m.add_argument("--drop", nargs="*", default=[], help="chats to leave out")
    c = sub.add_parser("clean", help="delete the made-up users")
    for p in (r, s, m, c):
        p.add_argument("name")
    s.add_argument("ids", nargs="*")
    args = parser.parse_args(argv)
    if args.command == "run":
        return run_chats(args.name, args.budget, args.drafts)
    if args.command == "show":
        show(args.name, args.ids, args.last)
    elif args.command == "set":
        return make_set(args.name, args.base, args.passes, args.drop)
    else:
        clean(args.name)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
