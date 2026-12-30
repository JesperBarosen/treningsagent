"""The plans in tests/fixtures: the text, the answer written by hand, a saved answer of the model (plans_read), and what the page gets for it
(plans_shown), which the tests of the frontend read. After a change to how plans are read:

    python -m tests.plan_readings     writes plans_shown again"""

import json
from datetime import date
from pathlib import Path

import plan_import

HERE = Path(__file__).parent / "fixtures"
FILES = {f.stem: f for folder in ("plans", "plans_page", "plans_unread") for f in sorted((HERE / folder).glob("*.txt"))}


def answer_of(name: str) -> dict:
    return json.loads(FILES[name].with_suffix(".json").read_text(encoding="utf-8"))


def text_of(name: str) -> str:
    after = answer_of(name).get("said_after")
    return FILES[name].read_text(encoding="utf-8") + (f"\n{after}" if after else "")


def read(name: str) -> dict:
    return json.loads((HERE / "plans_read" / f"{name}.json").read_text(encoding="utf-8"))


def shown(name: str) -> dict:
    return plan_import.page(read(name), plan_import.usable(text_of(name)), date.fromisoformat(answer_of(name)["today"]))


if __name__ == "__main__":
    (HERE / "plans_shown").mkdir(exist_ok=True)
    for name in FILES:
        (HERE / "plans_shown" / f"{name}.json").write_text(json.dumps(shown(name), ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
