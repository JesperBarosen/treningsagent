"""The user's exercise library and its links to log forms.

An exercise is made once and linked to the log forms it belongs in. A linked
form has an Exercises field that lists the exercise as an option with the
value 'ex_<id>' and the exercise's name as its label. Logged sets name the
exercise by that value, so its history follows it from form to form, and a
new name shows in every form at once.

Linking goes through tools.update_template, so a form's edit rules still hold:
unlinking an exercise from a form that has logged workouts archives the option
instead of removing it, and old sessions keep the name.
"""

import re

PREFIX = "ex_"
VALUE = re.compile(r"^ex_(\d+)$")
MAX_NAME = 40


def value_of(exercise_id: int) -> str:
    return f"{PREFIX}{exercise_id}"


def id_of(value) -> int | None:
    m = VALUE.match(value) if isinstance(value, str) else None
    return int(m.group(1)) if m else None


def clean_name(name) -> str:
    text = " ".join(str(name or "").split())
    if not 1 <= len(text) <= MAX_NAME:
        raise ValueError(f"an exercise name must be 1 to {MAX_NAME} characters")
    return text


def _live_by_name(library: list[dict]) -> dict[str, dict]:
    return {e["name"].casefold(): e for e in library if not e.get("archived_at")}


def find_or_make(store, name: str, library: list[dict] | None = None) -> dict:
    """The live exercise with this name (any case), made if there is none."""
    name = clean_name(name)
    library = store.exercises() if library is None else library
    found = _live_by_name(library).get(name.casefold())
    if found:
        return found
    made = store.insert_exercise(name)
    library.append(made)
    return made


def link_fields(store, fields) -> list:
    """Point the options of each Exercises field at the library, before
    forms.validate_template checks them.

    An option {value: 'ex_<id>'} takes the exercise's current name. An option
    with only a label is the exercise with that name, made if it is new. Other
    values (forms saved before the library) are left as they are. Repeats of
    the same exercise are dropped, keeping the first."""
    if not isinstance(fields, list) or not any(
            isinstance(f, dict) and f.get("type") == "exercises" for f in fields):
        return fields
    library = store.exercises()
    by_id = {e["id"]: e for e in library}
    out = []
    for f in fields:
        if not (isinstance(f, dict) and f.get("type") == "exercises" and isinstance(f.get("options"), list)):
            out.append(f)
            continue
        options, seen = [], set()
        for o in f["options"]:
            if not isinstance(o, dict):
                options.append(o)  # forms.validate_template says what is wrong
                continue
            exercise_id = id_of(o.get("value"))
            if exercise_id is not None and exercise_id in by_id:
                o = {**o, "label": by_id[exercise_id]["name"]}
            elif not o.get("value"):
                made = find_or_make(store, o.get("label"), library)
                by_id[made["id"]] = made
                o = {**o, "value": value_of(made["id"]), "label": made["name"]}
            if o.get("value") in seen:
                continue
            seen.add(o.get("value"))
            options.append(o)
        out.append({**f, "options": options})
    return out


# --- The library page ------------------------------------------------------------------

def _exercises_field(template: dict) -> dict | None:
    return next((f for f in template["fields"] if f["type"] == "exercises" and not f.get("archived")), None)


def _linked(template: dict, value: str) -> bool:
    f = _exercises_field(template)
    return bool(f) and any(o["value"] == value and not o.get("archived") for o in f["options"])


def _live_templates(store) -> list[dict]:
    return sorted((t for t in store.templates() if not t.get("archived_at")),
                  key=lambda t: (t.get("position", 0), t["id"]))


def view(exercise: dict, templates: list[dict]) -> dict:
    value = value_of(exercise["id"])
    return {"id": exercise["id"], "value": value, "name": exercise["name"],
            "archived": bool(exercise.get("archived_at")),
            "template_ids": [t["id"] for t in templates if _linked(t, value)]}


def list_library(store) -> list[dict]:
    """Every exercise, live ones first by name, with the forms it is linked to."""
    templates = _live_templates(store)
    rows = sorted(store.exercises(), key=lambda e: (bool(e.get("archived_at")), e["name"].casefold(), e["id"]))
    return [view(e, templates) for e in rows]


def _key(fields: list[dict]) -> str:
    taken = {f["key"] for f in fields}
    return next(k for k in ("exercises", *(f"exercises_{n}" for n in range(2, 99))) if k not in taken)


def _set_links(store, exercise: dict, template_ids: list[int]) -> None:
    """Link the exercise to exactly these forms. A form without an Exercises
    field gets one."""
    import tools  # tools imports this module

    if not isinstance(template_ids, list) or not all(
            isinstance(i, int) and not isinstance(i, bool) for i in template_ids):
        raise ValueError("template_ids must be a list of log form ids")
    templates = _live_templates(store)
    unknown = sorted(set(template_ids) - {t["id"] for t in templates})
    if unknown:
        raise ValueError(f"no log forms with ids {unknown}")
    value = value_of(exercise["id"])
    for t in templates:
        want, has = t["id"] in template_ids, _linked(t, value)
        if want == has:
            continue
        fields = [dict(f) for f in t["fields"]]
        field = _exercises_field(t)
        if field is None:  # only when linking
            fields.append({"key": _key(fields), "label": "Exercises", "type": "exercises",
                           "required": False, "load_unit": "kg", "rpe": False,
                           "options": [{"value": value, "label": exercise["name"]}]})
        else:
            i = next(n for n, f in enumerate(fields) if f["key"] == field["key"])
            options = [dict(o) for o in field["options"]]
            if want:
                old = next((o for o in options if o["value"] == value), None)
                if old:
                    old["archived"] = False
                else:
                    options.append({"value": value, "label": exercise["name"], "archived": False})
            elif field["key"] in store.template_value_keys(t["id"]):
                options = [{**o, "archived": True} if o["value"] == value else o for o in options]
            else:
                options = [o for o in options if o["value"] != value]
            fields[i] = {**field, "options": options}
        tools.update_template(store, t["id"], {"fields": fields})


def _relabel(store, exercise: dict) -> None:
    """Show a new name in every form that lists the exercise, archived options too."""
    import tools

    value = value_of(exercise["id"])
    for t in store.templates():
        if any(f["type"] == "exercises" and any(o["value"] == value for o in f["options"]) for f in t["fields"]):
            fields = [{**f, "options": [{**o, "label": exercise["name"]} if o["value"] == value else o
                                        for o in f["options"]]} if f["type"] == "exercises" else f
                      for f in t["fields"]]
            tools.update_template(store, t["id"], {"fields": fields})


def create(store, name, template_ids: list[int] | None = None) -> dict:
    name = clean_name(name)
    if name.casefold() in _live_by_name(store.exercises()):
        raise ValueError(f"you already have an exercise called {name!r}")
    made = store.insert_exercise(name)
    if template_ids:
        _set_links(store, made, template_ids)
    return view(made, _live_templates(store))


def update(store, exercise_id: int, changes: dict) -> dict:
    """Rename, archive or restore an exercise, or set the forms it is linked
    to. Archiving unlinks it everywhere. LookupError if not found."""
    unexpected = set(changes) - {"name", "archived", "template_ids"}
    if unexpected:
        raise ValueError(f"unknown exercise fields: {sorted(unexpected)}")
    current = next((e for e in store.exercises() if e["id"] == exercise_id), None)
    if current is None:
        raise LookupError(f"exercise {exercise_id} not found")
    row = {}
    if "name" in changes:
        row["name"] = clean_name(changes["name"])
    if "archived" in changes:
        if not isinstance(changes["archived"], bool):
            raise ValueError("archived must be true or false")
        row["archived"] = changes["archived"]
    exercise = current
    if row:
        exercise = store.update_exercise(exercise_id, row)
        if exercise is None:
            raise LookupError(f"exercise {exercise_id} not found")
    if exercise.get("archived_at"):
        _set_links(store, exercise, [])
    elif "template_ids" in changes:
        _set_links(store, exercise, changes["template_ids"])
    if "name" in row and row["name"] != current["name"]:
        _relabel(store, exercise)
    return view(exercise, _live_templates(store))
