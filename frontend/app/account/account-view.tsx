"use client";

import { useEffect, useRef, useState } from "react";
import { BigTitle } from "@/components/big-number";
import { ConfirmDelete } from "@/components/confirm-delete";
import { LineSection } from "@/components/line-section";
import { useSignOut } from "@/components/nav";
import { PageHeader } from "@/components/page-header";
import { SettingRow } from "@/components/setting-row";
import { Button } from "@/components/states";
import { deleteConversations } from "@/lib/api";
import { clearSavedChats } from "@/lib/chat-storage";
import { SENSITIVE } from "@/lib/discreet";
import { currentUserEmail } from "@/lib/user-name";
import { AutoSaveSetting } from "./auto-save-setting";
import { ChartSettings } from "./chart-settings";
import { SetPasswordForm } from "./set-password-form";

/** You → Account: who is signed in, what the coach may do on its own, the charts,
 *  the password and the chats, and Sign out. */
export function AccountView() {
  const { busy, signOut } = useSignOut();
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    void currentUserEmail().then(setEmail);
  }, []);

  const at = email?.indexOf("@") ?? -1;
  return (
    <div className="flex flex-col gap-6 pb-12">
      <div>
        <PageHeader title="Account" back="/you" />
        <div className="mt-3" {...(email ? SENSITIVE : {})}>
          <BigTitle as="p">
            {email && at > 0 ? (
              <>
                {email.slice(0, at + 1)}
                {/* An address is one long word: it breaks here first. */}
                <wbr />
                {email.slice(at + 1)}
              </>
            ) : (
              "Your account"
            )}
          </BigTitle>
        </div>
      </div>

      <LineSection label="Coach">
        <AutoSaveSetting />
      </LineSection>

      <LineSection label="Charts and Dashboard">
        <ChartSettings />
      </LineSection>

      <LineSection label="Your data">
        <ul className="-mt-2 divide-y divide-line">
          <Password />
          <DeleteChats />
        </ul>
      </LineSection>

      <Button variant="outline" className="w-full" onClick={signOut} disabled={busy}>
        {busy ? "Signing out" : "Sign out"}
      </Button>
    </div>
  );
}

/** "Set password": the form opens under its row. */
function Password() {
  const [open, setOpen] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) form.current?.querySelector("input")?.focus();
  }, [open]);
  return (
    <li>
      <SettingRow label="Set password" hint="To sign in without an email link" onClick={() => setOpen((v) => !v)} open={open} />
      {open && (
        <div ref={form} className="pb-4">
          <p className="mb-4 text-meta text-ink-muted">
            Sign in with your email and a password instead of an email link. The iPhone home-screen app needs this,
            because it can&apos;t open sign-in links.
          </p>
          <SetPasswordForm />
        </div>
      )}
    </li>
  );
}

/** "Delete all chats": a row that asks first. The chats on the server and the
 *  one cached on this device go; logged sessions stay. */
function DeleteChats() {
  const [state, setState] = useState<"idle" | "asking" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const row = useRef<HTMLButtonElement>(null);

  function close() {
    setState("idle");
    setError(null);
    row.current?.focus();
  }

  async function deleteAll() {
    setState("busy");
    setError(null);
    try {
      await deleteConversations();
    } catch {
      setError("The chats were not deleted. Try again.");
      setState("asking");
      return;
    }
    clearSavedChats();
    setState("done");
    row.current?.focus();
  }

  const asks = state === "asking" || state === "busy";
  return (
    <li>
      <SettingRow ref={row} label="Delete all chats" hint="Your sessions, plans and goals stay" onClick={() => setState("asking")} open={asks} />
      {asks && (
        <div className="pb-3">
          <ConfirmDelete
            title="Delete all chats"
            question="Delete every chat with the coach, on all your devices? This cannot be undone. Logged sessions stay, and so do saved plans and goals."
            busy={state === "busy"}
            error={error}
            onDelete={deleteAll}
            onKeep={close}
          />
        </div>
      )}
      {/* Always there, so a screen reader hears the line that appears in it. */}
      <div aria-live="polite">{state === "done" && <p className="pb-3 text-meta text-ink-muted">All chats are deleted.</p>}</div>
    </li>
  );
}
