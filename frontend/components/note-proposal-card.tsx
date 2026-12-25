"use client";

import { useState } from "react";
import { ApiError, type NoteProposal } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { fullDate } from "@/lib/format";
import { NOTE_MAX } from "@/lib/notes";
import Link from "./app-link";
import { ChatCard, useFocusAfter } from "./chat-card";
import { TEXTAREA } from "./field";
import { FormError } from "./form-error";
import { Button } from "./states";

/** A note the coach suggests remembering: its words and the day it was observed,
 *  with Save, Edit and Dismiss. Nothing is stored until Save. `for_coach` is
 *  never shown. */
export function NoteProposalCard({
  proposal,
  status,
  onSave,
  onDismiss,
}: {
  proposal: NoteProposal;
  status: "open" | "saved" | "dismissed";
  /** Store the note with this text. Resolves when saved; throws to show an error. */
  onSave: (text: string) => Promise<void>;
  onDismiss: () => void;
}) {
  const [text, setText] = useState(proposal.note.text);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linkRef = useFocusAfter(status === "saved" && busy);
  if (status === "dismissed") return null;

  if (status === "saved") {
    return (
      <ChatCard label="Suggested note" open={false} state="Note saved">
        <Link ref={linkRef} href="/you/notes" className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
          What the coach remembers
        </Link>
      </ChatCard>
    );
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(text.trim());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the note. Try again.");
      setBusy(false);
    }
  }

  return (
    <ChatCard label="Suggested note" open state="Suggested note · not saved yet">
      {editing ? (
        <textarea
          aria-label="Note text"
          autoFocus
          rows={3}
          maxLength={NOTE_MAX}
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          className={`${TEXTAREA} mt-2`}
          {...SENSITIVE}
        />
      ) : (
        <p {...SENSITIVE} className="mt-1 text-lg">
          {text}
        </p>
      )}
      <p className="mt-1 text-meta text-ink-muted">Observed {fullDate(proposal.note.observed_on)}</p>
      {error && <FormError className="mt-3">{error}</FormError>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {/* Keeps focus in the text box, so the keyboard does not close under the tap. */}
        <Button onMouseDown={(e) => e.preventDefault()} onClick={save} disabled={busy || !text.trim()} className="flex-1">
          {busy ? "Saving…" : "Save"}
        </Button>
        {!editing && (
          <Button variant="text" onClick={() => setEditing(true)} disabled={busy}>
            Edit
          </Button>
        )}
        <Button variant="text" onClick={onDismiss} disabled={busy}>
          Dismiss
        </Button>
      </div>
    </ChatCard>
  );
}
