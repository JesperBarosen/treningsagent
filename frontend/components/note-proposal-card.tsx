"use client";

import { useState } from "react";
import { ApiError, type NoteProposal } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { fullDate } from "@/lib/format";
import { NOTE_MAX } from "@/lib/notes";
import Link from "./app-link";
import { TEXTAREA } from "./field";
import { Button } from "./states";

const OUTLINED =
  "inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-control px-3 text-sm font-bold text-ink transition hover:bg-sunken disabled:opacity-40";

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
  if (status === "dismissed") return null;

  if (status === "saved") {
    return (
      <section aria-label="Suggested note" className="rounded-lg border border-line bg-surface p-3">
        <p className="text-meta font-medium text-ink-muted">Note saved</p>
        <Link
          href="/you/notes"
          className="inline-flex min-h-11 items-center text-sm font-bold text-accent underline-offset-2 hover:underline"
        >
          What the coach remembers
        </Link>
      </section>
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
    <section aria-label="Suggested note" className="rounded-lg border border-dashed border-control bg-surface p-3">
      <p className="text-meta font-medium text-ink-muted">Suggested note · not saved yet</p>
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
        <p {...SENSITIVE} className="mt-1 text-sm break-words">
          {text}
        </p>
      )}
      <p className="mt-1 text-meta text-ink-muted">Observed {fullDate(proposal.note.observed_on)}</p>
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        {/* Keeps focus in the text box, so the keyboard does not close under the tap. */}
        <Button onMouseDown={(e) => e.preventDefault()} onClick={save} disabled={busy || !text.trim()} className="flex-1 px-3">
          {busy ? "Saving…" : "Save"}
        </Button>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} disabled={busy} className={OUTLINED}>
            Edit
          </button>
        )}
        <button type="button" onClick={onDismiss} disabled={busy} className={OUTLINED}>
          Dismiss
        </button>
      </div>
    </section>
  );
}
