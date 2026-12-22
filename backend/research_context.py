"""Draft the `context` of every claim that has none (session 3, docs/research-library.md 5.1).

    cd backend && python -m research_context --dry-run   # print the drafts, write nothing
    cd backend && python -m research_context             # write them into the YAML files

A context says who was studied, what was measured or compared, and in which
sport, in one or two sentences (see research_library.CONTEXT_MAX). Claude drafts
it from the paper's own YAML (metadata, summary, population, limits), so it
can only say what the file already says; a reviewer checks each draft against
that file before the PR merges. The paper goes in a cached system block, one
call per claim. A draft is inserted as one line before the claim's `where:`
line; every other line of the file stays as it was (comments and order too).
"""

import argparse
import json
import re
import sys
from pathlib import Path

import anthropic

import chat
import env
import research_library as rl

MODEL = chat.MODEL

INSTRUCTIONS = """You write the `context` line for one claim from a research paper in a training app's library.

The context tells a reader who the claim is about and how far it reaches: who was studied (population, how many, trained or recreational), what was measured or compared, and in which sport. One or two sentences, at most 300 characters, plain English, start with "From" and name the study type (for example "From a meta-analysis of 27 taper studies in trained athletes (swimming, running, cycling), mostly not recreational runners; about how long to taper before a race.").

Rules:
- Use only what the paper's YAML below says (population, sample size, summary, limits, evidence reason, study type). Add no number, finding, sport or detail that is not there.
- Say what the claim is about (its topic), not its result: do not repeat the claim.
- If the paper's limits say the people studied differ from a recreational runner, say so briefly.
- Answer with the context sentence or sentences only: no quotes, no label."""


def paper_block(paper: dict) -> str:
    """The paper's own fields, as the model reads them (no claims: they come one at a time)."""
    keep = ("key", "title", "year", "study_type", "sample_size", "population", "evidence",
            "evidence_reason", "sports", "categories", "summary", "limits")
    return "\n".join(f"{k}: {json.dumps(paper[k], ensure_ascii=False)}" for k in keep if k in paper)


def draft(client, paper: dict, claim: dict) -> str:
    """One context for one claim. The paper is a cached system block."""
    response = client.messages.create(
        model=MODEL, max_tokens=300,
        system=[{"type": "text", "text": f"{INSTRUCTIONS}\n\nPaper:\n{paper_block(paper)}",
                 "cache_control": {"type": "ephemeral"}}],
        messages=[{"role": "user", "content":
                   f"Claim {claim['id']} (from: {claim['where']}): {claim['text'].strip()}"}])
    text = " ".join("".join(b.text for b in response.content if b.type == "text").split()).strip().strip('"')
    # A cut-off or over-long draft must stop the run, never land in the YAML.
    if getattr(response, "stop_reason", "end_turn") != "end_turn":
        raise RuntimeError(f"{paper['key']}:{claim['id']}: draft stopped early ({response.stop_reason})")
    if not text or len(text) > rl.CONTEXT_MAX:
        raise RuntimeError(f"{paper['key']}:{claim['id']}: draft is empty or over {rl.CONTEXT_MAX} characters")
    return text


def insert_contexts(source: str, contexts: dict[str, str]) -> str:
    """The file's text with `    context: "..."` before each claim's `where:` line.
    Only claims named in `contexts` change; nothing else is touched."""
    out, current = [], None
    for line in source.splitlines(keepends=True):
        m = re.match(r"  - id: (\S+)", line)
        if m:
            current = m.group(1)
        if current in contexts and re.match(r"    where:", line):
            out.append(f"    context: {json.dumps(contexts[current], ensure_ascii=False)}\n")
            del contexts[current]
        out.append(line)
    return "".join(out)


def fill(client, papers_dir: Path = rl.PAPERS_DIR, dry_run: bool = False) -> dict[str, str]:
    """Draft and (unless dry_run) write every missing context. Returns {claim id: context}."""
    drafted: dict[str, str] = {}
    for path in sorted(papers_dir.glob("*.yaml")):
        paper = rl.read_paper(path)
        todo = {c["id"]: draft(client, paper, c) for c in paper.get("claims", []) if not c.get("context")}
        for cid, text in todo.items():
            drafted[f"{paper['key']}:{cid}"] = text
        if todo and not dry_run:
            source = path.read_bytes().decode("utf-8")
            path.write_bytes(insert_contexts(source, dict(todo)).encode("utf-8"))
            written = {c["id"]: c.get("context") for c in rl.read_paper(path)["claims"]}
            lost = [cid for cid, text in todo.items() if written.get(cid) != text]
            if lost:
                raise RuntimeError(f"{path.name}: no context written for {lost} (check the claim layout)")
    return drafted


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="research_context.py", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true", help="print the drafts and write nothing")
    args = parser.parse_args(argv)
    env.load()
    drafted = fill(anthropic.Anthropic(), dry_run=args.dry_run)
    for claim_id, text in drafted.items():
        print(f"{claim_id} ({len(text)}): {text}")
    print(f"{len(drafted)} context(s) {'drafted' if args.dry_run else 'written'}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
