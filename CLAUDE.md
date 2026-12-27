# Treningsagent

AI training agent for climbing and running: FastAPI + Claude tool use in `backend/`, Next.js 16 in `frontend/`, Supabase (migrations in `supabase/migrations/`). Setup and env vars: `docs/setup.md`. The README is the front page: `npm run screenshots:readme` (in `frontend`) makes its pictures. Feature designs: `docs/`.

## Design
- Read `frontend/DESIGN.md` before any UI choice. It holds the rules; `docs/design/reference.md` only describes what exists.
- Use only the tokens in `frontend/app/globals.css`, never a hex value in a component.
- When UI work is finished, suggest running the `reviewer` before `/open-pr`. Don't start it yourself.

# Agent team

Five agents with their own memory, a dream on Sunday and Wednesday, and evals. Design and reasons: `docs/agent-team.md`.

- **When to delegate.** Do the work yourself when it takes a handful of tool calls. Use one subagent for a large task that is independent of the rest, such as a wide investigation across many files. Prefer one over several. Don't start a subagent only to double-check your own work. `/okt` is the exception: its reviewer and qa grade against the written contract.
- **Which agent.** `planner` (Opus, read-only) compares designs across several parts. `frontend` and `backend` (Sonnet) build a large change in their part; pass `model: opus` when a backend task touches `backend/chat.py` or the plan rules. `reviewer` (Opus, read-only) reviews a diff with fresh context. `qa` (Sonnet, writes only in `.qa/`) tests the running app and named coach evals against a contract.
- **Effort is set by the skills and agents.** `/okt` plans at high and builds at medium, `/deep` runs one turn at high, and each agent file has its own `effort`. Start `/deep` yourself, outside `/okt`, before a plan across several parts, a bug with an unknown cause, or a change to security, migrations, plan rules or prompts. Never set `CLAUDE_CODE_EFFORT_LEVEL`: it overrides all of this.
- **The clock line** (`elapsed 42 min · week 31 %, stop at 89 %`) is information, not a reason to hurry. Stop at 89 % of the week.
- **One agent at a time**, never in parallel (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1` in `.claude/settings.json`). Give each a goal, the files to read and what "done" means. Read its own report, not a summary of it.
- **Edit `CLAUDE.md`, `.claude/agents/`, hooks and `settings.json` in the main session**, not in an agent. Auto mode can block a subagent there.
- **Agent memory** (`.claude/agent-memory/`) changes only on `dream/*` branches, through `/dream` (the guard blocks other edits). During a session an agent writes only to its inbox: `node scripts/agent-team/inbox.mjs add ...` (skill `inbox`). Never copy raw transcript text into the repo.
- **Dream PRs** open in the private repo `treningsagent-dreams` (remote `dreams`). The user merges them there and makes them public with `scripts/agent-team/publish-dream.mjs`: never run that script, and never push a dream to `origin`, also not under another name. Reasons: `docs/agent-team.md`, "From private to public". Evals (`node scripts/agent-team/eval.mjs trend`) show whether memory helped.

# Architecture and prompts

- Read `docs/architecture.md` before you change how the parts talk to each other (frontend, API, agent loop, tools, database, Claude, Europe PMC). Update it in the same PR.
- Every task follows @docs/prompt-template.md.

# Working rules

## Branches
- Every change goes on its own branch from the latest `main`, named after the feature (e.g. `dashboard`, `auth`, `deploy`).
- Never commit or push directly to `main`.
- Create every git worktree inside `C:\Users\jespe\kode\treningsagent-worktrees\<branch-name>` (e.g. `...\treningsagent-worktrees\fix\coach-scroll-jank`), never next to the repo. Don't switch branches in the main folder while the user may be testing there; use a worktree instead.
- A new worktree has no `backend\.venv` or `frontend\node_modules`. Run `npm ci` in its `frontend` (a junction to the main folder's `node_modules` breaks Turbopack), use the main folder's venv Python for the backend, and ask the user to copy `frontend/.env.local` into the worktree. Remove the worktree after its PR is merged.

## Commits
- Small commits with clear messages.
- Before each commit, run the tests for what you changed. Run the full checks once, before the branch is finished, and again only if a file changed after that: `node .claude/skills/open-pr/pr.mjs checks` (with `--uncommitted` before the last commit) runs those of the parts that changed and keeps track of what passed. They are:
  - Backend tests, from the `backend` folder (main folder or worktree), Git Bash:
    `SUPABASE_URL=http://localhost:54321 /c/Users/jespe/kode/treningsagent/backend/.venv/Scripts/python.exe -m pytest -q -p no:cacheprovider`
    Windows application control blocks `uv run`, `pytest.exe` and a bare `python`. When it blocks a file of a package too, `pr.mjs checks` marks eval lint and pytest as "not run here", and GitHub must run them before the merge: never go around the block. DB tests skip locally (no `TEST_DATABASE_URL`) and run in CI.
  - Frontend: `cd frontend && npm run typecheck && npm run lint && npm test`
- Lock files (`backend/uv.lock`, `frontend/package-lock.json`) change only through the package manager (`uv add`, `npm install`), never by hand.

## Pull requests
- When a part is done, say so and suggest `/open-pr` (or `/ship` after an `/okt` session). The user starts it: do not push or open a PR before that.
- PR titles are plain English and describe the change (e.g. "Add the dashboard page"), with no prefixes or ticket codes.
- Fill in `.github/pull_request_template.md`: What, Why, How it was tested, Screenshots (when the change shows in the app) and Follow-ups.
- Label every PR (`gh pr create --label ...`):
  - exactly one type label: `type: feature`, `type: fix`, `type: refactor`, `type: docs`, `type: test` or `type: chore`
  - one or more area labels: `area: backend`, `area: frontend`, `area: agent`, `area: evals`, `area: database` or `area: infra`
  - sport labels when the change touches a sport: `sport: running`, `sport: climbing`
- Assign every PR to the user and to the matching milestone (`gh pr create --assignee @me --milestone "..."`):
  - `MVP: usable on phone`: chat, logging, sessions, dashboard, sign-in, deployment, and fixes or chores for the current app
  - `Custom log forms`: log forms the user can shape per sport or session type
  - `Training plans and proposals`: the agent proposing sessions and plans
  - `Research and citations (Phase 3)`: advice backed by research, with citations
  - `Import (GPX/FIT)`: importing sessions from GPX and FIT files
  - If no milestone fits, ask the user rather than leaving it empty.
- Don't merge until the user says so. Then merge with a merge commit (not squash), delete the branch, check out `main` and pull.

## Project board
- Every new issue goes in the GitHub Project "Treningsagent roadmap"
  (https://github.com/users/JesperBarosen/projects/1) with all fields set:
  Status, Priority (`P0 critical`, `P1 high`, `P2 medium`, `P3 later`), Size (`S`, `M`, `L`)
  and Phase (`MVP`, `Design`, `Plans and proposals`, `Research (Phase 3)`, `Polish (Phase 4-5)`).
- A PR that closes an issue stays off the board: link the issue in the PR body
  (`Closes #n`) and track the work through the issue.
- A PR that closes no issue goes on the board itself, with the same fields set. Don't create
  an issue just to track it; link any related issues from the PR description instead.
- Status: new work starts in `Backlog` (or `Next` when it is up next). Move the item (the issue,
  or the PR when it has no issue) to `In progress` when work on it starts, and to `In review`
  when its PR opens. `Done` is for merged PRs and closed issues.
- Use `gh project item-add` and `gh project item-edit`.

## Secrets
- Never print or commit secrets. `.env` files stay gitignored.
- `DATABASE_URL` in `.env` is production. A script in `backend/` that uses a database goes through `db_target.py`: argparse (help, no unknown flag), the local database by default, production only with `--prod`. One-time setup: `docs/setup.md`.

## Servers
- Stop any servers you start before finishing.

## Language
- The project language is English: code, commits, PRs and UI.

## Claude Code setup
`.claude/` holds rules that run every time instead of being remembered. Only `.claude/settings.json` is committed from the settings; `settings.local.json` stays local.
- **Hooks** (`.claude/settings.json`, scripts in `.claude/hooks/`, run with Node in Git Bash):
  - `guard.mjs` (before a tool runs) blocks editing or reading `.env` / `.env.*` (`.env.example` is fine), editing the lock files by hand, editing `.claude/agent-memory/` off a `dream/*` branch, `git commit` / `git push` on `main` or to `main`, a push of a dream to any repo but the private one, and a run of `publish-dream.mjs` without `--dry-run`. The message names the rule above that it enforces.
  - `check-file.mjs` (after an edit) runs ESLint on a changed `frontend/**/*.ts(x)` and `py_compile` on a changed `backend/**/*.py`, and reports errors without blocking. A worktree without `node_modules` or `.venv` uses the main folder's.
  - `playbook-reminder.mjs` (after an edit, and when a session starts) reminds Claude to log a changed skill, agent, hook or `settings.json` in `docs/claude-code-playbook.md`: once per item per session, then a summary at the next session start. It never blocks.
  - `clock.mjs` (after a batch of tool calls, also in subagents and the dream) adds the clock line at most every 10 minutes. It reads the week from the `usage.json` that the status line and the headless dream calls write, and it never blocks.
  - Hook scripts take a JSON file as their first argument, for testing outside Claude Code.
  - `readonly-git.mjs` (planner, reviewer and dreamer, set in their frontmatter) lets that agent's Bash run only one `git diff`, `git log`, `git show` or `inbox.mjs` call (a quoted `-G "a|b"` is one argument; from a subfolder, `../scripts/agent-team/inbox.mjs`). Every path must be inside the worktree and must not name a `.env` file; it blocks on any error (rules in `readonly-git-check.mjs`).
  - Test the hooks and the agent-team scripts with `node --test ".claude/hooks/**/*.test.mjs" "scripts/agent-team/**/*.test.mjs"` (quoted globs: a directory argument fails on Linux).
- **`/open-pr`** (`.claude/skills/open-pr/`): only the user starts it. Runs the checks for the parts that changed, fills in the PR template, proposes labels, milestone and board fields and waits for an OK, then pushes, creates the PR and puts it (or its issue) on the board. `/open-pr dry-run` stops after the proposal. `board.mjs` holds the board's ids.
- **`/ship`** (`.claude/skills/ship/`): only the user starts it, in the session window after `/okt`. Takes each branch of the session's merge table to `main`: merges `main` in, runs the checks, opens the PR. It stops for the user's `ok` (all PRs at once), `done` (each migration) and `merge` (each PR). `/ship <n> dry-run` shows every stop and command and changes nothing. What goes in a PR (`proposal.md`) and the commands (`pr.mjs`) are shared with `/open-pr`. `CLAUDE_CODE_DISABLE_SHIP=1` in `settings.json` turns off Claude Code's own `/ship`, which would take the name.
- **Agents** (`.claude/agents/`): `planner`, `frontend`, `backend`, `reviewer`, `qa` and `dreamer`. The `reviewer` reviews a branch diff against `CLAUDE.md` and, for `frontend/`, against `frontend/DESIGN.md`; it reports findings by file and line, read-only. Use it only when the user asks, e.g. "run the reviewer on this branch".
- **`/deep`** (`.claude/skills/deep/`): one turn at high effort that ends with a plan, or with a cause and a proposed fix, and changes no file.
- **`/dream`** (`.claude/skills/dream/`): only the user starts it, or the scheduled task on Sunday and Wednesday (`scripts/register-dream-task.ps1`). Builds memory on a `dream/<date>` branch, and opens its PR in the private repo when every gate passed. **`/scout`** saves design principles to `docs/design/inspiration.md`, about once a month.
