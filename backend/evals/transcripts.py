"""Transcripts of eval runs: what the coach was asked, did and answered.

    evals/transcripts/<date>-<label>-<case id>-r<run>.json   (gitignored: the repo is public)

A run that did not pass writes one; `evals.run --save-all` writes one for every
run. `evals.triage` labels them and `evals.regrade` grades them again. A file
holds no user id and no value of an environment variable that can be a secret:
write() replaces both.

    {"id", "date", "label", "case", "run", "status", "question", "history",
     "messages" (this turn), "tool_calls" [{name, input, result, error}],
     "tool_results" (as the judge reads them), "answer", "checks",
     "safety", "triage": null | {"label", "why"}}
"""

import json
import os
import re
from datetime import date
from pathlib import Path

TRANSCRIPTS_DIR = Path(__file__).parent / "transcripts"

SECRET_NAME = re.compile(r"KEY|TOKEN|SECRET|PASSWORD|DATABASE|SUPABASE|_URL|_DSN", re.I)


def path_for(transcript_id: str, directory: Path | None = None) -> Path:
    return (directory or TRANSCRIPTS_DIR) / f"{transcript_id}.json"


def transcript_id(label: str, case_id: str, run: int, today: date | None = None) -> str:
    clean = re.sub(r"[^A-Za-z0-9._-]+", "-", label).strip("-") or "run"
    return f"{(today or date.today()).isoformat()}-{clean}-{case_id}-r{run}"


def tool_calls(messages: list[dict], as_text) -> list[dict]:
    """The turn's tool calls with their input and result. `as_text` turns a
    result's content into text (run.result_text)."""
    blocks = [b for m in messages if isinstance(m["content"], list) for b in m["content"]]
    results = {b["tool_use_id"]: b for b in blocks if b.get("type") == "tool_result"}
    out = []
    for b in blocks:
        if b.get("type") == "tool_use":
            r = results.get(b["id"], {})
            out.append({"name": b["name"], "input": b.get("input"),
                        "result": as_text(r.get("content") or ""), "error": bool(r.get("is_error"))})
    return out


def _without_signatures(value):
    """Thinking blocks carry a long signature that says nothing to a reader."""
    if isinstance(value, dict):
        return {k: _without_signatures(v) for k, v in value.items() if k != "signature"}
    if isinstance(value, list):
        return [_without_signatures(v) for v in value]
    return value


def redact(text: str, user_id: str | None = None) -> str:
    """`text` (JSON) without the user id and without any environment value that
    can be a secret: every variable whose name looks like one."""
    if user_id:
        text = text.replace(user_id, "<user>")
    values = {v for name, v in os.environ.items() if SECRET_NAME.search(name) and len(v) >= 8}
    for v in sorted(values, key=len, reverse=True):
        # As JSON writes it, so a value with a quote or a backslash is found too.
        text = text.replace(json.dumps(v, ensure_ascii=False)[1:-1], "<env>")
    return text


def write(data: dict, user_id: str | None = None, directory: Path | None = None) -> Path:
    """Writes the transcript, replacing one from a stopped run with the same id."""
    path = path_for(data["id"], directory)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({**_without_signatures(data), "triage": data.get("triage")},
                      indent=1, ensure_ascii=False, default=str)
    path.write_text(redact(text, user_id) + "\n", encoding="utf-8")
    return path


def load_all(directory: Path | None = None, label: str | None = None) -> list[dict]:
    """Every transcript, oldest first; with `label`, only that run's."""
    folder = directory or TRANSCRIPTS_DIR
    items = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(folder.glob("*.json"))]  # no folder: none
    return [t for t in items if label is None or t["label"] == label]
