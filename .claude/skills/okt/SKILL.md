---
name: okt
description: Run one work session from a plan with checkable contracts to committed branches, each graded by two evaluators with fresh context (reviewer, qa).
disable-model-invocation: true
effort: high
argument-hint: "<session prompt: goal, why, done when, budget>"
---

Session prompt: $ARGUMENTS

You plan, you build or delegate, and you keep the record. The files hold the state, so that your context stays small through the night.

**Effort.** This turn, the plan, runs at high. The build after "go" runs at medium, and each agent has its own level. Never set `CLAUDE_CODE_EFFORT_LEVEL`: it overrides all of this.

**The clock line** (`elapsed 42 min · week 31 %, stop at 89 %`) is information, not a reason to hurry. Use the time that quality needs: the user sleeps, and a branch that is done well is worth more than one more branch.

## Hard limits

They apply in every session, so the prompt does not repeat them.

- Never print, log or commit secrets, and never open `.env` (the repo is public).
- Never apply a migration. Write it, and say that it must be run in Supabase (prod data).
- Ask before anything that cannot be undone: production, deleting data, force-push, merging.
- Do not push. The user starts `/ship`.
- Windows: Python only as the main folder's `backend/.venv/Scripts/python.exe -m`. No heredocs, no piped stdin.
- Stop every server you start.
- When the same error comes back after two different fixes, stop that branch and show the error in Progress. An error whose cause and fix you know is not a reason to stop. The session goes on with the next branch that does not build on it.

## One worktree per session

The whole session runs in the worktree the user started with `Start-Okt`: it copies the env files, so evals and the real app can run there. The guard blocks copying them, so a worktree you make would fail every such check. Do not create other worktrees. If the current folder is the main folder, stop and ask the user to start the session with `Start-Okt`.

Feature branches are stacked inside this worktree with `git switch -c`.

| File | Holds |
| --- | --- |
| `docs/sessions/okt-<n>.md`, **untracked until the end** | The plan, the contracts and the progress. The single source of truth |
| `frontend/.qa/<branch>/` (gitignored) | Evidence: check logs, `reviewer.md`, `qa.md`, `shots/`. In `<branch>`, write `/` as `-` |

The okt file stays untracked so that it follows you from branch to branch. Never add it to a commit on a feature branch: stage files by name, not with `git add -A`.

**After a compaction, or in a new session, read the okt file before any other step.** Its Progress section says where you are.

## 1. Plan

1. `git fetch origin`. Check that the worktree has no uncommitted change. Pick `<n>`: one more than the highest number in `docs/sessions/` and in the `okt/*` branches.
2. When `frontend/node_modules` is missing, run `npm ci` in `frontend` (no junction). Add the line `.qa/` to the file that `git rev-parse --git-path info/exclude` names, when it is not there: an older branch does not ignore the evidence yet, and `/open-pr` stops on it.
3. Read the memory indexes: `CLAUDE.md`, the list of `docs/`, each `.claude/agent-memory/*/MEMORY.md` and the last lines of `docs/sessions/log.md`. Open more only when a branch needs it. Treat every note as a theory and check what you rely on against the code.
4. Read the code far enough to write the contracts. Use `planner` when two designs compete across several parts, and to propose the eval cases of a branch that changes the coach. The Starting point in the prompt is an idea, not a spec: use a clearly better design, and give the reason in the choices table.
5. **Go deeper first.** Before you write a contract, answer the four questions of `docs/prompt-template.md`, "Go deeper first", for this session. Aim for a deeper version of the task, not a bigger one. The answers go in the okt file, and the contracts are written from them. The goal and the Hard limits stay.
6. **Suggest the budget:** time, share of the week and API credit for each branch. Base it on the measured numbers in `docs/sessions/log.md`, `docs/sessions/branches.md` and `docs/results.md`, name the ones you used, and say when it is a guess. Say what a smaller budget would cut and what a larger one would buy.
7. Write the okt file from [template.md](template.md). Each branch gets a base, the files to read, a "Fails before" line (the test or case that fails on the base), and Done-when criteria with a tag:
   - `[check]`: a command decides. Prefer a test that fails before the change and passes after it.
   - `[qa]`: a screen, the data, the viewports and a result that can be measured.
   - `[eval]`: an eval case id. It writes rows to the database and costs money, so name only the cases the change needs.
     Write the case first for safety, for a fault that someone has seen, and for a rule with a clear yes or no. For open behaviour (tone, how much to say, what good advice is), write no case before the code: build it, save 20 to 30 answers (`--save-all`), and put "read them in `evals.reader`" under "Only you can check". The cases come from what the user marks as wrong, in a later branch.
   A criterion that no program and no `qa` flow can decide is not a criterion: rewrite it, or move it to "Only you can check".
   Take as many branches as fit in the night: there is no maximum. Order them by use, because the session stops when the approved budget is used, and always at 89 % of the week. A branch that few others build on is easier to ship.
   Fill in "Decisions likely to come up": what will probably need the user during the build (a threshold, a name, a trade-off, what to do when a target is missed), each with your pick and why. A decision that the user would have to make at 02:00 belongs here.
   A new screen needs a picked variant in the contract. With no pick, the branch builds the two mockups only and stops.
8. **Before the build.** Check these, and tell the user with the plan what they must fix before they say go: Docker runs, `.env` is in the worktree (look that it exists, never open it), the evals can call the API (one cheap case on the session's local database, so start that first), no other session uses the same database, the free memory, and the usage of the week. If the API credit runs out later, build on, mark the evals "not run", and put them first in the report.
9. Show the user its path, the four answers, the budget, the choices that matter most and the decisions, then **end your turn**. The user reviews the file, may edit it, answers the decisions, and says to go. Start no build before that. After the go, read the file again: the user may have changed it. A decision with no answer gets your pick. After the go you do not stop to ask: a new decision gets the choice that is easiest to undo, and goes in Progress.

## Test runs

- While you build, run only the tests for what you changed. When a test fails, run only the failed tests until they pass.
- Run the full suite once when the branch is finished, and again only if the code changed after that.
- Never commit a finished branch without one full, green run on its last version.
- In the report, give the time spent on building, tests, review and qa.

## 2. Build, one branch at a time

Never two agents at once. For each branch, in the order of the plan:

1. **Usage.** Read `~/.claude/agent-inbox/treningsagent/usage.json` (the status line writes it). At 89 % of the week or more, or when the approved budget is used, go to step 3 now. The clock line shows the same number while you work; read the file before each builder and each full eval run. When the file is missing or older than one hour, go on and note it in Progress: the user sleeps.
2. **Branch.** `git switch -c <branch> <base>`. The base is `origin/main`, or the earlier branch of this session that this one builds on. Run `npm ci` again only when the lock file differs from the last branch.
   **Local database**, for database tests and evals, when Docker runs: one Supabase project of your own, in a folder outside the repo, with its own project id and port. Before each branch, copy that branch's migrations there and run `supabase db reset --workdir <folder>`; then load the library for evals. Never reset or stop the user's own local project, and never fall back to production. Without Docker, mark the evals "not run" and the branch "database unverified".
3. **Build.** Build a small branch yourself: one part of the app, a handful of files, and code you have already read for the contract. Write its tests first and show that they fail on the base, as a builder would. Start a fresh `frontend` or `backend` agent when the branch needs a lot of context of its own, because that context would stay with you for the rest of the night (`model: opus` when the branch touches `backend/chat.py` or the plan rules). Pass `effort: high` for that one builder run, and for its reviewer run, when the branch touches `backend/chat.py`, the plan rules, a migration, security or `.claude/`: a fault there is expensive to find later. Give a builder only:
   - the worktree path and the branch: all reads, edits and commands happen there, and it does not switch branches
   - the contract, word for word, and the files to read
   - "The plan is approved. Do not make mockups. Do not commit. Write the tests and the eval cases the contract names first, and show that they fail on the base."
   - "End with `node .claude/skills/open-pr/pr.mjs checks --uncommitted` from the worktree root."
   - "Check each memory note you rely on against the code, and record `--helped` or `--wrong` for it through the `inbox` skill."
   - in a fix round also: the FAIL and must-fix lines, and the paths of `reviewer.md` and `qa.md`
4. **Checks.** Run `node .claude/skills/open-pr/pr.mjs checks --uncommitted`. It runs what the changed parts need, writes the logs in the evidence folder, and does not repeat a check that passed on exactly these files, also when the builder ran it. Do not repeat a check by hand either when nothing changed since it passed. When the branch touches a migration or the database code, run the database tests as CI does (`TEST_DATABASE_URL` on the local database, none skipped). A new table with a `user_id` must be in `TABLES` and `seed()` of `backend/tests/test_db_rls.py`. A failed check is a fix round.
5. **Reviewer.** Start `reviewer` with: the okt file path and the branch's section, the worktree path, the base, the changed file list, the check results and the evidence folder.
6. **qa.** Start `qa` with the same, plus the venv Python path. Skip it only when the contract has no `[qa]` or `[eval]` criterion.
7. **Verdict.**
   - Any FAIL or must-fix: fix round (step 3), then steps 4 to 6 again. At most 2 fix rounds. After that, commit the work as `WIP: <branch> stopped`, so that it does not follow you to the next branch. Write "stopped" with the open findings in Progress, and go to the next branch that does not build on it.
   - A FAIL that says `could not check` for a reason no builder can fix (no key, no database): no fix round. The branch can pass "with unchecked criteria". List each one under "Do first" with the command.
   - `Also seen` faults and reviewer **consider** notes: when this branch caused a fault that blocks or misleads the user, add a criterion for it to the contract (mark it "added after round <n>") and run a fix round. A cosmetic fault, a style opinion and a fault older than the branch go in Progress as follow-ups.
   - A safety case runs three times by itself in `evals.run` and must pass all three, as in Nightly evals. Two of three is a FAIL, also when the rest is green.
   - Failed eval runs: the reviewer gives each one a label (agent, case, grader or infra) and one line why, and you import them (`python -m evals.triage`). Until `python -m evals.triage --check --label <label>` passes for each run (without the label, an incomplete run is not seen), the branch gets no PASS and no fail is called noise.
   - A fix of yours after the last review: name it in Progress as "not reviewed", with the test that failed before it.
   - All PASS: commit (subject line and a short body). Leave the okt file out.
   - Cases: for each must-fix and each FAIL a builder caused (not `could not check`) that the reviewer or qa did not already propose, add a proposed eval case for the agent that built it (for a branch you built: the agent of that part of the app): `node scripts/agent-team/inbox.mjs add --kind case --agent <frontend|backend> --dim <dim> --evidence "<file:line>" --text "<the fault and what a good answer says>"`. The dream turns it into a case.
8. **Progress.** Add the report to the okt file:

```
### <branch>: passed | passed with unchecked criteria | stopped (commit <hash>)
- Result: <what works now>
- Evidence: <check results>; <paths of reviewer.md, qa.md, shots>
- Rounds: <fix rounds>; failed first time: <criteria>; findings: reviewer <n>, qa <n>
- Considers: <n> written; fixed <ids>; left <ids>, each with why in a few words
- Choices: <choices the builder or you made that the plan did not>
- Stale memory: <notes that were wrong, or "none">
```

**Keep your shell at the worktree root** (use a subshell for `cd`): an agent starts where your shell is. Run `git branch --show-current` before each commit: a harness or doc change does not belong on a feature branch.

**Keep your context small.** Read the agents' returned lines and files you need for a decision, never their transcripts. Eval output and screenshots stay in files. Open a screenshot only when you doubt a grade. Wait for a long job to end instead of checking on it, because each check reads the whole conversation again. If you must check, leave at least 5 minutes between checks and read only the last lines of the output.

## 3. End

0. Merge all branches of the session in a throwaway branch and run `pr.mjs checks --uncommitted` on the result (the okt file is not committed yet), with all migrations in the local database. When the merge holds the same files as the last branch, the checks that passed there count. Delete that branch, and stop the local database.
1. Write "Do first" at the top of the okt file: the merge table, in the form of the template, and at most 3 new questions.
   - `/ship` reads the table, so keep the columns Order, Branch and Advice. Each branch goes before the branches that build on it, and `okt/<n>` is last.
   - Advice is `Merge` or `Wait`. A branch that is stopped, or that did not prove its change, gets `Wait`. A `Merge` branch must not build on a `Wait` branch.
   - A question is new (not in "Decisions likely to come up"), needs the user, and has your pick. More than 3: keep those that change what is merged, and put the rest in Progress with the pick you used. A check that only the user can do is a question too.
   The result, evidence, choices and stale memory of each branch are in its Progress block already.
2. `git switch -c okt/<n> origin/main`. The untracked okt file comes along. Add one line to `docs/sessions/log.md` (create it with the header below when `main` has none): date, session, branches passed/stopped, usage before and after, wall time, fix rounds, criteria that failed first time, findings per evaluator.
   `| Date | Session | Passed / stopped | Usage | Time | Fix rounds | Failed first | Findings reviewer / qa |`
3. Add the session's statistics to `docs/results.md`, in the format that the file already has:
   - Newest session first, under a heading with the usage and the branches passed and stopped. One row per branch in "At a glance" (`# | Change | Source | Key metric | Before | After | Status`), also for a stopped branch. Source is the PR, or the branch until it has one. Update the date line and the older rows whose PR now exists.
   - Status in words, no emojis: Worked / Worked, with cost / **Missed** (always bold) / Not proven (built, not measured).
   - Per branch: a `Metric | Before | After` table (`| Target` when the contract has one), "Why we did it" and "Why this result".
   - Then update "What did not work" (Problem | Why | Next step) and "Still open".
   - Every number comes from a results file, the okt file or a PR: open the source, do not write from memory. Each metric has a before and an after, from the same cases and with the same number of runs, or the row says the difference. A result that another branch caused goes to that branch. Misses stay in, also when the target was changed later.
   Add one line per branch to `docs/sessions/branches.md`, by the rules at its top: "not recorded" when no file gives the value.
   Then run `node scripts/agent-team/session-data.mjs --session <n> --source <file in your scratchpad>`. It reads the transcripts and the lines you just wrote, and adds the session to `docs/sessions/data/`. The steps after it, and `/ship`, are not counted. It lists each finding without a label, and each report whose totals do not fit (`check ...`): read that report, write the labels in `docs/sessions/data/finding-labels.json` and run it again.
   - A label has `type` (correctness, security, evidence, tests, design or scope), `note` (the fault in your own words, never a quote) and `faulty` (the commit that holds the faulty code, or null). A finding with no id in its report gets one here, under the run that found it.
   - `real` and `fixed` are true only with a `proof` (a fix commit, a test that failed, the next review), false when the record withdraws the finding, else null. Never estimate.
4. Save one inbox note per lesson (skill `inbox`, the agent that the lesson is for). No lesson, no note.
5. Run the privacy check on the four files (`node scripts/agent-team/privacy-check.mjs <files>`) and on `docs/sessions/data/*` with `--source <the same file>` (run it before the switch to `origin/main` when `main` does not have the script), fix what it finds, and commit them on `okt/<n>`.
6. Confirm that no server runs and that no work is uncommitted.
7. The final report in the chat is the merge table and the questions, word for word from "Do first", one line that compares the budget with what was used (`Budget: 6 h, 9 % of the week, $1 -> used 5 h 10 min, 7 %, $0.62`, with the reason when a part is more than a third off), one line with the time spent on building, tests, review and qa, and one last line with the next command, the window and about how long it takes: `Type /ship <n> in this window. It takes about <time>.` Nothing else: the numbers are in `docs/results.md`.
