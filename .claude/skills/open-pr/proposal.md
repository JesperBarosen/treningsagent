# How to propose a PR

Shared by `/open-pr` (one branch) and `/ship` (each branch of a session). It says what goes in the PR. The skills say when, and who says OK. CLAUDE.md's "Pull requests" and "Project board" sections are the rules.

`node .claude/skills/open-pr/pr-facts.mjs` prints the facts of the checked-out branch as JSON: changed files, label proposal, checks, migrations, issue references and commits. For a branch that is not checked out, read `git diff origin/main...<branch>` and `git log origin/main..<branch>`.

## The fields

- **Title**: plain English, describes the change, no prefix or ticket code.
- **Labels**: exactly one type label (`labels.type`; ask when it is null), the area labels from `labels.areas`, and `labels.sports`. Read the diff and adjust when the paths mislead (say why).
- **Milestone**: the one from CLAUDE.md's list that fits the change. When none fits, ask; never leave it empty.
- **Issue**: the issue this closes, from `closes`, `branchIssue` or the commits. Confirm the number with `gh issue view <n>`.
- **Board**: closes an issue → the issue moves to `In review` and the PR stays off the board. Otherwise the PR goes on the board with Status `In review` and the Priority, Size and Phase you propose.

## Screenshots (when the change shows in the app)

Ask what the user of the app sees after this change, not which folder changed. A backend-only change shows in the app when it changes the coach's answers, a card, a chip, an error text or a field that a screen shows. A change to tests, evals, scripts, docs, hooks or an unused field does not.

- **It shows:** use the shots that `qa` took for this branch in the session (`frontend/.qa/<branch, / as ->/shots/`). With no files, start the `qa` agent on the screens where the change shows. For a backend-only change, that is the chat with a mocked reply that holds the new answer, card or chip; say in the PR that the reply is mocked.
- **It does not show:** take none, and say in the proposal why (`noScreenshots`).

The repo is public, so a pushed screenshot is public. Open each image with Read and check that it holds mock data only. Show the list to the user. Nothing is published before the user's OK.

## The body

Fill in `.github/pull_request_template.md`, replacing its comments, from the commits and the diff:

- **What**: a few bullets about the change.
- **Why**: the problem or goal.
- **How it was tested**: the line `{{checks}}`, which the script replaces with the checks and their results. Then what else was run: the automation runs (below), and the criteria, the grades of reviewer and qa and the unchecked ones from the branch's Progress block in `docs/sessions/okt-*.md` (`git show okt/<n>:docs/sessions/okt-<n>.md`), when there is one.
- **Screenshots**: when the change shows, the line `{{screenshots}}`, which the script replaces with the table (dark, 375 and 1280 px; ask the user for light ones when colours changed). Delete the section otherwise.
- **Follow-ups**: what is left, or "None".
- `Closes #n` when it closes an issue; links to related issues otherwise.
- **Migration**: when `migrations` lists files, say in bold that each must be run in the Supabase SQL Editor before the merge. Never run a migration yourself.
- End with the attribution line for pull requests from the system prompt.

**Changed automation runs once for real.** For each changed hook, skill, agent, script or CI file, run it, not only its unit test: a hook with a JSON input file, a script with its real or `--dry-run` arguments, a skill as a dry run, an agent on one small input, a CI job's commands locally. Use the dry run for anything that cannot be undone. The session often did this already: then name that run. When a thing cannot run here, say so.

## The proposal file

`<name>.json`, with the body beside it in `<name>.md`:

```json
{
  "title": "Add the dashboard page",
  "labels": ["type: feature", "area: frontend"],
  "milestone": "MVP: usable on phone",
  "board": { "priority": "P2 medium", "size": "S", "phase": "MVP" },
  "noScreenshots": "only evals changed"
}
```

A PR that closes an issue has `"closes": 123` and no `board`. The scripts refuse a proposal that misses a field.
