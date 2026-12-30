# Setup

What a new PC or a new copy of the repo needs, once. Values never go in this file, in a chat or in a commit. To deploy the app, see [deploy.md](deploy.md).

## Run it locally

GitHub secrets, the second remote and direct links to each dashboard come after this section.

Requires [uv](https://docs.astral.sh/uv/), an Anthropic API key and a
[Supabase](https://supabase.com) project.

### Configure

```sh
cp .env.example .env    # then fill in ANTHROPIC_API_KEY, DATABASE_URL and SUPABASE_URL
cp frontend/.env.example frontend/.env.local   # Supabase URL and publishable key
```

`DATABASE_URL` is in the Supabase dashboard under **Connect > Session pooler**.

### Create the tables

Apply the files in `supabase/migrations/` in order, either by pasting each one
into the Supabase **SQL Editor**, or with the [Supabase CLI](https://supabase.com/docs/guides/cli):

```sh
supabase link --project-ref <project-ref>
supabase db push
```

This creates `sessions`, `climbs`, `model_calls` and `chat_requests`, all with
Row Level Security: a user can only read and insert their own rows (and can
only add climbs to their own sessions). Every row's `user_id` references
`auth.users`, and deleting a user deletes their rows. The backend runs its
queries as the `authenticated` role with the user's id in the JWT claims, so
the policies apply to it too.

### Sign-in

Sign-in is by password or email magic link (Supabase Auth), invite only. The frontend
(`proxy.ts`) shows signed-out visitors the landing page at `/` and sends them to
`/sign-in` from every other page. The backend (`auth.py`)
checks the `Authorization: Bearer` token on every request against the
project's public signing keys (JWKS), so it needs only `SUPABASE_URL` and no
shared secret, and runs queries as that user.

Closed beta and usage limits (`backend/limits.py`, #129, #130): only emails in
`public.beta_invites` may use the API (add one with `insert into
public.beta_invites (email) values ('name@example.com');` in the SQL editor).
Before `/chat` calls Claude it checks the global budget for all users (50 USD a
month, 3 USD a day, priced from `model_calls`) and each user's limits (30
messages an hour, 300,000 tokens a day, about 20 messages). Days and months are
in Europe/Oslo. The Anthropic Console has its own monthly limit (50 USD on
28 December 2026, 90 soon). Keep it higher than the app's.
Logging by hand always works. The env vars are in `.env.example`.

In the Supabase dashboard:

- **Authentication > Sign In / Providers**: turn off *Allow new users to sign up*.
- **Authentication > URL Configuration**: Site URL `http://localhost:3000`, and
  add `http://localhost:3000/auth/confirm` to the redirect URLs.
- The Magic Link email stays the default (`{{ .ConfirmationURL }}`; editing
  templates needs custom SMTP). The form sends `emailRedirectTo` =
  `<site>/auth/confirm`, which exchanges the `?code=` for a session (PKCE), so
  open the link in the browser that asked for it. `/auth/confirm` also accepts
  `?token_hash=...&type=email`, for a template edited later to
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`, which
  works in any browser.
- **Project Settings > JWT Keys**: the current key must be asymmetric (ECC or RSA),
  not the legacy shared secret.

### Let a friend in

Supabase's own email reaches only the members of your Supabase team, so a friend
never gets a link or a "forgot password" email. You give out the passwords.

Write the email in lower case in every step: the invite list and Supabase keep it that way.

1. In the SQL editor: `insert into public.beta_invites (email) values ('name@example.com');`
2. **Authentication > Users > Add user > Create new user**: the same email, a first
   password that you make up, and *Auto Confirm User* on.
3. Give the friend the address of the website and the password, in a message or in person.
4. The friend signs in, and sets a password of their own under **You > Account**.

A friend who forgot the password asks you. Delete no account for it: in the SQL editor, run
`update auth.users set encrypted_password = extensions.crypt('<new password>', extensions.gen_salt('bf')) where email = 'name@example.com';`
(one row must change; write a `'` in the password twice) and give them the new one. They set
their own again under Account.

Your own email link still works, at `/sign-in?link`.

### Delete a friend and their data

The app has no button for this, so a friend asks you. It can't be undone.

1. In the SQL editor: `delete from public.beta_invites where email = 'name@example.com';`
   One row must go. This closes the API for them at once.
2. **Authentication > Users**: find the email, then **Delete user**. Every table points at
   that user with `on delete cascade`, so sessions, plans, chats, notes and feedback go too.
3. Supabase keeps its backups for some days, by the plan you have. Anthropic and Sentry
   delete what they hold after their own periods.

`db.TEST_USER_ID` is only for tests and the dev scripts (`seed.py`,
`agent.py`), which create it in `auth.users` as a bare user that can't sign in.

### Run

```sh
cd backend
uv sync                                  # creates .venv and installs locked dependencies
uv run uvicorn api:app --reload          # API on http://localhost:8000 (docs at /docs)
uv run python agent.py                   # or: chat in the terminal (local database; --prod for .env's); Ctrl+C to quit
uv run pytest                            # tests: no network or API calls
```

Talk to the API:

```sh
curl -s localhost:8000/chat -H "content-type: application/json"   -H "authorization: Bearer $ACCESS_TOKEN" -d '{"message": "Ran 10 km in 50 min today, effort 6"}'
```

The response has `reply`, `history` and `conversation_id`. The server stores the
chat: send `conversation_id` with the next message to go on with it. A client can
send `history` back unchanged too, which keeps the context when the chat can't be
loaded or saved (`saved: false` in the response). See "The stored chat" in
`docs/architecture.md`.

`tests/test_db.py` checks the database and RLS against a real Postgres. It is
skipped unless `TEST_DATABASE_URL` is set (use a separate dev project: it writes
and deletes rows).

### Evals

```sh
cd backend
uv run python -m evals.run --label mine                          # all cases in evals/cases/
uv run python -m evals.run progression_grade_names --label mine2 # or just some
uv run python -m evals.run --label mine3 --repeat 5              # pass rate per case, e.g. 4/5 (a safety case: always 3 runs or more)
uv run python -m evals.run --resume mine                         # finish a run that stopped on a fault
uv run python -m evals.run --judge-check                         # check the judge itself
uv run python -m evals.triage list                               # runs that did not pass, and their labels
uv run python -m evals.reader build memory --label mine          # choose 30 saved transcripts to read
uv run python -m evals.reader open memory                        # read them in the browser and write notes
uv run python -m evals.explore run error-analysis-2             # play chats no case covers, without a judge (evals/explore/)
uv run python -m evals.lint                                      # check the case files (free, no key)
```

Each case in `backend/evals/cases/` is a seed (sessions dated as days before
today), a question and what the answer must and must not do, plus a note on
the bug it caught. The runner logs the seed for a new throwaway user, asks the
question through the real chat loop, checks the expected tools were called,
has `claude-haiku-5-5` grade the answer against the checklist (one call per
dimension the case uses, with the tool results as ground truth), and deletes
that user's rows. It prints pass/fail per run (with each check for failed runs,
or all with `-v`), the capability and regression suites apart, a table per
dimension and the cost: about 15 to 20 cents for a full run
(safety cases run three times). `--save-all` keeps a transcript of passed runs too.

Agent answers vary, so one pass proves little: use `--repeat` before
trusting a fix. To trust the judge, each case also has `known_bad` answers
with one planted mistake and the check it must fail (`should_fail`), and a
`known_good` answer that every `must` and `must_not` check must pass. `--judge-check` grades only
those, with tool results computed from the seed in memory. It makes no agent
calls and needs no database.

The runner writes to the database, so it refuses a `DATABASE_URL` that is not on
your machine: start one with `supabase db start`. The pull request checks run only
the lint; the scheduled workflow (weekly for now) runs the regression suite and needs the repository
secrets `ANTHROPIC_API_KEY` and `VOYAGE_API_KEY`. How the parts fit together:
`docs/architecture.md`, Testing.

### Cost per conversation

Every Claude call is logged to `model_calls` with tokens and latency:

```sql
select conversation_id, count(*) as calls,
       sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens,
       sum(cache_read_input_tokens) as cache_read_tokens,
       round(avg(latency_ms)) as avg_latency_ms
from model_calls
group by conversation_id
order by max(created_at) desc;
```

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

In the browser: [Settings > Secrets and variables > Actions](https://github.com/JesperBarosen/treningsagent/settings/secrets/actions). Test it once: `gh workflow run nightly-evals.yml -R JesperBarosen/treningsagent --ref main` (about 45 minutes; it stops at $0.80).

## 3. The dreams remote

`dreams` is a private repo for the agents' dream branches. The dream pushes there and opens its PR there. Install git's check once per clone, so no dream reaches the public repo by mistake: `node scripts/agent-team/publish-dream.mjs --install-hook`.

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
| Sign-in settings | "Sign-in", above |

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
