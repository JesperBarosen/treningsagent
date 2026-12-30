# The iPhone app

The same pages as the website, in a native shell (Capacitor 9, iOS 16 and later), so friends can get the app through TestFlight. The website does not change: `npm run build` is as it was.

## How it works

- `npm run build:ios` (in `frontend`) builds the pages as plain files in `out/` and copies them to the Xcode project in `frontend/ios`. It works on every computer; Xcode itself needs a Mac, and GitHub has one. It takes the three addresses (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_URL`) only from the command's own environment, never from `.env.local`, so a test build can't reach the real project by mistake. `NEXT_PUBLIC_APP=ios` is the switch: `next.config.ts` picks the static build, and `IS_APP` (`frontend/lib/is-app.ts`) the few lines that differ.
- The pages are in the app, so a change to the website reaches the app only with a new build. The API is shared: a change there must keep working for the builds that friends still have.
- **The sign-in** is in the phone's Keychain. Supabase's library writes cookies; in the app they are in memory (`lib/supabase/cookie-jar.ts`), and `lib/app-session.ts` keeps them in the Keychain: on this phone only, readable while it is unlocked, not in iCloud. A mark in the app's own storage goes when the app is deleted. The Keychain does not, so without the mark it is emptied: a new install starts signed out.
- **Who gets which page:** `components/app-gate.tsx` does what `proxy.ts` does on the website. It reads the Keychain before anything is drawn. The API still checks every call.
- **Which file answers an address:** `ios/App/App/AppRouter.swift`. `scripts/app-files.mjs` has the same rule for tests on a computer.
- **Keychain package:** `@aparajita/capacitor-secure-storage` 9.0.0 with `keychain-swift` 24.0.0, both pinned. We read the Swift code of both on 2026-12-28: they call only Apple's Keychain, with no network and no log. Read the new code before you raise a version. The pins are in `package-lock.json` and `Package.resolved`, and the build stops when Xcode would take another version.

## What needs a server, a cookie or the website's address

| Place | On the website | In the app |
|---|---|---|
| `proxy.ts` | sends you to sign in, picks what `/` shows, renews the cookie | `app-gate.tsx`; Supabase's library renews the session in the page |
| `app/auth/confirm/route.ts`, `lib/supabase/server.ts` | ends the sign-in from an email link | left out: the link opens the browser, so the app has email and password only |
| `lib/supabase/session-cookie.ts`, `client.ts` | `document.cookie` | the jar in memory, kept in the Keychain |
| `emailRedirectTo` in `sign-in-form.tsx` | the website's address | not used: the app sends no email link |
| A forgotten password, and a new one that needs a fresh sign-in (Account) | no email link either | the same text: ask the person who invited you, or sign out and in again |
| Full page loads (sign-in, sign-out, a 401, closed beta) | the site's own address | `capacitor://localhost`; each one waits until the Keychain is written |
| The rewrite of `/demo/...` in `next.config.ts` | Next.js | the router's rule |
| The landing page | `/` when signed out | none: the app opens on sign-in, which has "Try the demo" |
| `manifest.ts`, the preview picture for links | the installed web app, shared links | not used |
| The API's allowed origins (`backend/env.py`) | `ALLOWED_ORIGINS` | `capacitor://localhost`, always allowed. Every Capacitor app has this address, so it proves nothing: each call needs a valid sign-in |

## Tests

- `npm test`: the sign-in with a made-up Keychain, the router's rule and the rules for the three workflows.
- `npm run test:app`: builds the app's files and opens every page in a browser, with no server behind it.
- GitHub, on each pull request that touches `frontend/` (`.github/workflows/ios-app.yml`): `npm run test:app`, in about a minute.
- GitHub, only when a part of the app itself changes (the list is in `.github/workflows/ios-simulator.yml`), or by hand: the app in an iPhone simulator (`ios/App/AppUITests`): sign in, start again, delete and install, the keyboard over the fields, light and dark. It takes about 25 minutes, and can wait longer for a free Mac. The screenshots are in the run's `iphone-screenshots`. It has no secrets and talks to a mock. A file that the app's sign-in or its tests start to use goes on that list.

## TestFlight

`.github/workflows/testflight.yml` starts by hand and only from `main`. The first job compiles the app without any secret. The second waits for your approval, and only it can read Apple's key. It runs only Apple's tools: it signs, checks that the app may use the Keychain, and uploads.

### Set it up once

1. In App Store Connect, open **Users and Access → Integrations → App Store Connect API** and make a **team key** with the role **Admin**. A lower role can't sign with the certificate that Apple keeps. Download the `.p8` file: Apple gives it once.
2. In GitHub, open **Settings → Environments → testflight** and add four secrets:
   - `APP_STORE_CONNECT_KEY`: the whole text of the `.p8` file.
   - `APP_STORE_CONNECT_KEY_ID`: the key's id.
   - `APP_STORE_CONNECT_ISSUER_ID`: the id above the list of keys.
   - `APPLE_TEAM_ID`: from developer.apple.com, **Membership details**.
3. In GitHub, open **Settings → Secrets and variables → Actions → Variables** and add three repository variables, with the same values as on the website's Vercel project: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_API_URL`. They are public values. For an email when the app fails, add `NEXT_PUBLIC_SENTRY_DSN` too (`docs/deploy.md`, section 6). Add `NEXT_PUBLIC_CONTACT_ADDRESS`: the page `/privacy` shows it, and anyone can read it.
4. Keep the `.p8` file in your password manager, and delete the download. If it gets out, revoke the key in App Store Connect: the app itself goes on working.

### Send a version

1. Deploy the API first when the new pages need it.
2. Did the simulator test run on the last change of `frontend/`? If not, run it now: **Actions → iPhone simulator → Run workflow** on `main`. Go on when it is green.
3. In GitHub, open **Actions → TestFlight → Run workflow** on `main`.
4. When the first job is done, approve the second.
5. After Apple has processed the build, open it in **App Store Connect → TestFlight**.

### Let friends in

1. Test it yourself first: add yourself to an **internal** group. This needs no review.
2. For friends, make an **external** group and add the build. Apple reviews the first one (Beta App Review). It asks for a contact, a privacy policy address and a way to sign in: give it a test account that is on the invite list.
3. Send the invitation. A friend also needs an account and a password: put their email address on the invite list (`beta_invites`), make the account in Supabase with **Auto Confirm User** on, and give them the first password yourself (`docs/setup.md`). Without the invite they sign in, and the API then refuses every call. They change it under Account. No email link reaches a friend: Supabase's own email goes only to members of your Supabase team.
4. A build stops after 90 days. Send a new one before that.

## Limits

- The app needs the network, as the website does.
- Portrait only, and made for the iPhone. On an iPad it runs in the iPhone's size.
- It has no notifications.
