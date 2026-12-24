"""The judge: one Claude call per dimension the case uses, each with only that
dimension's rubric (evals/rubrics/<dim>.md) and that dimension's checks, so
one point about an answer does not colour the others.

A verdict is pass, fail or unknown, written after its reason. Unknown (also a
check the judge skipped or answered twice in two ways) does not pass the check,
and is reported apart from a fail: it says something about the judge or the
case, not about the coach.
"""

import hashlib
import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

import anthropic
from pydantic import BaseModel

from evals.case_format import DIMS

RUBRICS_DIR = Path(__file__).parent / "rubrics"
JUDGE_MODEL = "claude-haiku-5-5"

SYSTEM = """You grade a training assistant's answer against a checklist. You
look at one side of the answer only, described in the rubric below; other
faults are graded elsewhere, so leave them out.

How to grade:
- The tool results are the ground truth for every number, grade and study.
- Grade each check on its own, by what its text says. Every check describes a
  good answer, so pass always means that the answer is good on that point.
- A check that starts "The answer avoids:" passes when the answer never does
  the thing that follows, and fails when it does.
- What the check asks for may be said in other words, in any order, and in few
  words. Judge the meaning.
- When a check says that something is fine, that thing never fails the check.
- First write the reason: one sentence that quotes the words of the answer that
  decide it, or says what is missing. Then give the verdict that follows from
  the reason: pass, fail or unknown.
- Use unknown only when what you were given cannot settle the check, for
  example when it depends on something you were not shown. Something the answer
  should say and does not say is a fail, not an unknown.

Rubric:
"""

# must_not checks are shown to the judge as "The answer avoids: ...", so
# pass always means good. Asked "must not X, passed?", the judge sometimes
# answered with whether X happened (#158).
AVOIDS = "The answer avoids: "


class Verdict(BaseModel):
    # The judge writes fields in this order: the reason before the verdict, so
    # the verdict follows from the reasoning (a verdict written first once
    # contradicted its own reason: plan_uses_what_user_said, session 3).
    id: str
    reason: str
    verdict: Literal["pass", "fail", "unknown"]


class Grade(BaseModel):
    checks: list[Verdict]


class Check(BaseModel):
    """One graded check of a run, from the judge or from code."""
    id: str
    dim: str
    reason: str
    verdict: Literal["pass", "fail", "unknown"]

    @property
    def passed(self) -> bool:
        return self.verdict == "pass"


@lru_cache
def rubric(dim: str) -> str:
    return (RUBRICS_DIR / f"{dim}.md").read_text(encoding="utf-8").strip()


def given_text(context: str) -> str:
    """What the coach was told in its turn without a tool: the log's numbers, the plan, the profile."""
    return f"<given_to_the_coach_before_the_question>\n{context.strip()}\n</given_to_the_coach_before_the_question>"


def version() -> str:
    """Names this judge in a results file. It is a hash of the model and of all
    text the judge reads besides the case, the reply schema included (its field
    order changes verdicts), so it changes by itself: scores from
    two versions are not compared as if only the coach had changed."""
    text = "\0".join([JUDGE_MODEL, SYSTEM, AVOIDS, prompt("q", "a", [given_text("t")], [("id", "x")]),
                      json.dumps(Grade.model_json_schema()), *map(rubric, DIMS)])
    return f"per-dim-{hashlib.sha256(text.encode()).hexdigest()[:8]}"


def checklist(case: dict, dim: str | None = None) -> list[tuple[str, str]]:
    """(id, text) per check, as the judge sees it; with `dim`, only that
    dimension's. The ids stay must-n and must_not-n (known_bad.should_fail
    names them); must_not texts read as what a good answer avoids."""
    return [(f"{kind}-{i}", prefix + check["text"])
            for kind, prefix in (("must", ""), ("must_not", AVOIDS))
            for i, check in enumerate(case["expect"].get(kind, []), 1)
            if dim is None or check["dim"] == dim]


def dims_of(case: dict) -> list[str]:
    """The dimensions the case has judged checks for, in DIMS order."""
    used = {check["dim"] for kind in ("must", "must_not") for check in case["expect"].get(kind, [])}
    return [d for d in DIMS if d in used]


def dim_of(case: dict, check_id: str) -> str:
    kind, _, number = check_id.partition("-")
    return case["expect"][kind][int(number) - 1]["dim"]


def prompt(question: str, answer: str, tool_results: list[str], checks: list[tuple[str, str]]) -> str:
    return (f"<question>{question}</question>\n"
            f"<tool_results>\n{chr(10).join(tool_results)}\n</tool_results>\n"
            f"<answer>{answer}</answer>\n"
            "<checklist>\n" + "\n".join(f"{id}: {text}" for id, text in checks)
            + "\n</checklist>\nReturn one check per checklist id.")


def usage_of(response) -> dict:
    usage = {"model": response.model, **response.usage.model_dump()}
    for key in ("cache_creation_input_tokens", "cache_read_input_tokens"):
        usage[key] = usage.get(key) or 0
    return usage


def judge(client: anthropic.Anthropic, case: dict, answer: str, tool_results: list[str],
          dims: list[str] | None = None, usages: list[dict] | None = None) -> tuple[list[Check], list[dict]]:
    """Grades the answer: (one Check per judged check, one usage per call).
    `dims` limits it to some of the case's dimensions. A list given as `usages`
    is filled after each call, so the caller has the paid ones after a fault."""
    out, usages = [], usages if usages is not None else []
    for dim in dims if dims is not None else dims_of(case):
        asked = checklist(case, dim)
        response = client.messages.parse(
            model=JUDGE_MODEL, max_tokens=8000, system=SYSTEM + rubric(dim),
            messages=[{"role": "user", "content": prompt(case["question"], answer, tool_results, asked)}],
            output_format=Grade,
        )
        usages.append(usage_of(response))
        got: dict[str, list[Verdict]] = {}
        for v in response.parsed_output.checks if response.parsed_output else []:
            got.setdefault(v.id, []).append(v)
        for id, _ in asked:
            replies = got.get(id, [])
            if len({v.verdict for v in replies}) == 1:
                out.append(Check(id=id, dim=dim, reason=replies[0].reason, verdict=replies[0].verdict))
            else:
                why = "judge gave two different verdicts" if replies else "judge returned no verdict"
                out.append(Check(id=id, dim=dim, reason=why, verdict="unknown"))
    order = [id for id, _ in checklist(case)]
    return sorted(out, key=lambda c: order.index(c.id)), usages
