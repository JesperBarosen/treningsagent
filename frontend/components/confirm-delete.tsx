"use client";

import { useEffect, useRef } from "react";
import { FormError } from "./form-error";
import { Button } from "./states";

/** "Deleting always asks first": the question in place, with Keep and Delete.
 *  Focus goes to Keep; Escape keeps. */
export function ConfirmDelete({
  title,
  question,
  busy,
  error,
  confirmLabel = "Delete",
  keepLabel = "Keep",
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
  keepLabel?: string;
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
        <FormError className="mt-3">{error}</FormError>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={onKeep} disabled={busy} className="flex-1">
          {keepLabel}
        </Button>
        <Button onClick={onDelete} disabled={busy} className="flex-1 bg-danger!">
          {!busy ? confirmLabel : confirmLabel === "Delete" ? "Deleting…" : "One moment…"}
        </Button>
      </div>
    </div>
  );
}
