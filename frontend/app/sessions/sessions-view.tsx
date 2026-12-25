"use client";

import Link from "@/components/app-link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type TouchEvent } from "react";
import { BigNumber, BigTitle } from "@/components/big-number";
import { ChipRow } from "@/components/chip-row";
import { ChevronIcon, PlusIcon, SportGlyph } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { Segmented } from "@/components/segmented";
import { SessionRow } from "@/components/session-card";
import { Button, ButtonLink, ErrorState, Skeleton } from "@/components/states";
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
import { groupByWeek, nf, parseDay, toIso, todayIso, weekStart } from "@/lib/format";
import { longDay, longRange, sessionAmount, shortUnit } from "@/lib/plan-numbers";
import { loggedAmount, weekSum } from "@/lib/session-numbers";
import { SPORT_COLOUR } from "@/lib/today";
import { SessionSheet } from "./session-sheet";

type State =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; sessions: Session[] };

type Filter = Sport | "all";
type View = "calendar" | "list";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "climbing", label: "Climbing" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
];
const VIEWS: { value: View; label: string }[] = [
  { value: "calendar", label: "Calendar" },
  { value: "list", label: "List" },
];

// Today comes from the browser, read after hydration so the server render never disagrees.
const noSubscribe = () => () => {};
const useToday = () => useSyncExternalStore(noSubscribe, todayIso, () => null);

/** Sessions: a month calendar with the chosen day under it, or every session in
 *  a list by week. It loads the year the sessions endpoint can return once
 *  (lib/calendar.ts HISTORY_DAYS) and stops at that month. */
export function SessionsView() {
  const today = useToday();
  const [state, setState] = useState<State>({ status: "loading" });
  const [view, setView] = useState<View>("calendar");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Session | null>(null);
  const [month, setMonth] = useState<Month | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [showWeek, setShowWeek] = useState(false);
  // The active plan's sessions, for the dashed "planned, not done" days. An extra:
  // without it the calendar shows what was logged.
  const [planned, setPlanned] = useState<PlannedSession[]>([]);
  const page = useRef<HTMLDivElement>(null);
  const changed = useRef(false);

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

  // A deleted session took its row, and the focus with it: go on from the list's
  // title, or from the page when there is no list left.
  useEffect(() => {
    if (!changed.current) return;
    changed.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    (page.current?.querySelector<HTMLElement>("[data-list-title]") ?? page.current)?.focus();
  }, [state]);

  function retry() {
    setState({ status: "loading" });
    load();
  }

  const header = (tabs: boolean) => (
    <PageHeader
      title="Sessions"
      lead={tabs ? <Segmented look="tabs" label="View" options={VIEWS} value={view} onChange={setView} className="max-w-52" /> : undefined}
      actions={
        <Link href="/log" aria-label="Log a session" className="mr-2 ml-1 grid size-11 place-items-center rounded-md bg-accent text-on-accent">
          <PlusIcon size={22} />
        </Link>
      }
    />
  );

  if (state.status === "error") {
    return (
      <div ref={page} tabIndex={-1} className="pb-12 outline-none">
        {header(false)}
        <ErrorState offline={state.error.status === null} message={state.error.message} onRetry={retry} />
      </div>
    );
  }
  if (state.status === "loading" || !today) {
    return (
      <div className="pb-12">
        {header(true)}
        <Loading />
      </div>
    );
  }
  if (state.sessions.length === 0) return <NoSessions pageRef={page} />;

  const shown = month ?? monthOf(today);
  const day = selected ?? today;
  const filtered = state.sessions.filter((s) => filter === "all" || s.sport === filter);
  const byDay = sessionsByDay(filtered);
  // A planned session still open on a day with nothing logged, for a dashed outline.
  const plannedDays = new Map<string, PlannedSession>();
  for (const p of planned) {
    const open = p.status === "planned" && p.state !== "done" && p.state !== "skipped";
    if (open && (filter === "all" || p.sport === filter) && !byDay.has(p.date) && !plannedDays.has(p.date)) {
      plannedDays.set(p.date, p);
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

  const chips = <ChipRow label="Show" testId="sport-filter" options={FILTERS} value={filter} onChange={setFilter} />;

  return (
    <div ref={page} tabIndex={-1} className="pb-12 outline-none">
      {header(true)}

      {view === "calendar" ? (
        <>
          <h1 className="sr-only">Sessions</h1>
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
          <div className="mt-2 flex">{chips}</div>
          <div className="mt-4">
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
          </div>
        </>
      ) : (
        <>
          <div className="mt-2" data-list-title="" tabIndex={-1}>
            <BigTitle>Sessions</BigTitle>
          </div>
          <div className="mt-2 flex">{chips}</div>
          <div className="mt-4 flex flex-col gap-4">
            {filtered.length === 0 ? (
              <NoneOfSport filter={filter} onClear={() => setFilter("all")} />
            ) : (
              groupByWeek(filtered).map((w) => (
                <LineSection key={w.weekStart} label={weekName(w.weekStart, today)} aside={<span {...SENSITIVE}>{weekSum(w.sessions)}</span>}>
                  <Rows sessions={w.sessions} today={today} onOpen={setOpen} />
                </LineSection>
              ))
            )}
          </div>
        </>
      )}

      <SessionSheet
        session={open}
        onClose={() => setOpen(null)}
        onChanged={() => {
          setOpen(null);
          changed.current = true;
          load();
        }}
      />
    </div>
  );
}

/** "This week", "14–20 December", and the year when it is another one. */
function weekName(start: string, today: string): string {
  if (start === weekStart(today)) return "This week";
  const end = parseDay(start);
  end.setDate(end.getDate() + 6);
  const year = end.getFullYear();
  return `${longRange(start, toIso(end))}${year === parseDay(today).getFullYear() ? "" : ` ${year}`}`;
}

function Rows({ sessions, today, onOpen, label, day = false }: { sessions: Session[]; today: string; onOpen: (s: Session) => void; label?: string; day?: boolean }) {
  return (
    <ul aria-label={label} className="divide-y divide-line">
      {sessions.map((s) => (
        <li key={s.id}>
          <SessionRow session={s} today={s.date === today} look={day ? "day" : "week"} onOpen={() => onOpen(s)} />
        </li>
      ))}
    </ul>
  );
}

const EXAMPLES: [Sport, string][] = [
  ["running", "“Ran 8 km this morning, easy”"],
  ["climbing", "“Bouldered 90 min, sent two blue”"],
];

/** Nothing logged yet: the number is 0, and what to do about it. */
function NoSessions({ pageRef }: { pageRef: React.RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={pageRef} tabIndex={-1} className="flex flex-col gap-4 pb-12 outline-none">
      <PageHeader title="Sessions" />
      <div className="-mt-1 -ml-1 md:-ml-2">
        <BigNumber size="hero" value="0" caption={<span className="pl-1 md:pl-2">sessions so far</span>} />
      </div>
      <LineSection label="Start here" side>
        <p className="text-xl leading-snug font-normal">Tell the coach what you did last, in your own words. It shows up here, in the calendar.</p>
      </LineSection>
      <LineSection label="For example">
        <ul className="space-y-3 pb-2">
          {EXAMPLES.map(([sport, words]) => (
            <li key={sport} className="flex items-center gap-3">
              <span className={sport === "running" ? "text-run" : "text-climb"}>
                <SportGlyph sport={sport} size={22} />
              </span>
              {words}
            </li>
          ))}
        </ul>
      </LineSection>
      <div className="flex flex-col gap-2">
        <ButtonLink href="/coach">Tell the coach</ButtonLink>
        <ButtonLink href="/log" variant="text">
          Fill in a form instead
        </ButtonLink>
      </div>
    </div>
  );
}

/** The month: its name, large, then its sum with the arrows, weekday initials
 *  and a cell a day. Swipe left or right to change month. Days outside the
 *  month are left empty. */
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
  planned: Map<string, PlannedSession>;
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

  const arrow = "grid size-11 place-items-center rounded-md text-ink disabled:text-faint";
  return (
    <section
      aria-labelledby="calendar-title"
      data-testid="month-calendar"
      className="mt-2 touch-pan-y select-none"
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={onTouchEnd}
    >
      <div aria-live="polite">
        <BigTitle as="h2" id="calendar-title">
          {title}
        </BigTitle>
      </div>
      <div className="flex items-center gap-1">
        <p {...SENSITIVE} data-testid="month-summary" className="min-w-0 flex-1 text-meta text-ink-muted">
          {summary}
        </p>
        <button type="button" onClick={() => onStep(-1)} disabled={!canPrev} aria-label={`Previous month, ${monthName(prev)}`} className={arrow}>
          <ChevronIcon size={20} className="rotate-180" />
        </button>
        <button type="button" onClick={() => onStep(1)} disabled={!canNext} aria-label={`Next month, ${monthName(next)}`} className={`-mr-2 ${arrow}`}>
          <ChevronIcon size={20} />
        </button>
      </div>
      {/* Wider than the text, so a day has room for "95 min", and is 44 px wide at 320 px. */}
      <div className="-mx-2 max-[359px]:-mx-4">
        <div aria-hidden="true" className="grid grid-cols-7 pb-1 text-center text-sm text-ink-muted">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
            <span key={i}>{d}</span>
          ))}
        </div>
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
                <span key={`empty-${i}`} aria-hidden="true" className={w === 0 ? "border-t border-line" : ""} />
              ),
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Only running and climbing have a colour; the rest is grey. */
const hasColour = (s: Sport) => s === "running" || s === "climbing";

/** One day: its number over what it came to ("8 km", "95 min"), on a tint of the
 *  sport (22 %), split diagonally for two sports, and the first sport's for
 *  more. Two or more sessions say how many: "2 done". Today's number is on a
 *  solid accent square. A planned session not done yet is a dashed outline in
 *  its sport's colour, never red. The chosen day is a lighter cell with a line
 *  over it, as the chosen page in the menu has. */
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
  planned: PlannedSession | null;
  onSelect: (iso: string) => void;
}) {
  const sports = [...new Set(sessions.map((s) => s.sport))];
  const tint = (s: Sport) => (hasColour(s) ? `color-mix(in srgb, ${SPORT_COLOUR[s]} ${DAY_TINT}%, transparent)` : "var(--sunken)");
  const text = (s: Sport) => (hasColour(s) ? SPORT_TEXT[s] : "var(--ink-muted)");
  let style: CSSProperties | undefined;
  let amount: { value: string; unit: string } | null = null;
  if (sports.length) {
    style =
      sports.length === 2
        ? { backgroundImage: `linear-gradient(135deg, ${tint(sports[0])} 50%, ${tint(sports[1])} 50%)`, color: "var(--ink)" }
        : { backgroundColor: tint(sports[0]), color: text(sports[0]) };
    amount = sessions.length > 1 ? { value: String(sessions.length), unit: "done" } : loggedAmount(sessions[0]);
  } else if (planned) {
    style = { borderColor: hasColour(planned.sport) ? SPORT_COLOUR[planned.sport] : "var(--ink-muted)", color: text(planned.sport) };
    const target = sessionAmount(planned);
    amount = target ? { value: target.value, unit: shortUnit(target.unit) } : { value: "plan", unit: "" };
  }
  return (
    <button
      type="button"
      onClick={() => onSelect(iso)}
      aria-label={dayLabel(iso, sessions, { today, planned: planned?.sport ?? null })}
      aria-pressed={selected}
      aria-current={today ? "date" : undefined}
      data-sports={sports.length}
      data-day=""
      className={`@container relative flex min-h-[66px] min-w-0 flex-col items-center gap-1 border-t border-line px-px pt-1 pb-1 ${
        selected ? "bg-elevated before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:bg-ink" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`grid h-7 min-w-7 place-items-center rounded-md text-[min(1.0625rem,60cqi)] tabular-nums ${
          today ? "bg-accent font-semibold text-on-accent" : selected ? "font-semibold text-ink" : future && !planned ? "text-ink-muted" : "text-ink"
        }`}
      >
        {parseDay(iso).getDate()}
      </span>
      {amount && (
        <span
          {...SENSITIVE}
          aria-hidden="true"
          data-day-shape=""
          style={style}
          className={`grid min-h-6 w-full place-items-center rounded-sm text-center text-[min(0.8125rem,40cqi)] leading-4 font-semibold ${
            sports.length ? "" : "border border-dashed"
          }`}
        >
          <span>
            {amount.value} {amount.unit}
          </span>
        </span>
      )}
    </button>
  );
}

/** A calm line and one way on, under the section's line. */
function Quiet({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 border-t border-line-strong pt-3">
      <p className="text-ink-muted">{text}</p>
      {children}
    </div>
  );
}

function NoneOfSport({ filter, month, onClear }: { filter: Filter; month?: string; onClear: () => void }) {
  const label = FILTERS.find((f) => f.value === filter)?.label ?? filter;
  return (
    <Quiet text={`No ${filter} sessions${month ? ` in ${month}` : " in the last year"}. Filter: ${label}.`}>
      <Button variant="outline" onClick={onClear}>
        Clear filter
      </Button>
    </Quiet>
  );
}

/** The sessions under the calendar: the selected day's, with its number large,
 *  or its week's when the day has none or "Show week" is on. */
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
      <Quiet text={`Nothing logged in ${name}.`}>
        <ButtonLink href="/log" variant="outline">
          Log a session
        </ButtonLink>
      </Quiet>
    );
  }
  if (filter !== "all" && sessionsInMonth(filtered, month).length === 0) return <NoneOfSport filter={filter} month={name} onClear={onClearFilter} />;

  const dayList = filtered.filter((s) => s.date === day);
  const week = showWeek || dayList.length === 0;
  const list = week ? sessionsInWeek(filtered, day) : dayList;
  const load = list.reduce((sum, s) => sum + (s.load ?? 0), 0);

  return (
    <section aria-labelledby="day-title" className="border-t border-line-strong">
      {/* Over the row under it, whose large number starts higher than its line. */}
      <div className="relative z-[1] flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 id="day-title" data-list-title="" tabIndex={-1} className="section-label">
          {week ? `Week of ${longDay(weekStart(day))}` : longDay(day)}
        </h2>
        {dayList.length > 0 && (
          <Button variant="text" onClick={onToggleWeek} aria-pressed={showWeek} className="-mr-3">
            {showWeek ? "Show day" : "Show week"}
          </Button>
        )}
      </div>
      {week && list.length > 0 && (
        <p {...SENSITIVE} className="text-meta text-ink-muted">
          {list.length} {list.length === 1 ? "session" : "sessions"} · load {nf.format(load)}
        </p>
      )}
      {list.length === 0 ? (
        <p className="py-3 text-ink-muted">Nothing logged this week.</p>
      ) : (
        <Rows sessions={list} today={today} onOpen={onOpen} label={week ? "Sessions this week" : "Sessions this day"} day={!week} />
      )}
    </section>
  );
}

/** Skeletons in the real shapes: the month's name, the grid, the filter row and two sessions. */
function Loading() {
  return (
    <div className="mt-2 space-y-4" aria-busy="true" aria-label="Loading sessions">
      <h1 className="sr-only">Sessions</h1>
      <Skeleton className="h-12 w-48" />
      <Skeleton className="h-80" />
      <Skeleton className="h-10" />
      {[0, 1].map((i) => (
        <div key={i} className="flex items-center gap-3 border-t border-line pt-3">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
          </div>
          <Skeleton className="h-9 w-20" />
        </div>
      ))}
    </div>
  );
}
