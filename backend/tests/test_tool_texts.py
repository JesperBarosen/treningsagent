"""What the tool descriptions say must match the code (the audits of December 2026)."""

import json

import tools


def offered(auto_save: bool) -> dict[str, str]:
    """Every text of each tool the coach gets in this mode, as one string."""
    return {t["name"]: json.dumps(t, ensure_ascii=False) for t in tools.tools_for(auto_save)}


def test_no_text_names_the_logging_tool_of_the_other_mode():
    for auto_save, other in ((False, "log_session"), (True, "draft_session")):
        named = [name for name, text in offered(auto_save).items() if other in text]
        assert not named, f"{other} is not offered with auto_save={auto_save}, but {named} name it"


def test_the_rationale_limit_is_said_where_the_coach_writes_it():
    """The check itself is in test_plans.py."""
    field = tools.PROPOSE_PROGRAM["input_schema"]["properties"]["rationale"]
    assert field["description"] == "1-2 sentences, at most 300 characters"


def test_the_rule_numbers_are_called_defaults():
    """rules_for(store) can hold a number from a source the user approved."""
    for tool in (tools.PROPOSE_PROGRAM, tools.PROPOSE_PLAN_CHANGE):
        text = tool["description"]
        assert "The rule numbers here are the defaults" in text and "`rules_applied` or the refusal" in text


def test_missing_sessions_per_week_come_from_the_profile_in_both_places():
    field = tools.PROPOSE_PROGRAM["input_schema"]["properties"]["sessions_per_week"]["description"]
    assert "left out, the profile's" in tools.PROPOSE_PROGRAM["description"]
    assert "left out, the profile's" in field and "ask" not in field


def test_no_text_says_that_a_gyms_colours_are_fixed():
    """update_gym changes My gym's colours too, and grade 1 is the first of the user's own scale."""
    colours = ", ".join(tools.GRADES)
    for text in offered(True).values():
        assert text.count(colours) == text.count("My gym starts with " + colours)
        assert "1 = yellow" not in text
