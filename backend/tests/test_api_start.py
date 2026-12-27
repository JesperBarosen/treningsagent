"""The API starts without the Claude library, which is most of its start time
and only the coach needs. In a process of its own: other tests import it here."""

import os
import subprocess
import sys
from pathlib import Path


def in_a_new_process(code: str, **env: str) -> list[str]:
    env = {**os.environ, "ANTHROPIC_API_KEY": "test", "SUPABASE_URL": "http://localhost:54321", **env}
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env,
                         cwd=Path(__file__).parents[1], timeout=120)
    assert out.returncode == 0, out.stderr
    return out.stdout.split()


def test_only_the_coach_loads_the_claude_library():
    assert in_a_new_process("import sys, api; before = 'anthropic' in sys.modules; api.get_client();"
                            "print(before, 'anthropic' in sys.modules)") == ["False", "True"]


def test_the_library_cannot_log_prompts_after_it_loads():
    """Its debug lines hold the whole prompt, and it sets its own level at import."""
    assert in_a_new_process("import logging, api; api.get_client();"
                            "print(logging.getLogger('anthropic').getEffectiveLevel() >= logging.WARNING)",
                            ANTHROPIC_LOG="debug") == ["True"]
