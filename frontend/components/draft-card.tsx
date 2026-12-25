"use client";

import { useState } from "react";
import { ApiError, type Draft, type Session } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { dayLabel, sessionSummary, valueParts } from "@/lib/format";
import { ClimbChips } from "./grade";
import { ValueLine } from "./session-card";
import { ChatCard } from "./chat-card";
import { FormError } from "./form-error";
import { CloseIcon } from "./icons";
import { SportMark } from "./sport-mark";
import { Button, ButtonLink } from "./states";
import { TagList } from "./tag-list";

/** For display helpers that take a Session: a draft has no id yet. */
export const asSession = (d: Draft): Session => ({ ...d, id: 0 });

/** A session the coach understood but didn't store (N4). Save stores it in one
 *  tap; Review opens the Log form prefilled; the x dismisses it. Nothing is in
 *  the log until the user saves. */
export function DraftCard({
  draft,
  onSave,
  onReview,
  onDismiss,
}: {
  draft: Draft;
  /** Store the draft as it is. Resolves when saved; throws to show an error. */
  onSave: () => Promise<void>;
  onReview: () => void;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = asSession(draft);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the session. Try again.");
      setBusy(false);
    }
  }

  return (
    <ChatCard
      label={`Draft: ${sessionSummary(session)}`}
      open
      mark={<SportMark sport={draft.sport} done={false} />}
      state={<>Not saved yet · {dayLabel(draft.date)}</>}
      aside={
        <button
          type="button"
          onClick={onDismiss}
          disabled={busy}
          aria-label="Dismiss draft"
          title="Dismiss draft"
          className="relative -my-3 -mr-3 grid size-11 shrink-0 place-items-center rounded-md text-ink-muted hover:bg-sunken"
        >
          <CloseIcon size={18} />
        </button>
      }
    >
      <p {...SENSITIVE} className="mt-1 text-lg font-medium">
        {sessionSummary(session)}
      </p>
      {valueParts(session).length > 0 && (
        // A template's values, one compact line each (#102, A2 variant A); the
        // template's name is the title above. Review shows the whole form.
        <ul aria-label={`${draft.template ?? "Template"} values`} className="mt-2">
          {valueParts(session).map((part, i) => (
            <ValueLine key={i} part={part} as="li" />
          ))}
        </ul>
      )}
      <TagList tags={draft.tags} className="mt-2" />
      {draft.climbs && draft.climbs.length > 0 && (
        <div className="mt-2">
          <ClimbChips climbs={draft.climbs} max={6} />
        </div>
      )}
      {error && <FormError className="mt-3">{error}</FormError>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={save} disabled={busy} className="flex-1">
          {busy ? "Saving…" : "Save"}
        </Button>
        {/* A link, so it works as navigation; onReview hands the draft to the form first. */}
        <ButtonLink
          variant="text"
          href="/log"
          onClick={onReview}
          aria-disabled={busy}
          className="aria-disabled:pointer-events-none aria-disabled:opacity-40"
        >
          Review
        </ButtonLink>
      </div>
    </ChatCard>
  );
}
