"use client";

import Link from "@/components/app-link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type TouchEvent } from "react";
import { ChipRow } from "@/components/chip-row";
import { ClimbLegend } from "@/components/grade";
import { ChevronIcon, InfoIcon, ListIcon, PlusIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { SessionRow } from "@/components/session-card";
import { EmptyState, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getPlans, getSessions, type PlannedSession, type Session, type Sport } from "@/lib/api";
import {
  addMonths,
  canGo,
  HISTORY_DAYS,
  monthGrid,
  monthName,
  monthOf,
  sameMonth,
  sessionsInMonth,
  sessionsInWeek,
  sessionsByDay,
  SPORT_TEXT,
  DAY_TINT,
  dayLabel,
  monthSummary,
  type Month,
} from "@/lib/calendar";
import { SENSITIVE } from "@/lib/discreet";
import { nf, parseDay, todayIso, weekStart } from "@/lib/format";
import { SPORT_COLOUR } from "@/lib/today";
import { SessionSheet } from "./session-sheet";

type State =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; sessions: Session[] };

type Filter = Sport | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "climbing", label: "Climbing" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
];

const SPORT_WORD: Record<Sport, string> = { running: "running", climbing: "climbing", strength: "strength", other: "other" };

// Today comes from the browser, read after hydration so the server render never disagrees.
const noSubscribe = () => () => {};
const useToday = () => useSyncExternalStore(noSubscribe, todayIso, () => null);

/** "Tuesday 4 November". */
const longDay = (iso: string) =>
  parseDay(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Sessions (fix/redesign-polish): a month calendar on top, the day below,
 *  like a calendar app. Dots under a day show its sports; today is a filled
 *  accent square and the selected day has a ring. The list under it shows the
 *  selected day, or its week. It loads the year the sessions endpoint can
 *  return once (lib/calendar.ts HISTORY_DAYS) and stops at that month. */
export function SessionsView() {
  const today = useToday();
  const [state, setState] = useState<State>({ status: "loading" });
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Session | null>(null);
  const [month, setMonth] = useState<Month | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [showWeek, setShowWeek] = useState(false);
  // The active plan's sessions, for the dashed "planned, not done" days. An extra:
  // without it the calendar shows what was logged.
  const [planned, setPlanned] = useState<PlannedSession[]>([]);

  const load = useCallback((signal?: AbortSignal) => {
    getSessions(HISTORY_DAYS, signal)
      .then((sessions) => setState({ status: "ready", sessions }))
      .catch((e) => {
        if (signal?.aborted) return;
        setState({ status: "error", error: e instanceof ApiError ? e : new ApiError(String(e), 0) });
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    getPlans(controller.signal)
      .then((r) => setPlanned(r.current?.status === "active" ? r.current.sessions : []))
      .catch(() => {});
    return () => controller.abort();
  }, [load]);

  function retry() {
    setState({ status: "loading" });
    load();
  }

  const header = (
    <PageHeader
      title="Sessions"
      actions={
        <Link
          href="/log"
          className="inline-flex min-h-11 items-center gap-1 rounded-md bg-elevated px-3 text-sm font-semibold text-accent"
        >
          <PlusIcon size={18} /> Log
        </Link>
      }
    />
  );

  if (state.status === "error") {
    return (
      <div className="pb-12">
        {header}
        <ErrorState offline={state.error.status === null} message={state.error.message} onRetry={retry} />
      </div>
    );
  }
  if (state.status === "loading" || !today) {
    return (
      <div className="pb-12">
        {header}
        <Loading />
      </div>
    );
  }

  const shown = month ?? monthOf(today);
  const day = selected ?? today;
  const filtered = state.sessions.filter((s) => filter === "all" || s.sport === filter);
  const byDay = sessionsByDay(filtered);
  // A planned session still open on a day with nothing logged: its sport, for a dashed outline.
  const plannedDays = new Map<string, Sport>();
  for (const p of planned) {
    const open = p.status === "planned" && p.state !== "done" && p.state !== "skipped";
    if (open && (filter === "all" || p.sport === filter) && !byDay.has(p.date) && !plannedDays.has(p.date)) {
      plannedDays.set(p.date, p.sport);
    }
  }

  function step(by: -1 | 1) {
    if (!today || !canGo(shown, by, today)) return;
    const next = addMonths(shown, by);
    setMonth(next);
    // The new month opens on today when it holds today, else on its first day.
    setSelected(sameMonth(next, monthOf(today)) ? today : `${next.year}-${String(next.month + 1).padStart(2, "0")}-01`);
    setShowWeek(false);
  }

  return (
    <div className="pb-12">
      {header}

      <MonthCalendar
        month={shown}
        today={today}
        selected={day}
        byDay={byDay}
        planned={plannedDays}
        summary={monthSummary(sessionsInMonth(filtered, shown))}
        onSelect={(d) => {
          setSelected(d);
          setShowWeek(false);
        }}
        onStep={step}
      />

      <div className="mt-4 flex">
        <ChipRow label="Show" testId="sport-filter" options={FILTERS} value={filter} onChange={setFilter} />
      </div>

      <div className="mt-4">
        {state.sessions.length === 0 ? (
          <EmptyState icon={<ListIcon size={26} />} title="No sessions yet" action={<LogButton />}>
            Log a run or a climbing session, here or with the coach, and it shows up in the calendar.
          </EmptyState>
        ) : (
          <DayList
            all={state.sessions}
            filtered={filtered}
            filter={filter}
            month={shown}
            day={day}
            today={today}
            showWeek={showWeek}
            onToggleWeek={() => setShowWeek((v) => !v)}
            onClearFilter={() => setFilter("all")}
            onOpen={setOpen}
          />
        )}
      </div>

      <SessionSheet
        session={open}
        onClose={() => setOpen(null)}
        onChanged={() => {
          setOpen(null);
          load();
        }}
      />
    </div>
  );
}

function LogButton() {
  return (
    <Link href="/log" className="inline-flex min-h-11 items-center rounded-md bg-accent px-5 text-sm font-semibold text-on-accent">
      Log a session
    </Link>
  );
}

/** The month grid: previous and next month as small labels with arrows,
 *  weekday initials, and a button per day with up to three sport dots. Swipe
 *  left or right to change month. Days outside the month are left empty. */
function MonthCalendar({
  month,
  today,
  selected,
  byDay,
  planned,
  summary,
  onSelect,
  onStep,
}: {
  month: Month;
  today: string;
  selected: string;
  byDay: Map<string, Session[]>;
  planned: Map<string, Sport>;
  summary: string;
  onSelect: (iso: string) => void;
  onStep: (by: -1 | 1) => void;
}) {
  const touchX = useRef<number | null>(null);
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const canPrev = canGo(month, -1, today);
  const canNext = canGo(month, 1, today);
  const thisYear = parseDay(today).getFullYear();
  const title = `${monthName(month)}${month.year !== thisYear ? ` ${month.year}` : ""}`;

  function onTouchEnd(e: TouchEvent) {
    const start = touchX.current;
    touchX.current = null;
    if (start === null) return;
    const dx = e.changedTouches[0].clientX - start;
    if (dx > 50) onStep(-1);
    else if (dx < -50) onStep(1);
  }

  return (
    <section
      aria-labelledby="calendar-title"
      data-testid="month-calendar"
      className="mt-4 touch-pan-y select-none"
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={onTouchEnd}
    >
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onStep(-1)}
          disabled={!canPrev}
          aria-label={`Previous month, ${monthName(prev)}`}
          className="inline-flex min-h-11 min-w-16 items-center gap-1 rounded-md text-sm text-ink-muted disabled:invisible"
        >
          <ChevronIcon size={16} className="rotate-180" /> {monthName(prev, true)}
        </button>
        <div className="min-w-0 text-center">
          <h2 id="calendar-title" aria-live="polite" className="text-lg font-semibold">
            {title}
          </h2>
          <p {...SENSITIVE} data-testid="month-summary" className="text-meta text-ink-muted tabular-nums">
            {summary}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={!canNext}
          aria-label={`Next month, ${monthName(next)}`}
          className="inline-flex min-h-11 min-w-16 items-center justify-end gap-1 rounded-md text-sm text-ink-muted disabled:invisible"
        >
          {monthName(next, true)} <ChevronIcon size={16} />
        </button>
      </div>
      <div aria-hidden="true" className="mt-1 grid grid-cols-7 text-center">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i} className="section-label">
            {d}
          </span>
        ))}
      </div>
      <div className="mt-1">
        {monthGrid(month).map((week, w) => (
          <div key={w} className="grid grid-cols-7">
            {week.map((iso, i) =>
              iso ? (
                <DayButton
                  key={iso}
                  iso={iso}
                  today={iso === today}
                  selected={iso === selected}
                  future={iso > today}
                  sessions={byDay.get(iso) ?? []}
                  planned={planned.get(iso) ?? null}
                  onSelect={onSelect}
                />
              ) : (
                <span key={`empty-${i}`} aria-hidden="true" />
              ),
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** One day: a 44 px cell. A day with sessions has its number on a 36 px
 *  square tinted with the sport (22 %), split diagonally for two sports, the
 *  first sport plus a "+" for three or more; the number is in the sport's text
 *  colour at 700. A day without sessions is a plain muted number (faint in the
 *  future). Today is a solid accent square. A planned session not done yet is a
 *  dashed outline in its sport colour, never red. The selected day has a 2 px
 *  ink ring around the cell, so it never looks like a session. */
function DayButton({
  iso,
  today,
  selected,
  future,
  sessions,
  planned,
  onSelect,
}: {
  iso: string;
  today: boolean;
  selected: boolean;
  future: boolean;
  sessions: Session[];
  planned: Sport | null;
  onSelect: (iso: string) => void;
}) {
  const sports = [...new Set(sessions.map((s) => s.sport))];
  const tint = (s: Sport) => `color-mix(in srgb, ${SPORT_COLOUR[s]} ${DAY_TINT}%, transparent)`;
  let style: CSSProperties | undefined;
  let look = "text-ink-muted";
  if (today) {
    look = "bg-accent font-semibold text-on-accent";
  } else if (sports.length === 1 || sports.length > 2) {
    style = { backgroundColor: tint(sports[0]), color: SPORT_TEXT[sports[0]] };
    look = "font-semibold";
  } else if (sports.length === 2) {
    style = {
      backgroundImage: `linear-gradient(135deg, ${tint(sports[0])} 50%, ${tint(sports[1])} 50%)`,
      color: SPORT_TEXT[sports[0]],
    };
    look = "font-semibold";
  } else if (planned) {
    style = { borderColor: SPORT_COLOUR[planned] };
    look = `border-2 border-dashed ${future ? "text-faint" : "text-ink-muted"}`;
  } else if (future) {
    look = "text-faint";
  }
  return (
    <button
      type="button"
      onClick={() => onSelect(iso)}
      aria-label={dayLabel(iso, sessions, { today, planned })}
      aria-pressed={selected}
      aria-current={today ? "date" : undefined}
      data-sports={sports.length}
      data-day=""
      className={`grid h-11 place-items-center rounded-md ${selected ? "ring-2 ring-ink ring-inset" : ""}`}
    >
      <span
        aria-hidden="true"
        data-day-shape={sessions.length || today || planned ? "" : undefined}
        style={style}
        className={`relative grid size-9 place-items-center rounded-md text-sm tabular-nums ${look}`}
      >
        {parseDay(iso).getDate()}
        {sports.length > 2 && !today && (
          <span className="absolute -top-1 -right-1 text-xs leading-none font-semibold text-ink">+</span>
        )}
      </span>
    </button>
  );
}

/** The climb marks (flash, sent, not sent), behind a small info button instead of an always-visible row. */
function LegendInfo() {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="climb-legend"
        aria-label="What the climb marks mean"
        className="grid size-11 place-items-center rounded-md text-ink-muted"
      >
        <InfoIcon size={20} />
      </button>
      {open && (
        <div id="climb-legend" role="note" className="absolute top-12 right-0 z-20 w-52 rounded-md border border-control bg-elevated p-3 shadow-sheet">
          <ClimbLegend />
        </div>
      )}
    </div>
  );
}

/** The sessions under the calendar: the selected day's, or its week's when
 *  the day has none or "Show week" is on. Calm lines for every empty case. */
function DayList({
  all,
  filtered,
  filter,
  month,
  day,
  today,
  showWeek,
  onToggleWeek,
  onClearFilter,
  onOpen,
}: {
  all: Session[];
  filtered: Session[];
  filter: Filter;
  month: Month;
  day: string;
  today: string;
  showWeek: boolean;
  onToggleWeek: () => void;
  onClearFilter: () => void;
  onOpen: (s: Session) => void;
}) {
  const name = monthName(month);
  if (sessionsInMonth(all, month).length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 border-t border-line pt-4">
        <p className="text-ink-muted">Nothing logged in {name}.</p>
        <LogButton />
      </div>
    );
  }
  if (filter !== "all" && sessionsInMonth(filtered, month).length === 0) {
    const label = FILTERS.find((f) => f.value === filter)?.label ?? filter;
    return (
      <div className="flex flex-col items-start gap-3 border-t border-line pt-4">
        <p className="text-ink-muted">
          No {SPORT_WORD[filter]} sessions in {name}. Filter: {label}.
        </p>
        <button
          type="button"
          onClick={onClearFilter}
          className="inline-flex min-h-11 items-center rounded-md bg-elevated px-4 text-sm font-semibold text-accent"
        >
          Clear filter
        </button>
      </div>
    );
  }

  const dayList = filtered.filter((s) => s.date === day);
  const week = showWeek || dayList.length === 0;
  const list = week ? sessionsInWeek(filtered, day) : dayList;
  const load = list.reduce((sum, s) => sum + (s.load ?? 0), 0);

  return (
    <section aria-labelledby="day-title" className="border-t border-line pt-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="day-title" className="section-label">
          {week ? `Week of ${longDay(weekStart(day))}` : longDay(day)}
        </h2>
        <div className="-mr-1 flex items-center">
          {/* The climb legend sits with the list it explains, so the filter row has the full width. */}
          <LegendInfo />
          {dayList.length > 0 && (
            <button
              type="button"
              onClick={onToggleWeek}
              aria-pressed={showWeek}
              className="inline-flex min-h-11 items-center rounded-md px-2 text-sm font-semibold text-accent"
            >
              {showWeek ? "Show day" : "Show week"}
            </button>
          )}
        </div>
      </div>
      {week && list.length > 0 && (
        <p {...SENSITIVE} className="text-meta text-ink-muted tabular-nums">
          {list.length} {list.length === 1 ? "session" : "sessions"} · load {nf.format(load)}
        </p>
      )}
      {list.length === 0 ? (
        <p className="py-3 text-ink-muted">Nothing logged this week.</p>
      ) : (
        <ul aria-label={week ? "Sessions this week" : "Sessions this day"} className="mt-1 divide-y divide-line">
          {list.map((s) => (
            <li key={s.id} className="py-1">
              <SessionRow session={s} today={s.date === today} showDate={week} onOpen={() => onOpen(s)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Skeletons in the real shapes: the month header, the grid, the filter row and two session rows. */
function Loading() {
  return (
    <div className="mt-4 space-y-4" aria-busy="true" aria-label="Loading sessions">
      <Skeleton className="mx-auto h-6 w-32" />
      <Skeleton className="h-64" />
      <Skeleton className="h-10" />
      {[0, 1].map((i) => (
        <div key={i} className="flex gap-3 py-2">
          <Skeleton className="w-1 self-stretch" />
          <div className="flex-1 space-y-2 py-1">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}
