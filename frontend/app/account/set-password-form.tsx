"use client";

import { useState, type FormEvent } from "react";
import { FIELD, LABEL } from "@/components/field";
import { Button } from "@/components/states";
import { reportFailedSave } from "@/lib/report";
import { supabaseBrowser } from "@/lib/supabase/client";

export const MIN_PASSWORD_LENGTH = 8;

type Status = { kind: "idle" | "saving" | "saved" } | { kind: "error"; message: string };

/** Sets (or changes) the signed-in user's password. A friend gets the first one from whoever
 *  invited them, and can choose their own here. */
export function SetPasswordForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== password;
  const valid = password.length >= MIN_PASSWORD_LENGTH && confirm === password;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setStatus({ kind: "saving" });
    const { error } = await supabaseBrowser().auth.updateUser({ password });
    if (!error) {
      setPassword("");
      setConfirm("");
      setStatus({ kind: "saved" });
    } else if (error.code === "same_password") {
      setStatus({ kind: "error", message: "That's already your password." });
    } else if (error.code === "weak_password") {
      setStatus({ kind: "error", message: "That password is too weak. Try a longer one." });
    } else if (error.code === "reauthentication_needed") {
      // Supabase wants a fresh sign-in first. Never an email link: a friend gets no mail.
      setStatus({ kind: "error", message: "Sign out, sign in again with your password, and then set the new one." });
    } else {
      if ((error.status ?? 0) >= 500) reportFailedSave("password", error);
      setStatus({ kind: "error", message: "Couldn't save the password. Try again." });
    }
  }


  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div>
        <label htmlFor="new-password" className={LABEL}>
          New password
        </label>
        <input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (status.kind !== "saving") setStatus({ kind: "idle" });
          }}
          aria-invalid={tooShort || undefined}
          aria-describedby="password-hint"
          className={FIELD}
        />
        <p id="password-hint" className={`mt-1 text-meta ${tooShort ? "text-danger" : "text-ink-muted"}`}>
          At least {MIN_PASSWORD_LENGTH} characters.
        </p>
      </div>
      <div>
        <label htmlFor="confirm-password" className={LABEL}>
          Repeat password
        </label>
        <input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? "confirm-hint" : undefined}
          className={FIELD}
        />
        {mismatch && (
          <p id="confirm-hint" className="mt-1 text-meta text-danger">
            The passwords don&apos;t match.
          </p>
        )}
      </div>

      {status.kind === "error" && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {status.message}
        </p>
      )}
      {status.kind === "saved" && (
        <p role="status" className="rounded-md bg-accent-soft px-3 py-2 text-sm">
          Password saved. You can now sign in with your email and this password.
        </p>
      )}

      <Button type="submit" className="mt-1 min-h-13 w-full text-base" disabled={!valid || status.kind === "saving"}>
        {status.kind === "saving" ? "Saving" : "Set password"}
      </Button>
    </form>
  );
}
