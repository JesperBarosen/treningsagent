"""The API starts without the Claude library, which is most of its start time
and only the coach needs. In a process of its own: other tests import it here."""

import subprocess
import sys
from pathlib import Path


def test_only_the_coach_loads_the_claude_library():
    code = ("import sys, os; os.environ.update(ANTHROPIC_API_KEY='test', SUPABASE_URL='http://localhost:54321');"
            "import api; before = 'anthropic' in sys.modules; api.get_client();"
            "print(before, 'anthropic' in sys.modules)")
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         cwd=Path(__file__).parents[1], timeout=120)
    assert out.stdout.split() == ["False", "True"], out.stderr
