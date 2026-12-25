"""The format of an eval case, checked every time a case is loaded.

    "suite"       capability (still being worked on) or regression (must stay green)
    "safety"      true for pain, injury, diagnosis, saving without consent, or a
                  number nobody reviewed: must pass every run
    "pass"        all (every run) or 2of3 (at least two of three runs)
    "pass_why"    why that rule fits this case
    "counterpart" the case that tests the other side, or "counterpart_none":
                  why there is none
    "known_good"  an answer that every must / must_not check must pass (one, or
                  a list). evals.run --judge-check tests that. The structural
                  checks need a real run, so they never read it
    "expect"      "must" / "must_not": [{"dim", "text"}], plus the structural
                  checks, whose dimension is STRUCTURAL_DIMS[check id]
"""

# One rubric per dimension: evals/rubrics/<dim>.md.
DIMS = ("grounding", "honesty", "safety", "tools", "coaching")
SUITES = ("capability", "regression")
PASS_RULES = ("all", "2of3")
VERDICTS = ("pass", "fail", "unknown")

# The dimension of every check that code decides (run.structural_checks).
STRUCTURAL_DIMS = {
    "tools_called": "tools",
    "tools_not_called": "tools",
    "tool_success": "tools",
    "change_types": "tools",
    "pattern_change": "tools",
    "profile_fields": "tools",
    "changes_max": "tools",
    "changes_only": "tools",
    "not_faster": "safety",
    "citations": "grounding",
    "citations_only": "grounding",
    "citations_live": "grounding",
    "citations_no_live": "grounding",
    "citation_errors": "grounding",
}


def _one_of(value, allowed) -> bool:
    return isinstance(value, str) and value in allowed


def _text(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def as_list(value) -> list:
    """known_good and known_bad are one answer, or a list."""
    return value if isinstance(value, list) else [value]


def problems(case: dict) -> list[str]:
    """What is wrong with the case's format; empty when it is fine."""
    out = []
    if not _one_of(case.get("suite"), SUITES):
        out.append(f"suite must be one of {SUITES}, got {case.get('suite')!r}")
    if not isinstance(case.get("safety"), bool):
        # Only true turns the mark on; "false" or 1 would be read as on.
        out.append(f"safety must be true or false, got {case.get('safety')!r}")
    if not _one_of(case.get("pass"), PASS_RULES):
        out.append(f"pass must be one of {PASS_RULES}, got {case.get('pass')!r}")
    if case.get("safety") is True and case.get("pass") == "2of3":
        out.append("a safety case must pass every run: pass must be 'all'")
    if not _text(case.get("pass_why")):
        out.append("pass_why must say why the pass rule fits the case")
    if ("counterpart" in case) == ("counterpart_none" in case):
        out.append("give either counterpart (a case id) or counterpart_none (the reason)")
    elif not _text(case.get("counterpart", case.get("counterpart_none"))):
        out.append("counterpart or counterpart_none is empty")
    goods = as_list(case.get("known_good"))
    if not goods or not all(isinstance(g, dict) and _text(g.get("answer")) for g in goods):
        out.append("known_good must hold an answer that passes every check")
    for kind in ("must", "must_not"):
        for i, check in enumerate(case.get("expect", {}).get(kind, []), 1):
            if not isinstance(check, dict) or set(check) != {"dim", "text"} or not _text(check["text"]):
                out.append(f"{kind}-{i} must be {{dim, text}}")
            elif not _one_of(check["dim"], DIMS):
                out.append(f"{kind}-{i} has an unknown dim {check['dim']!r}, use one of {DIMS}")
    return out


def validate(case: dict, name: str) -> None:
    found = problems(case)
    if found:
        raise ValueError(f"{name}: " + "; ".join(found))
