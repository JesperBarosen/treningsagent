# The agent team

Five agents help build this app. Each has its own memory. A job on Sunday and Wednesday evening, the dream, turns what the agents learned into better memory. Evals decide whether a memory change stays. This page explains the setup, the reasons, and how to turn each part off.

Related: [claude-code-playbook.md](claude-code-playbook.md) (every tool, one line each), [workflow.md](workflow.md) (how a task flows), [toolkit-plan.md](toolkit-plan.md) (the reusable version), [skills-guide.md](skills-guide.md) (skills per agent).

## Contents

- [Who does what](#who-does-what)
- [The work split](#the-work-split)
- [Memory and dreaming](#memory-and-dreaming)
- [How the agents get better, and how to see it](#how-the-agents-get-better-and-how-to-see-it)
- [What costs quota, and the caps](#what-costs-quota-and-the-caps)
- [Safety rules](#safety-rules)
- [How to turn each part off](#how-to-turn-each-part-off)
- [Choices that differ from the first design](#choices-that-differ-from-the-first-design)

## Who does what

| Agent | Model | Tools | Job | Why this model and these tools |
| --- | --- | --- | --- | --- |
| `planner` | Opus | Read, Grep, Glob, read-only Bash, WebSearch, WebFetch | Compares designs when a choice touches several parts and the reading is large. Keeps good sources. | A wrong plan costs the most, so it gets the strongest model. It cannot write, so it cannot start the work by accident. Web tools are only here. |
| `frontend` | Sonnet | Read, Edit, Write, Grep, Glob, Bash | Builds a large change to the screens, to `frontend/DESIGN.md`. For a new screen it first returns a safe and a bold mockup. | The rules are written down, so a cheaper model follows them. The pick between the two mockups is saved as a taste signal. |
| `backend` | Sonnet (Opus for `backend/chat.py` and the plan rules) | Read, Edit, Write, Grep, Glob, Bash | Builds a large change to routes, tools, tests and migration files. Never applies a migration. | Most backend work is clear. The agent loop and the plan rules are where a mistake is costly, so the main session passes `model: opus` there. |
| `reviewer` | Opus | Read, Write (only in `.qa/`), Grep, Glob, read-only Bash | Reviews a diff with a fresh context: bugs, `CLAUDE.md` rules, and `DESIGN.md` for frontend changes. Replaces `design-reviewer`. | A second opinion is worth most when it is strong and has not seen the author's reasoning. It cannot edit, so it only reports. |
| `qa` | Sonnet | Read, Write (only in `.qa/`), Grep, Glob, Bash | Tests the running app and named coach evals against a contract, and grades each criterion PASS or FAIL with evidence. | A cheap model is enough when the bar is strict and written down. It cannot edit, so it cannot make its own test pass. |
| `dreamer` | Opus | Read, Write (only in `.dream/`), Grep, Glob, read-only Bash | Turns inbox notes and a transcript digest into memory. Runs only inside the dream. | Memory is read by every later session, so quality matters more than cost here. |

**Effort.** Each agent file has its own `effort`: `planner` high, all others medium. Without it, an agent takes the level of the turn that starts it, so a builder in a high plan turn would also run at high. `/okt` passes `effort: high` for one builder and reviewer run when the branch touches `backend/chat.py`, the plan rules, a migration, security or `.claude/`. `/okt` itself plans at high and builds at medium, and `/deep` is one turn at high that Claude also starts itself. Never set `CLAUDE_CODE_EFFORT_LEVEL`: it overrides all of this. Checked on 23 December 2026 with the hook input: every level was as written here.

Every agent except the dreamer has `memory: project`: its memory is `.claude/agent-memory/<agent>/MEMORY.md` plus topic files. Claude Code loads the first 200 lines of `MEMORY.md` into the agent's context. The agents have no `Agent` tool, so they cannot start other agents.

## The work split

- **The main session does the work itself** when it takes a handful of tool calls. A subagent starts with an empty context and reads everything again, so it pays only for a large task that is independent of the rest. In Anthropic's test of agent harnesses (December 2026), required delegation cost 55 % more without better results.
- **It delegates a large, clear task** to `frontend` or `backend`, with a goal, the files to read and a definition of done. Then it reads the agent's own report, not a summary of it.
- **`reviewer` runs before `/open-pr`**, on the whole branch diff. The user starts it.
- **Agents never run in parallel.** `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1` in `.claude/settings.json` enforces this. Two agents on one branch would edit the same files, and each would pay for its own context.
- **Agents work in the session's worktree.** They do not use `isolation: worktree`: that option branches from `main`, so the agent would not see the feature branch.
- **Files that steer Claude** (`CLAUDE.md`, `.claude/agents/`, hooks, `settings.json`) are edited in the main session. Auto mode can block a subagent that edits them.

## A session with /okt

`/okt <session prompt>` splits a session into three roles that hand over through files. One worktree holds the session (started with `Start-Okt`, which copies the env files), and the feature branches are stacked in it with `git switch -c`. A worktree per branch would have no env files, so no eval and no real run would work there.

1. **Plan.** The main session writes `docs/sessions/okt-<n>.md` (untracked until the end, then committed on `okt/<n>`): the branches and a contract for each, with criteria tagged `check`, `qa` or `eval`, and the decisions that will probably come up. The user answers those and says go.
2. **Build.** The main session builds a small branch itself. A branch that needs a lot of context gets a fresh builder with only the contract and the files to read.
3. **Evaluate.** `reviewer` grades the code and `qa` grades the running app, both with a fresh context. A FAIL starts a fix round, at most two. A PASS is committed and reported in the okt file.

The state is in the files, so a compaction loses nothing. `pr.mjs checks` does not run a check again on files that already passed it, whoever asks. The criteria exist before the build, so the evaluators cannot bend them to the result. Evidence (reports and screenshots) is in `frontend/.qa/<branch>/`, outside git. The harness does not push. `/ship` does: it takes the branches to `main` in the order of the merge table, with the user's word at each step that cannot be undone, and puts the screenshots on the `pr-screenshots` branch.

## Memory and dreaming

```mermaid
flowchart TD
    task["Agent works on a task"] -->|"inbox.mjs add / used<br/>(evidence required)"| inbox[("Inbox<br/>~/.claude/agent-inbox<br/>outside the repo")]
    transcripts[("Transcripts<br/>~/.claude/projects<br/>only on this PC")] -->|"digest.mjs<br/>drops tool output"| digest["Digest<br/>about 100 KB"]
    sched["Windows Task Scheduler<br/>Sunday and Wednesday 20:00, or /dream by hand"] --> run["run-dream.mjs<br/>off switch, usage gate, skip if nothing new, worktree dream/date"]
    inbox --> run
    digest --> run
    run -->|"claude -p /dream<br/>budget capped"| dreamer["Dreamer agent<br/>checks each claim against the code"]
    dreamer -->|"stages files in .dream/"| apply["apply-dream.mjs<br/>allowlist, privacy check, link check"]
    apply --> eval{"eval.mjs<br/>old memory vs new memory<br/>per changed agent"}
    eval -->|"not worse"| keep["Kept"]
    eval -->|"worse, twice"| drop["Reverted"]
    keep --> commit["One local commit on dream/date"]
    drop --> commit
    commit --> gates{"open-dream-pr.mjs<br/>clean run, every gate passed?"}
    gates -->|"yes"| pr["Private repo: dream/date and its PR"]
    gates -->|"no: the log names the gate"| local["Stays local<br/>the log has the commands"]
    pr -->|"user merges, then runs publish-dream.mjs<br/>privacy check again, typed yes"| pub["Public repo: memory/date"]
    pub -->|"user merges"| main["main: agents read the new memory"]
    main --> task
```

**Three layers.**

1. **Events**: inbox notes and the transcript digest. They are evidence, not memory.
2. **Knowledge**: `.claude/agent-memory/<agent>/MEMORY.md` is an index. Each lesson is a topic file `topics/<id>.md` with `id`, `type`, `confidence`, `last-used`, `evidence` and `scope`. `general` means the lesson holds in any repo: the dream report lists it under "General notes, for your toolkit". `project` means it needs this repo; a body that links or names a repo file is `project`. Older notes without `scope` are kept and counted; the dream adds it to each note it rewrites. Topic files link to related topics, so the index and the topics form a small wiki. Old notes go to `archive.md`.
3. **Procedures**: the `learned` block inside an agent file. A note becomes a rule only with evidence from two sessions or PRs, or after the same mistake twice. Changes to skills, `CLAUDE.md`, hooks and `settings.json` are only proposals in the dream report, because one agent's evals cannot gate them and `apply-dream.mjs` rejects them.

**The inbox.** During a session an agent writes only to `~/.claude/agent-inbox/treningsagent/<agent>.md`, by `node scripts/agent-team/inbox.mjs add`. The script refuses a note without evidence (`file:line`, a PR, a commit or a test) and records the type (`mistake`, `pattern`, `preference`, `source`, `eval-lesson`, or `promotion` from a script) and a confidence. When an agent uses a memory note, it records `--helped` or `--wrong`. The agent decides what is worth a note. Zero is fine.

**The dream.** `run-dream.mjs` does these steps:

1. Stop if the off switch is set or the usage gate says the week is nearly used. Skip, before any worktree, when nothing is new since the last dream (no inbox note, no new session).
2. Make a worktree on `dream/<date>` from `origin/main`.
3. Copy the inbox in and build the digest. The open case notes go in one list, the most serious first (`case-queue.mjs`): security and faults that can hurt the user or lose data, then wrong results, then the rest. The dreamer gets the 20 most serious ones and a count of the rest, and the 30 oldest other notes; what it does not get stays in the inbox, whatever its lists say. On 27 December it got 150 notes at once and ran out of budget before it could check them. The digest keeps prompts, conclusions, tool errors, hook blocks, corrections and agent calls, newest first, up to a character budget. It skips sessions of the dreamer and of the evals.
4. Start the dreamer headless (`claude -p "/dream" --agent dreamer`) with a dollar cap. The dreamer writes only inside `.dream/`: `.claude/` is a protected path, and a model should not write there unchecked.
5. `apply-dream.mjs` copies the staged files into the repo. It rejects any path outside an allowlist, any change to an agent file outside its `learned` block, a new topic or learned rule without `scope` (or `general` with a repo file in it), any personal path, email, secret or 12 words copied from the digest, and any broken link. For an agent file the privacy check reads the learned block: the rest must be unchanged, so it is not the dream's text. It merges the dreamer's proposed cases (`.dream/cases/<agent>.json`) into `evals/agent-team/cases/`, after the same privacy check.
6. `eval.mjs` compares old and new memory for each agent whose memory or cases changed, one agent at a time. A change whose agent scores worse is reverted. When `usage.json` shows that the week rose 5 points since the run began, the run stops at a clean point (before the dreamer, or between two agents): memory that was not evaluated is reverted and the inbox stays open. The dreamer and each eval call save the week's usage that headless Claude Code reports, so the file is fresh during the run. When none was reported, the report says that the stop could not check. A new eval case is kept only when it failed on the old memory and passed on the new one in every run; any other new case is dropped and named in the report with its old and new result. A run error (a crash or timeout) is never a fail: a case with one is dropped as "not evaluated", and an agent whose old-memory runs all errored stops the eval. A new case's `added` date is always the dream's date. Any denied tool call (a Bash lookup too) keeps the run unclean, so the inbox stays open for the next dream.
7. Close the notes. A case note closes only when the dreamer names it in `.dream/cases-done.txt`, at most 6 per dream; every other one goes back to the inbox with its own date. A duplicate, and a case note older than 28 days, goes to `archive/cases.md` in the inbox folder with the reason. Another note closes unless the dreamer names it in `.dream/unread.txt`: not read, or read and not checked. Nothing is deleted, and the report has the counts.
8. One commit. The report is the commit message. It has a section "Proposed changes to /dream", so the dream instructions improve over time.
9. Open a PR in the **private** repo (`open-dream-pr.mjs`), only when the run was clean and the allowlist, privacy, link and eval gates all ran and passed. A skipped or crashed gate counts as failed. Then the commit stays local and one log line names the gate. When only the push or `gh` failed, the log also has the exact commands to run by hand.

### From private to public

The repo is public, and a dream is made from private transcripts. A pushed commit cannot be taken back, so a person reads it first.

1. The dream pushes `dream/<date>` and `base/<date>` (the public commit that it started from) to the remote `dreams`, the private repo `treningsagent-dreams`. The PR goes from the one to the other, so it shows the dream only. The script stops when `dreams` does not point to that repo, or when GitHub does not say that it is private.
2. You read the PR and merge it there. You can change it first.
3. You run `node scripts/agent-team/publish-dream.mjs <date>` in a terminal, on the same PC and before you remove the dream's worktree (it holds the digest). The script makes one new commit on `origin/main` with the merged files. The private commits and the report do not come along. It checks the allowlist, the links and privacy again, shows every new line, and pushes `memory/<date>` only after you type `yes`. `--dry-run` stops before the question.
4. You open and merge the public PR. Nothing here merges.

Nothing else may send a dream to another repo. Two checks hold that rule. They refuse the names `dream/*` and `base/*`, and any commit that is not on `origin` yet and has a subject that starts with `Dream <date>`. So a renamed branch and a cherry-pick are refused too:
- `pre-push.sh` is git's own check, for every shell and script. Install it once per clone: `node scripts/agent-team/publish-dream.mjs --install-hook`.
- `guard.mjs` stops the same pushes by Claude, and a push that would switch git's check off (`--no-verify`). It also stops Claude from a run of `publish-dream.mjs` without `--dry-run`. `/open-pr` and `/ship` refuse a dream branch too.

What the checks cannot see: a name or a private fact in new words, and a dream's text in a commit with a new subject. That is why you read the lines.

**Eval lessons.** A lesson about writing or grading the coach evals is a note with `--type eval-lesson`. The dreamer checks it and adds one line to [the eval guide](evals/eval-guide.md), which goes through the same privacy, size (200 lines) and link checks as the rest. `python -m evals.trend` shows the size of the guide next to the share of case and grader faults per session.

**Promotions.** `python -m evals.promote` writes a `--type promotion` note when a capability case passed every run in the last three complete full runs. The dreamer does nothing with it. `apply-dream.mjs` first undoes every direct edit the dreamer made to eval files, reads the results files again, and then changes only `suite` from `capability` to `regression` in `backend/evals/cases/<id>.json`. It refuses the other direction, an unknown case, and a case that failed in any full run since the oldest one named. The report lists promotions and refusals under "Eval promotions". A refused note is not kept: `evals.promote` writes a new one after the next full run.

**Newest evidence wins.** When two notes disagree, the dreamer keeps the newer one that it could check, and changes or removes the older topic. **A note nobody used** for 8 weeks moves to the archive, but only if its agent was called at least 3 times in the sessions that dream reads (the digest counts the calls, so a weekly dream sees one week): a quiet agent keeps its notes. A running count over the whole 8 weeks is not built yet.

**Design inspiration.** `/scout` (by hand, about monthly) reads up to six design sites and saves principles, never layouts, to `docs/design/inspiration.md`. `frontend` reads it before a new screen.

## How the agents get better, and how to see it

More use means more notes, and the dream turns checked notes into topics and rules. Each agent then starts from what the project has already taught it.

To see that it works, run `node scripts/agent-team/eval.mjs trend`. It prints, per day, agent and memory version: the pass rate of that agent's cases, the average turns, seconds and tokens, and the cost. A rising or steady pass rate with falling turns and tokens means the memory helps. Every dream commit adds its eval lines to `evals/agent-team/history.jsonl`, so the trend is part of the history of the repo.

The evals are a few cases for each agent (six, and four for `qa`) in `evals/agent-team/cases/`, built from repo rules and merged PRs (`suite: core`, the default). Real mistakes add more: a reviewer **must fix** or a qa **FAIL** becomes a proposed case in the inbox (`inbox.mjs add --kind case`, written by the reviewer, qa and `/okt` step 7). The dream checks the fault against the code and writes the case with `suite: learned`, a `dim` (`correctness`, `repo-rules`, `design`, `security`, `tests`, `evidence`, `scope`) and a `known_good` answer that must pass its own case, the same fields the coach evals get. `apply-dream.mjs` drops duplicates (same id or same prompt) and keeps at most 12 cases per agent; the oldest learned case goes first. A new case runs on the old and the new memory, so the eval shows whether the lesson made the difference. A check is code: every `must` regex matches the answer and no `must_not` regex does. A memory change is kept only if its agent does not score worse with the new memory than with the old one. A one-off drop is rerun for both variants, and the change is reverted only if the drop repeats. Results are cached by case, agent file and memory, so the old variant is usually free. When the model behind the agent changed since then, the old side runs again, so the comparison is always on one model.

## What costs quota, and the caps

| Part | When | Cost control |
| --- | --- | --- |
| Agents in normal work | When called | Sonnet for building. Opus only for planning and review. No parallel agents. |
| Digest | Each dream | Plain code. No model. Capped at 250,000 characters. |
| Dreamer | Each dream | `--max-budget-usd`: 4, 140 turns and 45 minutes. The dreamer reads these limits in `context.json` and sees the elapsed time. A budget stop still leaves the staged files, newest first. |
| Evals | Only for agents whose memory changed | Cache, regex checks (no judge model), a turn cap, and a per-case budget. |
| `/scout` | By hand | At most six pages. |

`run-dream.mjs` reads `usage.json` in the inbox folder. The status line writes it in normal sessions, and `readStream` in `lib.mjs` writes it from the `rate_limit_event` of each headless call. It skips the run when 90% or more of the week is used, and stops at a clean point when the week rose 5 points during the run. The hard caps are the dollar budgets.

## Safety rules

- **Agent memory changes only on `dream/*` branches.** The guard hook blocks other edits.
- **No raw transcript text in the repo.** The digest stays outside the repo, and the privacy check rejects copied text.
- **The dream pushes only to the private repo, and only when every gate passed.** Only the user makes it public, with `publish-dream.mjs`. Nothing merges by itself.
- **Read-only agents** have `Write` and `Edit` removed, and their Bash runs through `readonly-git.mjs`.
- **No migration is applied** by any agent.

## How to turn each part off

| Part | How |
| --- | --- |
| The scheduled dream, for now | `powershell -File scripts/register-dream-task.ps1 -Off` (creates the OFF file). `-On` removes it. |
| The scheduled dream, for good | `powershell -File scripts/register-dream-task.ps1 -Unregister` |
| One dream's evals | `node scripts/agent-team/run-dream.mjs --no-eval` (the commit then stays local) |
| One dream's push and PR | `node scripts/agent-team/run-dream.mjs --no-pr`. `--dry-run-pr` runs the dream and only prints the push and the PR. |
| An agent's memory | Delete the agent's `memory:` line in `.claude/agents/<agent>.md`. |
| An agent's notes | Remove `inbox` from its `skills:` list. |
| The clock line | Remove the three `clock.mjs` entries in `.claude/settings.json`. |
| Serial agents | Remove the `env` entry in `.claude/settings.json`. |
| The guard rules | Remove `checkMemory` or `checkDream` in `.claude/hooks/guard.mjs`. |
| Git's pre-push check | Delete `pre-push` in the `hooks` folder of the clone's `.git`. |
| The CI check | Remove the `agent-team` job in `.github/workflows/checks.yml`. |

## Proof that the loop runs (15 December 2026)

The loop ran end to end twice. `node scripts/agent-team/eval.mjs trend` shows every number below.

1. **Inbox.** The `reviewer` reviewed the dream scripts and wrote 3 notes with `inbox.mjs add`.
2. **Dream 1 (backfill from 1 December).** 29 sessions in the digest, the dreamer used 41 turns and $1.21. It made 10 topics for 3 agents and 1 learned rule. `apply-dream.mjs` accepted 13 files and rejected 1: the learned rule for `frontend` looked like a change outside its block, because a Windows checkout has CRLF line endings and the dreamer writes LF. The fix is in commit 3887d9e.
3. **Eval.** For each agent the runner compared the old state (no memory) with the new state on 6 cases. Result: 100% against 100%. All three changes were kept, with the reason "new memory scores the same or better". The merge is `55fee10`.
4. **Review round 2.** The `reviewer`, now with its own memory, reviewed the whole branch. It cited the note `child-process-fail-closed` and found two more bugs of that kind (`run-dream.mjs`, `apply-dream.mjs`) and a third in `eval.mjs`. It marked the note "helped". The fixes are in commit 6dec775.
5. **Dream 2.** It read the new notes and the "helped" line, changed 1 topic, added 4 topics and made the first learned rule for `reviewer` (follow a run error to the decision it feeds). The eval for `frontend` first scored 83%. The runner reran the cases that differed, the drop did not repeat, and the change was kept. The other two agents scored 100% against 100%.

Limits of this proof:
- The eval cases are cheap and mostly pass with or without memory, so they show that memory does not make an agent worse. They do not yet show that it makes an agent better. The trend over several weeks will show that.
- The first dream found no calls to the four new agents. Its evidence for `reviewer`, `frontend` and `backend` came from older sessions of the `design-reviewer` agent and from the main session.
- Dream 2 did not read the 9 oldest sessions, but they counted as processed, so no later dream reads them. The fix is built now: the dreamer lists the sessions it did not read in `.dream/unread.txt`, and `run-dream.mjs` leaves those ids out of `state.json`. Dream 2 ran before the fix, so I removed those sessions from `state.json` by hand (the digest showed 10 after the point where the dreamer stopped reading). The first weekly dream reads them.

## Choices that differ from the first design

- **No `isolation: worktree`.** It branches from `main` and has no `node_modules`.
- **`disallowedTools` on `planner` and `reviewer`.** `memory: project` adds Write and Edit to an agent's tools.
- **The dreamer stages files and plain code applies them.** `.claude/` is a protected path, and code is easier to test than a prompt.
- **A digest instead of raw transcripts.** The transcripts since 1 December are 47 MB; the digest is under 100 KB.
- **Inbox through a script**, so every note has evidence and a type.
- **Evals use regex checks and a cache**, so they are cheap and do not flip at random.
- **Archive by use and by calls**, so a quiet agent does not lose its notes.
- **`CLAUDE.md` and hook changes are proposals**, because one agent's evals cannot gate them.
- **`/scout` is manual.** Many showcase sites block automated fetching, so a scheduled run would fail unseen.
