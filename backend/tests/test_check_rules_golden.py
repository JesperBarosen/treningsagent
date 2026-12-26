"""check_rules says the same as before for the coach's plans: each text and each verdict (U2 of session 10).

tests/fixtures/plan_rules/check_rules.json was written from the module as it was on main before own plans came.
When a rule or a text changes on purpose, write it again: python -m tests.test_check_rules_golden"""

import hashlib
import json
from pathlib import Path

import plans

try:
    from random_plans import coach_case
except ImportError:  # run as a module, to write the fixture
    from tests.random_plans import coach_case

GOLDEN = Path(__file__).parent / "fixtures" / "plan_rules" / "check_rules.json"
SEEDS, IN_FULL = 500, 6


def result(module, seed: int) -> str:
    """All that check_rules says about one random plan, as text. `findings` is the data that own plans added."""
    args, kw = coach_case(seed)
    try:
        out = {k: v for k, v in module.check_rules(*args, **kw).items() if k != "findings"}
    except Exception as e:  # an error stays the same error
        out = {"error": f"{type(e).__name__}: {e}"}
    return json.dumps(out, sort_keys=True, default=str)


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def test_the_texts_and_the_verdicts_are_the_ones_from_before():
    golden = json.loads(GOLDEN.read_text(encoding="utf-8"))
    for seed, text in golden["in_full"].items():  # these show what is different
        assert json.loads(result(plans, int(seed))) == json.loads(text), seed
    assert [_hash(result(plans, seed)) for seed in range(SEEDS)] == golden["hashes"]


def test_the_golden_plans_are_not_all_of_one_kind():
    checks = [json.loads(result(plans, seed)) for seed in range(SEEDS)]
    said = " ".join(v for c in checks for v in c.get("violations", []))
    assert not any("error" in c for c in checks)
    for part in ("L1a", "L1b", "L2,", "L3", "needs a target distance_km", "days without a run", "starts far below", "over two weeks"):
        assert part in said, part
    assert sum(not c["violations"] for c in checks) >= 15


if __name__ == "__main__":
    GOLDEN.write_text(json.dumps({"hashes": [_hash(result(plans, s)) for s in range(SEEDS)],
                                  "in_full": {str(s): result(plans, s) for s in range(IN_FULL)}}, indent=1) + "\n",
                      encoding="utf-8")
