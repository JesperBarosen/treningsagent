"use client";

import { useEffect, useRef } from "react";
import { Button } from "./states";

/** "Deleting always asks first": the question in place, with Keep and Delete.
 *  Focus goes to Keep; Escape keeps. */
export function ConfirmDelete({
  title,
  question,
  busy,
  error,
  confirmLabel = "Delete",
  onDelete,
  onKeep,
}: {
  title: string;
  question: string;
  busy: boolean;
  /** Why it was not deleted; the box stays so the user can try again. */
  error?: string | null;
  /** For a step that loses something without deleting a stored thing. */
  confirmLabel?: string;
  onDelete: () => void;
  onKeep: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boxRef.current?.querySelector("button")?.focus();
  }, []);

  return (
    <div
      ref={boxRef}
      role="alertdialog"
      aria-label={title}
      onKeyDown={(e) => e.key === "Escape" && !busy && onKeep()}
      className="rounded-lg border border-line bg-surface p-4"
    >
      <p className="text-sm">{question}</p>
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="ghost" onClick={onKeep} disabled={busy} className="flex-1 border border-control">
          Keep
        </Button>
        <Button onClick={onDelete} disabled={busy} className="flex-1 bg-danger!">
          {busy ? "Deleting…" : confirmLabel}
        </Button>
      </div>
    </div>
  );
}
