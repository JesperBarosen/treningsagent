"""How many tokens the coach reads before the conversation: the system prompt
and the tool definitions, in draft mode and in auto mode (Anthropic count_tokens).

    cd backend && python -m evals.prompt_size [--ref origin/main] [--save LABEL]

`--ref` measures chat.py and tools.py as they are at a git ref (the other
modules come from the working tree), so main can be measured from a branch.
`--save` writes `evals/results/<date>-prompt-size-<label>.json` (never
overwrites). Costs no tokens: count_tokens is free, but needs ANTHROPIC_API_KEY.

The numbers per mode:
- stable_system: SYSTEM_PROMPT, the cached block.
- turn_context: the per-turn block (logging mode and date; no pause or
  profile), after the cache breakpoint.
- tools: every tool definition offered in that mode.
- cached_prefix: tools + stable_system, what a second call reads from cache.
- total: tools + both system blocks.
Each is a count_tokens difference against a one-word message alone, so the
message is not counted. Differences can be off by a few tokens: the API adds
its own tool-use preamble when tools are present (counted under tools).
"""

import argparse
import importlib
import json
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
MESSAGE = [{"role": "user", "content": "Hi"}]
TODAY = date(2026, 12, 18)  # fixed, so the per-turn block has the same length every run


def load_modules(ref: str | None):
    """chat and tools from the working tree, or from `ref` (git show)."""
    if ref:
        folder = Path(tempfile.mkdtemp(prefix="prompt-size-"))
        for name in ("chat.py", "tools.py"):
            source = subprocess.run(["git", "show", f"{ref}:backend/{name}"], cwd=BACKEND,
                                    capture_output=True, text=True, encoding="utf-8", check=True).stdout
            (folder / name).write_text(source, encoding="utf-8")
        sys.path.insert(0, str(folder))
    if str(BACKEND) not in sys.path:
        sys.path.insert(1 if ref else 0, str(BACKEND))
    tools = importlib.import_module("tools")
    chat = importlib.import_module("chat")
    return chat, tools


class _NoStore:
    """A store with no pause and no profile: only the logging mode and date go in."""


def parts(chat, tools, auto_save: bool) -> dict:
    """The texts and tool list one mode sends."""
    return {"stable": chat.SYSTEM_PROMPT,
            "turn": chat.turn_context(_NoStore(), auto_save, TODAY),
            "tools": tools.tools_for(auto_save)}


def measure(count, p: dict) -> dict:
    """Token counts for one mode. `count(system, tools)` returns input tokens
    for MESSAGE with that system (list of blocks or None) and tools (or None)."""
    base = count(None, None)
    stable = [{"type": "text", "text": p["stable"]}]
    both = [*stable, {"type": "text", "text": p["turn"]}]
    stable_system = count(stable, None) - base
    system = count(both, None) - base
    cached_prefix = count(stable, p["tools"]) - base
    total = count(both, p["tools"]) - base
    return {"stable_system": stable_system, "turn_context": system - stable_system,
            "tools": cached_prefix - stable_system, "cached_prefix": cached_prefix, "total": total,
            "tool_count": len(p["tools"]),
            "chars": {"stable_system": len(p["stable"]), "turn_context": len(p["turn"]),
                      "tools": len(json.dumps(p["tools"]))}}


def api_counter(client, model: str):
    def count(system, offered) -> int:
        kwargs = {"model": model, "messages": MESSAGE}
        if system:
            kwargs["system"] = system
        if offered:
            kwargs["tools"] = offered
        return client.messages.count_tokens(**kwargs).input_tokens
    return count


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m evals.prompt_size", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ref", help="measure chat.py and tools.py at this git ref")
    parser.add_argument("--save", metavar="LABEL", help="write the result to the results folder")
    args = parser.parse_args(argv)

    chat, tools = load_modules(args.ref)
    import anthropic
    import env
    from evals import results
    env.load()
    count = api_counter(anthropic.Anthropic(), chat.MODEL)
    out = {"date": date.today().isoformat(), "ref": args.ref or "working tree", "model": chat.MODEL,
           "draft": measure(count, parts(chat, tools, False)),
           "auto": measure(count, parts(chat, tools, True))}
    print(json.dumps(out, indent=2))
    if args.save:
        path = results.write(out, results.path_for(f"prompt-size-{args.save}"))
        print(f"saved {path.name}")


if __name__ == "__main__":
    main()
