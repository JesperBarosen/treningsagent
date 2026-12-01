"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type TouchEvent } from "react";
import { ClimbLegend } from "@/components/grade";
import { ChevronIcon, InfoIcon, ListIcon, PlusIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { SessionRow } from "@/components/session-card";
import { EmptyState, ErrorState, HIT_AREA_Y, Skeleton } from "@/components/states";
import { ApiError, getSessions, type Session, type Sport } from "@/lib/api";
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
  sportsByDay,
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
 *  apricot circle and the selected day has a ring. The list under it shows the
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
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-elevated px-3.5 text-sm font-bold text-accent"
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
        sports={sportsByDay(filtered)}
        onSelect={(d) => {
          setSelected(d);
          setShowWeek(false);
        }}
        onStep={step}
      />

      <div className="mt-3 flex items-center gap-1.5">
        <FilterRow filter={filter} onChange={setFilter} />
        <LegendInfo />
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
    <Link href="/log" className="inline-flex min-h-11 items-center rounded-md bg-accent px-5 text-sm font-bold text-on-accent">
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
  sports,
  onSelect,
  onStep,
}: {
  month: Month;
  today: string;
  selected: string;
  sports: Map<string, Sport[]>;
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
          className="inline-flex min-h-11 min-w-16 items-center gap-0.5 rounded-md text-sm text-ink-muted disabled:invisible"
        >
          <ChevronIcon size={16} className="rotate-180" /> {monthName(prev, true)}
        </button>
        <h2 id="calendar-title" aria-live="polite" className="text-lg font-bold">
          {title}
        </h2>
        <button
          type="button"
          onClick={() => onStep(1)}
          disabled={!canNext}
          aria-label={`Next month, ${monthName(next)}`}
          className="inline-flex min-h-11 min-w-16 items-center justify-end gap-0.5 rounded-md text-sm text-ink-muted disabled:invisible"
        >
          {monthName(next, true)} <ChevronIcon size={16} />
        </button>
      </div>
      <div aria-hidden="true" className="mt-1 grid grid-cols-7 text-center">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i} className="label-caps">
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
                  sports={sports.get(iso) ?? []}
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

function DayButton({
  iso,
  today,
  selected,
  future,
  sports,
  onSelect,
}: {
  iso: string;
  today: boolean;
  selected: boolean;
  future: boolean;
  sports: Sport[];
  onSelect: (iso: string) => void;
}) {
  const label = `${longDay(iso)}${today ? ", today" : ""}: ${
    sports.length ? sports.map((s) => SPORT_WORD[s]).join(", ") : "nothing logged"
  }`;
  return (
    <button
      type="button"
      onClick={() => onSelect(iso)}
      aria-label={label}
      aria-pressed={selected}
      aria-current={today ? "date" : undefined}
      data-sports={sports.length}
      className="flex h-12 flex-col items-center gap-1 pt-0.5"
    >
      <span
        className={`grid size-8 place-items-center rounded-full text-sm tabular-nums ${
          today ? "bg-accent font-bold text-on-accent" : future ? "text-ink-muted" : ""
        } ${selected ? "ring-2 ring-accent ring-offset-2 ring-offset-canvas" : ""}`}
      >
        {parseDay(iso).getDate()}
      </span>
      <span aria-hidden="true" className="flex h-1.5 items-center gap-0.5">
        {sports.slice(0, 3).map((s) => (
          <span key={s} className="size-1.5 rounded-full" style={{ backgroundColor: SPORT_COLOUR[s] }} />
        ))}
        {sports.length > 3 && <span className="text-xs leading-none text-ink-muted">+</span>}
      </span>
    </button>
  );
}

/** All / Running / Climbing / Strength / Other: round filter chips (the only
 *  round controls), 40 px with a 48 px hit area. The row scrolls sideways and
 *  fades its right edge while there is more to see. */
function FilterRow({ filter, onChange }: { filter: Filter; onChange: (f: Filter) => void }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const check = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      observer?.disconnect();
    };
  }, []);

  return (
    <div
      ref={rowRef}
      role="radiogroup"
      aria-label="Show"
      data-testid="sport-filter"
      className={`scrollbar-none flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-1 pr-2 ${more ? "fade-right" : ""}`}
    >
      {FILTERS.map((f) => (
        <button
          key={f.value}
          type="button"
          role="radio"
          aria-checked={filter === f.value}
          onClick={() => onChange(f.value)}
          className={`${HIT_AREA_Y} min-h-10 shrink-0 rounded-full border border-line bg-elevated px-3 text-[0.8125rem] font-medium whitespace-nowrap text-ink aria-checked:border-accent aria-checked:bg-accent-soft aria-checked:text-accent`}
        >
          {f.label}
        </button>
      ))}
    </div>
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
        <div id="climb-legend" role="note" className="glass absolute top-12 right-0 z-20 w-52 rounded-md p-3 shadow-sheet">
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
          className="inline-flex min-h-11 items-center rounded-md bg-elevated px-4 text-sm font-bold text-accent"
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
    <section aria-labelledby="day-title" className="border-t border-line pt-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="day-title" className="label-caps">
          {week ? `Week of ${longDay(weekStart(day))}` : longDay(day)}
        </h2>
        {dayList.length > 0 && (
          <button
            type="button"
            onClick={onToggleWeek}
            aria-pressed={showWeek}
            className="-mr-1 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-bold text-accent"
          >
            {showWeek ? "Show day" : "Show week"}
          </button>
        )}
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
              <SessionRow session={s} today={s.date === today} onOpen={() => onOpen(s)} />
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
