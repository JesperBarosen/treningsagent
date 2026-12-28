---
name: dream
description: Builds the agents' memory and eval cases from their inbox notes and from my transcripts, on a dream/<date> branch, and keeps the change only if the agents' evals do not get worse. Sunday and Wednesday through Task Scheduler, or by hand.
disable-model-invocation: true
argument-hint: "[--backfill --since YYYY-MM-DD] [--base <branch>] [--no-eval] [--no-pr] [--dry-run-pr]"
---

This skill has two modes. Check which one you are in.

## Mode A: start a run (no `.dream/context.json` in the working folder)

You are in a normal session. Run the orchestrator and report its output. Do not do the consolidation yourself.

`node scripts/agent-team/run-dream.mjs $ARGUMENTS`

It checks the off switch, skips when nothing is new since the last dream, stops at a clean point when the week's usage rose 5 points during the run, makes a worktree on `dream/<date>`, builds the digest, starts a headless `claude -p "/dream" --agent dreamer` in that worktree, applies and evals the result, and commits once. After a clean run where every gate passed (allowlist, privacy, links, evals), the script itself pushes `dream/<date>` to the private repo and opens the PR there. Otherwise the commit stays local and one line, `dream PR: not opened, stopped by the <gate> gate: ...`, says why. Print its summary, that line or the PR link, and the path of the report. Do not push, open a PR or merge yourself, also not when a gate stopped it. Merging the private PR is the user's approval, and only the user then runs `publish-dream.mjs`, which makes it public.

## Mode B: consolidate (`.dream/context.json` exists; you are the `dreamer` agent)

Inputs, all read-only: `.dream/context.json` (date, mode), `.dream/input/digest.md` (a filtered digest of transcripts, newest first), `.dream/input/digest-stats.json`, `.dream/input/inbox/<agent>.md` (notes the agents wrote, at most `notesPerDream` in all, the oldest first; the rest wait in the inbox for the next dream), `.dream/input/cases.md` (the most serious open case notes, and a count of the rest, which stay open), and the repo itself (current memory in `.claude/agent-memory/`).

Output, the only place you write: `.dream/staging/<repo-relative path>` (a file there replaces the repo file), `.dream/cases/<agent>.json` (new eval cases, step 5b) and `.dream/report.md`. `run-dream.mjs` appends the sections "General notes, for your toolkit", "Project notes" and "Eval cases" to your report from what apply-dream accepted, so do not write them yourself. **Write `.claude/` paths without the dot:** stage `.claude/agent-memory/reviewer/MEMORY.md` as `.dream/staging/claude/agent-memory/reviewer/MEMORY.md`. A path with `.claude` in it is protected and your write would be denied. `apply-dream.mjs` maps `claude/` back to `.claude/`. Use the Write tool; Bash cannot write. `apply-dream.mjs` copies the staged files and rejects any path outside its allowlist, any text with a personal path, email, secret or 12 words copied from the digest, and any broken link.

### Three layers

1. **Events** (the inbox and the digest) are evidence. They are not memory.
2. **Knowledge**: `.claude/agent-memory/<agent>/MEMORY.md` is an index; each lesson is a topic file `topics/<id>.md`.
3. **Procedures**: the `learned` block inside `.claude/agents/<agent>.md`. Only knowledge that proved itself becomes a procedure. Skills, hooks, settings and `CLAUDE.md` are never changed by a dream; they are only proposed in the report.

### Steps

1. **Read.** Read the context, the inbox, then the digest from the top (newest first). Read the current `MEMORY.md` of each agent that has an inbox note or a related digest event.
2. **Check each claim against the repo.** Open the `file:line`, the PR (`git show`, `git log`) or the test an inbox note names. Bash takes one git command per call; quote a `-G`/`-S` pattern with alternatives (`-G "a|b"`), never use `git log -L` with a pattern (use `-G` or `-S`, then `git show`), and use `git show <commit>:<path>` to read an old file. A claim you cannot confirm is not written. List it in the report under "Not confirmed". A note that contradicts the current code is stale: say so and do not write it.
3. **Newest evidence wins.** When two notes disagree, keep the one with newer, checked evidence, and change or delete the older topic. A note marked `wrong` in a `used` line: re-check it, then fix, narrow or delete it.
4. **Write knowledge.** For each lesson that is checked and useful for future work, write or update one topic file in the staging folder:

   ```
   ---
   id: <same as the file name, lower-case, hyphens>
   type: mistake | pattern | preference | source
   confidence: low | med | high
   last-used: <today, YYYY-MM-DD>
   evidence: <file:line; #PR; commit; test name>
   scope: general | project
   ---
   # <Short title>

   <What to do or avoid, with the reason. One lesson per file. Paraphrase. No quotes from the digest.>

   See also: [<other title>](<other-id>.md)
   ```

   **Scope.** `general`: the lesson holds in any repo (how to test, review, run a shell or a model), so it can go in the user's toolkit. `project`: it needs this repo. A body that links or names a repo file (`backend/...`, `frontend/...`, `docs/...`, `CLAUDE.md` and the like) is `project`; apply-dream rejects it as `general`. The `evidence` line does not count, and a link to another memory note does not either. To keep a lesson general, state it without the repo path and leave the path in `evidence`. Older topics have no `scope`: add it to every topic you rewrite. apply-dream accepts an untouched old topic without it and counts it in the report.

   Link to related topics of the same agent (`other-id.md`) or of another agent (`../../<agent>/topics/<id>.md`). Every topic links to at least one related topic when the agent has two or more. Then rewrite that agent's `MEMORY.md` as an index: one line per topic, `- [Title](topics/<id>.md) — one-line hook`, grouped under headings, at most 150 lines. Merge duplicates. Write each agent's full `MEMORY.md`, not a patch. An agent with no memory folder yet (such as `qa`) gets one this way: stage `claude/agent-memory/<agent>/MEMORY.md` and its topics.
5. **Write procedures.** A knowledge note becomes a rule in an agent's learned block only with evidence from at least two sessions or PRs, or after the same mistake appeared twice. Copy the agent file to staging with only the text between `<!-- learned:start -->` and `<!-- learned:end -->` changed. One line per rule: `- <imperative rule>. (topic-id, general)` or `(topic-id, project)`, with the same scope rule as topics. A rule you add or change needs the scope; give it to the old rules you keep, too. At most 10 rules per agent; drop the weakest first.
5b. **Write eval cases.** Each note in `.dream/input/cases.md` (a reviewer must-fix or a qa FAIL) proposes a case for the agent in its `Agent` line. Read the whole list once, then check at most `casesPerDream` notes (`.dream/context.json`), from the top, one per distinct fault. For each note that you handled, write one line to `.dream/cases-done.txt`, in exactly one of these two forms: `<note id> checked`, or `<note id> duplicate of <id>` for a note with the same fault as a note you checked now or a case the agent already has. A note that you do not list, or list with other words, stays open for the next dream. Check the fault against the code (the `file:line`, the commit). If it holds, add the case to `.dream/cases/<agent>.json`, a JSON list (use Write; the file may be new):

   ```json
   [{ "id": "<lower-case-hyphens>", "suite": "learned", "dim": "<the note's dim>", "source": "<file:line or #PR>", "from": "<inbox note id>",
      "prompt": "<a self-contained task or diff in the style of evals/agent-team/cases/<agent>.json; say 'Do not run git' or 'Do not run anything'>",
      "must": ["<regex a good answer matches>"], "must_not": ["<regex a bad answer matches>"],
      "known_good": "<a short answer that passes must and must_not>" }]
   ```

   The regexes are JavaScript and always ignore case, so write no `(?i)`.

   The case must fail on the agent's old memory and pass once the lesson is learned: ask for the specific fix, not a word any answer uses. A habit a strong model already has (Tab order, a failing request, a roving tabindex) makes a case that passes without memory; aim `must` at the part of the lesson only this repo teaches. Write a topic with the lesson too, so the new memory can pass it. Write the case before you look at any answer, and never change it after: run-dream keeps a new case only when it failed on the old memory and passed on the new one, and drops the rest with the reason in the report. Read the agent's case file first and skip a case it already has (same fault or same prompt). apply-dream checks the fields, checks that `known_good` passes, runs the privacy check, drops duplicates and keeps at most 12 cases per agent (the oldest learned case goes first). List each case you added or skipped under `## Knowledge`, with the reason. You may also update the four notes in `docs/` (`claude-code-playbook.md`, `workflow.md`, `toolkit-plan.md`, `skills-guide.md`) when the evidence shows a line there is wrong or missing.
5c. **Write eval lessons.** Each inbox note of type `eval-lesson` is about writing, running or grading the coach evals (`backend/evals/`). Check it as in step 2. If it holds and `docs/evals/eval-guide.md` does not say it yet, stage the full guide with one more line under the heading that fits: `- <what to do, why>. Source: <okt file, PR or commit>, <branch>. (session <n>)`. Merge it with a line that says nearly the same. The guide may hold at most 200 lines. Do not write a topic for it as well.

   A note of type `problem` says that something in the harness stood in an agent's way. Check it, and put it with the exact fix under "Proposed changes to CLAUDE.md, hooks and settings" or "Proposed changes to /dream". It never becomes a topic or a rule.

   Leave notes of type `promotion` alone: do not stage or edit a file in `backend/evals/`. `apply-dream.mjs` checks the results files, changes the case and adds the section "Eval promotions" to your report.
6. **Do not change** any project skill (`.claude/skills/`, including this one), `CLAUDE.md`, hooks, `settings.json` or `frontend/DESIGN.md`. Propose such changes in the report instead (step 7). One agent's evals cannot gate them, and `apply-dream.mjs` rejects them.
7. **Write `.dream/report.md`** with these headings, in this order. It becomes the commit message and the body of a PR in the private repo. Keep it under 120 lines, and leave out what changes no decision:
   - `# Dream <date>`: one paragraph, what changed and why.
   - `## Evidence used`: counts of inbox notes and digest sessions read, and anything the digest budget left out.
   - `## Knowledge`: per agent, topics added, changed or removed, each with its evidence and how you checked it.
   - `## Procedures`: rules added or removed, with the two pieces of evidence.
   - `## Not confirmed`: claims you could not check, and why. These are dropped.
   - `## Proposed changes to CLAUDE.md, hooks and settings`: a proposal only, with the evidence. Write "None" if there is none.
   - `## Proposed changes to /dream`: what in this run failed, was slow or weak (a step that cost much for little, a format that agents misused, a check that rejected good work, something you had to guess), and the exact edit to this skill that would fix it. A proposal only. Write "None" if the run went well.
   - `## Next`: what the next dream should look at.
8. **Stay in budget.** The run stops at `maxTurns` turns, `budgetUsd` dollars or `maxMinutes` minutes (`.dream/context.json`), whichever comes first. A clock line shows the elapsed time now and then: it is information, not a reason to hurry. Stage each finished part as you go, newest evidence first, and write the report before the limit. Write to `.dream/unread.txt` (use Write; the file may be new), one id per line and nothing after it: every digest session you did not read, every inbox note you did not read, and every inbox note you read but had no time to check. They stay open for the next dream. A note that you checked and could not confirm does not go there: it is done, and it goes under "Not confirmed". Skip the file if you read and checked all of them.

### Never

- Never write text copied from the digest or a transcript. Paraphrase.
- Never put a user name, email, absolute path, key or token in a staged file.
- Never invent evidence. If the digest has no proof, the note stays in the report as "Not confirmed".
