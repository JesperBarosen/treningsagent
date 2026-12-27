"""A GET shares one transaction and ends it before the answer goes out; every
other request keeps one per call. With a fake connection, so no database: that
Postgres keeps users apart inside it is in test_db.py."""

from contextlib import contextmanager

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

import api
import auth
import db
import limits
import tools


class FakeConnection:
    def __init__(self, events):
        self.events = events

    @contextmanager
    def transaction(self):
        self.events.append("begin")
        try:
            yield
        finally:
            self.events.append("end")

    def execute(self, *_args):
        return self

    def close(self):
        self.events.append("close")


@pytest.fixture
def events(monkeypatch):
    """What happens to the connection, and when the answer goes out."""
    events = []
    monkeypatch.setattr(db, "connect", lambda: FakeConnection(events))
    monkeypatch.setattr(limits, "check_invite", lambda store, email: None)
    api.app.dependency_overrides[auth.get_user] = lambda: {"id": "alice", "email": None}
    yield events
    api.app.dependency_overrides.clear()


def ask(events, method, path):
    async def app(scope, receive, send):
        async def noted(message):
            if message["type"] == "http.response.start":
                events.append("answer")
            await send(message)
        await api.app(scope, receive, noted)
    return TestClient(app, raise_server_exceptions=False).request(method, path)


def two_calls(store, *_args):
    for _ in range(2):
        with store._as_user():
            pass
    return []


def test_a_get_ends_its_one_transaction_before_the_answer(events, monkeypatch):
    monkeypatch.setattr(tools, "list_goals", two_calls)
    assert ask(events, "GET", "/goals").status_code == 200
    assert events == ["begin", "end", "close", "answer"]


def test_a_get_that_fails_ends_it_too(events, monkeypatch):
    def broken(store):
        two_calls(store)
        raise RuntimeError("no")
    monkeypatch.setattr(tools, "list_goals", broken)
    assert ask(events, "GET", "/goals").status_code == 500
    assert events == ["begin", "end", "close", "answer"]


def test_a_write_keeps_a_transaction_per_call(events, monkeypatch):
    monkeypatch.setattr(db.PostgresStore, "delete_goal", lambda store, goal_id: two_calls(store) == [])
    assert ask(events, "DELETE", "/goals/1").status_code == 204
    assert events[:4] == ["begin", "end", "begin", "end"]


def test_every_get_and_nothing_else_ends_its_store_before_the_answer():
    for route in api.app.routes:
        if not isinstance(route, APIRoute):
            continue
        for dependency in route.dependant.dependencies:
            if dependency.call is api.get_store:
                assert (dependency.scope == "function") == (route.methods == {"GET"}), route.path
