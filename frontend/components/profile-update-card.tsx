"use client";

import { useState } from "react";
import { ApiError, type ProfileUpdate } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { changeLines } from "@/lib/profile";
import { ChatCard } from "./chat-card";
import { FormError } from "./form-error";
import { Button } from "./states";

/** A change to the training profile the coach proposed (#137): what changes,
 *  from what to what, with Save and Dismiss. Nothing is stored until Save,
 *  whatever "Save without asking" says. */
export function ProfileUpdateCard({
  update,
  status,
  onSave,
  onDismiss,
}: {
  update: ProfileUpdate;
  status: "open" | "saved" | "dismissed";
  /** Store the change. Resolves when saved; throws to show an error. */
  onSave: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (status === "dismissed") return null;
  const lines = changeLines(update.changes, update.before);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the change. Try again.");
      setBusy(false);
    }
  }

  return (
    <ChatCard
      label="Profile change"
      open={status === "open"}
      state={status === "saved" ? "Profile updated" : "Profile change · not saved yet"}
    >
      <ul className="mt-2 space-y-2">
        {lines.map((l) => (
          <li key={l.label}>
            <span className="font-medium">{l.label}: </span>
            <span {...SENSITIVE}>
              <span className="text-ink-muted">{l.from}</span> → {l.to}
            </span>
          </li>
        ))}
      </ul>
      {error && <FormError className="mt-3">{error}</FormError>}
      {status === "open" && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={busy} className="flex-1">
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button variant="text" onClick={onDismiss} disabled={busy}>
            Dismiss
          </Button>
        </div>
      )}
    </ChatCard>
  );
}
