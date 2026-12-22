# Prompt template for Claude Code

A prompt gives a goal and a why. You choose the way.

## Goal
What should be true when this is done.

## Why
The reason, so you can make good trade-offs on your own.

## Starting point (optional)
My idea of how to do it. Say it in a few lines.

## Room to do better
The Starting point is an idea, not a spec. When you see a clearly better design (simpler, fewer moving parts, closer to how the code already works), use it and give the reason. Propose up to two improvements I did not ask for, marked optional, and build them only when the rest is done and the budget allows. The goal, Done when and Hard limits stay fixed.

## Done when
How we both know it worked: tests, build, a screenshot, an eval number.

## Budget
Up to <N> minutes and about <M> % of my usage. Use it if it makes the result better, and don't hold back to save it. When it runs out, stop and report where you are.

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
- If the same check fails twice, stop and show the error (a third try rarely helps).

Ask only when the goal is unclear or a choice would change it.

## A session prompt for /okt

Start the session with `Start-Okt`, so the worktree has the env files. `/okt` holds the procedure, the Hard limits and Room to do better, so the prompt holds only this. The `qa` agent can only test what a flow or a program can decide, so write Done when that way. There is no maximum number of branches: the session stops at 89 % of the week. After it, `/ship` merges the branches.

```
/okt
## Goal
## Why
## Starting point (optional)
## Done when
## Budget
```
