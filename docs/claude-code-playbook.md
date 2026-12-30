# Commands and Claude Code setup in treningsagent

Two purposes: a cheat sheet for daily use, and a log of which skills, hooks and rules I used, what I dropped, and what I learned for the next project. Last updated 23 December 2026. The section "For the toolkit repo" sorts everything into a general part and specific parts. Related notes: [workflow](workflow.md), [toolkit plan](toolkit-plan.md), [agent team](agent-team.md).

Quick tip: type `/` in Claude Code to see every command you have. Plugin commands may carry the plugin name first, for example `/emil:review-animations`.

## Contents

Click a section to jump to it.

- [Claude Code: built-in](#claude-code-built-in): the commands that ship with Claude Code
- [My own (from chore/claude-setup)](#my-own-from-choreclaude-setup): `/open-pr`, the reviewer, the files in `.claude/` and what is still planned
- [Hooks that run by themselves](#hooks-that-run-by-themselves): guard, check-file, readonly-git and how hooks work on Windows
- [Long tasks: compact and notes](#long-tasks-compact-and-notes): `/compact` with a focus, and a progress file that survives compaction and new sessions
- [Memory and dreaming](#memory-and-dreaming): what memory is for, a search tool, and a regular review that fixes old notes
- [Agent team (part 5, built)](#agent-team-part-5-built): agents with their own memory, an inbox for notes, a dreamer twice a week and evals that decide which memory changes stay
- [Models: Opus and Sonnet](#models-opus-and-sonnet): opusplan, and which model each agent uses
- [Plugins](#plugins): what is installed and when to use it
- [MCP servers](#mcp-servers): commands, and which servers are worth it
- [Local (PowerShell)](#local-powershell): tests, build, evals and worktrees
- [Plugins and skills I considered](#plugins-and-skills-i-considered): what I picked and dropped, and why
- [For the toolkit repo: a general part and specific parts](#for-the-toolkit-repo-a-general-part-and-specific-parts): what goes into a reusable toolkit repo later
  - [General part (every project)](#general-part-every-project)
  - [Web app and UI (Next.js, Tailwind)](#web-app-and-ui-nextjs-tailwind)
  - [Database (Supabase/Postgres)](#database-supabasepostgres)
  - [AI agents and LLM apps](#ai-agents-and-llm-apps)
  - [Windows](#windows)
- [CLAUDE.md: what it contains](#claudemd-what-it-contains): the rules, section by section
- [Lessons for the next project](#lessons-for-the-next-project): what I would do the same or differently
- [Prompts for Claude Code](#prompts-for-claude-code): the prompt template

## Claude Code: built-in

| Command | What it does |
|---|---|
| `/usage` | Shows how much of the quota you have used this period |
| `/context` | Shows how full the context window is in the current session |
| `/compact [focus]` | Summarizes the conversation so far. Add a focus, e.g. `/compact keep the API changes and the test commands`. Also runs by itself when the window fills up (autocompact; the exact threshold, once noted as 400k, is unverified). See "Long tasks" below |
| `/clear [name]` | Starts the conversation over. Do this between unrelated tasks; it saves quota. A name argument that labels the session you leave, so `/resume` finds it later, is unverified |
| `/agents` | Lists the agents (planner, frontend, backend, reviewer, qa, dreamer) |
| `/plugin` | Installs, disables and manages plugins |
| `/add-dir <path>` | Gives access to one more folder, for example a worktree. Never grant access everywhere |
| `/memory` | Opens the loaded CLAUDE.md files |
| `/hooks` | Shows the active hooks |
| `/config` | Settings, including autocompact and recaps |
| Shift+Tab | Switches mode (normal, auto, plan) |
| `/model` | Switches the model for the session. Use a cheaper model for simple tasks |
| `/model opusplan` | Opus in plan mode (Shift+Tab), Sonnet when the plan is carried out. See "Models" below |
| `/resume` | Continues an earlier session |
| `/rewind` (or Esc twice) | Rewinds the conversation and/or the code changes to an earlier point |
| `/permissions` | Shows and changes which tools and commands Claude may use without asking |
| `/mcp` | Shows the MCP servers, their status and sign-in |
| `/init` | Writes a first CLAUDE.md for a new repo. Only for new projects |
| `/security-review` | Security review of the changes on the branch |
| `/simplify` | Cleans up changed code (reuse, needless layers). Candidate for a fixed step before `/open-pr` |
| `/doctor` | Checks that the Claude Code install is healthy |
| `/doctor prompt-audit`, `/claude-api prompt-audit <prompt files>`, `/claude-api harness-audit <loop files>` | Look for text and code written for older models: in the Claude Code setup, in a prompt and its tools, and in an agent loop. They only report. Run them at every model change and before a toolkit release, then run the evals before and after each change. Why: on 23 December 2026 they gave 23 findings, and one of them was a real loss of data (case notes that a dream never read). General |

## My own (from chore/claude-setup)

| Command | What it does |
|---|---|
| `/open-pr` | Runs the checks, fills in the PR template and proposes labels, milestone and board fields. **Waits for OK**, then pushes and creates the PR. Its parts are shared with `/ship`: `proposal.md` (what goes in a PR) and `pr.mjs` (the commands). Only the user starts it |
| `/open-pr dry-run` | Shows what it would do, without creating anything |
| `/ship <n>` | Takes the branches of an `/okt` session to `main` in the order of its merge table: merges main in, runs the checks, opens the PR, waits for GitHub. Stops for `ok` (all PRs at once), `done` (a migration is on the clipboard) and `merge`. `/ship <n> dry-run` changes nothing. It waits only for the required jobs and for other checks that GitHub started, so a PR with no change in the iPhone parts does not wait for a Mac. Only I start it, in the session window. Why: the merge of session 5 took 4 hours and 45 messages. Reusable: the names of the CI jobs and of the nightly workflow are per project (`.claude/skills/ship/`) |
| `/okt <session prompt>` | One session from a plan with checkable contracts to committed branches: it writes `docs/sessions/okt-<n>.md`, waits for my go, then builds each branch (a small one itself, a large one with a fresh builder), and `reviewer` and `qa` grade each criterion. Only I start it. Why: one long session fills its context and nobody tests the running app. General, but the `qa` part is for web apps (`.claude/skills/okt/`) |
| `/deep [task]` | One turn at high effort that ends with a plan, or with a cause and a proposed fix. Changes no file. Claude also starts it itself for a hard task outside `/okt`: 3 of 3 hard test prompts, 0 of 3 small ones. Why: I never want to type `/effort`. General, apart from the examples in its description (`.claude/skills/deep/`) |
| `pr.mjs checks [--uncommitted]` | Runs the checks that the changed parts need. A check that passed on exactly these files is not run again, whoever asks: a builder, the main session, the merged branch or `/ship`. Why: the same checks could run four times before CI. The idea is general; the list of checks is per project (`.claude/skills/open-pr/`) |
| `qa` agent | Skeptical tester of behaviour: builds the app, runs the contract's flows in dark mode at 375 and 1280 px, saves screenshots, grades PASS or FAIL. Sonnet, never edits code. Run: ask for it, or `/okt` does. Why: a diff review cannot see a button below the fold. The bar is general; the Playwright setup is per project (`.claude/agents/qa.md`) |
| `evidence-guard.mjs` hook | Lets `reviewer` and `qa` write only inside `.qa/`, and never edit. Runs by itself from their frontmatter. Why: an evaluator that can fix the code grades its own work. General |
| `statusline.mjs` | Status line with the model and usage; saves the weekly usage to `~/.claude/agent-inbox/treningsagent/usage.json` for `/okt` and the dream. Why: Claude cannot run `/usage`. General, apart from the inbox path |
| `pr-screenshots.mjs` | Publishes `qa`'s screenshots to the orphan branch `pr-screenshots` and prints a table for the PR. Run by `/open-pr` after my OK; without `--push` it only lists. Why: screenshots by hand were the slow part of a UI PR. General |
| `@agent-reviewer <file or branch>` | Fresh-eyes review of a diff: correctness bugs, CLAUDE.md rules, and for frontend diffs every rule in DESIGN.md (4px scale, tokens, one accent, glow only on the orb, copy rules). Report only, with file:line. Opus, read-only (`.claude/agents/reviewer.md`). Replaced the earlier design-reviewer; the Sonnet test of that agent on 11 Dec was inconclusive (see Lessons) |

The files live in `.claude/`:

| File | What it is |
|---|---|
| `.claude/settings.json` | Wires the hooks to the tools (PreToolUse and PostToolUse). Committed |
| `.claude/settings.local.json` | Personal settings. Gitignored, never committed |
| `.claude/hooks/guard.mjs` | The safety hook (see below) |
| `.claude/hooks/check-file.mjs` | Lint and compile per file |
| `.claude/hooks/playbook-reminder.mjs` | Reminds the user to log a changed skill, agent, hook or settings.json in this file (uses `lib.mjs`) |
| `.claude/hooks/readonly-git.mjs` | Limits a read-only agent's Bash to a single `git diff`/`log`/`show`, or one inbox call |
| `.claude/skills/open-pr/SKILL.md` | `/open-pr`. `disable-model-invocation: true`, so only the user can start it |
| `.claude/skills/open-pr/windows-block.mjs` | Tells a file that Windows blocked from a real failure, for eval lint and pytest. Used by `pr.mjs` |
| `.claude/skills/ship/ship.mjs` | The commands of `/ship`: reads the merge table, and shows or runs each step. Tests: `.claude/hooks/ship.test.mjs` |
| `.claude/skills/open-pr/board.mjs` | Board ids and commands for the GitHub Project (no tokens). Has `--dry-run` |
| `.claude/skills/open-pr/pr-facts.mjs` | Works out labels, checks and migrations from the changed files, the same way every time |
| `.claude/skills/inbox`, `dream`, `scout`, `deep` | Agent notes, the memory review twice a week and the monthly design inspiration (see "Agent team") |
| `.claude/agents/planner.md`, `frontend.md`, `backend.md`, `reviewer.md`, `dreamer.md` | The agent team. The model is set with `model:` in each frontmatter |

Planned:

| What | Branch | What it does |
|---|---|---|
| `/open-pr`: screenshots and a real run | `chore/pr-evidence` | Dark screenshots at 375/1280 px in the PR, and one real run for hooks, skills and scripts |
| `database-reviewer` (agent from ECC, Sonnet) | `chore/db-reviewer` | Checks migrations and RLS before `/open-pr` |

### Agent-team tools: what, how to run, why, reusable

Design and reasons: [agent-team.md](agent-team.md). "Reusable" means it can move to the toolkit repo as it is, or with small changes.

| Tool | What it does | How to run it | Why | Reusable |
|---|---|---|---|---|
| `planner` agent | Compares designs across several parts. High effort. Read-only plus web | `@agent-planner <task>` | A wrong plan costs the most, so Opus with no write tools | Yes: change the doc paths |
| `frontend` agent | For a large change. Builds UI to `DESIGN.md`. A new screen gets a safe and a bold mockup first | `@agent-frontend <task>` | Written rules let Sonnet do it. The pick is saved as a taste signal | Pattern yes, rules no |
| `backend` agent | For a large change. Builds routes, tools, tests, migration files. Never applies a migration | `@agent-backend <task>`; ask for Opus on `chat.py` | Sonnet for clear work, Opus where mistakes are costly | Pattern yes |
| `reviewer` agent | Fresh-context review of a diff: bugs, `CLAUDE.md`, `DESIGN.md` | `@agent-reviewer <branch>` | Replaces `design-reviewer`. A strong model that has not seen the author's reasoning | Yes |
| `dreamer` agent | Builds memory from the inbox and a digest. Stages files in `.dream/` | Only inside `/dream` | Memory is read by every later session, so Opus | Yes |
| `inbox` skill | The format and command for an agent's lesson, and for a proposed eval case (`--kind case`) | Preloaded into the five agents | One format with required evidence keeps notes checkable | Yes |
| `/dream` | Starts the dream, or consolidates inside a prepared run | `/dream`, `/dream --backfill --since YYYY-MM-DD` | One entry for the scheduled task and for by hand | Yes |
| `/scout` | Saves design principles, never layouts, to `docs/design/inspiration.md` | `/scout [focus]`, about monthly | Gives `frontend` a source of ideas beyond the rules | Yes |
| `scripts/agent-team/inbox.mjs` | Writes a validated note outside the repo. `used` records helped or wrong | `node scripts/agent-team/inbox.mjs add --agent ... --evidence ...` | A script, not free text, so a note without evidence is refused | Yes |
| `scripts/agent-team/digest.mjs` | Shrinks transcripts to prompts, conclusions, errors and agent calls | Run by `run-dream.mjs` | 47 MB of transcript became under 100 KB, so the dream stays cheap | Yes, if the transcript format is unchanged |
| `scripts/agent-team/apply-dream.mjs` | Copies staged files in behind an allowlist, privacy check and link check. Updates `last-used`, archives stale notes | Run by `run-dream.mjs` | `.claude/` is a protected path, and code is easier to test than a prompt | Yes |
| `scripts/agent-team/privacy-check.mjs` | Rejects personal paths, emails, secrets, transcript names and copied text | `node scripts/agent-team/privacy-check.mjs [--source digest.md] <files>` | The repo is public | Yes |
| `scripts/agent-team/eval.mjs` | Compares old and new memory per agent, caches results, keeps turns, time and tokens. `trend` shows them | `node scripts/agent-team/eval.mjs compare\|run\|trend` | A memory change stays only if its agent does not get worse | Yes: change the cases |
| `scripts/agent-team/run-dream.mjs` | The whole dream: worktree, digest, dreamer, apply, eval, one commit, and a PR in the private repo when every gate passed | `node scripts/agent-team/run-dream.mjs [--backfill --since DATE] [--no-eval] [--no-pr] [--dry-run-pr]` | One script owns the budget, the branch and the off switch | Yes |
| `scripts/agent-team/open-dream-pr.mjs` | Checks the exact commit again, pushes it to the private repo and opens the PR there | Run by `run-dream.mjs` | Nobody is at the screen, so every doubt keeps the commit local | Yes: change the repo's name in `dream-remote.mjs` |
| `scripts/agent-team/publish-dream.mjs` | Moves a merged dream to the public repo as one new commit, after a second privacy check and a typed yes. `--install-hook` installs git's pre-push check | `node scripts/agent-team/publish-dream.mjs <date> [--dry-run]`, by the user only | A public push cannot be taken back | Yes |
| `scripts/agent-team/pre-push.sh` | Git's pre-push hook: a dream goes only to the private repo, under any name. It knows a dream by the subject `Dream <date>` | Automatic after `--install-hook` | The guard sees only Claude's own commands | Yes |
| `scripts/agent-team/case-queue.mjs` | The queue of notes for one dream: the 20 most serious proposed eval cases (at most 6 checked) and the 30 oldest other notes. The rest and the unread ones stay open, duplicates and old ones go to an archive with the reason | Run by `run-dream.mjs` | On 23 December a clean dream closed about 48 case notes that nobody had read. On 27 December a dream got 150 notes and ran out of budget | Yes |
| `scripts/register-dream-task.ps1` | Registers the Sunday and Wednesday 20:00 task. `-Off`, `-On`, `-Unregister`, `-WhatIf` | `powershell -File scripts/register-dream-task.ps1 -WhatIf` | The transcripts live on this PC, so a local task | Windows only |
| guard: memory rule | Blocks edits under `.claude/agent-memory/` off `dream/*` | Automatic | Memory changes only through the dream, behind evals | Yes |
| guard: dream push rule | Blocks a push of a dream to any repo but the private one, also after a rename or a cherry-pick, and a run of `publish-dream.mjs` by Claude (except `--dry-run`) | Automatic | The repo is public | Yes |
| `settings.json`: `env` and `permissions` | Serial agents (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1`); the inbox command needs no prompt | Automatic | Parallel agents are the default and would double the cost | Yes |
| `agent-team` CI job | Runs `node --test ".claude/hooks/**/*.test.mjs" "scripts/agent-team/**/*.test.mjs"` | Automatic on every PR | The hooks and scripts run unwatched, so they need tests | Yes |

The hooks take a JSON file as their first argument, so they can be tested outside Claude Code. The tests are in `.claude/hooks/*.test.mjs`; run them with `node --test`.

**Remember:** skills and agents load only when a session starts. Start `claude` in the folder whose `.claude/` has them: main after the merge, or the worktree before it.

## Hooks that run by themselves

| Hook | When | What it does |
|---|---|---|
| guard | Before Edit, Write, Read and Bash/PowerShell | Blocks editing and reading `.env*` (not `.env.example`) and editing `uv.lock`/`package-lock.json`. Blocks commit and push on main. Also blocks edits under `.claude/agent-memory/` unless the branch is `dream/*` |
| clock | After a batch of tool calls; also at your prompt and at the end of a turn, to keep the start time | Adds `elapsed 42 min · week 31 %, stop at 89 %` for Claude, at most every 10 minutes. Also in subagents and in the dream (there: `elapsed 12 min of 45`). A missing or old usage file gives a shorter line, never a block. About 0.65 s per batch on this PC, because Node must start. Why: Claude worked under limits that it could not see. General: the usage file and the stop number are arguments in `settings.json` |
| check-file | After every edit | ESLint `--quiet` on `.ts`/`.tsx` and `py_compile` on `.py`. Errors go back to Claude (exit 2) without blocking. Uses the main folder's `node_modules`/`.venv` when the worktree has none. About 1.2 s per .tsx, 0.16 s per .py |
| playbook-reminder | After edits, and at session start | Reminds the user to log a changed skill, agent, hook or settings.json here. Once per file per session; at session start a summary of what changed. Never blocks. Chosen so the log stays complete without anyone remembering it |
| readonly-git | Before Bash, only in the agents that set it in their frontmatter | Allows only one `git diff`, `git log` or `git show`, split as bash splits it (a quoted `-G "a\|b"` is one argument). The planner, reviewer and dreamer may also run one `node scripts/agent-team/inbox.mjs add\|used` call (their inbox note), also from a subfolder. Every path must be inside the worktree and must not name a `.env` file; it blocks on any error |

How hooks work on Windows:
- They run in Git Bash and get JSON on stdin. `$CLAUDE_PROJECT_DIR` uses forward slashes and points to the folder the session started in, even when you work in a worktree.
- PreToolUse blocks with exit 2 (stderr goes to Claude). PostToolUse with exit 2 only reports.
- Every block names the CLAUDE.md rule it enforces, for example "Branches: never commit or push directly to main".
- Hooks are read when a session starts, so restart the session after changing `settings.json` and check the result with `/hooks`. (An earlier note said changes take effect after a moment: unverified.) New agents and skills also load only when a session starts.

Known gap: `cat .env` through Bash is not blocked. Don't approve commands that read .env.

## Long tasks: compact and notes

From Anthropic's "Effective context engineering" (read 12 Dec 2026): compaction keeps one long conversation going, and notes keep the state of a big task outside the context window, so nothing important is lost when the conversation is summarized or a new session starts.

**When to use what**
- Normal task (one PR, under an hour): nothing extra. `/clear` when it is done.
- Long back-and-forth in one session: `/compact` with a focus when `/context` shows the window filling up, or when old dead ends are in the way.
- Big task over several sessions or many steps (a long goal-driven run (a `/goal` command, unverified), coach level 2, a redesign): a progress file, plus `/compact` when needed.

**Compact**
```
/context
/compact keep the goal, the decisions and why, the files changed, the failing checks and the next step
```
- `/compact` reads the whole conversation, so it costs a big request. Do it at a natural break, not every few minutes.
- Unrelated next task? Use `/clear`, not `/compact`. It costs nothing.
- Rules that must never be lost belong in CLAUDE.md, a hook or a deny rule, not in the conversation: a compaction can drop a sentence.
- `/rewind` (Esc twice) can also summarize only the stale part of a conversation.

**Notes (progress file)**

Once per repo (the file is ignored by git in every worktree):
```
Add-Content <repo>\.git\info\exclude "PROGRESS.md"
```
Put this line in the prompt for a big task (under Context):
```
Keep PROGRESS.md in the worktree root: the goal, what is done (with the evidence: command and result), decisions and why, open problems, and the next step. Update it at every milestone and before you stop. Read it first when you start, after a /compact and in a new session.
```
Continue in a new session:
```
claude
Read PROGRESS.md and continue from the next step.
```
- Read PROGRESS.md yourself before `/open-pr`: it is the best source for the PR description.
- Delete it after merge (`git worktree remove` takes it with the worktree).

## Memory and dreaming

From Anthropic's article on agent memory and "dreaming" (read 13 Dec 2026).

**The idea**
- A memory note is a guess about what a future session will need. Save what was hard to find out or would have to be asked again, not what the code or git already shows.
- Tell Claude what memory is *for*, not how to write it. It picks the format.
- When to write: when asked, or when something is clearly worth remembering. That judgement is left to Claude (how Anthropic guides frontier models). No rule list for what to save.
- Read memory before answering, then treat it as a theory: check it against the code, the logs or the user before acting on it. This nearly doubled the benchmark scores, so it is a section in the prompt template (see "Prompts for Claude Code").
- Dreaming = compute between sessions: re-read old sessions and notes, fix what is wrong or stale, merge duplicates, find patterns across many sessions, and build a small linked wiki.
- A wiki helped most when the agent also had a **search tool** (87% vs 73%).

**Search tool:** a tool the agent calls to fetch only the pieces it needs, instead of loading everything into the context. In Claude Code that is Grep, Glob and Read. In the coach it is `search_research` and `get_history`. For memory it means: keep notes as many small files with clear names, and let Claude search them, instead of one big file that is always loaded.

**In Claude Code now** (built in the `chore/agent-team` branch; see [agent team](agent-team.md))
- CLAUDE.md = rules (always loaded, keep it short). Notes and lessons go in small files under `docs/` that CLAUDE.md points to.
- `/memory` opens the memory files. Agents get their own memory with `memory: project` in the frontmatter: `.claude/agent-memory/<name>/MEMORY.md`, first 200 lines (or 25 KB) loaded at start. Needs auto memory on, and gives the agent Read, Write and Edit.
- **Notes during a session go to an inbox, not to the memory itself.** Each agent appends through `scripts/agent-team/inbox.mjs` (the `inbox` skill): what it judged worth keeping, with evidence (file:line, commit, PR or session), a type (pitfall, pattern, preference, decision) and how sure it is. It also writes one line when a memory note helped or was wrong. The inbox is outside the repo, so notes never get lost with an unmerged branch or cause merge conflicts.
- **Scheduled dream (automatic, local):** the `dreamer` agent runs on Sunday and Wednesday through Windows Task Scheduler (`scripts/register-dream-task.ps1`), on the user's PC. It must run there, because the transcripts only live there (`~/.claude/projects/`); a scheduled task on the web can't see them. `scripts/agent-team/run-dream.mjs` runs it in its own worktree: the dreamer stages files in `.dream/`, and `apply-dream.mjs` copies them. It makes one commit on `dream/<date>`. After a clean run where every gate passed, it opens the PR in the private repo. The user merges it there and runs `publish-dream.mjs`, which checks privacy again before the public push. `run-dream.mjs` has a usage gate that skips the run when the week is nearly used.
- **What the dream does:** checks every inbox note against the code, then builds memory in three layers: events (inbox and transcripts, deleted once read), knowledge (small topic files with claim, evidence and date last checked, linked, and `MEMORY.md` as an index of pointers), and procedures (a lesson that repeats or is costly to forget becomes a proposed rule in the agent file, a skill, a CLAUDE.md line or a hook). Newest evidence wins a conflict, with the reason written down. Notes not used or confirmed in 8 weeks move to an archive. Transcripts catch what the agents forgot to note, especially the user's corrections.
- **Evals decide:** a memory change goes into the PR only if that agent's eval cases don't get worse (see "Agent team").
- **Manual:** `/dream` in a session whenever wanted, e.g. after a big task.
- **Turn off:** disable the task in Task Scheduler. Claude Code's built-in auto-dream keeps tidying the main session's own memory.
- The playbook, workflow and toolkit plan must live in `docs/` so the dreamer reads them.
- Instruction loop: when Claude keeps making the same mistake, change the instruction (CLAUDE.md, skill or prompt), rerun the same task, and keep the change only if the result got better.

**In treningsagent (planned)**
- Coach memory per user: short notes the coach writes with a tool and reads at the start of each turn, next to the profile. Stored only after the user taps Approve.
- A weekly dream job reads recent chats and logs, proposes fixes and patterns ("you skip Monday sessions after hard weekends"), and puts them in the approval inbox. It never overwrites by itself. The user can also start it by hand and turn the weekly run off in settings.
- Needs durable chat storage first (#220). Evals: does the coach use a note, ignore a stale one, and never save without a tap.

## Agent team (part 5, built)

Built in the `chore/agent-team` branch; see [agent team](agent-team.md). The design reasoning below is kept as written. The main session (opusplan) delegates; agents never run in parallel. The agents are in `.claude/agents/`, the skills (`inbox`, `dream`, `scout`, `open-pr`) in `.claude/skills/`, the scripts in `scripts/agent-team/` and `scripts/register-dream-task.ps1`.

| Agent | Model | Tools | What its memory learns |
|---|---|---|---|
| planner | Opus | Read, Grep, Glob, Bash (read-only hook), WebSearch, WebFetch (no Edit) | Architecture choices and why, pitfalls, good sources |
| frontend | Sonnet | Read, Edit, Write, Grep, Glob, Bash; runs without `isolation: worktree` (that option branches from main, not the current branch), DESIGN rules | Component patterns, review findings, design principles, which bold choices the user accepted or rejected |
| backend | Sonnet (Opus for `chat.py` and plan rules) | Read, Edit, Write, Grep, Glob, Bash; runs without `isolation: worktree` | DB patterns, RLS traps, Windows Python, eval numbers |
| reviewer | Opus | Read, Grep, Glob, Bash (read-only hook); no Edit or Write | Recurring bugs, findings the user rejected |
| dreamer | Opus | Read, Write, Grep, Glob, Bash (read-only hook) | Nothing itself: it curates the others. Stages changes in `.dream/`; `apply-dream.mjs` copies them |

**Training (evals that gate memory):**
- Real work is the training data: each PR is labelled for free (merged as is, changed after review, reverted), and review findings and the user's corrections are the answer key. The dreamer turns each new mistake into an eval case (task, commit before, what was right).
- 6-8 cases per agent, run only for agents whose memory changed, old memory against new. Worse = the change is dropped. The PR shows before and after per agent.
- Mostly no judge: reviewer = planted bugs from real findings (found at the right file and line?); backend = the PR's tests pass from the commit before; frontend = hard checks (tokens only, no `font-semibold`, layout tests, contrast) plus a pairwise judge with screenshots; planner = checklist against the merged PR (migration, RLS, tests, risk, the files that changed).

**Design taste:**
- `/scout` once a month: frontend picks 5 sites from Awwwards, Godly and Land-book and writes one principle per site in `docs/design/inspiration.md` (what it does, why it works, which screen it fits, how it stays inside DESIGN.md). Never copies the look.
- New screens: frontend makes a safe and a bold variant with screenshots. The user's pick is the label, so its memory learns that taste.

**Screenshots follow what shows, not the folder (21 Dec 2026, `okt/4`):** the `/open-pr` skill takes screenshots when the change shows in the app, also when only backend code changed (answers, cards, chips), and uses `qa`'s shots from the session. Why: a new card or answer from the backend had no picture in its PR. Reusable.

**Every session ends with its results (21 Dec 2026, `okt/4`):** the last step of `/okt` writes before and after numbers per branch to `docs/results.md`, with misses in, and the chat summary shows the session's rows. Why: the results were spread over eval files, okt files and PRs, and a miss is easy to forget. `/open-pr` updates the file on the `okt/<n>` branch, because the feature PRs open after `/okt` writes it. General: any project with measured work.

**The contract names what fails before (22 Dec 2026, `okt/5`):** the `/okt` skill and its template now have a "Fails before" line, a table of eval cases and a column for optional improvements. `planner` proposes the cases. `/okt` runs the database tests and evals on a local database of its own, gives no PASS while a failed eval run has no label, and tests all branches merged together at the end. Why: a case written after the code proves little, and CI ran the database tests only after the session. Later that day (session 5b): use `evals.triage --check --label <label>` per run, because the check without a label does not see an incomplete run. Reusable.

**The night does not ask, and safety cases run three times (22 Dec 2026, `chore/ship`):** the `/okt` contract has "Decisions likely to come up", which I answer before "go". There is no maximum number of branches: the only limit is the stop at 89 % of the week. It ends with a merge table (which `/ship` reads) and at most 3 new questions. `evals.run` gives a safety case at least three runs, the same number as Nightly evals. Why: two flaky safety cases showed up only after the merge. The rule is in code and not in the skill, so nobody has to remember it. Reusable.

**Case first or build first (23 Dec 2026, `okt/6`):** `/okt`, its template, `planner` and the eval guide now say when an eval case comes before the code: for safety, for a fault that someone has seen, and for a rule with a clear yes or no. Open behaviour is built first, I read 20 to 30 answers, and the cases come from what I mark as wrong. Why: cases that were written in advance for open behaviour passed on the old code and proved nothing (session 5). Reusable: any project with LLM evals.

**A session measures itself (23 Dec 2026, `chore/session-data`):** the last step of `/okt` runs `session-data.mjs`, which reads the transcripts and writes tokens, list price, time and findings per branch to `docs/sessions/data/`. Only the label of a finding is written by hand. Why: `branches.md` mostly said "not recorded", so I could not see which part of `/okt` pays. The saved cost of Claude Code was wrong for session 4, so the script uses tokens and list prices. Reusable, when the price table is kept up to date.

**What a prompt must hold (26 Dec 2026, `chore/prompt-lessons`):** the template, `/okt` and the agents `frontend` and `backend` stop when the same error comes back after two different fixes, not when a check fails twice. `/ship` keeps the old rule, because it works close to production. The template and `/okt` say which tests to run when, and `/okt` checks Docker, the env file, the API, the database, memory and usage before every plan. Why: in session 8 tests took 7.5 of 16.5 hours, and a session stopped on errors with a known fix. Reusable: any long session.

**Wait, do not poll (25 Dec 2026, `chore/okt-waiting`):** the `/okt` skill now waits for a long job to end; a check comes at most every 5 minutes and reads only the last lines. Why: in 24 hours, 17 % of my usage came with 74 polls of up to 40k tokens each. Reusable: any long session.

**`CLAUDE_CODE_DISABLE_SHIP` in `settings.json` (22 Dec 2026, `chore/ship`):** Claude Code reserves the name `ship` for its own skill, which pushes and opens a PR, and does not load a project skill with that name. This setting turns it off, and `/steward` with it. Why: without it, `/ship` in this repo would do the wrong thing. Reusable with the skill.

**A block by Windows does not stop a PR (27 Dec 2026, `fix/windows-block`):** when Smart App Control blocks a file, `pr.mjs checks` marks only eval lint and pytest as "not run here". The test files that can start do run, and typecheck, lint, `npm test` and `next build` go on, because no job on GitHub runs `next build`. `windows-block.mjs` looks at each failed test alone in pytest's JUnit report, so a real failure in the same run still stops. A blocked check is never saved as passed, and the PR lists what did not run. `/ship` merges only when every job, also `backend` and `database`, is green on the exact commit, and it looks again right before the merge. Runs by itself in `/open-pr` and `/ship`. Why: on 27 December Windows blocked a DLL of `psycopg`, and 71 test files could not start. I do not go around the block. Reusable: the block reader for any Python project on Windows; the names of the jobs are per project.

**Scripts use the local database (22 Dec 2026, `chore/ship`):** `backend/db_target.py`; production needs `--prod`, and an unknown flag is refused. Why: `research_load.py --help` once synced production. Reusable: any project whose `.env` is production.

**Memory notes are theories (20 Dec 2026):** the backend and frontend agents now check each note they rely on against the code and record `--helped` or `--wrong` through the inbox, as the reviewer already did. Why: before, only the reviewer recorded use, so the dream could not tell which builder notes helped. `/okt` also puts the line in every builder brief, because an agent file may be read only when a session starts.

**Agent training (21 Dec 2026, `chore/agent-training`):** each changed part, with how to run it, why, and whether it fits the toolkit.
- `readonly-git.mjs` hook: an allowlist. It splits the command the way bash does, so a quoted `-G "a|b"` or an inbox `--text` with a `;` inside quotes is one argument. Outside quotes a word may hold only letters, digits and `. _ / : = @ % + , ^ -`, so globs, braces, `~`, `$` and backslash (which bash expands after the check) block; inside double quotes `$`, backticks and backslash escapes block; a newline blocks anywhere. No git option before the subcommand (`-C`, `-c`, `--exec-path`), and no `--output`, `--ext-diff`, `--textconv` or `--no-index`, abbreviations included. The inbox script must resolve to this project's `scripts/agent-team/inbox.mjs` (also `node ../scripts/agent-team/inbox.mjs` from a subfolder, or the absolute path) and exist. It runs when the file is the program, by name, so an older Node cannot make it allow everything. Runs by itself from the planner, reviewer and dreamer frontmatter; test: `node --test ".claude/hooks/readonly-git.test.mjs"`. Why: the 20 Dec dream lost two `git log -G "a|b"` lookups, and the reviewer, with its shell in `backend/`, could not save its note. Reusable.
- `readonly-git-check.mjs` (the hook's rules; `readonly-git.mjs` only runs them, so the hook file always checks and importing it never skips the check): every path word of diff, log and show (also `rev:path`, `-L ...:path` and a glob pathspec) must resolve inside the worktree, so `git diff <outside path> <path>` (git's implicit `--no-index`, which prints any file), `/dev/null` and `nul` block; no path word may name `.env` or `.env.*` (`.env.example` is fine); `--show-signature` and `%G` in a format (they run gpg) block; the shell itself must be inside the worktree. The hook fails closed: bad stdin JSON, an input without a tool name or any error exits 2, and the frontmatter command ends in `|| exit 2` for a missing `CLAUDE_PROJECT_DIR`, because Claude Code runs the tool on exit 1. Test: `node --test ".claude/hooks/readonly-git.test.mjs"` (pipes JSON on stdin and runs the frontmatter command in Git Bash). Why: reviewer round 2 printed the main folder's `.env` through an allowed `git diff`. Reusable.
- `dreamer` agent: works for five agents (qa too) and says how to quote a `-G` pattern and read an old file, and that `git log -L` with a pattern does not pass the hook (28 Dec: one blocked call kept a whole dream unclean). Reusable.
- `reviewer` and `qa` agents: a must-fix or a FAIL a builder caused becomes a proposed eval case (`inbox.mjs add --kind case`). `planner`: the Bash quoting line. Why: the evals were fixed by hand and did not test the mistakes the agents really make. Reusable.
- `inbox` skill: the `--kind case` command and the subfolder path. `dream` skill: `scope: general | project` on every topic and learned rule, step 5b for cases, a memory folder for an agent that has none. `okt` skill: step 7 proposes a case for each must-fix and FAIL the evaluators did not already propose. Reusable.
- `inbox.mjs --kind case --dim <dim>`; `apply-dream.mjs` checks scope (a body that names a repo file is `project`), merges `.dream/cases/<agent>.json` into the case files (fields `suite`, `dim`, `known_good`; `known_good` must pass its own case; duplicates dropped; at most 12 per agent) and runs the privacy check on each case. Old notes without scope are counted, not rejected, so a dream never fails on them. Reusable.
- `run-dream.mjs`: skips before any worktree when nothing is new; stops at a clean point when `usage.json` rose 5 points during the run (before the dreamer, or between two agents' evals; unevaluated memory is reverted and the inbox stays open); logs each denied call with its command (200 characters); any denied call keeps the run unclean and the inbox open, since a claim the dreamer could not check is not written; evals run one agent at a time; a new case is kept only when it failed on the old memory and passed on the new one, and the report names each case's old and new result and every dropped case; the report gets "General notes, for your toolkit", "Project notes" and "Eval cases". The +5 stop reads the usage that headless Claude Code reports in its `stream-json` output; when there is none, the report says so. Reusable.
- `eval.mjs` and `apply-dream.mjs` (round 2): a run error is `null` in `perCase`, never a fail, and a new case with any null run is dropped as "not evaluated"; `compareAgent` returns an error when every old-memory run errored; a new case's `added` is always the dream's date. Why: a crashed old-memory run read as proof that the case failed before the lesson, and a future date dodged the 12-case cap. Reusable.
- `eval.mjs`: an agent whose cases changed is evaluated too, so a new case runs on the old and the new memory; `run --fresh --show` skips the cache and prints each answer (never stored), to see why a new case passes on the old memory. Reusable.
- `digest.mjs`: an `/open-pr` turn becomes one line with its PR numbers (blocks and corrections stay). Why: on 20 Dec most of the 85k-character digest was `/open-pr` proposals. Reusable.
- `register-dream-task.ps1`: Sunday and Wednesday at 20:00. Register again: `powershell -File scripts/register-dream-task.ps1 -WhatIf`, then without `-WhatIf`. Windows only.

**Eval lessons and promotions (22 Dec 2026, `chore/eval-driven`):**
- `inbox` skill and `inbox.mjs`: two more note types. `eval-lesson` is for a lesson about the coach evals; `promotion` is written only by `backend/evals/promote.py`. Run: `node scripts/agent-team/inbox.mjs add --type eval-lesson ...`. Why: the same judge and fixture faults came back in three sessions. Reusable.
- `dream` skill: an eval lesson becomes a line in `docs/evals/eval-guide.md`, and a promotion note is left to the code. A note that was read and not checked goes in `unread.txt` and stays open (28 Dec). Runs in `/dream`. Reusable.
- `apply-dream.mjs`: allows the eval guide, and moves a proven case from capability to regression after it has read the results files again. Run by `run-dream.mjs`. Why: a model must not decide which tests guard the coach. The pattern is reusable, the paths are for this repo.

**Two loops, both capped:** inner = one task until "Done when" holds, stop after the same failure twice; outer = one week: dream, eval, PR, merge. No unattended loops in between.

## Models: Opus and Sonnet

Every subagent starts with an empty context and reads the files again. Sonnet costs less per token, but delegating too much can use more quota in total. So use Sonnet only where the task is clear.

| How | What it does |
|---|---|
| `/model opusplan` | Opus plans (plan mode, Shift+Tab), Sonnet carries out the plan. Tried 15 Dec on the setup run: plan mode first, approve once, then let it run with one fresh subagent per branch, one after another; keep the PR step for the user. A branch took on the order of 100k tokens. Second data point 15 Dec (merge of origin/main into PR #223, 14 conflicts, #216 check, 26 screenshots): a small share of the week's quota. Sonnet did nearly all of the output tokens, Opus only planned, and nearly all input came from cache |
| STE output style | `~/.claude/output-styles/ste.md` plus `"outputStyle": "STE"` in `~/.claude/settings.json` (set 15 Dec). Explanations follow ASD-STE100; code, commands and file names stay as they are. Reusable in every project |
| `model: sonnet` in an agent's frontmatter | That agent always runs on Sonnet, whatever the session uses |

| Agent | Model | Why |
|---|---|---|
| reviewer | Opus | Review is where a miss costs most. The Sonnet test of the old design-reviewer on 11 Dec was inconclusive: the code was already fixed and the main session filtered the report. Retest cleanly later |
| planner, dreamer | Opus | Plans and memory curation are where mistakes cost most |
| frontend, backend | Sonnet | Build to a clear plan; backend uses Opus for `chat.py` and plan rules |
| database-reviewer | Test before choosing | Same |
| Explore (built-in) | Its own cheaper model | Search and mapping |

- **Sonnet:** search and mapping, and mechanical changes with a clear spec (screenshots, updating tests after a finished plan). Not review, unless a test on a diff with known bugs shows it holds up.
- **Opus:** grilling, plans, design decisions, hard bugs, `chat.py`, the rules and evals.
- **Avoid:** many agents in parallel. That is where the quota goes.

## Plugins

| Command | What it does | When |
|---|---|---|
| `/emil:review-animations` | Reviews animation and motion. Report only | Workout screen, coach orb, sheets. Fixes go on `fix/animation-polish` |
| `grilling` (from mattpocock-skills, `mattpocock-skills:grilling`) | Questions the user until the plan is clear, before any code | Medium-sized tasks |
| claude-md-management | Audits and improves CLAUDE.md | Now and then, when CLAUDE.md has grown |
| claude-code-setup | Suggests hooks, skills and agents for the repo | Already used; run again when needed |
| security-guidance | Warns about dangerous patterns while coding | Always on. LLM review is off (`ENABLE_CODE_SECURITY_REVIEW=0`) |
| humanizer | Makes text sound less AI-written | When writing the README |
| `/egm:egm-review <plan.md>` | EGM: reviewers with fresh eyes read a design document before any code. Add "Uninterrupted mode, consolidated report" to get one report with no stops | Before a session with new tables, limits and several branches. Worth it in session 10: 18 minutes and about 1 % of a week for 37 real findings, 33 of them new, and two would have stopped the first branch. It did not see that the reading itself would fail: only plans that nobody had read showed that |

Install: `/plugin marketplace add <owner/repo>` in one step, then `/plugin install <name>@<marketplace>` in a separate one. Pick user scope to have them in every folder and worktree.

Later: `/egm:egm-brainstorm` and `/egm:egm-draft` for "Papers by training form".

## MCP servers

MCP connects Claude Code to outside services. Every server adds its tool descriptions to the context, so it costs quota even when unused. Keep only the ones you need and turn off the rest.

| Command | What it does |
|---|---|
| `/mcp` | Status, sign-in and tools for each server |
| `claude mcp list` | Lists the servers from the terminal |
| `claude mcp add --transport http <name> <url>` | Adds a server. `--scope user` for all projects, `--scope project` to share it through `.mcp.json` in the repo |
| `claude mcp remove <name>` | Removes a server |

| Server | Status | When it helps |
|---|---|---|
| GitHub | Not needed | `gh` does the same, and `/open-pr` uses `gh` |
| Playwright MCP (`@playwright/mcp`) | Maybe | Lets Claude click around the app itself. PR screenshots use plain Playwright scripts (cheaper) |
| Supabase MCP | Read-only, against a dev project only | Reading the schema and RLS while writing migrations. Never against prod, never with write access |
| context7 | Maybe | Up-to-date library docs (Next.js 16, Tailwind v4) when Claude guesses the wrong API |
| Vercel MCP | Maybe later | Reading deploy logs when a Vercel build fails |

Check the URL and install command in each server's own docs before adding it. Never put keys in `.mcp.json`, since it is committed.

## Local (PowerShell)

| Command | What it does |
|---|---|
| `backend\.venv\Scripts\python.exe -m pytest` | Backend tests. DB tests are skipped locally and run in CI |
| `cd frontend; npm run typecheck; npm run lint; npm test` | Frontend checks |
| `cd frontend; npx next build` | Builds the frontend and catches prerender errors before a PR |
| `backend\.venv\Scripts\python.exe -m evals.run` | Agent evals (from `backend`). `--judge-check` tests the judge |
| `git worktree add <worktrees>\<branch> -b <branch>` | New worktree for a branch (`<worktrees>` is the fixed worktree folder named in CLAUDE.md) |
| `git worktree remove <path>` | Removes the worktree after the merge |

Don't use `uv run` or `pytest.exe`; Windows blocks them. Don't start servers while Claude is switching branches.

## Plugins and skills I considered

| Name | Decision | Why |
|---|---|---|
| claude-md-management | Installed | Scores CLAUDE.md and gives concrete fixes. First audit: 74/100 |
| security-guidance | Installed, LLM review off | The LLM review runs Opus after every turn. The pattern warnings are free |
| claude-code-setup | Installed, used once | Suggested hooks, skills and agents. I picked 4 of them |
| mattpocock-skills (`grilling`) | Installed | Clears up uncertainty before coding |
| emil (Emil Kowalski) | Installed | Animation review with a high bar |
| humanizer | For the README | The text shouldn't sound AI-written |
| marketing skills (coreyhaines31) | Phase 4 | When looking for test users. Free parts only |
| EGM (google/elephant-goldfish-model) | For two big features | Design doc first, then review with no context. Costs quota |
| pr-review-toolkit | Dropped | Starts several agents per run, too expensive for now |
| Superpowers | Maybe later | High quota, overlaps with EGM |
| Ponytail | Maybe later | Always-on hooks, overlaps with /simplify |
| Paperclip | Skipped | Didn't fit the project |
| graphify | Skipped | The repo is small, and it reads every file (quota) |
| founder skills | Skipped | For startup validation, not for this project |
| awesome-design-md | Skipped | The project has its own DESIGN.md |
| Perplexity, Firecrawl | Skipped | Not needed in this project |
| Supabase MCP, new-migration, eval-runner | Skipped | The local DB can't run on this PC |
| frontend-design, commit-commands, context7, Stop hook | Skipped | Little gain for the quota |
| Impeccable (pbakaus) | For the redesign | Good on an existing app: `critique`, `typeset`, `bolder`. `npx impeccable detect app components` found 0 issues on 10 Dec. Never run `document` (it overwrites DESIGN.md), and decline its hook |
| Taste Skill (Leonxlnx) | Maybe for a public showcase | Made for landing pages, not apps |
| Ui Ux Pro Max | Skipped | Ready-made styles and palettes, exactly what anti-slop removes |
| ECC / everything-claude-code (all of it) | Skipped | 72 agents, 328 skills and always-on hooks. Clashes with this setup |
| ECC: `database-reviewer` | Copy the single file | Checks migrations and RLS, since the database can't run locally. Change "Use PROACTIVELY" to "only when asked" |
| ECC: `cost-aware-llm-pipeline` | When eval cost work starts | Cheaper model for simple tasks, budget, caching |
| ECC: `mle-reviewer`, AgentShield | Later | Eval work, and one security scan before the repo is shown off |

## For the toolkit repo: a general part and specific parts

The goal is one repo (a plugin marketplace) with a general part to install in every project, and specific parts to pick by stack. Status: ✓ = in use and tested, ○ = planned, ? = under consideration.

### General part (every project)

| Part | Type | Status | Note |
|---|---|---|---|
| guard (`.env`, lock files, commit/push on main, agent memory off `dream/` branches) | Hook | ✓ | Bring the test cases. Close the `cat .env` via Bash gap first |
| check-file (lint per file) | Hook | ✓ | Make languages and commands configurable |
| readonly-git | Hook | ✓ | Reused by every review agent |
| playbook-reminder | Hook | ✓ | Needs `lib.mjs` too |
| `/open-pr` with board, labels and checks | Skill | ✓ | Read labels, milestones and board ids from a config file, not hard-coded |
| screenshots and a real run in the PR | Skill step | ○ | |
| reviewer (replaces code-reviewer and design-reviewer) | Agent | ✓ | Fresh context, report only, DESIGN rules for frontend diffs |
| planner | Agent | ✓ | Opus, read-only, web search |
| dreamer + `/dream` + agent inbox + memory guard | Agent, skill, hook | ✓ | Local run twice a week, one PR, evals decide (built; see [agent team](agent-team.md)) |
| `/scout` | Skill | ✓ | Web/UI part: design principles, never a copied look |
| STE output style | Setting | ✓ | `~/.claude/output-styles/ste.md`, user scope |
| Prompt template (Goal, Why, Starting point, Done when, Budget, Hard limits) | Doc | ✓ | `docs/prompt-template.md` |
| CLAUDE.md template (Branches, Commits, PR, Board, Secrets, Servers, Language) | Doc | ✓ | |
| This file as a template | Doc | ✓ | |
| `grilling`, claude-md-management, security-guidance (patterns) | Plugins | ✓ | Point to them, don't copy |
| `/simplify`, `/security-review` | Built-in | ? | Fixed step before `/open-pr`, depending on the slop check in the plan |
| `opusplan`; `model:` per agent after a known-bug test | Setting | ○ | Opus plans, Sonnet carries out |
| AgentShield | Scan | ○ | Once before a repo goes public |

### Web app and UI (Next.js, Tailwind)

| Part | Type | Status | Note |
|---|---|---|---|
| DESIGN.md template with anti-slop rules | Doc | ✓ | Scale, tokens, one accent, copy rules |
| reviewer (frontend part) | Agent | ✓ | Reads its rules from DESIGN.md, so the setup fits any project; the rules are app-specific. Opus |
| spacing and style-guard tests | Tests | ✓ | `tests/spacing.test.ts`, `tests/style-guard.test.tsx` |
| Emil (`/emil:review-animations`) | Plugin | ✓ | |
| Impeccable | Plugin | ? | For a redesign |
| Starter: Next.js + Supabase + Vercel | Template | ○ | Auth, RLS and deploy working from the first commit |
| Playwright MCP, context7 | MCP | ? | |

### Database (Supabase/Postgres)

| Part | Type | Status | Note |
|---|---|---|---|
| database-reviewer | Agent | ○ | From ECC, only when asked |
| Rule: Claude never runs migrations | CLAUDE.md + `/open-pr` | ✓ | |
| CI that tests the DB on every PR | GitHub Actions | ○ | |
| Supabase MCP, read-only | MCP | ? | Dev project only |

### AI agents and LLM apps

| Part | Type | Status | Note |
|---|---|---|---|
| Eval setup (cases, Haiku judge, `--judge-check`) | Code | ✓ | Generalise into a template |
| cost-aware-llm-pipeline | Skill | ○ | Model choice, budget, caching |
| mle-reviewer | Agent | ○ | Evals, reproducibility |
| claude-api | Built-in skill | ? | Model ids, prices, caching. Check with `/` whether your version has it |
| EGM | Plugin | ○ | Design doc first for big features |
| Memory + dream job | Pattern | ✓ | Agent notes read first, then checked; regular review proposes fixes |
| `/dream` | Command | ✓ | Weekly review of agent memory, CLAUDE.md, docs, lessons; proposes edits |

### Windows

| Part | Type | Status | Note |
|---|---|---|---|
| Python via `.venv\Scripts\python.exe -m` | Rule | ✓ | Smart App Control |
| No heredocs or piped stdin | Rule | ✓ | |
| Worktrees in a fixed folder + `/add-dir` | Rule | ✓ | |

When you add something new: put it in the right table here and in its table further up.

## CLAUDE.md: what it contains

The root CLAUDE.md loads in every session. `frontend/CLAUDE.md` imports `@AGENTS.md`, so the Next.js 16 warning actually reaches Claude. Claude Code doesn't read AGENTS.md on its own. `docs/prompt-template.md` is imported with `@docs/prompt-template.md`.

| Section | Rules |
|---|---|
| Overview | One line about the project and where things live (README, DESIGN.md, docs/) |
| Branches | Own branch from main for everything, never commit on main. Worktrees under `<worktrees>\<branch>`. New worktree: `npm ci` in frontend, the main folder's venv, the user copies `.env.local` |
| Commits | Small commits with a subject line and a short body. Before a commit: the tests for what changed. Once before the branch is finished: the full checks (venv pytest, typecheck, lint, test, build) |
| Pull requests | English title with no prefix, the PR template (What, Why, How it was tested, Screenshots, Follow-ups), one type label plus area and sport labels, `--assignee @me`, milestone. Merge only when the user says so, with a merge commit |
| Project board | Every issue on "Treningsagent roadmap" with Status, Priority, Size and Phase. A PR that closes an issue stays off the board |
| Secrets | Never print or commit secrets. `.env` is gitignored |
| Servers | Stop every server you start |
| Language | English in code, commits, PRs and UI |
| Design | Read DESIGN.md before UI decisions |
| Claude Code setup | What is in `.claude/`, and how to use `/open-pr` and the reviewer |

## Lessons for the next project

**Setup**
- Write CLAUDE.md early, and let hooks enforce the rules that cost the most when broken (commit on main, .env, lock files). A rule Claude only has to remember slips eventually.
- Make a skill manual-only (`disable-model-invocation: true`) when it does something outward-facing, like pushing or opening a PR.
- Write one short prompt template (Goal, Why, Starting point, Done when, Budget, Hard limits) and import it from CLAUDE.md. Give a goal and a reason, not steps: rules that are too strict put a ceiling on the model.
- Pick plugins by quota. Anything that runs after every turn or starts many agents gets expensive fast.
- Use worktrees from day one. Decide the folder once and write it into CLAUDE.md.
- Worktrees outside the repo folder need `claude --add-dir <folder>`, or Claude can't edit there.
- Create worktrees from `origin/main` after `git fetch origin`, not from the local `main`. On 15 Dec the local main was 12 PRs behind (#210), so PR #223 got conflicts in 14 files and the agent saw old code.
- Check a plan against main before running it. On 15 Dec the setup part assumed an open PR (#219 was already merged) and that Claude could start `/open-pr` (it can't: `disable-model-invocation`).
- Skills with `disable-model-invocation: true` can't be preloaded into an agent.
- Auto mode blocks a subagent from editing CLAUDE.md and the files that steer Claude ("Undermining Oversight", 15 Dec). Do those edits in the main session and approve them yourself.
- Take PR screenshots from `next build` + `next start`, not the dev server: the dev server puts a badge in every shot.
- Contextual retrieval is search in your own documents (context added to each chunk, then embeddings + BM25), not web search. Web search is WebSearch and WebFetch.
- Agent memory kept in the repo travels with the branch. Let agents write to an inbox outside the repo, and let the dream update the memory on its own branch.

**Windows**
- Smart App Control can block `uv run`, `pytest.exe` and DLLs like psycopg. Run Python through `.venv\Scripts\python.exe -m`. Never turn off Smart App Control; it can't be turned back on.
- No heredocs or piped stdin in commands. One such command hung for 3 hours.
- Never give Claude read access everywhere. Use `/add-dir`.

**Testing and review**
- Review that only reads code misses things. Screenshots showed that Tailwind v4 uses the CSS properties `translate` and `scale`, so `transition-transform` never animated the sheet, not even on main.
- Run `next build` before a frontend PR. Typecheck, lint and tests don't catch prerender errors.
- Test with deliberate errors (ESLint, py_compile, a planted mistake for the eval judge) and show that the check actually fired. Green can mean nothing was checked.
- The Edit tool checks that the file exists before the hook runs. Test blocks with Read and Write.
- Run the review skills (the reviewer, Emil) before and after a design change, and put the counts in the PR.

**Quota**
- `/clear` between unrelated tasks; `/usage` and `/context` to keep track.
- Test a cheaper model on a diff with known bugs before switching an agent, in a worktree checked out at that commit, so the fixes aren't there yet.
- Read a subagent's own report, not only the main session's summary of it. On 11 Dec the summary dropped the reviewer's mention of the hero skeleton, and I nearly drew the wrong conclusion about Sonnet.
- Build once at the end, not before every commit.
- What made Sonnet cheap on 15 Dec: one goal prompt with a clear "Done when" (no back-and-forth), a mechanical rule to apply ("take main's side, then re-apply the branch's rules"), deterministic checks (typecheck, lint, tests, build) as the judge instead of a model, and one long session so the 1h prompt cache stayed warm (nearly all input was cache reads). The one cache miss came from switching model (plan -> build), which re-caches the context once; that is fine.
- `/usage` shows "what's contributing": general-purpose subagents inherit the session model (Sonnet under opusplan), so a high share there just means the real work ran there. Don't move code work to Haiku. Do turn off unused skills (they added thousands of tokens to every request).
- `/skills` turns skills off in Claude Code only (arrow keys + space); claude.ai-synced skills stay on in claude.ai chats. On 15 Dec I turned off 14 synced skills and kept skill-creator. Plugin skills are managed via `/plugin`.

## Prompts for Claude Code

Follow `docs/prompt-template.md` (from 11 Dec): **Goal, Why, Starting point (optional), Done when, Budget**, optional Context, and the Hard limits with their reasons. Claude chooses the way.

- No fixed steps, no review after every step, no "double-check" orders, no brainstorm, no severity tags.
- Want more thinking? Raise the effort instead of adding instructions.
- Bigger task: a goal-driven run (a `/goal` command, unverified) with the goal, plus a time and usage budget so the model doesn't hold back to save quota. Unsure how big the budget should be? Ask Claude to estimate it first.
- Bigger task: always add the **Memory** section: `Before you start, read the memory files that bear on this task (CLAUDE.md, docs/, and PROGRESS.md or docs/lessons.md when they exist). Treat what they say as theories: check each one you rely on against the code, tests or logs, and tell me which ones turned out wrong or stale.` Telling Claude to read its memory before answering and then explicitly test its theories nearly doubled the benchmark scores in Anthropic's memory/dreaming article.
- Fixed steps only where mistakes are costly or can't be undone (secrets, migrations, push and PR).
- The user's ideas are a **starting point**, not a decision (from 15 Dec). The template's "Starting point" section says: if Claude finds a clearly better way, it uses it and gives the reason in the plan or summary. Goal, Done when and Hard limits stay fixed. With plan mode the user sees the change before anything is built.
