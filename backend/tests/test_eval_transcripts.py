"""E6 and part of E5: what a transcript holds, and that git ignores the folder."""

import json
import subprocess
from datetime import date
from pathlib import Path

from evals import run, transcripts

ROOT = Path(__file__).resolve().parents[2]
DAY = date(2026, 12, 21)
USER = "0f0e0d0c-1111-2222-3333-444455556666"


def record(passed: bool, env_value: str = "") -> dict:
    messages = [
        {"role": "user", "content": "How much did I run?"},
        {"role": "assistant", "content": [
            {"type": "thinking", "thinking": "Look it up.", "signature": "c2lnbmF0dXJl" * 20},
            {"type": "tool_use", "id": "1", "name": "get_history", "input": {"days": 7}}]},
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "1",
                                      "content": f'{{"user_id": "{USER}", "x": "{env_value}"}}'}]},
        {"role": "assistant", "content": [{"type": "text", "text": "8 km."}]}]
    return {"passed": passed, "transcript": {
        "status": "passed" if passed else "failed", "question": "How much did I run?", "history": [],
        "messages": messages, "tool_calls": transcripts.tool_calls(messages, run.result_text),
        "tool_results": run.tool_results_text(messages), "answer": f"8 km {env_value}",
        "checks": [{"id": "must-1", "reason": "r"}], "user_id": USER}}


def test_git_ignores_the_transcript_folder():
    path = "backend/evals/transcripts/2026-12-21-x-y-r1.json"
    assert subprocess.run(["git", "check-ignore", "-q", path], cwd=ROOT).returncode == 0
    assert transcripts.TRANSCRIPTS_DIR == ROOT / "backend" / "evals" / "transcripts"


def test_a_transcript_holds_no_user_id_and_no_environment_value(monkeypatch, tmp_path):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path)
    secrets = {"ANTHROPIC_API_KEY": "sk-ant-abcdef123456", "VOYAGE_API_KEY": 'pa-"quoted\\key"',
               "DATABASE_URL": "postgresql://u:pw@db.example.com/postgres", "SUPABASE_URL": "https://ref.supabase.co"}
    for name, value in secrets.items():
        monkeypatch.setenv(name, value)
    r = record(False, " ".join(secrets.values()))
    tid = run.save_transcript(r, {"id": "c"}, "lab el", 2, save_all=False, day=DAY)
    text = transcripts.path_for(tid).read_text(encoding="utf-8")
    data = json.loads(text)
    assert USER not in text and "user_id\": \"0f" not in text and "c2lnbmF0" not in text
    for value in secrets.values():
        assert value not in text and value not in data["answer"]
    assert data["answer"].count("<env>") == 4
    assert data["date"] == "2026-12-21" and tid == "2026-12-21-lab-el-c-r2"  # the run's day, not today's
    assert data["case"] == "c" and data["run"] == 2 and data["triage"] is None
    assert data["question"] and data["checks"] and len(data["messages"]) == 4
    assert data["tool_calls"][0]["name"] == "get_history" and data["tool_calls"][0]["input"] == {"days": 7}
    assert "transcript" not in r and r["transcript_id"] == tid  # the results file only names it


def test_only_a_run_that_did_not_pass_is_saved_unless_asked(monkeypatch, tmp_path):
    monkeypatch.setattr(transcripts, "TRANSCRIPTS_DIR", tmp_path)
    r = record(True)
    assert run.save_transcript(r, {"id": "c"}, "l", 1, save_all=False, day=DAY) is None
    assert "transcript" not in r and not list(tmp_path.glob("*.json"))
    assert run.save_transcript(record(True), {"id": "c"}, "l", 1, save_all=True, day=DAY)
    assert len(transcripts.load_all(label="l")) == 1 and transcripts.load_all(label="other") == []
