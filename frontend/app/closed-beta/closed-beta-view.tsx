"use client";

import { TryDemo } from "@/components/demo/try-demo";
import { EntryPage } from "@/components/entry-page";
import { useSignOut } from "@/components/nav";
import { Button } from "@/components/states";
import { CLOSED_BETA } from "@/lib/limits";

export function ClosedBetaView() {
  const { busy, signOut } = useSignOut();
  return (
    <EntryPage
      title={CLOSED_BETA.title}
      actions={
        <>
          <p className="border-t border-line-strong pt-4 text-ink-muted">The demo shows the app with a made-up athlete.</p>
          <TryDemo />
          <Button variant="text" className="self-center" onClick={signOut} disabled={busy}>
            {busy ? "Signing out…" : "Sign out"}
          </Button>
        </>
      }
    >
      <p className="text-lg">{CLOSED_BETA.body}</p>
    </EntryPage>
  );
}
