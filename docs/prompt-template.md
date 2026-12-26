# Prompt template for Claude Code

A prompt gives a goal and a why. You choose the way.

For whoever writes the prompt: leave the four questions of "Go deeper first" open. Claude answers them.

## Goal
What should be true when this is done.

## Why
The reason, so you can make good trade-offs on your own.

## Starting point (optional)
My idea of how to do it. Say it in a few lines, with safety first and no method steps. Mark each fact that I have checked with "(checked)". The rest are theories: check them first.

## Go deeper first (long prompts only: a session, or a branch with a plan)
I want a deeper version of this task, not a bigger one. Before you start:
1. Say what a top professional in this field would do here that I am not asking for.
2. Name the rawest material they would start from, instead of what has already been digested.
3. Name the specific methods and tools that expert would use.
4. Say what, other than you or me, would show that the result is right.

Then rewrite this prompt with your answers and work from the new version. Show me the answers and the new prompt together with your plan. The goal and the Hard limits stay.

## Room to do better
The Starting point is an idea, not a spec. When you see a clearly better design (simpler, fewer moving parts, closer to how the code already works), use it and give the reason. Propose up to two improvements I did not ask for, marked optional, and build them only when the rest is done and the budget allows. The goal, Done when and Hard limits stay fixed.

## Done when
How we both know it worked: tests, build, a screenshot, an eval number. When a rule refuses something, name also a normal case that must still get through.

## Budget
Up to <N> minutes and about <M> % of my usage. Use it if it makes the result better, and don't hold back to save it. When it runs out, stop and report where you are. With paid API calls: give a ceiling, keep a running total, and make one cheap call first.

For a long prompt, let Claude suggest it instead: "Suggest a budget with your plan: time, share of my week and API credit, for each main part. Base it on the measured numbers from earlier sessions (docs/sessions/), name the ones you used, and say when it is a guess. Say what a smaller budget would cut and what a larger one would buy. I approve it with the plan. When it runs out, stop and report where you are, and compare the budget with what was used. Fixed ceiling: stop at 89 % of the week."

## Test runs
While you build, run only the tests for what you changed. When a test fails, run only the failed tests until they pass. Run the full suite once when the branch is finished, and again only if the code changed after that. Never commit a finished branch without one full, green run on its last version. In the report, give the time spent on building, tests, review and qa.

## Context (optional)
Issue, branch and worktree, and files worth reading first.

## Memory (always on big tasks)
Before you start, read the memory files that bear on this task (CLAUDE.md, docs/, and PROGRESS.md or docs/lessons.md when they exist). Treat what they say as theories: check each one you rely on against the code, tests or logs, and tell me which ones turned out wrong or stale. Write a memory note when I ask for one, or when something is clearly worth remembering for a later session. That judgement is yours.

## Hard limits (always, with the reason)
- Never print, log or commit secrets, and never open .env (the repo is public).
- Never apply a migration; write it and say it must be run in Supabase (prod data).
- Ask before anything that cannot be undone: production, deleting data, force-push, merging.
- Windows: Python only as backend\.venv\Scripts\python.exe -m; no heredocs or piped stdin (they hang or are blocked here).
- Stop any server you start (they block ports and branch switches).
- When the same error comes back after two different fixes, stop and show it (a third try rarely helps). An error whose cause and fix you know is not a reason to stop.

Ask only when the goal is unclear or a choice would change it.

## A session prompt for /okt

Start the session with `Start-Okt`, so the worktree has the env files. `/okt` holds the procedure, the Hard limits, Room to do better and Go deeper first, and it suggests the budget, so the prompt holds only this. The `qa` agent can only test what a flow or a program can decide, so write Done when that way. There is no maximum number of branches: the session stops at the approved budget, and always at 89 % of the week. After it, `/ship` merges the branches.

```
/okt
## Goal
## Why
## Starting point (optional)
## Done when
## Budget (optional: a ceiling)
```

## A follow-up paste

Later messages in the same session need no new prompt. Paste only this:

```
Decided: <my answers, one line each>
Do now: <the next piece of work>
Stays the same: <what must not change>
Limit: <time, usage or API money>
```
