# Workflow

How work gets from an idea to `main`. Updated 23 December 2026, after sessions 1 to 6. Details live in the skills (`/okt`, `/ship`, `/open-pr`, `/dream`) and in [prompt-template.md](prompt-template.md); this page holds only what you need to remember.

## The loop

| Step | Who | Time |
|---|---|---|
| 1. **Plan:** write the prompt, read the contract, answer "Decisions likely to come up", say go | You | ~10 min |
| 2. **Run:** `/okt` suggests a budget and answers the "Go deeper first" questions, then builds every branch overnight; reviewer and qa grade each one against the contract | Claude | hours |
| 3. **Ship:** `/ship <n>` opens the PRs in order and stops only for all PRs at once (`ok`), a migration (`done`) and a merge (`merge`) | You + Claude | ~30-60 min |
| 4. **Verify:** the deployed app on a phone (dark mode) and the Nightly evals run | You | ~10 min |
| 5. **Learn:** one line in `docs/sessions/log.md`; `docs/results.md` is updated by `/okt` | Claude | — |

A single small task skips `/okt`: worktree from `origin/main`, the prompt, then `/open-pr`.

## Start

```powershell
Start-Okt <n>      # fetch, detached worktree from origin/main, env files, npm ci, claude
```
- Always branch from `origin/main`, never the local `main` (a stale main once gave 14 conflicts).
- One session per worktree. Start `claude` inside it, so hooks, skills and agents load.
- `/usage` before you start. A session stops at the approved budget, and always at 89 % of the week. No limit on branches per session.

## The prompt

Sections, in order: **Goal, Why, Starting point, Room to do better, Done when, Budget, Memory, Hard limits**. Long prompts (a session, or a branch with its own plan) also get **Go deeper first**, and Claude suggests the budget. See [prompt-template.md](prompt-template.md).
- Starting point is an idea, not a spec. Claude may pick a clearly better design and says why.
- Give goals, limits and a quality check, not fixed steps. Fixed steps only where a mistake can't be undone.
- Want more thinking? Effort, not more instructions. `/okt` plans at high, and Claude starts `/deep` itself for a hard task outside `/okt`. Effort is set by the skills and agents; never set `CLAUDE_CODE_EFFORT_LEVEL`.

## While it runs

- Claude sees a line like `elapsed 42 min · week 31 %, stop at 89 %` now and then. It is information, not a reason to hurry.
- After "go" Claude does not ask again. Choices it makes are listed in the summary.
- Delegate only when it pays: a handful of tool calls is done in the main session; one subagent for a large, independent task. `/okt` builds a small branch itself. Inside `/okt`, reviewer and qa always grade the contract.
- Evals first when the right answer is clear (safety, load rules, a fault you have seen, a yes/no rule). New open behaviour: build, read 20-30 answers, then write evals for the faults you see. Safety cases must pass every run.
- `/compact` right after a branch is committed, never while an agent works, and before you leave for more than an hour (the cache lives one hour).
- Changes to `CLAUDE.md` or `.claude/` happen in the main session and you approve the diff.

## Ship

- `/ship <n>` (or `/ship <n> dry-run`). A failed check stops the train; it never skips a branch.
- Migrations: only you run them, in the Supabase SQL Editor, before the merge.
- Scripts that touch a database are local by default; production needs `--prod`.
- Something wrong after deploy? **Revert** on the PR page, then tell Claude what you saw.
- Clean up when everything is merged: `Remove-Okt <n>`, or `git worktree remove <path>` for each clean, merged worktree. `Start-Okt` and `Remove-Okt` are functions in my PowerShell profile, not in this repo.

## Dream (Sunday and Wednesday 20:00)

Runs on your PC in its own worktree, about 10 minutes and up to $4 for the dreamer plus the eval gate (on 23 December $1.94 and $3.77). It gets at most 30 notes and 20 proposed eval cases per run, and checks at most 6 of the cases; the rest stay in the inbox. It changes only agent memory, `learned` blocks, the agents' eval cases, the eval guide and four notes in `docs/`, and keeps a change only if that agent's cases don't get worse.
```powershell
Get-Content $env:USERPROFILE\.claude\agent-inbox\treningsagent\dream.log -Tail 15
cd <worktrees>\dream\<date>; git show --stat HEAD; Get-Content .dream\report.md
```
The log says "opened" with the link, or which gate stopped it. When it opened a PR in the private repo:
1. Read the report and the diff for anything private, and merge the PR there.
2. In the main folder, run `node scripts/agent-team/publish-dream.mjs <date>`. Read the lines that it shows, and type `yes`.
3. Open the public PR with the command that it prints, and merge it. Then remove the dream's worktree.

When a gate stopped it, the commit is only on the local branch `dream/<date>`, and its notes are already closed. Fix what the log names in the dream's worktree, with `git commit --amend`. Then send it to the private repo yourself, and go on from step 1:
```powershell
git push --atomic dreams dream/<date>~1:refs/heads/base/<date> dream/<date>
gh pr create --repo <you>/treningsagent-dreams --base base/<date> --head dream/<date> --fill
```
A dream never goes through `/open-pr`: the push checks refuse it. Off: `scripts/register-dream-task.ps1 -Off`.

## Check the harness

At every model change and before each toolkit release: `claude update`, then `/doctor prompt-audit`, `/claude-api prompt-audit <prompt files>`, `/claude-api harness-audit <loop files>`. They only report. Run the evals before and after any change, and revert one that only costs more.

## Rules

- No keys in chat, never open `.env`, no personal paths or email in files.
- Only you run migrations, `/open-pr` and merges (`/ship` merges after you type `merge`).
- Windows: Python only as `backend\.venv\Scripts\python.exe -m`; no heredocs or piped stdin.
- Stop every server you start. Do not repeat a check when no file changed since it passed. When the same error comes back after two different fixes, stop and show it.
- Commits have a subject and a body.
- New or changed skill, hook, agent or plugin: one line in [claude-code-playbook.md](claude-code-playbook.md) in the same PR.
- Claude repeats a mistake? Change the instruction, rerun the same task, keep the change only if it got better.
