"""The coach's prompt says each rule once, where it is used (docs/architecture.md,
"The coach's prompt"): global rules in SYSTEM_PROMPT's sections, a tool's rules
in its description."""

import json
import re

import pytest

import chat
import tools
import training_profile as tp
from conftest import FakeClient, make_message


def everything_the_coach_reads(store, auto_save: bool) -> str:
    """The system prompt (both blocks) and every tool definition, as sent."""
    client = FakeClient(make_message("end_turn", [{"type": "text", "text": "Hi."}]))
    chat.run_turn(client, store, [{"role": "user", "content": "Hi"}], "c1", auto_save=auto_save)
    return client.systems[0] + json.dumps(client.calls[0]["tools"])


@pytest.mark.parametrize("auto_save", [False, True])
def test_the_medical_rule_is_said_once(store, auto_save):
    # A profile with an injury adds the profile block to the prompt.
    store.save_profile(tp.validate_changes({"injuries": [{"body_part": "knee", "pain": 3}]}))
    text = everything_the_coach_reads(store, auto_save).lower()
    assert text.count("never diagnose") == 1
    assert text.count("diagnos") == 1  # no second wording of it either
    safety = chat.SYSTEM_PROMPT.split("# Safety")[1].split("\n# ")[0]
    assert "never diagnose" in safety and "physiotherapist" in safety
    # Illness is covered too, not only pain or an injury (the old tired/sick rule
    # said "without blame or medical advice").
    assert "no medical advice" in safety and "sick" in safety


@pytest.mark.parametrize("auto_save", [False, True])
def test_no_tool_is_sent_twice(auto_save):
    offered = tools.tools_for(auto_save)
    names = [t["name"] for t in offered]
    assert len(names) == len(set(names))
    # No schema is sent twice (tools without inputs all share the empty one).
    schemas = [json.dumps(t["input_schema"], sort_keys=True) for t in offered
               if t["input_schema"]["properties"]]
    assert len(schemas) == len(set(schemas))
    # Only one of the two session tools, each with the full session schema.
    session_tools = {"log_session", "draft_session"} & set(names)
    assert session_tools == ({"log_session"} if auto_save else {"draft_session"})


def test_the_prompt_has_sections_and_marked_examples():
    prompt = chat.SYSTEM_PROMPT
    headings = re.findall(r"^# (\w+)$", prompt, flags=re.M)
    assert headings == ["Role", "Tools", "Plans", "Notes", "Research", "Safety", "Examples"]
    examples = prompt.split("# Examples")[1]
    assert 2 <= examples.count("<example>") <= 3
    assert "never copy their dates, numbers or names" in " ".join(examples.split())
    # Rules are said in words, not shouted: no all-caps words.
    assert not re.findall(r"\b[A-Z]{3,}\b", prompt)


def test_the_prompt_and_the_tools_do_not_repeat_each_other():
    """Rules that moved into a tool description are not in the prompt any more."""
    prompt = " ".join(chat.SYSTEM_PROMPT.split())
    for moved in ("studies show", "who was studied", "distance band", "across the board",
                  "Start near their current form", "rough guide", "yellow, green"):
        assert moved not in prompt, moved
    # And the prompt's rules are not in the descriptions.
    descriptions = " ".join(t["description"] for t in tools.tools_for(True) + tools.tools_for(False))
    for global_rule in ("without asking", "whatever their settings", "never diagnose",
                        "ONLY when the user asks"):
        assert global_rule not in descriptions, global_rule
