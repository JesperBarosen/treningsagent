---
name: dream
description: Builds the agents' memory from their inbox notes and from my transcripts, on a dream/<date> branch, and keeps the change only if the agents' evals do not get worse. Weekly through Task Scheduler, or by hand.
disable-model-invocation: true
argument-hint: "[--backfill --since YYYY-MM-DD] [--base <branch>] [--no-eval]"
---

This skill has two modes. Check which one you are in.

## Mode A: start a run (no `.dream/context.json` in the working folder)

You are in a normal session. Run the orchestrator and report its output. Do not do the consolidation yourself.

`node scripts/agent-team/run-dream.mjs $ARGUMENTS`

It checks the off switch, makes a worktree on `dream/<date>`, builds the digest, starts a headless `claude -p "/dream" --agent dreamer` in that worktree, applies and evals the result, and commits once. Print its summary and the path of the report. Do not push. The user reviews the branch and runs `/open-pr`.

## Mode B: consolidate (`.dream/context.json` exists; you are the `dreamer` agent)

Inputs, all read-only: `.dream/context.json` (date, mode), `.dream/input/digest.md` (a filtered digest of transcripts, newest first), `.dream/input/digest-stats.json`, `.dream/input/inbox/<agent>.md` (notes the agents wrote), and the repo itself (current memory in `.claude/agent-memory/`).

Output, the only place you write: `.dream/staging/<repo-relative path>` (a file there replaces the repo file) and `.dream/report.md`. **Write `.claude/` paths without the dot:** stage `.claude/agent-memory/reviewer/MEMORY.md` as `.dream/staging/claude/agent-memory/reviewer/MEMORY.md`. A path with `.claude` in it is protected and your write would be denied. `apply-dream.mjs` maps `claude/` back to `.claude/`. Use the Write tool; Bash cannot write. `apply-dream.mjs` copies the staged files and rejects any path outside its allowlist, any text with a personal path, email, secret or 12 words copied from the digest, and any broken link.

### Three layers

1. **Events** (the inbox and the digest) are evidence. They are not memory.
2. **Knowledge**: `.claude/agent-memory/<agent>/MEMORY.md` is an index; each lesson is a topic file `topics/<id>.md`.
3. **Procedures**: the `learned` block inside `.claude/agents/<agent>.md`. Only knowledge that proved itself becomes a procedure. Skills, hooks, settings and `CLAUDE.md` are never changed by a dream; they are only proposed in the report.

### Steps

1. **Read.** Read the context, the inbox, then the digest from the top (newest first). Read the current `MEMORY.md` of each agent that has an inbox note or a related digest event.
2. **Check each claim against the repo.** Open the `file:line`, the PR (`git show`, `git log`) or the test an inbox note names. A claim you cannot confirm is not written. List it in the report under "Not confirmed". A note that contradicts the current code is stale: say so and do not write it.
3. **Newest evidence wins.** When two notes disagree, keep the one with newer, checked evidence, and change or delete the older topic. A note marked `wrong` in a `used` line: re-check it, then fix, narrow or delete it.
4. **Write knowledge.** For each lesson that is checked and useful for future work, write or update one topic file in the staging folder:

   ```
   ---
   id: <same as the file name, lower-case, hyphens>
   type: mistake | pattern | preference | source
   confidence: low | med | high
   last-used: <today, YYYY-MM-DD>
   evidence: <file:line; #PR; commit; test name>
   ---
   # <Short title>

   <What to do or avoid, with the reason, in under 120 words. Paraphrase. No quotes from the digest.>

   See also: [<other title>](<other-id>.md)
   ```

   Link to related topics of the same agent (`other-id.md`) or of another agent (`../../<agent>/topics/<id>.md`). Every topic links to at least one related topic when the agent has two or more. Then rewrite that agent's `MEMORY.md` as an index: one line per topic, `- [Title](topics/<id>.md) — one-line hook`, grouped under headings, at most 150 lines. Merge duplicates. Write each agent's full `MEMORY.md`, not a patch.
5. **Write procedures.** A knowledge note becomes a rule in an agent's learned block only with evidence from at least two sessions or PRs, or after the same mistake appeared twice. Copy the agent file to staging with only the text between `<!-- learned:start -->` and `<!-- learned:end -->` changed. One line per rule: `- <imperative rule>. (topic-id)`. At most 10 rules per agent; drop the weakest first. You may also update the four notes in `docs/` (`claude-code-playbook.md`, `workflow.md`, `toolkit-plan.md`, `skills-guide.md`) when the evidence shows a line there is wrong or missing.
6. **Do not change** any project skill (`.claude/skills/`, including this one), `CLAUDE.md`, hooks, `settings.json` or `frontend/DESIGN.md`. Propose such changes in the report instead (step 7). One agent's evals cannot gate them, and `apply-dream.mjs` rejects them.
7. **Write `.dream/report.md`** with these headings, in this order. It becomes the commit message, so keep it under 120 lines:
   - `# Dream <date>`: one paragraph, what changed and why.
   - `## Evidence used`: counts of inbox notes and digest sessions read, and anything the digest budget left out.
   - `## Knowledge`: per agent, topics added, changed or removed, each with its evidence and how you checked it.
   - `## Procedures`: rules added or removed, with the two pieces of evidence.
   - `## Not confirmed`: claims you could not check, and why. These are dropped.
   - `## Proposed changes to CLAUDE.md, hooks and settings`: a proposal only, with the evidence. Write "None" if there is none.
   - `## Proposed changes to /dream`: what in this run failed, was slow or weak (a step that cost much for little, a format that agents misused, a check that rejected good work, something you had to guess), and the exact edit to this skill that would fix it. A proposal only. Write "None" if the run went well.
   - `## Next`: what the next dream should look at.
8. **Stay in budget.** Do not read files you do not need. If you run low, finish the report and stage what you have, newest evidence first. Write the id of every digest session you did not read, one per line, to `.dream/unread.txt` (use Edit; the file may be new). Those sessions stay open for the next dream. Skip the file if you read all of them.

### Never

- Never write text copied from the digest or a transcript. Paraphrase.
- Never put a user name, email, absolute path, key or token in a staged file.
- Never invent evidence. If the digest has no proof, the note stays in the report as "Not confirmed".
