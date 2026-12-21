---
name: open-pr
description: Check, push and open the pull request for the current branch, with the template, labels, milestone and project board set as CLAUDE.md requires.
disable-model-invocation: true
argument-hint: "[dry-run]"
---

Open the PR for the current branch the way CLAUDE.md's "Pull requests" and "Project board" sections require. With the argument `dry-run`, do steps 1 and 4 to 6 only, print the board commands with `--dry-run`, and create no PR and no board item. Step 5 still pushes the screenshots after the user's OK: the links must work to be checked.

Helpers (paths from the repo root):
- `node .claude/skills/open-pr/pr-facts.mjs`: JSON facts about the branch.
- `node .claude/skills/open-pr/board.mjs`: the project board; `--dry-run` prints the gh commands.
- `node .claude/skills/open-pr/pr-screenshots.mjs`: qa's screenshots; lists them, and with `--push` publishes them and prints the table.

Before step 1, when the branch has no review yet, suggest the `reviewer` agent to the user in one line (for example "run the reviewer on this branch"). Do not start it yourself.

## 1. Facts

Run `pr-facts.mjs` from the repo or worktree folder. Stop and tell the user when `onMain` is true or `uncommitted` lists anything: the PR is built from commits only. Done when you hold the changed files, the label proposal, the checks, `migrations` and the issue references.

## 2. Checks

Run every check the changed parts need, from `checks`, and stop at the first failure, showing its output:

- **backend**: in `checks.backend.cwd`, with `SUPABASE_URL=http://localhost:54321`: `<checks.backend.python> -m pytest -q -p no:cacheprovider`. Use that Python path; `uv run`, `pytest.exe` and a bare `python` are blocked on this PC. DB tests skip locally (no `TEST_DATABASE_URL`) and run in CI.
- **frontend**: in `checks.frontend.cwd`: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. When `nodeModules` is false (a fresh worktree), run `npm ci` in `frontend` first. Do not link a junction to the main folder's `node_modules`: it breaks Turbopack (CLAUDE.md, "Branches").

Done when every needed check passed. Note each command and its result for "How it was tested".

**Changed automation runs once for real.** For each changed hook, skill, agent, script or CI file, run it, not only its unit test: a hook with a JSON input file, a script with its real or `--dry-run` arguments, a skill as a dry run, an agent on one small input, a CI job's commands locally. Use the dry run for anything that cannot be undone. When a thing cannot run here, say so under "How it was tested".

## 3. Push

`git push -u origin <branch>`. Done when the branch is on origin.

## 4. Screenshots (when the change shows in the app)

Ask what the user of the app sees after this change, not which folder changed. A backend-only change shows in the app when it changes the coach's answers, a card, a chip, an error text or a field that a screen shows. A change to tests, evals, scripts, docs, hooks or an unused field does not.

- **It shows:** run `pr-screenshots.mjs` (no flag). It lists the shots `qa` took for this branch in the session (`frontend/.qa/<branch>/shots/`): use those. With no files, start the `qa` agent on the screens where the change shows. For a backend-only change, that is the chat with a mocked reply that holds the new answer, card or chip; say in the PR that the reply is mocked.
- **It does not show:** take none, ask for none, and say in the proposal why ("no screenshots: only evals changed").

## 5. Show and publish them

The repo is public, so a pushed screenshot is public. Show the user the list and open the images with Read, check that they hold mock data only, and **wait for the user's OK**. Then run `pr-screenshots.mjs --push` and keep the table for the body.

## 6. Proposal: wait for the user's OK

On an `okt/<n>` branch, first update `docs/results.md`: put the PR numbers in the Source column, and correct the merge, migration and CI statements. Commit and push it.

Work out, then show the user in one block:

- **Title**: plain English, describes the change, no prefix or ticket code.
- **Labels**: exactly one type label (`labels.type`; ask when it is null), the area labels from `labels.areas`, and `labels.sports`. Read the diff and adjust when the paths mislead (say why).
- **Milestone**: the one from CLAUDE.md's list that fits the change. When none fits, ask; never leave it empty.
- **Issue**: the issue this closes, from `closes`, `branchIssue` or the commits. Confirm the number with `gh issue view <n>`.
- **Board**: closes an issue → the issue moves to `In review` and the PR stays off the board. Otherwise the PR goes on the board with Status `In review` and the Priority, Size and Phase you propose.
- **Migration**: when `migrations` lists files, say in bold that each must be run in the Supabase SQL Editor before merge. Never run a migration yourself.
- **Body**: the filled template (below).

Wait for the user's explicit OK or corrections. In a dry run, end here after printing the board commands with `--dry-run`.

### The body

Fill in `.github/pull_request_template.md`, replacing its comments, from the commits and the diff:

- **What**: a few bullets about the change.
- **Why**: the problem or goal.
- **How it was tested**: the commands from step 2 with their results, and the automation runs. When a `docs/sessions/okt-*.md` (in this checkout or on an `okt/*` branch: `git show okt/<n>:docs/sessions/okt-<n>.md`) has a Progress block for this branch, take the criteria, the reviewer and qa grades and the unchecked ones from it.
- **Screenshots**: when the change shows in the app (step 4), the table from step 5 (dark, 375 and 1280 px; ask the user for light ones when colours changed). Delete the section otherwise.
- **Follow-ups**: what is left, or "None".
- `Closes #n` when it closes an issue; links to related issues otherwise. The migration warning, when there is one.
- End with the attribution line for pull requests from the system prompt.

## 7. Create

Write the body to a file in the scratchpad, then:

`gh pr create --title "<title>" --body-file <file> --assignee @me --milestone "<milestone>" --label "<type>" --label "<area>" ...`

Done when gh prints the PR URL.

## 8. Board

- Closes an issue: `node .claude/skills/open-pr/board.mjs set <issue url> --status "In review"`.
- Otherwise: `node .claude/skills/open-pr/board.mjs add <PR url> --status "In review" --priority "<P>" --size <S|M|L> --phase "<phase>"`.

Done when board.mjs printed every field. Report the PR URL, labels, milestone, board fields and any migration to run. Leave the merge to the user.
