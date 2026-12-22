# Workflow

## 1. Start a task
```
cd <repo>
git fetch origin
git worktree add <worktrees>\<type>\<name> -b <type>/<name> origin/main
cd <worktrees>\<type>\<name>
claude
```
- Base new branches on `origin/main`, not the local `main`: on 15 Dec a stale local main put a branch 12 PRs behind and gave conflicts in 14 files.
- Branch types: `feat/`, `fix/`, `docs/`, `chore/`, `refactor/`.
- Always start `claude` inside the worktree (hooks, skills and agents load from there).
- Optional: `/model opusplan` (Opus plans, Sonnet builds). For a run that should go without stops: plan mode, approve once, one fresh subagent per branch in turn, and keep `/open-pr` for the user.
- Sonnet stays cheap when the prompt has a clear Done when, a rule to apply instead of choices to invent, and tests/build as the judge. Keep one session per task so the prompt cache stays warm; `/clear` only between unrelated tasks. (15 Dec: a merge with 14 conflicts, checks and 26 screenshots cost only a small share of the week.)
- Explanations come in STE (short, active sentences) from the output style. `/config` turns it off for a session.

## 2. Shape the task (only when it is unclear or big)
Skip this for small, clear tasks: go straight to step 3.

| The task | Do this |
|---|---|
| Small and clear (a bug, a small fix) | Nothing. Go to step 3 |
| Unsure *what* is wanted (scope, UX, edge cases) | **grilling**: the skill `grilling` (`mattpocock-skills:grilling`; type `/grill` to see the exact name). It asks questions until the plan is clear. Paste the result into the Goal and Done when of the prompt |
| The *what* is known, but the *how* is big or risky (several files, migrations, the agent loop) | **Plan mode**: Shift+Tab until it says plan mode, then paste the prompt. Claude reads the code and proposes a plan without changing anything. Read it, correct it, then accept to let it build |
| Both | grilling first, then plan mode |
| A big new feature (a design doc is worth it) | EGM instead (see the [playbook](claude-code-playbook.md)) |
| A choice that depends on outside facts (a library, an API, security) | "Use the planner" (the `planner` agent, built in the `chore/agent-team` branch; see [agent team](agent-team.md)). It searches the web before big choices and remembers good sources |

- With `/model opusplan`, Opus writes the plan and Sonnet builds it, so plan mode costs less.
- Plan mode is the user's own check before the code. The prompt still has no fixed steps: Claude chooses the way, the user only approves the plan.

## 3. Give the goal
Write a prompt with **Goal, Why, Done when, Budget** (see `docs/prompt-template.md`). Claude chooses the way.
- The user's own idea goes under **Starting point** (the optional section after Why): Claude may replace it with a clearly better one and must say why. Goal, Done when and Hard limits stay fixed.
- Bigger task: a goal-driven run (a `/goal` command, unverified), and always add the **Memory** line: read CLAUDE.md, docs/, and PROGRESS.md or docs/lessons.md when they exist, treat them as theories, check each one against the code, and say which were wrong. Claude writes a note when asked or when something is clearly worth remembering; that call is Claude's. (Read first + test nearly doubled the scores in Anthropic's memory article.)
- Want more thinking: raise the effort, don't add instructions.
- Budget unsure? Ask Claude first: "How much time and usage do you think this needs?"
- No fixed steps, no review after every step, no "double-check", no brainstorm, no severity tags.

### A whole session: /okt
For a session with several branches, start the worktree with `Start-Okt` (it copies the env files), then give the prompt to the skill: `/okt <Goal, Why, Done when, Budget>`.
- One worktree holds the whole session. The feature branches are stacked inside it with `git switch -c`.
- It writes `docs/sessions/okt-<n>.md` (untracked until the end, then committed on `okt/<n>`) with a contract per branch and stops. Read that file, change what is wrong, and say go.
- Then it builds one branch at a time. `reviewer` and `qa` grade the contract. You get commits, not pushes.
- Answer "Decisions likely to come up" before you say go. After the go it does not ask again. It takes as many branches as fit, and stops at 89 % of the week.
- It ends with a merge table and at most 3 questions. Then type `/ship <n>` in the same window.
- Steps 5 and 6 below are inside `/okt`, and step 7 is inside `/ship`.

### The merge: /ship
`/ship <n>` takes the session's branches to `main` in the order of the table. You type one word at each stop:

| Stop | Word | When |
|---|---|---|
| All the PRs, with their fields and screenshots | `ok` | Once, at the start |
| A migration is on your clipboard: run it in the Supabase SQL Editor | `done` | Once per migration, after GitHub's checks are green |
| The checks are green | `merge` | Once per PR |

- A failure stops the train at that branch, and it never skips one. After the fix it runs every check of that branch again.
- After the last merge it starts Nightly evals once and updates `main` in the main folder. Your minutes go in `docs/sessions/log.md`.
- `/ship <n> dry-run` shows all of it and changes nothing.

## 4. Let it work
- With the agent team (part 5, built in the `chore/agent-team` branch; see [agent team](agent-team.md)): the main session hands frontend and backend work to those agents. One agent at a time, never in parallel (that is where the quota goes).
- Delegation: the main session plans small things itself. For a choice that touches more than one part, it calls `planner` first. It gives `frontend` or `backend` a goal, the files to read and what "done" means, then reads the agent's own report. `reviewer` runs on the whole branch before `/open-pr`.
- The agents note what they judge worth keeping in their inbox as they work. Nobody needs to ask.
- Changes to CLAUDE.md, agent files, hooks or settings: in the main session, and the user approves the diff. Auto mode blocks a subagent from making them.
- Answer only when it asks about the goal or a choice that changes it.
- `/clear` between unrelated tasks.
- Long session: check `/context` now and then. When it fills up, or old dead ends are in the way, run `/compact keep the goal, the decisions and why, the files changed, the failing checks and the next step`.
- Big task (several sessions, goal-driven run): add the PROGRESS.md line to the prompt (see "Long tasks" in the [playbook](claude-code-playbook.md)). New session: `Read PROGRESS.md and the memory files, check that what they say still holds, then continue from the next step.`

## 5. After each UI change
- Screenshots for a PR: `next build` + `next start`, not the dev server (it adds a badge).
Run `@agent-reviewer` (it checks correctness and CLAUDE.md rules, and for frontend diffs every rule in DESIGN.md):
```
@agent-reviewer Review this branch's frontend diff against main (git diff origin/main...HEAD) and report findings by file and line. Report only.
```
- A new screen: ask frontend for a safe and a bold variant with screenshots, and say why one is picked. Its memory learns the user's taste from that.
- Motion changed? Also `/emil:review-animations`.
- Fix what matters, then run the reviewer again.

## 6. Before the PR
- Look at the diff yourself.
- Optional: `/simplify` on the changed code.
- `/open-pr` (runs the checks and build, fills in the template, sets labels, milestone and board, waits for the user's OK).
- Migration? Run it in the Supabase SQL Editor before merging. Claude never runs it.

## 7. Merge
For a session: `/ship` (step 3). For one branch:
```
gh pr merge <number> --merge --delete-branch
cd <repo>
git switch main
git pull
git worktree remove <worktrees>\<type>\<name>
```
- Check the deployed app on a phone after the deploy.
- Something wrong? **Revert** on the PR page, then tell Claude what you saw.

## 8. After
- Added or changed a skill, hook, agent, plugin or MCP? Add a line to the [playbook](claude-code-playbook.md).
- Learned something? Add it to "Lessons for the next project" in the [playbook](claude-code-playbook.md).
- Dream (part 5): runs weekly on the user's PC (Windows Task Scheduler, registered by `scripts/register-dream-task.ps1`) and makes one local commit on `dream/<date>` with the agents' memory changes, before and after eval numbers per agent, proposed rules or hooks, and proposed changes to `/dream` itself. Review it like a PR: `git show --stat` on the branch, read the report in the commit message, then `/open-pr`. Merging is the approval, and single changes can be dropped. Run it by hand with `/dream` after a big task. Turn it off with `scripts/register-dream-task.ps1 -Off`. See [agent-team.md](agent-team.md).
- Once a month: `/scout` for new design principles in `docs/design/inspiration.md`.
- Claude repeats the same mistake? Change the instruction, rerun the same task, keep the change only if it got better.

## Rules
- One Claude session per worktree. Don't run heavy checks in two worktrees at once.
- If the same check fails twice, stop and look at the error.
- No keys or passwords in chat. Never open `.env`.
