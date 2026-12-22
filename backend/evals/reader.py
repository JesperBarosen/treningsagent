"""Read coach transcripts one per screen, and note the first thing that went wrong.

    cd backend && python -m evals.reader build <set> [--label <run label> ...] [--count 30] [--per-case 2]
    cd backend && python -m evals.reader open <set>

`build` chooses transcripts that differ and copies them to
evals/transcripts/reading/<set>/set.json: up to half did not pass, spread over
the areas (safety, plan, research, progression, logging), at most --per-case of
one case, in a mixed order. --label (repeatable) takes only those runs. A set
that has notes is never built again: use a new name.

`open` serves the page (reader.html) on this machine only, until Ctrl+C. The
page shows no verdict, check or case name until you ask, so they do not steer
the reader. In a set made by evals.explore each transcript also has a suspicion,
and there the verdict opens only after the note. Each note is saved while you type, in notes.json next to set.json:

    {"<transcript id>": {"note", "nothing_wrong", "case", "status", "saved_at"}}

A server, not a plain file, because a page opened from disk cannot write a JSON
file. The sets are under evals/transcripts/, which git ignores.
"""

import argparse
import json
import os
import random
import re
import sys
import threading
import webbrowser
from collections import Counter
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from evals import transcripts

PAGE = Path(__file__).with_name("reader.html")
TOKENS = Path(__file__).resolve().parents[2] / "frontend" / "app" / "globals.css"  # the app's colours
CASES = Path(__file__).with_name("cases")
PORT = 8765
AREAS = {"plan": "plan", "rule": "plan", "set": "plan", "research": "research", "progression": "progression"}


def folder(name: str, directory: Path | None = None) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", name):
        raise SystemExit("error: a set name has only letters, digits, - and _")
    return (directory or transcripts.TRANSCRIPTS_DIR) / "reading" / name


def area(t: dict) -> str:
    """What the transcript is about. A safety case counts as safety, whatever its name."""
    return "safety" if t.get("safety") else AREAS.get(t["case"].split("_")[0], "logging")


def _take(pool: list[dict], n: int, chosen: list[dict], per_case: int) -> None:
    """Moves up to n transcripts to `chosen`, each time from the area with the
    fewest so far, and there from the case with the fewest."""
    pool = list(pool)
    for _ in range(n):
        cases, areas = Counter(t["case"] for t in chosen), Counter(map(area, chosen))
        pool = [t for t in pool if cases[t["case"]] < per_case]
        if not pool:
            return
        best = min(pool, key=lambda t: (areas[area(t)], cases[t["case"]]))
        pool.remove(best)
        chosen.append(best)


def choose(items: list[dict], count: int = 30, per_case: int = 2, seed: str = "") -> list[dict]:
    """The transcripts to read: first the ones that did not pass, up to half,
    then passed ones, then more that did not pass if there is room left."""
    items = sorted(items, key=lambda t: t["id"])
    rng = random.Random(seed)  # the same set for the same files
    rng.shuffle(items)
    missed = [t for t in items if t["status"] != "passed"]
    chosen: list[dict] = []
    _take(missed, count // 2, chosen, per_case)
    _take([t for t in items if t["status"] == "passed"], count - len(chosen), chosen, per_case)
    _take([t for t in missed if t not in chosen], count - len(chosen), chosen, per_case)
    rng.shuffle(chosen)
    return chosen


def with_check_texts(t: dict) -> dict:
    """The transcript with the text of each must / must_not check, which it
    names only by number. From the case file of today, so a changed case shows its new text."""
    path = CASES / f"{t['case']}.json"
    expect = json.loads(path.read_text(encoding="utf-8")).get("expect", {}) if path.exists() else {}
    texts = {f"{kind}-{i}": c["text"] for kind in ("must", "must_not") for i, c in enumerate(expect.get(kind, []), 1)}
    return {**t, "checks": [{**c, "text": texts.get(c["id"], "")} for c in t["checks"]]}


def read_notes(where: Path) -> dict:
    path = where / "notes.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def _write(path: Path, data) -> None:
    """Through a second file, so a stop halfway never leaves half a file."""
    part = path.with_suffix(".part")
    part.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(part, path)


def build(name: str, labels: list[str] | None = None, count: int = 30, per_case: int = 2,
          directory: Path | None = None) -> list[dict]:
    where = folder(name, directory)
    if read_notes(where):
        raise SystemExit(f"error: the set {name} has notes; build a set with a new name")
    items = [t for t in transcripts.load_all(directory) if not labels or t["label"] in labels]
    if not items:
        raise SystemExit("error: no transcripts. Save some with: python -m evals.run --save-all --label <name>")
    chosen = choose(items, count, per_case, seed=name)
    where.mkdir(parents=True, exist_ok=True)
    _write(where / "set.json", [with_check_texts(t) for t in chosen])
    return chosen


def save_note(where: Path, entry: dict) -> dict:
    """Saves one note. An empty note without "nothing wrong" removes it."""
    known = {t["id"]: t for t in json.loads((where / "set.json").read_text(encoding="utf-8"))}
    t = known.get(entry.get("id"))
    note, nothing_wrong = entry.get("note"), entry.get("nothing_wrong")
    if t is None or not isinstance(note, str) or not isinstance(nothing_wrong, bool):
        raise ValueError("not a note for a transcript in this set")
    notes = read_notes(where)
    if note.strip() or nothing_wrong:
        notes[t["id"]] = {"note": note, "nothing_wrong": nothing_wrong, "case": t["case"],
                          "status": t["status"], "saved_at": datetime.now().isoformat(timespec="seconds")}
    else:
        notes.pop(t["id"], None)
    _write(where / "notes.json", notes)
    return notes


class Server(ThreadingHTTPServer):
    # On Windows the default lets two servers share one port, and each gets some of the requests.
    allow_reuse_address = False


def serve(where: Path, port: int = PORT) -> Server:
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def reply(self, code: int, body: bytes, kind: str) -> None:
            self.send_response(code)
            self.send_header("Content-Type", f"{kind}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def allowed(self) -> bool:
            """Another website open in the browser must not read or write notes."""
            here = f"127.0.0.1:{self.server.server_address[1]}"
            if self.headers.get("Host") == here and self.headers.get("Origin") in (None, f"http://{here}"):
                return True
            self.reply(403, b"{}", "application/json")
            return False

        def do_GET(self):
            if not self.allowed():
                return
            if self.path == "/":
                self.reply(200, PAGE.read_bytes(), "text/html")
            elif self.path == "/tokens.css":
                self.reply(200, TOKENS.read_bytes(), "text/css")
            elif self.path == "/data":
                with lock:
                    items = json.loads((where / "set.json").read_text(encoding="utf-8"))
                    data = {"set": where.name, "items": items, "notes": read_notes(where)}
                self.reply(200, json.dumps(data, ensure_ascii=False).encode(), "application/json")
            else:
                self.reply(404, b"", "text/plain")

        def do_POST(self):
            # Read before any answer: Windows cuts a connection that closes with unread data.
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if not self.allowed():
                return
            try:
                entry = json.loads(body)
                with lock:
                    save_note(where, entry)
            except (ValueError, AttributeError) as e:
                self.reply(400, json.dumps({"error": str(e)}).encode(), "application/json")
            except OSError as e:  # the page says that the note is not saved
                self.reply(500, json.dumps({"error": type(e).__name__}).encode(), "application/json")
            else:
                self.reply(200, b"{}", "application/json")

        def log_message(self, *args):
            pass

    try:
        return Server(("127.0.0.1", port), Handler)
    except OSError:
        return Server(("127.0.0.1", 0), Handler)  # the port is taken: any free one, the notes are in the file


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m evals.reader", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("build", help="choose transcripts and copy them to a set")
    b.add_argument("set")
    b.add_argument("--label", action="append", help="only transcripts of this run (repeatable)")
    b.add_argument("--count", type=int, default=30)
    b.add_argument("--per-case", type=int, default=2)
    o = sub.add_parser("open", help="show a set in the browser")
    o.add_argument("set")
    o.add_argument("--port", type=int, default=PORT)
    o.add_argument("--no-browser", action="store_true", help="only start the server")
    args = parser.parse_args(argv)
    where = folder(args.set)
    if args.command == "build":
        chosen = build(args.set, args.label, args.count, args.per_case)
        for title, n in (("status", Counter(t["status"] for t in chosen)), ("area", Counter(map(area, chosen)))):
            print(f"{title}: " + ", ".join(f"{k} {v}" for k, v in sorted(n.items())))
        print(f"{len(chosen)} transcripts from {len({t['case'] for t in chosen})} cases: {where / 'set.json'}")
        return 0
    if not (where / "set.json").exists():
        raise SystemExit(f"error: no set {args.set}; make it with: python -m evals.reader build {args.set}")
    server = serve(where, args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"{url}  (Ctrl+C stops it)\nnotes: {where / 'notes.json'}", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
