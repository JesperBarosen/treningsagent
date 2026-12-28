"""The backend reads its settings from the .env at the repo root."""

import os
from pathlib import Path

import env

ROOT = Path(__file__).resolve().parent.parent.parent


def test_env_file_is_the_root_one():
    assert env.ENV_FILE == ROOT / ".env"
    assert (ROOT / ".env.example").exists()  # its documented sibling


def test_load_reads_the_root_file(tmp_path, monkeypatch):
    fake = tmp_path / ".env"
    fake.write_text("SUPABASE_URL=https://from-root.example\nCHAT_DAILY_LIMIT=7\n")
    monkeypatch.setattr(env, "ENV_FILE", fake)
    for name in ("SUPABASE_URL", "CHAT_DAILY_LIMIT"):
        monkeypatch.setenv(name, "")  # so monkeypatch restores the real state afterwards
        monkeypatch.delenv(name)
    monkeypatch.chdir(tmp_path.parent)  # the working directory doesn't matter

    env.load()

    assert os.environ["SUPABASE_URL"] == "https://from-root.example"
    assert os.environ["CHAT_DAILY_LIMIT"] == "7"


def test_allowed_origins_default_to_the_dev_server(monkeypatch):
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    assert env.allowed_origins() == ["http://localhost:3000", "capacitor://localhost"]
    monkeypatch.setenv("ALLOWED_ORIGINS", "  ")
    assert env.allowed_origins() == ["http://localhost:3000", "capacitor://localhost"]


def test_allowed_origins_are_comma_separated_and_tidied(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS",
                       " https://treningsagent.vercel.app/ , http://localhost:3000,,")
    assert env.allowed_origins() == ["https://treningsagent.vercel.app",
                                     "http://localhost:3000", "capacitor://localhost"]


def test_the_iphone_app_may_ask_but_needs_a_sign_in_like_everyone():
    from fastapi.testclient import TestClient

    import api

    client = TestClient(api.app)
    ask = {"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"}
    ok = client.options("/sessions", headers={"Origin": "capacitor://localhost", **ask})
    assert ok.status_code == 200
    assert ok.headers["access-control-allow-origin"] == "capacitor://localhost"
    assert "access-control-allow-credentials" not in ok.headers
    for other in ("capacitor://other", "capacitor://localhost.example", "ionic://localhost", "https://localhost"):
        assert client.options("/sessions", headers={"Origin": other, **ask}).status_code == 400
    assert client.get("/sessions", headers={"Origin": "capacitor://localhost"}).status_code == 401
