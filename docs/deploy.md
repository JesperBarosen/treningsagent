# Deploying treningsagent

The production setup is free: two Vercel projects on the Hobby plan, both from
this repository, plus the existing Supabase project.

| Part | Where | Root directory | URL (example) |
| --- | --- | --- | --- |
| Backend (FastAPI) | Vercel, Python function | `backend` | `https://treningsagent-api.vercel.app` |
| Frontend (Next.js) | Vercel | `frontend` | `https://treningsagent.vercel.app` |
| Database and sign-in | Supabase | n/a | your existing project |

This page lists environment variables **by name only**. Copy the values from
your local `.env` / `frontend/.env.local` or the Supabase dashboard straight into
Vercel, and never paste them anywhere else.

## Vercel Hobby limits and the /chat loop

Checked against Vercel's docs on 2026-11-13
([function limits](https://vercel.com/docs/functions/limitations),
[Hobby plan](https://vercel.com/docs/plans/hobby),
[Python runtime](https://vercel.com/docs/functions/runtimes/python)).

| Limit (Hobby) | Value | What it means here |
| --- | --- | --- |
| Max duration | 300 s, default and maximum | `backend/vercel.json` sets 300 s for `api.py`. See below. |
| Memory / CPU | 2 GB / 1 vCPU | Plenty; the API keeps no data in memory. |
| Bundle size | 500 MB uncompressed for Python | Our dependencies are a few tens of MB. Tests and evals are excluded. |
| Request / response body | 4.5 MB | `/chat` sends the whole chat history each time; even long chats are far below this. |
| Active CPU | 4 CPU-hours per month | Time spent waiting for Claude or Postgres doesn't count, only our own Python code. |
| Function invocations | 1,000,000 per month | Not a concern for personal use. |
| Runtime logs | 1 hour | Look at errors soon after they happen. |
| Python | 3.12 (default), 3.13, 3.14 | `backend/.python-version` pins 3.12. |

If a Hobby limit is used up, that feature pauses until 30 days have passed.
Vercel's fair-use guidelines limit Hobby to personal, non-commercial projects.

**The /chat loop against the 300 s limit.** One `/chat` request runs the whole
tool loop in `backend/chat.py` before it answers. That is up to `MAX_STEPS = 10`
calls to Claude (`claude-haiku-5-5`, `max_tokens` 16,000), plus the tool calls to
Postgres in between. A normal turn ("Ran 10 km in 50 min") is 1-3 calls and a
few seconds, far inside the limit. A slow turn ends itself: no new tool round
starts after 240 s, then one last call without tools writes the answer by 285 s,
and the turn is stored (`docs/architecture.md`, The agent loop). The seconds
count from when the request came in, sign-in included. If you change
`maxDuration`, change `KILLED_AT_S` in `backend/chat.py` to the same number, and
`ROUNDS_UNTIL_S`, `TOOLS_UNTIL_S` and `ANSWER_UNTIL_S` there, and `RUN_FROM_S` in
`backend/api.py`, with it.

A 504 (`FUNCTION_INVOCATION_TIMEOUT`) is still possible when something else
hangs, such as the database. The user's message then gets no reply, but a session
already logged in that turn is saved. If that happens in practice, see
[Fallback: Render](#fallback-render-free-tier).

**Database connections.** Each request opens its own Postgres connection, and
serverless instances come and go. Use Supabase's **transaction pooler** (port
6543) for `DATABASE_URL` in production. There a request uses one of the pool's few
connections only during a statement, so never keep a transaction open while Claude
answers. That is why a `/chat` message is claimed with a row (`chat_runs`) and not
with a lock. Run migration `20261223200000_chat_runs.sql` in the Supabase SQL
Editor. Before that the chat works, but a message sent again while its first run
is still going can save the same session twice. The code already turns off prepared
statements for it (`backend/db.py`). The session pooler (port 5432) also works,
but it caps how many connections can be open at once.

## Before you start

- [ ] PR merged into `main`.
- [ ] All files in `supabase/migrations/` applied to the Supabase project.
- [ ] A Vercel account (Hobby) connected to the GitHub repository.

## 1. Backend on Vercel

1. In Vercel: **Add New... > Project**, then import the `treningsagent` repository.
2. **Root Directory:** `backend`. Vercel detects **FastAPI**. Leave the build
   settings empty: `pyproject.toml` already points Vercel at `api:app`, and
   dependencies come from `uv.lock`.
3. **Project name:** for example `treningsagent-api`.
4. **Environment Variables** (Production):
   - `ANTHROPIC_API_KEY`
   - `DATABASE_URL` (the transaction pooler string, see above)
   - `SUPABASE_URL`
   - `ALLOWED_ORIGINS`: leave it out for now and set it in step 3
   - Optional usage limits (defaults in `backend/limits.py`): `GLOBAL_BUDGET_USD_PER_MONTH` (50),
     `GLOBAL_BUDGET_USD_PER_DAY` (3), `CHAT_MESSAGES_PER_HOUR` (30), `CHAT_TOKENS_PER_DAY` (300000),
     `PLAN_READINGS_PER_DAY` (10),
     and `SUPPORT_URL` for a "Support the app" link when the monthly budget is used up.
     A value here wins over the default. The monthly limit in the Anthropic Console (50 USD on
     28 December 2026, 90 soon) must be higher than the app's: raise it there first
   - Optional: `PLAN_IMPORT_USERS`, who may import a plan: emails with commas between them, or `all`.
     With no value the import is off for everybody
   - Optional: `SENTRY_DSN`, for an email when the app fails (section 6)
5. **Deploy.**
6. Open `https://<backend-domain>/health`. It should return `{"status":"ok"}`.
   Note the domain; the frontend needs it.

## 2. Frontend on Vercel

1. **Add New... > Project**, then import the same repository again.
2. **Root Directory:** `frontend`. Vercel detects **Next.js**. Keep the defaults.
3. **Project name:** for example `treningsagent`.
4. **Environment Variables** (Production):
   - `NEXT_PUBLIC_API_URL`: the backend domain from step 1, with `https://`
     and no trailing slash. This is the only setting that points the frontend
     at the backend.
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (the publishable key, never the secret key)
   - `NEXT_PUBLIC_CONTACT_ADDRESS`: the address on `/privacy` for questions about data. Anyone can
     read it there, so use one that may be public. Without it, the page shows a placeholder
   - Optional: `NEXT_PUBLIC_SENTRY_DSN`, for an email when the app fails (section 6)
5. **Deploy.** Note the production domain.

`NEXT_PUBLIC_*` values are built into the JavaScript. After changing one,
**redeploy** the frontend (Deployments > ... > Redeploy).

## 3. ALLOWED_ORIGINS on the backend

The API only answers browsers coming from the origins listed here (CORS).

1. In the **backend** project: **Settings > Environment Variables**, add
   `ALLOWED_ORIGINS` with the frontend's production origin. That is
   `https://` plus the domain, with no path and no trailing slash. To list more
   than one, separate them with commas (for example the production domain
   and a custom domain). Unset, it allows only `http://localhost:3000`.
2. **Redeploy** the backend. Environment variable changes apply only to new
   deployments.

Preview deployments get their own URLs, so the API rejects them unless you
add those URLs too. That's intended.

## 4. Supabase Auth URLs

In the Supabase dashboard: **Authentication > URL Configuration**.

1. **Site URL:** the frontend's production URL (`https://<frontend-domain>`).
2. **Redirect URLs:** add `https://<frontend-domain>/auth/confirm`. Keep
   `http://localhost:3000/auth/confirm` for local development.
3. Sign-ups stay off (**Authentication > Sign In / Providers**); invite
   users from **Authentication > Users**. Password sign-in only works for
   existing users, so it doesn't open sign-ups.
4. In **Authentication > Sign In / Providers > Email**, keep the **Email**
   provider enabled. Password sign-in uses it too. If **Secure password
   change** is on, the Account page may ask users to sign out and sign in again
   with their password before setting a new one.

## 5. Smoke test

- [ ] `https://<frontend-domain>` shows the landing page, and **Sign in** opens the sign-in page.
- [ ] Your own sign-in link (`/sign-in?link`) arrives, opens `/auth/confirm`, and lands signed in on Today.
- [ ] Account > Set password works. After signing out, the sign-in page takes that password.
- [ ] "Ran 5 km in 30 min, effort 5" in the chat logs a session that shows up under Sessions.
- [ ] Log, edit and delete a session from the Log tab and the session sheet.
- [ ] The dashboard loads.
- [ ] The browser console shows no CORS errors. If it does, recheck step 3.

## 6. An email when the app fails (Sentry)

What is sent, and what never is: `docs/architecture.md`, "When something fails".

1. Make an account on [sentry.io](https://sentry.io/signup/) and choose **European Union (EU)** for
   the data. It can't be changed later. Skip the setup guide: no library is installed.
2. Make two projects: `treningsagent-api` (platform **Python**) and `treningsagent-app`
   (platform **Browser JavaScript**).
3. In each project: **Settings > Security & Privacy**, turn on **Prevent Storing of IP Addresses**.
   Leave **Data Scrubber** on.
4. In each project, make an alert that emails you when a **new issue** comes, and when one that was
   resolved comes back. Resolve an issue when you have fixed it: only then does the same fault send
   an email again.
5. Copy each project's DSN (**Settings > Client Keys (DSN)**) into Vercel, for **Production** only:
   `SENTRY_DSN` in the backend project and `NEXT_PUBLIC_SENTRY_DSN` in the frontend project. A DSN
   is no secret: it can only send events.
6. In both Vercel projects: **Settings > Environment Variables**, check that **Automatically expose
   System Environment Variables** is on. The release in an event comes from there.
7. **Redeploy** both.
8. Test the frontend. Open the live site, open the browser's console, and paste this line. An email
   with the title "Error" must come:

   ```js
   dispatchEvent(new ErrorEvent("error", { error: Object.assign(new Error("x"), { stack: "at " + location.origin + "/_next/static/chunks/test.js:1:1" }) }))
   ```
9. Test the backend when nobody uses the app: the coach is down in this step. First copy the right
   `ANTHROPIC_API_KEY` to a safe place, because Vercel may not show it again. Then put a wrong letter
   in it, redeploy, and send the coach a message. The email says "HTTP 502
   (anthropic.AuthenticationError)". Put the right key back and redeploy.

**Feedback from users** needs the migration `20261228090000_feedback.sql`. Before it has run, the form says
that feedback can't be saved yet. The email ("New feedback ...") holds only an id. Read the text in Supabase:
**Table Editor > feedback**, and look for that id.

## 7. Add to the home screen

**iPhone (Safari):** open the frontend URL in Safari, tap **Share**, then **Add
to Home Screen**, then **Add**. It opens full screen as "Treningsagent".

**Android (Chrome):** open the URL in Chrome, tap the **⋮** menu, then **Add to
home screen** (or **Install app**), then **Install**.

**iPhone home-screen users: sign in with a password.** The home-screen app
keeps its own sign-in, separate from Safari, and an emailed sign-in link
always opens in Safari, so a link can't sign in the home-screen app.

1. A friend: open the home-screen app and sign in with their email and the
   first password that you gave them (`docs/setup.md`, "Let a friend in").
2. To choose their own: **You**, then **Account**, then **Set password**.
3. You, without a password yet: in Safari, open `/sign-in?link`, sign in with
   the link, and set a password under **Account** first.

On Android, the installed app shares Chrome's sign-in.

## Fallback: Render free tier

If `/chat` keeps hitting the 300 s limit, or the Hobby limits pinch, run the
backend on [Render](https://render.com/docs/free) instead. The frontend stays
on Vercel.

1. In Render: **New > Web Service**, then connect the repository.
2. **Root Directory:** `backend`. **Runtime:** Python 3. **Instance type:** Free.
3. **Build Command:** `pip install uv && uv sync --frozen --no-dev`
4. **Start Command:** `uv run --no-dev uvicorn api:app --host 0.0.0.0 --port $PORT`
5. **Environment:** the same names as in step 1 (`ANTHROPIC_API_KEY`,
   `DATABASE_URL`, `SUPABASE_URL`, `ALLOWED_ORIGINS`, and the optional usage
   limits), plus `PYTHON_VERSION` = `3.12`.
6. **Health Check Path:** `/health`.
7. Set the frontend's `NEXT_PUBLIC_API_URL` to the `onrender.com` URL and redeploy the frontend.

Render's free tier trade-offs, from Render's docs:

- The service spins down after 15 minutes without traffic.
- The first request after that waits up to about a minute.
- Each workspace gets 750 free instance hours per month, and free services may be restarted at any time.

Render runs a long-lived process, so there is no per-request function timeout
like Vercel's. Do not use Render's free Postgres; it expires after 30 days.
Keep Supabase.
