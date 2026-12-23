"""What the tool descriptions say must match the code (the audits of December 2026)."""

import json

import tools


def offered(auto_save: bool) -> dict[str, str]:
    """Every text of each tool the coach gets in this mode, as one string."""
    return {t["name"]: json.dumps(t, ensure_ascii=False) for t in tools.tools_for(auto_save)}


def test_the_rule_numbers_are_called_defaults():
    """rules_for(store) can hold a number from a source the user approved."""
    text = tools.PROPOSE_PROGRAM["description"]
    assert "The rule numbers here are the defaults" in text and "`rules_applied` or the refusal" in text
