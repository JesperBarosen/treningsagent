"""The scripts you start by hand: help and unknown flags never reach a database, the local
database is the default, and production needs --prod."""

import json

import psycopg
import pytest

import agent
import db
import db_target
import env
import research_context
import research_intake
import research_load
import seed
import unseed

SECRET = "hunter2-very-secret"
REMOTE = f"postgresql://postgres.abc:{SECRET}@aws-0-eu.pooler.example.com:6543/postgres"
LOCAL = "postgresql://postgres:postgres@127.0.0.1:55999/postgres"

DATABASE = {"research_load": research_load, "research_intake": research_intake, "seed": seed, "unseed": unseed,
            "agent": agent}
SCRIPTS = {**DATABASE, "research_context": research_context}


class Connected(Exception):
    pass


@pytest.fixture
def urls(monkeypatch, tmp_path):
    """The .env is production, as on the user's PC. Every connection is recorded and stops the script."""
    seen = []

    def connect(url=None):
        seen.append(url)
        raise Connected

    for name in ("PGHOST", "PGHOSTADDR", "PGSERVICE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("DATABASE_URL", REMOTE)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setattr(env, "load", lambda: None)
    monkeypatch.setattr(db, "connect", connect)
    ids = tmp_path / "ids.json"
    monkeypatch.setattr(seed, "SEED_IDS_FILE", ids)
    monkeypatch.setattr(unseed, "SEED_IDS_FILE", ids)
    return seen


def seed_file(prod) -> None:
    data = {"user_id": db.TEST_USER_ID, "session_ids": [1]}
    unseed.SEED_IDS_FILE.write_text(json.dumps(data if prod is None else {**data, "prod": prod}))


@pytest.mark.parametrize("name", SCRIPTS)
@pytest.mark.parametrize("flag, code", [("--help", 0), ("--no-such-flag", 2)])
def test_help_and_an_unknown_flag_stop_before_anything_else(name, flag, code, urls, monkeypatch, capsys):
    monkeypatch.setattr(env, "load", lambda: pytest.fail("read .env"))
    with pytest.raises(SystemExit) as stop:
        SCRIPTS[name].main([flag])
    out = "".join(capsys.readouterr())
    assert stop.value.code == code and urls == [] and "usage:" in out


@pytest.mark.parametrize("name", DATABASE)
def test_the_local_database_is_the_default_and_prod_needs_the_flag(name, urls, monkeypatch, capsys):
    if name == "unseed":
        seed_file(False)
    with pytest.raises(Connected):
        DATABASE[name].main([])
    monkeypatch.setenv("DATABASE_URL", LOCAL)
    with pytest.raises(Connected):
        DATABASE[name].main([])
    assert urls == [db_target.LOCAL_URL, LOCAL] and "Database: local" in capsys.readouterr().out
    monkeypatch.setenv("DATABASE_URL", REMOTE)
    if name == "unseed":
        seed_file(True)
    with pytest.raises(Connected):
        DATABASE[name].main(["--prod"])
    out = capsys.readouterr().out
    assert urls[2:] == [REMOTE] and "PRODUCTION" in out and SECRET not in out


@pytest.mark.parametrize("url", [None, LOCAL])
def test_prod_with_no_url_or_a_local_one_is_refused(url, urls, monkeypatch):
    if url:
        monkeypatch.setenv("DATABASE_URL", url)
    else:
        monkeypatch.delenv("DATABASE_URL")
    with pytest.raises(SystemExit, match="--prod"):
        research_load.main(["--prod"])
    assert urls == []


@pytest.mark.parametrize("prod", [True, False])
def test_a_failed_connection_gives_no_host_and_no_password(prod, urls, monkeypatch):
    def connect(url=None):
        raise psycopg.OperationalError(f"connection to {url} failed")

    monkeypatch.setattr(db, "connect", connect)
    with pytest.raises(SystemExit) as stop:
        db_target.connect(prod)
    text = str(stop.value)
    assert SECRET not in text and "example.com" not in text and ("supabase db start" in text) is not prod


@pytest.mark.parametrize("prod, argv", [(True, []), (None, []), (False, ["--prod"])])
def test_unseed_refuses_the_ids_of_the_other_database(prod, argv, urls, capsys):
    seed_file(prod)  # None: a file from before --prod, which was always .env
    assert unseed.main(argv) == 1
    assert urls == [] and unseed.SEED_IDS_FILE.exists() and "--prod" in capsys.readouterr().out
