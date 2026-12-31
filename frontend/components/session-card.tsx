"use client";

import { useState } from "react";
import { ApiError, deleteSession, type PlanLink, type Session } from "@/lib/api";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import {
  dayLabel,
  formatDuration,
  formatKm,
  formatPace,
  parseDay,
  sessionSummary,
  sportName,
  valueParts,
} from "@/lib/format";
import { ClimbChips } from "./grade";
import { loggedAmount, loggedNote, paceOf } from "@/lib/session-numbers";
import { ChatCard } from "./chat-card";
import { FormError } from "./form-error";
import { PlanLinkNotice, type LinkChange } from "./plan-link-notice";
import { SportMark } from "./sport-mark";
import { Button } from "./states";

/** One template value line: "Hangboard 5 kg · 10 s · 6 sets" (#111). In discreet
 *  mode the values blur and the field's name stays readable. */
export function ValueLine({
  part,
  as: Tag = "p",
  className = "",
}: {
  part: { name: string | null; text: string };
  as?: "p" | "li";
  className?: string;
}) {
  if (!part.name) {
    return (
      <Tag {...SENSITIVE} className={className}>
        {part.text}
      </Tag>
    );
  }
  return (
    <Tag className={className}>
      <span className="font-medium">{part.name}</span> <span {...SENSITIVE}>{part.text}</span>
    </Tag>
  );
}

/** In-chat confirmation that the agent stored a session, with Edit and Undo so
 *  a misread session can be fixed where it happened (design-research.md, item 3).
 *  Undo deletes behind a second tap, like the sheet's Delete (WCAG 3.3.4). */
export function LoggedSessionCard({
  session,
  undone = false,
  edited = false,
  onEdit,
  onUndone,
  onLinkChange,
}: {
  session: Session;
  /** The link to a planned session changed from the card (#117). */
  onLinkChange?: (change: LinkChange, link: PlanLink) => void;
  /** The session was deleted from the card: show it struck through, without actions. */
  undone?: boolean;
  /** The session was changed from the card since the agent logged it. */
  edited?: boolean;
  onEdit: () => void;
  onUndone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function undo() {
    setBusy(true);
    setError(null);
    try {
      await deleteSession(session.id);
      setConfirming(false);
      onUndone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't undo. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const summary = sessionSummary(session);
  if (undone) {
    return (
      <ChatCard label={`Undone: ${summary}`} open={false} mark={<SportMark sport={session.sport} done={false} />} state="Undone · removed from your log">
        <p {...SENSITIVE} className="mt-1 text-ink-muted line-through">
          {summary}
        </p>
      </ChatCard>
    );
  }

  return (
    <ChatCard
      label={`Logged: ${summary}`}
      open={false}
      mark={<SportMark sport={session.sport} done />}
      state={
        <>
          {edited ? "Edited" : "Logged"} · {dayLabel(session.date)}
        </>
      }
    >
      <p {...SENSITIVE} className="mt-1 text-lg font-medium">
        {summary}
      </p>
      {valueParts(session).length > 0 && (
        // A templated session's values, as in Sessions (#111).
        <ul aria-label={`${session.template ?? "Template"} values`} className="mt-2">
          {valueParts(session).map((part, i) => (
            <ValueLine key={i} part={part} as="li" />
          ))}
        </ul>
      )}
      {session.climbs && session.climbs.length > 0 && (
        <div className="mt-2">
          <ClimbChips climbs={session.climbs} max={6} />
        </div>
      )}
      {(session.plan_link?.linked || session.plan_link?.candidates?.length) && (
        // Counted for a planned session, with Undo, or which one it was (#117).
        <div className="mt-3">
          <PlanLinkNotice sessionId={session.id} link={session.plan_link} onChange={onLinkChange} />
        </div>
      )}
      {error && <FormError className="mt-3">{error}</FormError>}
      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2">
          <p className="min-w-40 flex-1">Remove this session from your log?</p>
          <Button variant="text" onClick={() => setConfirming(false)} disabled={busy}>
            Keep
          </Button>
          <Button variant="danger" onClick={undo} disabled={busy}>
            {busy ? "Removing…" : "Remove"}
          </Button>
        </div>
      ) : (
        <div className="mt-1 -ml-3 flex">
          <Button variant="text" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="text" onClick={() => setConfirming(true)}>
            Undo
          </Button>
        </div>
      )}
    </ChatCard>
  );
}

function stats(s: Session): string[] {
  const out: string[] = [];
  if (s.distance_km) out.push(formatKm(s.distance_km));
  out.push(formatDuration(s.duration_min));
  const pace = s.sport === "running" ? paceOf(s) : null;
  if (pace) out.push(`${formatPace(pace)} /km`);
  if (s.climbs?.length) out.push(`${s.climbs_sent ?? 0}/${s.climbs.length} sent`);
  out.push(`effort ${s.effort}`);
  return out;
}

/** A logged session on one line of Sessions, with its number at the right. In a
 *  week (`week`) it has the sport's mark and the weekday; under a title that names
 *  the day (`day`) the name and the number are large. Today's name is heavier.
 *  Sessions have no time of day, so none is made up. The climbs and a log form's
 *  values stay on the session's own page, which the whole row opens. */
export function SessionRow({
  session,
  onOpen,
  today = false,
  look = "week",
}: {
  session: Session;
  onOpen: () => void;
  today?: boolean;
  look?: "week" | "day";
}) {
  const { value, unit } = loggedAmount(session);
  const day = look === "day";
  const note = loggedNote(session);
  const minutes = unit === "km" ? `${formatDuration(session.duration_min)}, ` : "";
  return (
    <div className="@container">
      <button
        {...REVEAL_UNIT}
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        data-today={today ? "" : undefined}
        className={`grid min-h-[70px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 text-left @max-[15rem]:grid-cols-1 ${day ? "pb-2" : "py-2"}`}
        aria-label={`${sportName(session)} on ${dayLabel(session.date)}: ${stats(session).join(", ")}. Show details`}
      >
        <span className="flex min-w-0 items-center gap-3">
          {!day && <SportMark sport={session.sport} done />}
          <span className="min-w-0">
            <span className={`line-clamp-2 [overflow-wrap:anywhere] ${day ? "text-2xl leading-8 font-normal" : `text-lg leading-6 ${today ? "font-semibold" : "font-medium"}`}`}>
              {sportName(session)}
            </span>
            <span className="block text-meta text-ink-muted">
              {!day && <span className="text-meta">{today ? "Today" : weekday(session.date)}</span>}
              {!day && ", "}
              <span {...SENSITIVE}>{day ? `${minutes}${note}${note.startsWith("effort") ? "" : `, effort ${session.effort}`}` : note}</span>
            </span>
          </span>
        </span>
        <span {...SENSITIVE} className="whitespace-nowrap @max-[15rem]:justify-self-end">
          <span data-large="" className={`leading-none font-light tracking-[-0.05em] ${day ? "text-[min(4.5rem,22cqi)]" : "text-[min(2.25rem,14cqi)]"}`}>
            {value}
          </span>{" "}
          <span className="text-meta text-ink-muted">{unit}</span>
        </span>
      </button>
    </div>
  );
}

const weekday = (iso: string) => parseDay(iso).toLocaleDateString("en-GB", { weekday: "long" });
