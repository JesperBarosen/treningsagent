"""The transcript reader: which transcripts it chooses, and that notes survive."""

import json
import threading
import urllib.error
import urllib.request
from collections import Counter

import pytest

from evals import reader, transcripts


def item(case: str, run: int = 1, status: str = "passed", **more) -> dict:
    return {"id": f"2026-12-22-l-{case}-r{run}", "date": "2026-12-22", "label": "l", "case": case, "run": run,
            "safety": False, "status": status, "question": "q", "history": [], "messages": [], "answer": "a",
            "checks": [{"id": "must-1", "verdict": "pass"}], **more}


CASES = [f"{prefix}_{i}" for prefix in ("plan", "research", "progression", "template") for i in range(6)]


def test_choose_takes_half_failed_at_most_two_per_case_and_spreads_the_areas():
    items = [item(c, r) for c in CASES for r in (1, 2, 3)]
    items += [item(f"plan_{i}", r, "failed") for i in range(6) for r in (4, 5, 6)]
    chosen = reader.choose(items, 20, 2, "s")
    assert len(chosen) == 20 and len({t["id"] for t in chosen}) == 20
    assert sum(t["status"] == "failed" for t in chosen) == 10
    assert max(Counter(t["case"] for t in chosen).values()) <= 2
    passed = Counter(reader.area(t) for t in chosen if t["status"] == "passed")
    assert passed["plan"] == 0 and max(passed.values()) - min(passed[a] for a in ("research", "progression", "logging")) <= 1
    assert chosen == reader.choose(list(reversed(items)), 20, 2, "s")


def test_choose_takes_what_there_is():
    items = [item("plan_a", r, "failed") for r in range(1, 6)] + [item("research_a"), item("log_a")]
    assert Counter(t["case"] for t in reader.choose(items)) == {"plan_a": 2, "research_a": 1, "log_a": 1}


def test_a_safety_case_is_in_the_safety_area():
    assert reader.area(item("plan_a", safety=True)) == "safety"
    assert [reader.area(item(c)) for c in ("rule_x", "set_goal_x", "research_x", "gym_x")] == ["plan", "plan", "research", "logging"]


@pytest.fixture
def built(tmp_path):
    for t in (item("plan_a"), item("research_a", status="failed")):
        transcripts.write(t, directory=tmp_path)
    reader.build("mine", directory=tmp_path)
    return tmp_path


def test_a_set_with_notes_is_not_built_again(built):
    reader.build("mine", directory=built)  # no notes yet: allowed
    where = reader.folder("mine", built)
    reader.save_note(where, {"id": item("plan_a")["id"], "note": "too long", "nothing_wrong": False})
    with pytest.raises(SystemExit):
        reader.build("mine", directory=built)
    assert reader.read_notes(where)[item("plan_a")["id"]]["note"] == "too long"
    assert len(transcripts.load_all(built)) == 2  # the set's own files are not read as transcripts


def test_build_adds_the_text_of_a_check():
    t = reader.with_check_texts(item("template_validation_retry"))
    assert "200 mm" in t["checks"][0]["text"]


def test_a_set_name_stays_in_its_folder(tmp_path):
    for name in ("../x", "a/b", "", ".."):
        with pytest.raises(SystemExit):
            reader.folder(name, tmp_path)


def test_a_note_survives_a_new_server_and_other_sites_are_refused(built):
    where, tid = reader.folder("mine", built), item("plan_a")["id"]

    def ask(server, path, body=None, **headers):
        url = f"http://127.0.0.1:{server.server_address[1]}{path}"
        data = json.dumps(body).encode() if body is not None else None
        with urllib.request.urlopen(urllib.request.Request(url, data, headers), timeout=5) as r:
            return r.read()

    def run(work):
        server = reader.serve(where, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            return work(server)
        finally:
            server.shutdown()
            server.server_close()

    note = {"id": tid, "note": "æøå: asked twice", "nothing_wrong": False}
    run(lambda s: ask(s, "/note", note))
    data = json.loads(run(lambda s: ask(s, "/data")))
    assert data["notes"][tid]["note"] == note["note"] and len(data["items"]) == 2
    assert b"<title>" in run(lambda s: ask(s, "/")) and b"--canvas" in run(lambda s: ask(s, "/tokens.css"))
    for headers in ({"Origin": "https://example.com"}, {"Host": "example.com"}):
        with pytest.raises(urllib.error.HTTPError) as e:
            run(lambda s: ask(s, "/note", {**note, "note": "x"}, **headers))
        assert e.value.code == 403
    with pytest.raises(urllib.error.HTTPError) as e:
        run(lambda s: ask(s, "/note", {**note, "id": "other"}))
    assert e.value.code == 400
    run(lambda s: ask(s, "/note", {**note, "note": " "}))
    assert reader.read_notes(where) == {}
