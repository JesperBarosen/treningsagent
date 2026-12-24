# Skills guide: which skill each agent uses

Which skills the project has, which agent gets which one, and the rules for adding more. The agents themselves are in `.claude/agents/`; the reasons are in [agent-team.md](agent-team.md). Skills are procedures. Memory is in [agent-team.md](agent-team.md#memory-and-dreaming).

## Contents

- [The skills](#the-skills)
- [Skills per agent](#skills-per-agent)
- [How a skill reaches an agent](#how-a-skill-reaches-an-agent)
- [Rules for adding a skill](#rules-for-adding-a-skill)

## The skills

| Skill | Who starts it | What it does | Where |
| --- | --- | --- | --- |
| `inbox` | Preloaded into every agent | The format and the one command for saving a lesson, and for noting that a memory note helped or was wrong | `.claude/skills/inbox/` |
| `open-pr` | Only the user (`disable-model-invocation: true`) | Runs the checks, pushes, fills in the PR template, proposes labels, milestone and board fields, then opens the PR | `.claude/skills/open-pr/` |
| `okt` | Only the user | Plans a session and builds its branches to commits, with a merge table at the end | `.claude/skills/okt/` |
| `deep` | Claude or the user, outside `/okt` | One turn at high effort: a plan, or a cause and a proposed fix. Changes no file | `.claude/skills/deep/` |
| `ship` | Only the user, after `/okt` | Takes the session's branches to `main` in order, and stops for `ok`, `done` and `merge` | `.claude/skills/ship/` |
| `dream` | Only the user, or the scheduled task | Builds agent memory from the inbox and the transcripts on a `dream/<date>` branch | `.claude/skills/dream/` |
| `scout` | Only the user, about once a month | Reads a few design sites and saves principles (never layouts) for the `frontend` agent | `.claude/skills/scout/` |

Skills from plugins (for example `grilling`, `tdd`, `code-review`, `claude-api`) are not part of this repo. A plugin skill costs context in every session that lists it, so keep only the ones in use enabled.

## Skills per agent

| Agent | Model | Preloaded skills | Skills it may call itself | Why |
| --- | --- | --- | --- | --- |
| `planner` | Opus | `inbox` | none | It plans and returns text. It needs no procedure except saving a lesson. |
| `frontend` | Sonnet | `inbox` | none | The design rules stay in `frontend/DESIGN.md`, read in step 1. A copy inside a skill would drift. |
| `backend` | Sonnet | `inbox` | none | The rules are `docs/architecture.md` and `CLAUDE.md`, both read from the repo. |
| `reviewer` | Opus | `inbox` | none | It reads the diff and the same rule files. A fixed list of checks is in its own prompt. |
| `dreamer` | Opus | `inbox` | none | It runs only inside `run-dream.mjs`, which starts it with `/dream`. |

The main session (not an agent) is the one that starts `open-pr`, `okt`, `ship`, `dream` and `scout`. An agent never starts them.

## How a skill reaches an agent

- **`skills:` in the agent's frontmatter** puts the full skill text into the agent's context at start. A skill with `disable-model-invocation: true` cannot be preloaded this way. That is why `inbox` is a normal skill and `open-pr`, `dream` and `scout` are not.
- **`context: fork` with `agent: <name>`** in a skill runs the skill inside that agent, with a fresh context. This repo does not use it: `/dream` starts a headless run itself, so that one script owns the budget and the branch.
- **A project skill is loaded when the session starts.** Start `claude` in the worktree whose `.claude/` has the skill.
- **An agent does not inherit the main session's skills.** List each one it needs.

## Rules for adding a skill

1. Write down the job in one sentence. If it needs the word "and", it is two skills.
2. Put rules in one place. A skill points at `DESIGN.md` or `architecture.md`; it does not copy them.
3. Skills that change the repo or the outside world (`open-pr`, `dream`) get `disable-model-invocation: true`.
4. Give the skill a `description` that says when to use it and when not to.
5. Add a line for the skill in [claude-code-playbook.md](claude-code-playbook.md): what it does, how to run it, why, and whether it is reusable.
6. Remove a skill that no agent or person used for a month.
