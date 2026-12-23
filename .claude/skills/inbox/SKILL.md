---
name: inbox
description: How a project agent saves a lesson (a mistake, a pattern, a preference or a good source) for the next dream. Use it at the end of a task, and whenever a memory note helped or was wrong.
---

# Saving a lesson

Your memory (`.claude/agent-memory/<you>/`) is read-only during a session. The `/dream` on Sunday and Wednesday changes it. You write to an inbox instead, with one command:

```
node scripts/agent-team/inbox.mjs add --agent <you> --type <mistake|pattern|preference|source|eval-lesson|problem> --confidence <low|med|high> --evidence "<file:line | #PR | commit | test:name>" --text "<what happened and what to do next time>"
```

- **When:** at the end of a task, after you have seen a real result: a failed check you fixed, a rule you broke, a trick that saved work, a choice the user made, a source worth keeping. Not for routine work. Zero notes is a good result for an easy task. Three is the most.
- **What:** one lesson per note, 15 to 600 characters, in your own words. Say what to do next time, not only what went wrong. Never paste raw conversation text, secrets or personal paths.
- **Evidence is required.** The script refuses a note without a `file:line`, a PR or issue number, a commit hash or `test:<name>`. The dreamer checks every claim against the code, so a claim it cannot check is dropped.
- **Types:** `mistake` (something went wrong and the cause is known), `pattern` (a way that worked), `preference` (the user chose or corrected something), `source` (a paper, page or file worth reading again), `eval-lesson` (how to write, run or grade a coach eval in `backend/evals/`; name the session and branch in the text; the dream adds it to `docs/evals/eval-guide.md`). `problem` (something in the harness stood in your way: a hook that blocked right work, a missing tool or file, two rules that contradict each other; nobody watches a night run, so this is how the user hears of it). The type `promotion` is only for `backend/evals/promote.py`: never write one by hand.
- **Confidence:** `high` when a test or a user correction proves it, `med` when you saw it once, `low` when you suspect it.

## When a check found a real fault: propose an eval case

A reviewer **must fix** or a qa **FAIL** that a builder caused is a mistake the agents should not make again. Propose a case for the agent that wrote the code:

```
node scripts/agent-team/inbox.mjs add --kind case --agent <frontend|backend|...> --dim <correctness|repo-rules|design|security|tests|evidence|scope> --evidence "<file:line | #PR | commit>" --text "<the fault, the input that shows it, and what a good answer says>"
```

The dream checks the fault against the code, writes the case (`suite`, `dim`, `known_good`) into `evals/agent-team/cases/<agent>.json`, drops duplicates and keeps at most 12 per agent.

## From a subfolder

The script path is relative to the repo root. When your shell is in a subfolder (such as `backend/`), call `node ../scripts/agent-team/inbox.mjs ...` or use its absolute path. Do not `cd` first: the read-only hook blocks a second command.

## When a memory note helped or was wrong

If you used a note from your `MEMORY.md` or a topic file, record it. The note id is the topic file name without `.md`.

```
node scripts/agent-team/inbox.mjs used --agent <you> --note <topic-id> --helped
node scripts/agent-team/inbox.mjs used --agent <you> --note <topic-id> --wrong --text "why it no longer holds"
```

`helped` keeps the note alive. `wrong` makes the dreamer re-check it. Notes that nobody uses for 8 weeks, while you are called often, move to the archive.
