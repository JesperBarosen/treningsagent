# Toolkit plan: a reusable Claude Code setup for new projects

A plugin repo to build **after treningsagent**, so a new web app or AI app starts with these agents, skills, hooks and workflow from day one. Update this file while working on treningsagent: when something works, write it under "Lessons"; when something is missing, add it to the agents below. Related notes: [playbook](claude-code-playbook.md), [workflow](workflow.md), [agent team](agent-team.md).

Started 13 December 2026. Status on 15 December: the agent team (planner, frontend, backend, reviewer, dreamer) is built in the `chore/agent-team` branch (see [agent team](agent-team.md)); the plan below keeps the design reasoning.

## Contents

- [Goal](#goal)
- [Structure: agents hold the skills](#structure-agents-hold-the-skills)
- [The agents](#the-agents)
  - [frontend](#frontend)
  - [backend](#backend)
  - [docs](#docs)
  - [reviewer](#reviewer)
- [Memory and dreaming](#memory-and-dreaming)
- [Hooks (always on, no agent)](#hooks-always-on-no-agent)
- [Commands the user starts](#commands-the-user-starts)
- [Repo layout](#repo-layout)
- [Open questions to test](#open-questions-to-test)
- [Lessons from treningsagent](#lessons-from-treningsagent)
- [Build order](#build-order)

## Goal

- Start a new project and have a good setup in minutes, not days.
- Few agents with clear jobs. Each agent brings its own skills, so the main session stays small and cheap.
- Rules that must never be skipped are hooks. Know-how is skills. Fixed workflows are commands.
- A general part for every project, and specific parts per project type (web/UI, database, AI agent).

## Structure: agents hold the skills

```
main session (plans, writes most of the code, decides)
├── frontend agent  → UI skills
├── backend agent   → API, database and AI skills
├── docs agent      → writing skills (still needed next to planner? test it)
├── planner agent   → planning + web search (read-only)
├── reviewer agent  → review skills (read-only)
└── dreamer agent   → weekly memory curation, local, one PR
hooks: run on every session, whatever the agent
commands: /open-pr, /new-project, /progress, /dream
memory: CLAUDE.md (rules) + small notes in docs/ (searched, not always loaded)
```

How it works in Claude Code (checked 13 Dec 2026, code.claude.com/docs/en/sub-agents):
- An agent is a file in `agents/` with frontmatter. `skills:` lists skills that are **preloaded** into that agent's context when it starts. Only that agent gets them.
- Other useful fields: `model` (sonnet/opus/haiku), `tools` and `disallowedTools`, `hooks` (only while that agent runs), `effort`, `memory`, `maxTurns`.
- Claude picks an agent from its `description`, or the user calls it with `@agent-<name>`. Keep descriptions short: they cost tokens in every session.
- Each agent starts with an empty context and uses its own tokens. So **4 working agents maximum** (planner, frontend, backend, reviewer), each for work that is big enough or needs fresh eyes. The dreamer is a fifth agent but never works on a task: it only runs weekly. Docs is the candidate to drop now that the planner exists (see open questions).
- Edits to CLAUDE.md, agent files, hooks and settings happen in the main session with the user's approval. Auto mode blocks a subagent from changing the files that steer Claude ("Undermining Oversight", 15 Dec), and that block is right.

## The agents

### planner
- **Job:** plans for big or risky tasks, before any code: which files, migrations, risks, tests, and the facts from outside (libraries, APIs, security).
- **Model:** opus.
- **Tools:** read-only (Read, Grep, Glob) plus WebSearch and WebFetch. No Edit.
- **Memory:** architecture choices and why, pitfalls, good sources (link, date, what it was used for).
- **Why its own agent:** it searches the web so frontend and backend don't, and it starts clean, so a plan isn't shaped by the code half-written in the main session.
- **From treningsagent:** plan mode + opusplan, grilling, EGM for big features.

### frontend
- **Job:** UI work and checking it: components, layout, motion, screenshots.
- **Model:** sonnet for building to a clear plan; opus for design choices.
- **Skills:** design rules (from DESIGN.md "Defaults we avoid"), Playwright screenshots (dark mode, 375 + 1280 px), accessibility basics.
- **Third-party skills:**
  - **Emil Kowalski** (`emil`): animation and UI-detail reviews and fixes.
  - **Impeccable**: critique, typeset, bolder, for redesigns. Never run its `document` command (it overwrites DESIGN.md), and decline its hook.
- **From treningsagent:** the earlier design-reviewer agent, DESIGN.md, `next build` before a PR, screenshot prefs.
- **Design taste:** `/scout` once a month turns 5 sites (Awwwards, Godly, Land-book) into principles in `docs/design/inspiration.md`, never a copied look. New screens get a safe and a bold variant; the user's pick is the label its memory learns from.
- **Screenshots:** from `next build` + `next start`, not the dev server (it adds a badge).
- **Isolation:** it runs without `isolation: worktree`, because that option branches from main, not from the current branch.

### backend
- **Job:** API, database, the agent loop.
- **Model:** sonnet; opus for `chat.py` and plan rules (where the hard bugs are).
- **Skills:** migration rules (RLS on every table, no default grants, never run migrations), API patterns, claude-api (only here, not in the main session), evals (before/after on agent changes), append-only session pattern.
- **From treningsagent:** CI database tests, #221 (append-only session, request view), eval runner with baseline.
- **Isolation:** like frontend, it runs without `isolation: worktree`.

### docs
- **Job:** README, `docs/*.md`, architecture, CHANGELOG, PR descriptions. Not CLAUDE.md: auto mode blocks a subagent from editing it, so CLAUDE.md changes stay in the main session.
- **Maybe drop:** the planner writes design docs and the main session writes the rest. Keep docs only if a test shows it saves usage or writes better.
- **Model:** sonnet.
- **Skills:** writing style (plain English, short sentences), architecture doc template, CLAUDE.md management, playbook logging.
- **From treningsagent:** prompt template, architecture doc, PR template, claude-code-playbook.md.

### reviewer
- **Job:** fresh eyes before a PR: correctness, CLAUDE.md rules, and for frontend diffs every rule in DESIGN.md. Report only, changes nothing.
- **Model:** opus (built as `.claude/agents/reviewer.md`); test a cheaper model on a known-bug diff before switching.
- **Tools:** read-only (Read, Grep, Glob, one `git diff`).
- **Skills:** code review checklist, security review, design rules (shared with frontend).
- **Third-party skills:** **EGM** review (`egm-review`): reviews a design doc with no context, before code is written. EGM's brainstorm and draft steps stay in the main session, because that is where the user plans with Claude.
- **From treningsagent:** the design-reviewer (now removed) and the planned code-reviewer became this one agent.
- **Memory:** recurring bugs and the findings the user rejected.

### dreamer
- **Job:** once a week, curate every agent's memory. Reads the inboxes, the transcripts since last time, the memories, CLAUDE.md, `docs/` and the lessons. Checks each note against the code, merges, links, forgets what wasn't used in 8 weeks, and proposes rules, skills or hooks for lessons that repeat.
- **Model:** opus.
- **Tools:** read and search tools. It stages its changes in `.dream/`, and `scripts/agent-team/apply-dream.mjs` copies them into the agent memories and `docs/lessons.md` on a `dream/` branch.
- **Output:** one PR with before and after eval numbers per agent. Merging is the user's approval. It never touches CLAUDE.md, skills, hooks or settings itself, and it changes an agent file only inside its `learned` block; it proposes the rest in the commit message for the user to make.
- **Runs:** locally (the transcripts only live on the user's machine), weekly through the OS scheduler (`scripts/register-dream-task.ps1`, `scripts/agent-team/run-dream.mjs`), or `/dream` by hand. A usage gate skips the run when the week is nearly used.
- **Why its own agent:** working agents only see one task. The dreamer sees all of them, so it finds the patterns and moves a lesson from one agent to another.

## Memory and dreaming

From Anthropic's article on agent memory and "dreaming" (read 13 Dec 2026).

- **What memory is for:** a note is a guess about what a later session will need. Save what was hard to find out or would have to be asked again, not what the code or git already shows. Tell Claude this goal, not a format. Claude writes a note when asked or when something is clearly worth remembering; the judgement is left to Claude, with no list of what to save.
- **Read first, then test:** a session reads the notes before it starts, and treats them as theories to check against the code. Nearly doubled benchmark scores, so the prompt template in `templates/` gets a Memory section for big tasks, and `/progress` resumes with "read, check, then continue".
- **Small files + search:** CLAUDE.md holds only the rules. Notes go in small, clearly named files under `docs/` (lessons in `docs/lessons.md`) that Claude finds with Grep and Glob. A wiki helped most when the agent could search it (87% vs 73%).
- **Agent memory:** each agent keeps its own memory with `memory: project` (`.claude/agent-memory/<name>/`). During a session it only appends notes to an inbox outside the repo (through `scripts/agent-team/inbox.mjs`), with evidence, a type and how sure it is, plus a line when a memory note helped or was wrong. The memory itself changes only on `dream/` branches (guard hook), so notes never get lost with a branch or cause merge conflicts.
- **Three layers:** events (inbox, transcripts) become knowledge (small topic files with claim, evidence, date checked, linked; `MEMORY.md` = index), and lessons that repeat become procedures (agent rules, skills, CLAUDE.md lines, hooks). The dream applies only the agent rules; skills, CLAUDE.md lines and hooks are proposals in its report.
- **Evals decide:** a memory change stays only if that agent's eval cases don't get worse. Cases come from merged PRs and review findings, 6-8 per agent, run only for agents that changed.
- **`/dream`:** the dreamer agent (Opus) reads the inboxes, the transcripts since last time, every agent's memory, CLAUDE.md, `docs/` and the lessons. It checks each note against the code, merges, links, forgets what wasn't used for 8 weeks, and proposes rules or hooks for lessons that repeat. One commit. After a clean run where every gate passed, it opens the PR in a private repo itself; otherwise the commit stays local, and the user fixes it and sends it there. Merging is the approval. Then the user makes it public with a script that checks privacy again.
- **As built in treningsagent** (details in [agent-team.md](agent-team.md)): `run-dream.mjs` owns the run (off switch, usage gate, worktree, budget cap, one commit). `digest.mjs` shrinks the transcripts first, so the dreamer reads about 100 KB, not tens of MB. The dreamer writes only into `.dream/` in its worktree, because `.claude/` is a protected path. `apply-dream.mjs` then copies the files behind an allowlist, a privacy check (no personal paths, no copied transcript text) and a link check; an agent file may change only inside its `learned` block. `eval.mjs` compares old and new memory for each changed agent with cached regex checks, and the change is reverted if the drop repeats. Notes unused for 8 weeks go to `archive.md` only if their agent ran 3 or more times meanwhile. Skill, `CLAUDE.md`, hook and settings changes stay proposals in the report, and `apply-dream.mjs` rejects them. The report also proposes changes to `/dream` itself.
  - **Automatic:** Windows Task Scheduler (or cron/launchd) runs the dream weekly in its own worktree. It must run locally: the transcripts only live on the user's machine, so a scheduled task on the web can't see them.
  - **Manual:** `/dream` any time, e.g. after a big task.
  - **Off switch:** disable the scheduled task. A usage gate also skips the run when the week is nearly used.
  - `/new-project` asks whether to set up the weekly run.
- **Instruction loop:** when Claude repeats a mistake, change the instruction (CLAUDE.md, skill, prompt), rerun the same task, and keep the change only if the result improved.

## Hooks (always on, no agent)

| Hook | Event | Does |
|---|---|---|
| guard | PreToolUse | Blocks `.env`, lock files, commit/push on main |
| check-file | PostToolUse | Lint or compile the one file that changed |
| playbook reminder | PostToolUse | Reminds the user to log new skills/hooks/agents |
| guard: agent memory | PreToolUse | Blocks edits to `.claude/agent-memory/` except on `dream/` branches; agents write to their inbox instead |
| readonly-git | PreToolUse | In the read-only agents only: one `git diff`/`log`/`show`, and for planner, reviewer and dreamer one `node scripts/agent-team/inbox.mjs add\|used` call |
| (idea) context warning | UserPromptSubmit | Says "consider /compact or PROGRESS.md" when context is large |

## Commands the user starts

| Command | Does |
|---|---|
| `/open-pr` | Checks, build, reviewer agent, screenshots, PR template, labels, board. Waits for OK |
| `/new-project` | Sets up worktrees, CLAUDE.md, DESIGN.md stub, hooks, CI for a new repo |
| `/progress` | Creates or updates PROGRESS.md for a long task |
| `/dream` | Runs weekly by itself (can be turned off), or by hand: the dreamer curates every agent's memory, checks it with evals and opens one PR |
| `/scout` | Monthly: design principles from award sites into `docs/design/inspiration.md` |

## Repo layout

```
toolkit/
├── .claude-plugin/plugin.json
├── agents/        planner.md  frontend.md  backend.md  reviewer.md  dreamer.md  (docs.md if it earns its place)
├── skills/        general/  web-ui/  database/  ai-agents/  writing/
├── hooks/         guard  check-file  playbook-reminder
├── commands/      open-pr  new-project  progress  dream  scout
├── output-styles/ ste.md (user scope, optional)
├── templates/     CLAUDE.md  DESIGN.md  prompt-template.md  pr-template.md  workflow.md
└── README.md      install, what is in it, how to turn parts on and off
```

Shipped as a plugin marketplace, so a project installs only the parts it needs.

## Open questions to test

- [ ] Can an agent preload plugin skills (Emil, Impeccable, EGM) by name, and what is the exact name (with the plugin prefix)? Skills marked `disable-model-invocation: true` can't be preloaded, so check each one.
- [ ] Can the plugin stay disabled in the main session while the agent still loads its skills? If not, the savings from moving them into agents are smaller.
- [ ] Do skills that only an agent preloads still add their description to the main session? If yes, can they be kept out of the main session's listing?
- [ ] Is it cheaper for the main session to code and agents only to review, or to hand whole tasks to frontend/backend?
- [ ] Sonnet vs opus per agent: test each on a diff with known bugs first.
- [ ] Does `memory: project` on an agent help it remember project rules between sessions? Measure with the eval cases, old memory against new.
- [ ] Is the eval check on memory changes worth its usage, or is a weekly human review of the dream PR enough?
- [ ] Is `project` memory safe in public repos? The dreamer must never copy raw transcript text.
- [ ] Is a docs agent still needed when a planner exists?
- [ ] Does `/dream` find real problems in treningsagent's CLAUDE.md, docs and lessons? Try it by hand first before making it a command.
- [ ] How often should `/dream` run before it costs more than it saves?
- [ ] Windows: how do hooks run (shell), and do they work the same on macOS/Linux?

## Lessons from treningsagent

Add a dated line when something is learned. Keep each line short.

- 2026-12-08: hooks for rules that must never be skipped (guard, per-file lint) work better than lines in CLAUDE.md.
- 2026-12-10: a review agent that only reads code misses visual bugs; screenshots caught the Tailwind v4 translate/scale bug.
- 2026-12-11: read the agent's own report, not the main session's summary of it.
- 2026-12-12: the claude-api skill used a large share of a week's usage. Load it only where it's needed (backend agent).
- 2026-12-12: skills + MCP added thousands of tokens to every request. Turn off what a project doesn't use.
- 2026-12-12: `/clear` or a new session per task saves more than anything else.
- 2026-12-12: test API assumptions against the real API (#221: clear_thinking alone failed the prefix check).
- 2026-12-13: memory works best as small searchable notes that are read first and then checked, plus a regular review that fixes them (memory/dreaming article).
- 2026-12-15: `disable-model-invocation` on `/open-pr` means only the user opens PRs, which is right; such skills can't be preloaded into agents.
- 2026-12-15: agent memory in the repo travels with the branch. Use an inbox outside the repo and let the dream change memory on its own branch.
- 2026-12-15: dreaming over transcripts must run locally; web tasks only see the repo.
- 2026-12-15: train agents on real work: merged PRs, review findings and the user's corrections are free labelled data.
- 2026-12-15: auto mode blocked a subagent from editing CLAUDE.md and the prompt template ("Undermining Oversight"). Files that steer Claude are changed in the main session, with the user's OK.
- 2026-12-15: the Memory section in the prompt caught two wrong facts in a prompt (a test file that didn't exist, the wrong class name). Read first, then check, works.
- 2026-12-15: opusplan on a setup run: plan mode, approve once, one fresh subagent per branch in turn, PR step kept for the user.
- 2026-12-15: opusplan merge of origin/main into a stale PR (14 conflicts) cost a small share of the week: Sonnet did nearly all of the output, with almost all input read from cache. Recipe for cheap Sonnet: clear Done when, a mechanical rule, deterministic checks as judge, one warm session.
- 2026-12-15: STE output style in user scope makes every explanation short and plain; code stays unchanged. Goes in the general part.
- 2026-12-15: an inner corner is the outer radius minus the gap (12 - 4 = 8). Put it in the design rules template.

## Build order

1. Finish treningsagent features, keep adding lessons here.
2. Copy what already works (hooks, open-pr, reviewer, templates) into the repo, general part first. Add `/dream` once the manual dream pass has proved useful.
3. Write the agents, one at a time, each tested on a real task (the treningsagent versions are built; see [agent team](agent-team.md)).
4. Answer the open questions above with measurements.
5. Try the toolkit on a small new project (a public showcase site), then fix what was missing.
