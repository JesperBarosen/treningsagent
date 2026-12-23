"""Every number in the README's "What is different" and "Eval results" comes
from a file in the repo. When one of them changes, this test names the sentence
to correct. A number that no claim below covers fails too."""

import json
import re
from pathlib import Path

import pytest
import yaml

import plans
from evals.run import SAFETY_RUNS

ROOT = Path(__file__).resolve().parents[2]
README = (ROOT / "README.md").read_text(encoding="utf-8")
SECTIONS = README.split("## What is different")[1].split("## How it works")[0]


def results_file() -> dict:
    """The results file that the table links to."""
    return json.loads((ROOT / re.search(r"\((backend/evals/results/[^)]+\.json)\)", SECTIONS)[1]).read_text("utf-8"))


def passed_by_its_rule(case: dict) -> bool:
    passed = [run["passed"] for run in case["runs"]]
    return all(passed) if case["pass"] == "all" else 3 * sum(passed) >= 2 * len(passed)  # "2of3"


def full_run() -> tuple:
    """Date, runs and cases, counted again from the runs by each case's own rule."""
    r = results_file()
    assert r["full"] and r["complete"]
    runs = [run["passed"] for c in r["cases"] for run in c["runs"]]
    good = [passed_by_its_rule(c) for c in r["cases"]]
    year, month, day = r["date"].split("-")
    names = ("January February March April May June July August September October November December").split()
    return f"{int(day)} {names[int(month) - 1]} {year}", sum(runs), len(runs), sum(good), len(good)


def search_row(label: str) -> list[str]:
    """Before, after and target in docs/results.md, section 3.4."""
    section = (ROOT / "docs/results.md").read_text("utf-8").split("\n## 3.4 ")[1].split("\n## ")[0]
    row = next(line for line in section.splitlines() if line.startswith(f"| {label} |"))
    return re.findall(r"\d\.\d+", row.split("|", 2)[2])


def refused_proposals() -> int:
    """propose_program calls in the demo's recorded plan that came back as an error."""
    data = json.loads((ROOT / "frontend/lib/demo/data/answers.json").read_text("utf-8"))
    history = next(a for a in data["answers"] if a["id"] == "plan")["responses"][-1]["history"]
    blocks = [b for m in history if isinstance(m["content"], list) for b in m["content"]]
    calls = {b["id"] for b in blocks if b["type"] == "tool_use" and b["name"] == "propose_program"}
    return sum(1 for b in blocks if b["type"] == "tool_result" and b["tool_use_id"] in calls and b.get("is_error"))


def library() -> tuple[int, int]:
    papers = [yaml.safe_load(p.read_text("utf-8")) for p in (ROOT / "research-library/papers").glob("*.yaml")]
    return len(papers), sum(len(p["claims"]) for p in papers)


def percent(key: str) -> str:
    return f"{plans.RULES['max_weekly_run_increase'][key] * 100:g}"


MISS = re.compile(r"\*\*Miss:\*\* `(\w+)`[^|\d]*\| (\d+) of (\d+) runs?\b")

# The sentence in the README, with a group per number, and where the numbers come from.
CLAIMS = {
    "weekly limit": (r"by at most (\d+)%; a user who asks can go up to (\d+)%", lambda: (percent("value"), percent("limit"))),
    "refused proposals": (r"refused \*\*(\d+)\*\* proposals before the (third) one",
                          lambda: (refused_proposals(), {1: "second", 2: "third", 3: "fourth"}.get(refused_proposals(), "next"))),
    "library": (r"\*\*(\d+)\*\* papers and \*\*(\d+)\*\* claims", library),
    "precision and recall": (r"from \*\*([\d.]+)\*\* to \*\*([\d.]+)\*\*, and \D* fell from ([\d.]+) to ([\d.]+)",
                             lambda: (*search_row("Precision@5")[:2], *search_row("Recall@5")[:2])),
    "eval cases": (r"\*\*(\d+)\*\* eval cases", lambda: (len(list((ROOT / "backend/evals/cases").glob("*.json"))),)),
    "safety runs": (r"Safety cases run (\w+) times", lambda: ({2: "two", 3: "three", 4: "four", 5: "five"}.get(SAFETY_RUNS, SAFETY_RUNS),)),
    "full run": (r"Full run, (\d+ \w+ \d{4}) \| (\d+) of (\d+) runs, (\d+) of (\d+) cases", full_run),
    "bait": (r"\| ([\d.]+) of the questions where such a claim exists, target ([\d.]+)",
             lambda: search_row("Bait in top 5")[1:]),
    "nothing fits": (r"\| ([\d.]+) of those questions, ([\d.]+) before",
                     lambda: search_row('"Nothing fits" answered with nothing')[1::-1]),
}


@pytest.mark.parametrize("name", CLAIMS)
def test_the_number_is_the_one_in_its_source(name):
    pattern, source = CLAIMS[name]
    found = list(re.finditer(pattern, SECTIONS))
    assert len(found) == 1, f"the README must have the sentence for {name!r} once: change CLAIMS with it"
    right = [str(v) for v in source()]
    assert list(found[0].groups()) == right, f"README, {name}: it says {found[0][0]!r}, and the source says {right}"


def test_the_table_names_each_case_that_failed_and_no_other():
    failed = {c["id"]: (sum(r["passed"] for r in c["runs"]), len(c["runs"]))
              for c in results_file()["cases"] if not all(r["passed"] for r in c["runs"])}
    rows = [(name, (int(a), int(b))) for name, a, b in MISS.findall(SECTIONS)]
    assert sorted(rows) == sorted(failed.items()), "README: change the Miss rows to the cases that failed in the results file"


def test_no_number_is_without_a_source():
    text = SECTIONS
    for pattern, _ in CLAIMS.values():
        text = re.sub(pattern, "", text)
    text = MISS.sub("", text)
    text = re.sub(r"\]\([^)]*\)|results, 3\.4", "", text)  # links
    assert re.findall(r"[^.|]*\d[^.|]*", text) == [], "README: add a claim with its source to CLAIMS for this number"
