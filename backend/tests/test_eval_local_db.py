"""E15: the evals refuse a database that is not on this machine, before any connection."""

import pytest

import db
from evals import local_db, results, run
from evals.retrieval import runner as retrieval

SECRET = "hunter2-very-secret"
REMOTE = f"postgresql://postgres.abc:{SECRET}@aws-0-eu.pooler.example.com:6543/postgres"
LOCAL = "postgresql://postgres:postgres@127.0.0.1:55422/postgres"


@pytest.fixture(autouse=True)
def no_libpq_env(monkeypatch):
    for name in ("PGHOST", "PGHOSTADDR", "PGSERVICE"):
        monkeypatch.delenv(name, raising=False)


@pytest.mark.parametrize("url", [LOCAL, "postgresql://u:p@localhost/db", "postgresql://u:p@[::1]:5432/db",
                                 "host=localhost dbname=x"])
def test_a_local_host_is_accepted(url):
    assert local_db.is_local(url)
    local_db.require_local(url=url)


@pytest.mark.parametrize("url", [
    REMOTE,
    "postgresql://u:p@localhost.example.com/db",
    "postgresql://localhost:p@example.com/db",
    "postgresql://u:p@localhost,example.com/db",          # libpq tries each host
    "postgresql://u:p@localhost/db?hostaddr=203.0.113.9",  # connects there, whatever host says
    "postgresql://u:p@localhost/db?host=example.com",
    "postgresql:///db",
    "service=prod",
    "not a url",
])
def test_every_other_host_is_refused(url):
    with pytest.raises(local_db.NotLocal):
        local_db.require_local(url=url)


def test_a_libpq_variable_cannot_send_a_local_url_elsewhere(monkeypatch):
    monkeypatch.setenv("PGHOSTADDR", "203.0.113.9")
    assert not local_db.is_local(LOCAL)


def test_the_flag_allows_a_remote_host_but_not_a_missing_url(monkeypatch):
    local_db.require_local(allow_remote=True, url=REMOTE)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    with pytest.raises(local_db.NotLocal, match="not set"):
        local_db.require_local(allow_remote=True)


COMMANDS = {"run": (run, ["outdoor_v_grade", "--label", "t"]), "retrieval": (retrieval, ["t"])}


@pytest.mark.parametrize("name", COMMANDS)
@pytest.mark.parametrize("url", [REMOTE, None])
def test_the_command_stops_before_it_connects_and_never_prints_the_url(name, url, monkeypatch, capsys, tmp_path):
    module, argv = COMMANDS[name]
    monkeypatch.setattr(module.env, "load", lambda: None)
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    monkeypatch.setattr(db, "connect", lambda *a: pytest.fail("connected"))
    if url:
        monkeypatch.setenv("DATABASE_URL", url)
    else:
        monkeypatch.delenv("DATABASE_URL", raising=False)
    assert module.main(argv) == 2
    out = "".join(capsys.readouterr())
    assert "refusing to run" in out and SECRET not in out and "example.com" not in out


@pytest.mark.parametrize("name", COMMANDS)
def test_the_flag_and_a_local_url_get_as_far_as_the_connection(name, monkeypatch, tmp_path):
    class Connected(Exception):
        pass

    def connect(*a):
        raise Connected

    module, argv = COMMANDS[name]
    monkeypatch.setattr(module.env, "load", lambda: None)
    monkeypatch.setattr(results, "RESULTS_DIR", tmp_path)
    monkeypatch.setattr(db, "connect", connect)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setenv("DATABASE_URL", REMOTE)
    with pytest.raises(Connected):
        module.main([*argv, "--allow-remote"])
    monkeypatch.setenv("DATABASE_URL", LOCAL)
    with pytest.raises(Connected):
        module.main(argv)
