"""The exercise library and its links to log forms (exercises.py)."""

import pytest
from fastapi.testclient import TestClient

import api
import exercises
import tools


def _push_day(store, options=({"label": "Bench press"},), **extra):
    return tools.create_template(store, "Push day", "strength", [
        {"label": "Exercises", "type": "exercises", "options": list(options), **extra}])


def _options(template):
    return [(o["value"], o["label"], o["archived"]) for o in template["fields"][0]["options"]]


def test_a_new_exercise_in_a_form_goes_into_the_library(store):
    t = _push_day(store, [{"label": "Bench press"}, {"label": "bench  PRESS"}, {"label": "Dips"}])
    assert _options(t) == [("ex_1", "Bench press", False), ("ex_2", "Dips", False)]
    assert [e["name"] for e in store.exercises()] == ["Bench press", "Dips"]
    # Another form with the same name links the same exercise, so history follows it.
    other = tools.create_template(store, "Full body", "strength", [
        {"label": "Lifts", "type": "exercises", "options": [{"label": "BENCH PRESS"}]}])
    assert _options(other) == [("ex_1", "Bench press", False)]
    assert len(store.exercises()) == 2


def test_starters_put_their_exercises_in_the_library(store):
    [strength] = tools.add_starters(store, ["Strength"])
    values = [o["value"] for o in strength["fields"][0]["options"]]
    assert values == [f"ex_{n}" for n in range(1, 7)]
    assert "Squat" in [e["name"] for e in store.exercises()]


def test_an_exercises_field_can_start_empty(store):
    t = _push_day(store, [])
    assert t["fields"][0]["options"] == []


def test_forms_from_before_the_library_keep_their_values(store):
    t = _push_day(store, [{"value": "squat", "label": "Squat"}])
    assert _options(t) == [("squat", "Squat", False)]


def test_link_and_unlink_forms(store):
    push = _push_day(store, [])
    climb = tools.create_template(store, "Fingerboard", "climbing", [{"label": "Edge", "type": "number"}])
    made = exercises.create(store, "Pull-up", [push["id"], climb["id"]])
    assert made["template_ids"] == [push["id"], climb["id"]]
    # A form without an Exercises field got one.
    fb = next(t for t in store.templates() if t["id"] == climb["id"])
    assert [f["type"] for f in fb["fields"]] == ["number", "exercises"]
    assert fb["fields"][1]["options"][0]["value"] == made["value"]
    # Unlinking an unused form removes the option.
    made = exercises.update(store, made["id"], {"template_ids": [climb["id"]]})
    assert made["template_ids"] == [climb["id"]]
    assert next(t for t in store.templates() if t["id"] == push["id"])["fields"][0]["options"] == []


def test_unlinking_a_used_form_archives_the_option(store):
    push = _push_day(store)
    tools.log_session(store, sport="strength", date="2026-12-01", duration_min=50, effort=7,
                      template_id=push["id"],
                      values={"exercises": [{"exercise": "ex_1", "sets": [{"reps": 8, "load": 100}]}]})
    out = exercises.update(store, 1, {"template_ids": []})
    assert out["template_ids"] == []
    [t] = store.templates()
    assert _options(t) == [("ex_1", "Bench press", True)]
    # Linking it again brings the same option back.
    assert exercises.update(store, 1, {"template_ids": [push["id"]]})["template_ids"] == [push["id"]]
    assert _options(store.templates()[0]) == [("ex_1", "Bench press", False)]


def test_a_new_name_shows_in_every_form(store):
    _push_day(store)
    tools.create_template(store, "Full body", "strength", [
        {"label": "Lifts", "type": "exercises", "options": [{"label": "Bench press"}]}])
    exercises.update(store, 1, {"name": "Barbell bench press"})
    assert {o["label"] for t in store.templates() for o in t["fields"][0]["options"]} == {"Barbell bench press"}


def test_archiving_unlinks_everywhere_and_frees_the_name(store):
    push = _push_day(store)
    out = exercises.update(store, 1, {"archived": True})
    assert out["archived"] is True and out["template_ids"] == []
    assert _options(store.templates()[0]) == []
    again = exercises.create(store, "Bench press", [push["id"]])
    assert again["id"] == 2 and again["template_ids"] == [push["id"]]


@pytest.mark.parametrize("name, template_ids, message", [
    ("", [], "1 to 40 characters"),
    ("x" * 41, [], "1 to 40 characters"),
    ("Bench press", [], "already have an exercise"),
    ("Dips", [99], "no log forms with ids"),
])
def test_bad_exercises_are_refused(store, name, template_ids, message):
    _push_day(store)
    with pytest.raises(ValueError, match=message):
        exercises.create(store, name, template_ids)


def test_exercise_endpoints(store):
    api.app.dependency_overrides[api.get_store] = lambda: store
    try:
        http = TestClient(api.app)
        push = _push_day(store, [])
        res = http.post("/exercises", json={"name": "Hip thrust", "template_ids": [push["id"]]})
        assert res.status_code == 201 and res.json() == {
            "id": 1, "value": "ex_1", "name": "Hip thrust", "archived": False, "template_ids": [push["id"]]}
        assert http.post("/exercises", json={"name": "hip thrust"}).status_code == 422
        assert http.patch("/exercises/1", json={"name": "Barbell hip thrust"}).json()["name"] == "Barbell hip thrust"
        assert http.patch("/exercises/1", json={}).status_code == 422
        assert http.patch("/exercises/9", json={"name": "x"}).status_code == 404
        assert http.patch("/exercises/1", json={"colour": "red"}).status_code == 422
        assert [e["name"] for e in http.get("/exercises").json()["exercises"]] == ["Barbell hip thrust"]
    finally:
        api.app.dependency_overrides.clear()
