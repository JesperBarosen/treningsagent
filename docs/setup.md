# One-time setup

What a new PC or a new copy of the repo needs, once. Values never go in this file, in a chat or in a commit. To run the app, see the [README](../README.md); to deploy it, see [deploy.md](deploy.md).

## 1. GitHub: which repo `gh` means

There are two remotes (`origin` and `dreams`), so `gh` asks which one it should use, or takes the wrong one:

```
gh auth login
gh auth refresh -s project
gh repo set-default JesperBarosen/treningsagent
```

`project` is the right that `/open-pr` and `/ship` need for the [board](https://github.com/users/JesperBarosen/projects/1). Both name the repo in each command, so they work without the default. Check it with `gh repo set-default --view`.

## 2. Repository secrets, for Nightly evals

[Nightly evals](https://github.com/JesperBarosen/treningsagent/actions/workflows/nightly-evals.yml) needs two secrets. `gh` asks for the value and does not show it:

```
gh secret set ANTHROPIC_API_KEY -R JesperBarosen/treningsagent
gh secret set VOYAGE_API_KEY -R JesperBarosen/treningsagent
gh secret list -R JesperBarosen/treningsagent
```

| Secret | Where to make the key | Note |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | [Claude Console, API keys](https://platform.claude.com/settings/keys) | A key of its own, with a low [spend limit](https://platform.claude.com/settings/limits). Not the key of the app |
| `VOYAGE_API_KEY` | [Voyage dashboard, API keys](https://dashboard.voyageai.com/) | Without it the research search runs in another mode, so the job refuses to start |

In the browser: [Settings > Secrets and variables > Actions](https://github.com/JesperBarosen/treningsagent/settings/secrets/actions). Test it once: `gh workflow run nightly-evals.yml -R JesperBarosen/treningsagent --ref main` (at most $0.50).

## 3. The dreams remote

`dreams` is a private repo for the agents' dream branches. Nothing in the repo pushes to it yet.

```
git remote add dreams https://github.com/JesperBarosen/treningsagent-dreams.git
git remote -v
```

## 4. Supabase

| What | Where |
| --- | --- |
| `DATABASE_URL` for `.env` | [Connect > Session pooler](https://supabase.com/dashboard/project/_?showConnect=true) |
| `SUPABASE_URL`, publishable key | [Project Settings > API Keys](https://supabase.com/dashboard/project/_/settings/api-keys) |
| Migrations, by hand, before the merge | [SQL Editor](https://supabase.com/dashboard/project/_/sql/new). `/ship` puts the file on the clipboard |
| Sign-in settings | README, "Sign-in" |

The local database is for tests, evals and scripts. It needs [Docker Desktop](https://www.docker.com/products/docker-desktop/) and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started). `supabase db start` applies every migration and listens on port 55322.

`DATABASE_URL` in `.env` is **production**. The scripts in `backend/` (`research_load.py`, `research_intake.py`, `seed.py`, `unseed.py`, `agent.py`) use the local database, and production only with `--prod`. The evals refuse a database that is not local.

## 5. Voyage, for the app

The research search needs `VOYAGE_API_KEY` in `.env` and in the [Vercel](https://vercel.com/dashboard) project of the backend. Load the library after a merge that changes `research-library/papers/`, from `backend`:

```
.venv\Scripts\python.exe research_load.py --embed --prod
```

## 6. Claude Code

- `Start-Okt` (a function in the user's own PowerShell profile, not in the repo) makes the worktree of a session and copies the env files.
- `.claude/settings.json` sets `CLAUDE_CODE_DISABLE_SHIP=1`. Claude Code has a `/ship` of its own that pushes and opens a PR, and it reserves the name: without the setting, the project's `/ship` does not load. The setting turns off the built-in `/steward` too.
- The dream task: `powershell -File scripts/register-dream-task.ps1 -WhatIf`, then without `-WhatIf`.
