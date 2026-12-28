"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { TryDemo } from "@/components/demo/try-demo";
import { EntryPage } from "@/components/entry-page";
import { FIELD, LABEL } from "@/components/field";
import { Button } from "@/components/states";
import { forgetLiveOwner } from "@/lib/live-session";
import { forgetHandOffs } from "@/lib/end-session";
import { IS_APP } from "@/lib/is-app";
import { clearSavedReads } from "@/lib/saved-reads";
import { noteSessionEnd } from "@/lib/session-end";
import { hasSession } from "@/lib/supabase/session-cookie";
import { supabaseBrowser } from "@/lib/supabase/client";

type Method = "link" | "password";
type Status = { kind: "idle" | "sending" } | { kind: "sent"; email: string } | { kind: "error"; message: string };

const never = () => () => {};
const linkFailedInUrl = () => new URLSearchParams(window.location.search).get("error") === "link";

/** The prerendered form stays in place when the script starts, so what someone (or
 *  a password manager) filled in before that is kept. Only a failed link starts anew. */
export function SignInFormFromUrl() {
  const linkFailed = useSyncExternalStore(never, linkFailedInUrl, () => false);
  return <SignInForm key={String(linkFailed)} linkFailed={linkFailed} />;
}

/** Sign in with a password, or with a link by email. The app has no other way to
 *  reset a password: the link signs in, and a new one is set under Account. */
export function SignInForm({ linkFailed = false }: { linkFailed?: boolean }) {
  const [method, setMethod] = useState<Method>(linkFailed ? "link" : "password");
  // The fields hold their own text, so they work before the script does. This is
  // the last address that was sent, for the way back from "Check your email".
  const [email, setEmail] = useState("");
  const emailField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<Status>(
    linkFailed
      ? { kind: "error", message: "That sign-in link didn't work. It may have expired or been used, or been opened in another browser. Request a new one here, or sign in with your password." }
      : { kind: "idle" },
  );

  // A tapped button that goes away takes the focus with it, so the title gets it.
  const title = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const sent = status.kind === "sent";
  useEffect(() => {
    if (moved.current) title.current?.focus(); // with the scroll: on a low screen it can be above the view
  }, [method, sent]);

  function change(to: Method) {
    moved.current = true;
    setMethod(to);
    setStatus({ kind: "idle" });
  }

  // Also after a session that ended by itself: the next one may be somebody else.
  useEffect(() => {
    forgetLiveOwner();
    noteSessionEnd();
    // Not when only the check of a good session failed: that user comes back to their draft.
    if (!hasSession()) {
      forgetHandOffs();
      clearSavedReads();
    }
  }, []);

  async function sendLink(address: string) {
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: address,
      // Invite only: never create an account here (sign-ups are also off in Supabase).
      // The link lands on /auth/confirm (http://localhost:3000/auth/confirm in dev),
      // which must be in Supabase's redirect URL allow list.
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
    if (error?.status === 429) {
      setStatus({ kind: "error", message: "Too many sign-in emails. Wait a few minutes and try again." });
    } else if (error && error.status !== 400 && error.status !== 422) {
      setStatus({ kind: "error", message: "Couldn't send the link. Try again." });
    } else {
      // Unknown addresses get the same answer, so the form doesn't reveal who is invited.
      moved.current = true;
      setStatus({ kind: "sent", email: address });
    }
  }

  async function signInWithPassword(address: string, password: string) {
    // Signs in only an existing (invited) user; this never creates an account.
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email: address, password });
    if (!error) {
      if (IS_APP && !(await (await import("@/lib/app-session")).sessionKept())) {
        return setStatus({ kind: "error", message: "This phone could not keep your sign-in. Unlock it, then try again." });
      }
      // A full page load, so the proxy sees the new session cookie.
      window.location.replace(`${window.location.origin}/`);
      return;
    }
    if (passwordField.current) passwordField.current.value = "";
    if (error.status === 429) {
      setStatus({ kind: "error", message: "Too many attempts. Wait a few minutes and try again." });
    } else if (error.status === 400) {
      // Same message for an unknown address and a wrong password.
      setStatus({ kind: "error", message: IS_APP ? "Wrong email or password." : "Wrong email or password. No password yet? Use an email link, then set one under Account." });
    } else {
      setStatus({ kind: "error", message: "Couldn't sign in. Try again." });
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const address = emailField.current!.value.trim();
    const password = passwordField.current?.value ?? "";
    if (!address || (method === "password" && !password)) return;
    setEmail(address);
    setStatus({ kind: "sending" });
    await (method === "link" ? sendLink(address) : signInWithPassword(address, password));
  }

  if (status.kind === "sent") {
    return (
      <EntryPage
        title="Check your email"
        titleRef={title}
        actions={
          <Button variant="outline" className="w-full" onClick={() => setStatus({ kind: "idle" })}>
            Use another email
          </Button>
        }
      >
        <p role="status" className="text-lg text-ink-muted [overflow-wrap:anywhere]">
          If <span className="font-medium text-ink">{status.email}</span> has access, a sign-in link is on its way. Open it in this
          browser.
        </p>
      </EntryPage>
    );
  }

  const link = method === "link";
  const sending = status.kind === "sending";
  const errorProps =
    status.kind === "error" ? { "aria-invalid": true, "aria-describedby": "sign-in-error" } : {};

  return (
    <EntryPage
      title={link ? "Sign in with a link" : "Train with a coach that reads your log"}
      titleRef={title}
      actions={
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="email" className={LABEL}>
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete={link ? "email" : "username"}
              required
              ref={emailField}
              defaultValue={email}
              {...errorProps}
              className={FIELD}
              placeholder="you@example.com"
            />
          </div>
          {!link && (
            <div>
              <label htmlFor="password" className={LABEL}>
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                ref={passwordField}
                {...errorProps}
                className={FIELD}
              />
            </div>
          )}
          {status.kind === "error" && (
            <p id="sign-in-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-meta text-danger">
              {status.message}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={sending}>
            {link ? (sending ? "Sending" : "Email me a sign-in link") : sending ? "Signing in" : "Sign in"}
          </Button>
          <div className="flex flex-wrap justify-between border-t border-line-strong pt-1">
            {/* A link in an email opens the browser, which can't sign in the app. */}
            {!IS_APP && (
              <Button variant="text" className="-ml-3" onClick={() => change(link ? "password" : "link")}>
                {link ? "Use a password" : "Forgot password"}
              </Button>
            )}
            <div className={IS_APP ? "-ml-3" : "-mr-3"}>
              <TryDemo variant="text" />
            </div>
          </div>
        </form>
      }
    >
      <p className="text-ink-muted">
        {IS_APP
          ? "treningsagent is invite only. No password yet, or forgot it? Open the website in your browser, sign in with an email link, and set a password under Account."
          : link
          ? "We'll email you a link that signs you in. Then you can set a new password under Account. treningsagent is invite only."
          : "treningsagent is invite only. No password yet? Sign in with a link by email instead."}
      </p>
      {!link && !IS_APP && (
        <Button variant="text" className="-my-2 -ml-3 self-start" onClick={() => change("link")}>
          Use an email link
        </Button>
      )}
    </EntryPage>
  );
}
