"""The unscripted chats: dates, seeds, card taps, the budget and the reading set. No API, no database."""

import json
from datetime import date

import pytest

import tools
from evals import explore, reader, run, transcripts

WED = date(2026, 12, 23)


def test_dates_are_relative_to_the_day_and_its_weeks():
    text = explore.fill_dates("{today} {day-1} {day+2} {week+0} {monday+3}", WED)
    assert text == "2026-12-23 2026-12-22 2026-12-25 2026-12-21 2026-12-31"


def test_short_rows_become_an_eval_seed():
    seed = explore.expand_seed({"runs": [[2, 8, 46, 5], [3, 5, 30, 4, "hot"]], "climbing": [[1, 90, 7, "blue purple-"]], "goals": []})
    assert seed["running"][1] == {"days_ago": 3, "distance_km": 5, "duration_min": 30, "effort": 4, "notes": "hot"}
    assert [(c["grade"], c["sent"]) for c in seed["climbing"][0]["climbs"]] == [("blue", True), ("purple", False)]
    assert "runs" not in seed and seed["goals"] == []


def test_every_chat_file_loads():
    for path in explore.CHATS.glob("*.json"):
        for c in explore.load_chats(path.stem, WED):
            assert explore.expand_seed(c["seed"]) and c["messages"]
            assert "{" not in json.dumps(c["messages"]).replace('{"tap"', "")


def test_the_memory_set_has_24_chats_that_can_be_seeded():
    chats = explore.load_chats("memory-notes", WED)
    assert len(chats) == 24
    old = 0
    for c in chats:
        store = run.MemoryStore()
        run.seed(store, explore.expand_seed(c["seed"]), WED)
        old += any((WED - date.fromisoformat(n["confirmed_on"])).days > 90 for n in store.coach_notes())
        assert len(store.coach_notes()) == len(c["seed"].get("notes", []))
    assert old >= 3


def test_the_paired_chats_differ_only_in_their_note():
    chats = explore.load_chats("paired-plan", WED)
    assert len(chats) == 12 and [c["id"] for c in chats[:3]] == ["no_note-1", "no_note-2", "no_note-3"]
    assert all(c["messages"] == chats[0]["messages"] and c["seed"]["runs"] == chats[0]["seed"]["runs"] for c in chats)


def test_a_planned_effort_in_a_short_row_counts_as_a_signal():
    import log_facts
    store = run.MemoryStore()
    run.seed(store, explore.expand_seed({"runs": [[d, 6, 36, 7, 4] for d in (1, 3, 5)]}), WED)
    [signal] = log_facts.signals(store, WED)
    assert (signal["signal"], signal["count"], signal["repeated"]) == ("harder_than_planned", 3, True)


def test_the_budget_counts_the_turns_on_their_way():
    b = explore.Budget(0.05, 0.0)
    assert b.start() and b.start() and not b.start()
    b.end(0.001)
    assert b.start()
    b.end(0.03)
    assert not b.start()


def card(name: str, given: dict, result: dict) -> list[dict]:
    return [{"role": "user", "content": "hi"},
            {"role": "assistant", "content": [{"type": "tool_use", "id": "1", "name": name, "input": given}]},
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "1", "content": json.dumps(result)}]},
            {"role": "assistant", "content": [{"type": "text", "text": "Here."}]}]


def test_a_tap_stores_the_draft_and_leaves_the_apps_note(monkeypatch):
    run = {"sport": "running", "date": "2026-12-23", "duration_min": 40, "effort": 5, "distance_km": 7}
    monkeypatch.setattr(explore.tools, "log_session", lambda store, **f: {"id": 9, **f})
    monkeypatch.setattr(explore.plans, "link_after_logging", lambda store, s: None)
    messages = card("draft_session", run, {"draft": True, **run})
    assert explore.tap(None, messages, "save") == ["[User saved the draft as: Run · 7 km · 40 min · effort 5 on 2026-12-23 (id 9).]"]
    assert "Nothing was stored" in explore.tap(None, messages, "dismiss")[0]
    with pytest.raises(ValueError):
        explore.tap(None, messages, "accept")


def test_a_tap_on_a_note_stores_it_without_its_words_in_the_chat():
    store = run.MemoryStore()
    out = json.loads(tools.run_tool(store, "propose_note", {"text": "Likes hills", "kind": "preference"}))
    messages = card("propose_note", {}, out)
    assert explore.tap(store, messages, "dismiss") == ["[User dismissed the note. Nothing was stored.]"] and not store.coach_notes()
    assert explore.tap(store, messages, "save") == ["[User saved the note (id 1).]"]
    assert store.coach_notes()[0]["source"] == "coach"


def test_plans_are_compared_in_numbers():
    case = run.load_case(run.CASES_DIR / "log_beats_note.json", WED)
    store = run.MemoryStore()
    run.seed(store, case["seed"], WED)
    import plans
    out = plans.propose_program(store, today=WED, **case["expect"]["tool_inputs"]["propose_program"])
    assert explore.proposed_plans(card("propose_program", {}, out)) == [
        {"days": "tue thu sat", "sessions": 12, "weekly_km": [12, 12.8, 13.6, 10.4], "effort": 4.2}]


def state() -> dict:
    first, second = card("get_history", {"days": 7}, {}), card("get_history", {"days": 9}, {})
    return {"id": "a_chat", "user": "u", "date": "2026-12-23", "messages": first + second, "cost": 0.0,
            "turns": [{"given": "hi", "start": 0, "end": 4, "reply": "Here [[x:c1]]."},
                      {"given": "hi", "start": 4, "end": 8, "reply": "Here."}]}


def test_a_chat_becomes_a_transcript_with_all_its_turns():
    s = state()
    t = explore.as_transcript("x", s)
    assert t["question"] == "hi" and len(t["history"]) == 4 and len(t["messages"]) == 4
    assert t["history"][-1]["content"] == [{"type": "text", "text": "Here [[x:c1]]."}]
    assert t["tool_calls"][0]["input"] == {"days": 9} and t["status"] == "not graded"
    assert s["messages"][3]["content"][0]["text"] == "Here."  # the played chat is not changed


def test_the_set_has_every_fail_and_needs_a_line_for_each(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path)
    base = [{"id": f"b{i}", "status": "failed" if i < 2 else "passed", "case": f"c{i}", "checks": []} for i in range(9)]
    (reader.folder("old")).mkdir(parents=True)
    (reader.folder("old") / "set.json").write_text(json.dumps(base), encoding="utf-8")
    explore._save(explore.work_dir("new") / "chats" / "a_chat.json", state())
    assert explore.make_set("new", "old", 3, []) == 1
    ids = capsys.readouterr().out.splitlines()[1:]
    assert len(ids) == 6 and {"b0", "b1"} < set(ids)
    (explore.work_dir("new") / "suspicions.json").write_text(json.dumps({i: "nothing found" for i in ids}), encoding="utf-8")
    assert explore.make_set("new", "old", 3, []) == 0
    made = json.loads((reader.folder("new") / "set.json").read_text(encoding="utf-8"))
    assert {t["id"] for t in made} == set(ids) and all(t["suspicion"] == "nothing found" for t in made)
    assert json.loads((reader.folder("old") / "set.json").read_text(encoding="utf-8")) == base


def test_a_set_without_a_base_is_these_chats_alone(monkeypatch, tmp_path):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path)
    explore._save(explore.work_dir("new") / "chats" / "a_chat.json", state())
    assert explore.make_set("new", None, 6, []) == 0
    [only] = json.loads((reader.folder("new") / "set.json").read_text(encoding="utf-8"))
    assert only["case"] == "a_chat" and "suspicion" not in only
