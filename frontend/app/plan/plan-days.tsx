"use client";

import { useState, type CSSProperties } from "react";
import { CheckIcon, ChevronIcon, MoonIcon, SportGlyph } from "@/components/icons";
import { WhyTitle } from "@/components/why-session-sheet";
import type { Plan, PlannedSession } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { isGrey, lookOf, timeline, type Look, type TimelineDay } from "@/lib/plan-days";
import { LOGGABLE, STATE_LABEL, targetText } from "@/lib/plans";
import { SPORT_COLOUR } from "@/lib/today";

/** Days mode of the Plan view (#184, docs/design/redesign-2026-11-30/Plan.dc.html):
 *  a vertical timeline from yesterday to the end of this week, then next week
 *  as one row to open. Each day has the date on the left, a block on a thin
 *  rail (the sport's colour with a soft glow), and a card with the title,
 *  details and a check box. Done is grey and struck through with the box
 *  ticked; not done and skipped are grey, never red; rest days are dashed with
 *  a moon. Today's card is highlighted under a thin apricot line, with Start. */
export function PlanDays({
  plan,
  today,
  onLog,
  onWhy,
  onStart = onLog,
}: {
  plan: Plan;
  today: string;
  onLog: (s: PlannedSession) => void;
  /** Start on today's card: the screen during the session. Defaults to the Log form. */
  onStart?: (s: PlannedSession) => void;
  /** "Why this session?" (#171): tapping a session's title. */
  onWhy?: (s: PlannedSession) => void;
}) {
  const [openNext, setOpenNext] = useState(false);
  const { days, next } = timeline(plan, today);
  return (
    <div className="mt-5">
      <Rail days={days} onLog={onLog} onStart={onStart} onWhy={onWhy} label="This week" />
      {next && (
        <>
          <button
            type="button"
            onClick={() => setOpenNext((v) => !v)}
            aria-expanded={openNext}
            aria-controls="plan-next-week"
            className="mt-4 flex min-h-13 w-full items-center justify-between gap-3 rounded-lg border border-dashed border-control px-4 text-left text-[0.9375rem] text-ink-muted"
          >
            <span>{next.label}</span>
            <ChevronIcon size={18} className={`shrink-0 transition-transform ${openNext ? "rotate-90" : ""}`} />
          </button>
          {openNext && (
            <div id="plan-next-week" className="mt-4">
              <Rail days={next.days} onLog={onLog} onStart={onStart} onWhy={onWhy} label="Next week" />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** One run of days on the rail. A day with two sessions gets two rows; the date shows once. */
function Rail({
  days,
  onLog,
  onStart,
  onWhy,
  label,
}: {
  days: TimelineDay[];
  onLog: (s: PlannedSession) => void;
  onStart: (s: PlannedSession) => void;
  onWhy?: (s: PlannedSession) => void;
  label: string;
}) {
  return (
    <ol aria-label={label} className="relative flex flex-col gap-3">
      {/* The thin rail, behind the blocks: the middle of the 40 px column after the 56 px date and a 12 px gap. */}
      <span aria-hidden="true" className="absolute top-0 bottom-0 left-[87px] w-0.5 bg-line" />
      {days.map((d) =>
        d.sessions.length === 0 ? (
          <Row key={d.date} day={d} first>
            <RestCard today={d.today} />
          </Row>
        ) : (
          d.sessions.map((s, i) => (
            <Row key={s.id ?? `${s.date}-${s.slot}`} day={d} first={i === 0} session={s}>
              <SessionCard s={s} today={d.today} onLog={onLog} onStart={onStart} onWhy={onWhy} />
            </Row>
          ))
        ),
      )}
    </ol>
  );
}

function Row({
  day,
  first,
  session,
  children,
}: {
  day: TimelineDay;
  first: boolean;
  session?: PlannedSession;
  children: React.ReactNode;
}) {
  const look = session ? lookOf(session) : null;
  const done = look === "done";
  return (
    <li
      aria-current={day.today && first ? "date" : undefined}
      className={`relative grid grid-cols-[56px_40px_minmax(0,1fr)] items-stretch gap-3 ${day.today && first ? "mt-5" : ""}`}
    >
      {day.today && first && (
        <>
          <span aria-hidden="true" className="absolute top-[-9px] right-0 left-14 h-0.5 bg-accent opacity-80" />
          <span aria-hidden="true" className="absolute -top-6 left-0 text-meta font-semibold tracking-[0.08em] text-accent">
            TODAY
          </span>
        </>
      )}
      <div className="flex flex-col items-start pt-1.5">
        {first && (
          <>
            <span
              className={`text-[1.875rem] leading-none font-semibold tracking-tight ${
                day.today ? "text-accent" : done ? "text-ink-muted" : "text-ink"
              }`}
            >
              {day.day}
            </span>
            <span className="mt-1 text-meta text-ink-muted">
              {day.weekday}
              {day.today && <span className="sr-only">, today</span>}
            </span>
          </>
        )}
      </div>
      <div className="relative flex justify-center">
        <Block session={session} />
      </div>
      {children}
    </li>
  );
}

/** The block on the rail: the sport's colour with a glow, grey once it's past,
 *  dashed with a moon on a rest day. */
function Block({ session }: { session?: PlannedSession }) {
  const shape = "flex w-[30px] justify-center rounded-md pt-2";
  if (!session) {
    return (
      <span aria-hidden="true" className={`${shape} border-[1.5px] border-dashed border-control bg-canvas text-ink-muted`}>
        <MoonIcon size={16} />
      </span>
    );
  }
  const look = lookOf(session);
  if (isGrey(look)) {
    return (
      <span aria-hidden="true" data-look={look} className={`${shape} bg-sunken text-ink-muted`}>
        <SportGlyph sport={session.sport} size={16} strokeWidth={2.2} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      data-look={look}
      style={{ "--sport": SPORT_COLOUR[session.sport] } as CSSProperties}
      className={`${shape} sport-block text-canvas`}
    >
      <SportGlyph sport={session.sport} size={16} strokeWidth={2.2} />
    </span>
  );
}

function RestCard({ today }: { today: boolean }) {
  return (
    <div
      className={`rounded-lg px-3.5 py-3 ${today ? "border border-accent bg-elevated" : "border border-dashed border-line"}`}
    >
      <p className="text-[1.0625rem] font-semibold text-ink-muted">Rest</p>
      <p className="mt-0.5 text-sm text-ink-muted">Recovery counts</p>
    </div>
  );
}

const STATUS_WORD: Partial<Record<Look, string>> = { missed: "Not done", skipped: "Skipped", paused: "Paused" };

function SessionCard({
  s,
  today,
  onLog,
  onStart,
  onWhy,
}: {
  s: PlannedSession;
  today: boolean;
  onLog: (s: PlannedSession) => void;
  onStart: (s: PlannedSession) => void;
  onWhy?: (s: PlannedSession) => void;
}) {
  const look = lookOf(s);
  const done = look === "done";
  const grey = isGrey(look);
  const loggable = s.id != null && LOGGABLE.includes(s.state ?? "upcoming");
  const target = targetText(s.target);
  const status = STATUS_WORD[look];
  return (
    <div
      className={`flex items-start justify-between gap-2.5 rounded-lg py-3 pr-1.5 pl-3.5 ${
        today ? "border border-accent bg-elevated" : "border border-line bg-surface"
      }`}
    >
      <div className="min-w-0 pt-px">
        <p
          className={`text-[1.0625rem] font-semibold tracking-tight ${done ? "text-ink-muted line-through" : grey ? "text-ink-muted" : ""}`}
        >
          {onWhy ? <WhyTitle s={s} onWhy={onWhy} /> : s.title}
          {done && <span className="sr-only"> (done)</span>}
        </p>
        {target && (
          <p {...SENSITIVE} className="mt-0.5 text-sm leading-snug text-ink-muted">
            {target}
          </p>
        )}
        {s.done && (
          <p {...SENSITIVE} className="mt-0.5 text-sm text-ink-muted">
            Logged: {s.done.duration_min} min · effort {s.done.effort}
            {s.done.distance_km ? ` · ${s.done.distance_km} km` : ""}
          </p>
        )}
        {status && <p className="mt-1 text-meta text-ink-muted">{status}</p>}
        {today && loggable && (
          <button
            type="button"
            onClick={() => onStart(s)}
            className="mt-2.5 inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-[0.9375rem] font-semibold text-on-accent"
          >
            Start
          </button>
        )}
      </div>
      <CheckBox s={s} done={done} loggable={loggable} onLog={onLog} />
    </div>
  );
}

/** Ticked when done. On a session that can still be logged it is "Log this"
 *  (the Log form, prefilled and linked, #132), with a 44 px hit area. */
function CheckBox({
  s,
  done,
  loggable,
  onLog,
}: {
  s: PlannedSession;
  done: boolean;
  loggable: boolean;
  onLog: (s: PlannedSession) => void;
}) {
  const box = `grid size-[26px] place-items-center rounded-sm border-2 ${
    done ? "border-accent bg-accent text-on-accent" : "border-control"
  }`;
  if (loggable) {
    return (
      <button
        type="button"
        onClick={() => onLog(s)}
        aria-label={`Log this: ${s.title}`}
        className="-my-1.5 grid size-11 shrink-0 place-items-center rounded-md"
      >
        <span aria-hidden="true" className={box} />
      </button>
    );
  }
  return (
    <span
      role="img"
      aria-label={done ? "Done" : (STATE_LABEL[s.state ?? "upcoming"] ?? "Planned")}
      className="-my-1.5 grid size-11 shrink-0 place-items-center"
    >
      <span className={box}>{done && <CheckIcon size={16} strokeWidth={3} />}</span>
    </span>
  );
}
