"use client";

import { useState } from "react";
import { ApiError, deleteSession, type PlanLink, type Session } from "@/lib/api";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import {
  dayLabel,
  formatDuration,
  formatKm,
  formatPace,
  sessionSummary,
  sportName,
  valueParts,
} from "@/lib/format";
import { ClimbChips } from "./grade";
import { SPORT_COLOUR } from "@/lib/today";
import { CheckIcon, SportBadge } from "./icons";
import { PlanLinkNotice, type LinkChange } from "./plan-link-notice";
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

  if (undone) {
    return (
      <div className="rounded-lg border border-dashed border-line p-3 text-ink-muted">
        <p className="text-meta font-medium">Undone · removed from your log</p>
        <p {...SENSITIVE} className="truncate text-sm line-through tabular-nums">
          {sessionSummary(session)}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center gap-3">
        <SportBadge sport={session.sport} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-meta font-medium text-accent">
            <CheckIcon size={12} /> {edited ? "Edited" : "Logged"} · {dayLabel(session.date)}
          </p>
          <p {...SENSITIVE} className="truncate text-sm font-semibold tabular-nums">
            {sessionSummary(session)}
          </p>
        </div>
      </div>
      {valueParts(session).length > 0 && (
        // A templated session's values, as in Sessions (#111).
        <ul aria-label={`${session.template ?? "Template"} values`} className="mt-1.5 pl-11">
          {valueParts(session).map((part, i) => (
            <ValueLine key={i} part={part} as="li" className="text-sm text-ink tabular-nums" />
          ))}
        </ul>
      )}
      {session.climbs && session.climbs.length > 0 && (
        <div className="mt-2.5 pl-11">
          <ClimbChips climbs={session.climbs} max={6} />
        </div>
      )}
      {(session.plan_link?.linked || session.plan_link?.candidates?.length) && (
        // Counted for a planned session, with Undo, or which one it was (#117).
        <div className="mt-3">
          <PlanLinkNotice sessionId={session.id} link={session.plan_link} onChange={onLinkChange} />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {confirming ? (
        <div className="mt-3 flex items-center gap-2">
          <p className="flex-1 text-sm">Remove this session from your log?</p>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
            Keep
          </Button>
          <Button onClick={undo} disabled={busy} className="bg-danger!">
            {busy ? "Removing…" : "Remove"}
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button variant="ghost" onClick={onEdit} className="flex-1 border border-control">
            Edit
          </Button>
          <Button
            variant="ghost"
            onClick={() => setConfirming(true)}
            className="flex-1 border border-control"
          >
            Undo
          </Button>
        </div>
      )}
    </div>
  );
}

function stats(s: Session): string[] {
  const out: string[] = [];
  if (s.distance_km) out.push(formatKm(s.distance_km));
  out.push(formatDuration(s.duration_min));
  if (s.pace_min_per_km) out.push(`${formatPace(s.pace_min_per_km)} /km`);
  if (s.climbs?.length) out.push(`${s.climbs_sent ?? 0}/${s.climbs.length} sent`);
  out.push(`effort ${s.effort}`);
  return out;
}

/** A row in the sessions list (fix/redesign-polish): a 4 px bar in the sport's
 *  colour, the title (two lines at most), the day and the key numbers in
 *  tabular figures, and which climbs were sent. Today's session is filled
 *  apricot with dark text. Sessions have no time of day, so there is no time
 *  column and none is made up. A template's values (Hangboard 5 kg · 10 s …)
 *  stay in the details sheet, which the whole row opens, so the list stays short. */
export function SessionRow({
  session,
  onOpen,
  today = false,
  showDate = true,
}: {
  session: Session;
  onOpen: () => void;
  today?: boolean;
  /** False under a header that already names the day (Sessions in day mode). */
  showDate?: boolean;
}) {
  return (
    <button
      {...REVEAL_UNIT}
      type="button"
      onClick={onOpen}
      data-today={today ? "" : undefined}
      className={`flex w-full items-stretch gap-3 rounded-md py-3 text-left ${today ? "bg-accent px-3 text-on-accent" : "pr-1"}`}
      aria-label={`${sportName(session)} on ${dayLabel(session.date)}: ${stats(session).join(", ")}. Show details`}
    >
      <span
        aria-hidden="true"
        data-sport-bar=""
        className="w-1 shrink-0 rounded-sm"
        style={{ backgroundColor: today ? "currentColor" : SPORT_COLOUR[session.sport] }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p className="line-clamp-2 min-w-0 font-bold break-words">{sportName(session)}</p>
          {showDate && <p className={`shrink-0 text-meta ${today ? "" : "text-ink-muted"}`}>{dayLabel(session.date)}</p>}
        </div>
        <p {...SENSITIVE} className={`mt-0.5 text-sm tabular-nums ${today ? "" : "text-ink-muted"}`}>
          {stats(session).join(" · ")}
        </p>
        {session.climbs && session.climbs.length > 0 && (
          <div className="mt-2">
            <ClimbChips climbs={session.climbs} max={5} />
          </div>
        )}
      </div>
    </button>
  );
}
