---
name: open-pr
description: Check, push and open the pull request for the current branch, with the template, labels, milestone and project board set as CLAUDE.md requires.
disable-model-invocation: true
argument-hint: "[dry-run]"
---

Open the PR for the current branch the way CLAUDE.md's "Pull requests" and "Project board" sections require. For all the branches of an `/okt` session, the user starts `/ship` instead.

What goes in the PR is in [proposal.md](proposal.md). The mechanical part is in `pr.mjs`. Both are shared with `/ship`.

Before step 1, when the branch has no review yet, suggest the `reviewer` agent to the user in one line (for example "run the reviewer on this branch"). Do not start it yourself.

## 1. Facts

Run `node .claude/skills/open-pr/pr-facts.mjs` from the repo or worktree folder. Stop and tell the user when `onMain` is true or `uncommitted` lists anything: the PR is built from commits only.

On an `okt/<n>` branch, first update `docs/results.md`: put the PR numbers in the Source column, and correct the merge, migration and CI statements. Commit it.

## 2. Checks

`node .claude/skills/open-pr/pr.mjs checks` (in the background: it can take minutes). It runs every check that the changed parts need, installs the packages when the lock file differs, and stops at the first failure. Show that output and stop too. When Windows (Smart App Control) blocks a file, only eval lint and pytest are "not run here": the test files that can start do run, the other checks go on, and the PR lists what did not run. Never go around the block. Such a PR may be merged only when the jobs `backend` and `database` are green on GitHub: say so to the user. Logs: `frontend/.qa/<branch>/checks/`.

## 3. Proposal: wait for the user's OK

Write the proposal file and the body by `proposal.md`, in the scratchpad. Show the user in one block the title, labels, milestone, issue, board fields, screenshots, body, and in bold each migration to run before the merge. **Wait for the user's explicit OK or corrections.** Nothing is pushed before it.

With the argument `dry-run`: skip step 2, run `pr.mjs create <proposal.json> --dry-run`, which prints each command and changes nothing on GitHub, and end here.

## 4. Create

`node .claude/skills/open-pr/pr.mjs create <proposal.json>`. It refuses a commit that has not passed step 2. It pushes the branch, publishes the screenshots, creates the PR (or keeps the one that is open) and sets the board.

Report the PR URL, labels, milestone, board fields and any migration to run. Leave the merge to the user.
