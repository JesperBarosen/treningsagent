"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Bars } from "@/components/bars";
import { BigNumber } from "@/components/big-number";
import { GradeDot } from "@/components/grade";
import { ChipRow } from "@/components/chip-row";
import { ChartIcon, ChevronIcon, PauseIcon, SpinnerIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { GoalsSection } from "@/components/goals-panel";
import { PauseBanner } from "@/components/pause-panel";
import { SavedNote } from "@/components/saved-note";
import { ButtonLink, EmptyState, ErrorState, Skeleton } from "@/components/states";
import {
  ApiError,
  DISTANCE_BANDS,
  getGoals,
  getProgression,
  getTrainingLoadBySport,
  SPORTS,
  type Grade,
  type Progression,
  type Sport,
  type TrainingLoad,
  type Trend,
  type TrendWord,
} from "@/lib/api";
import { fetchSportLoad, missingSports, shownFilter, splitLoads, type Loads } from "@/lib/dashboard-data";
import {
  BAND_LABELS,
  changeText,
  changeWord,
  leadChange,
  leadWeeks,
  mainPaceBand,
  RATIO_CAVEAT,
  RATIO_MIN_HISTORY_DAYS,
  ratioGap,
  ratioView,
  sessionsPerWeek,
  summarySentence,
  TOO_EARLY,
  trendGap,
  type TrendNoun,
} from "@/lib/dashboard";
import {
  saveSportFilter,
  SPORT_FILTER_LABELS,
  SPORT_FILTERS,
  useSportFilter,
  type SportFilter,
} from "@/lib/sport-filter";
import { readDensity, subscribeChartPrefs } from "@/lib/chart-prefs";
import { isDemoPath } from "@/lib/demo/mode";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { formatPace, formatRate, nf, noneYetTitle, shortDate, sportNoun } from "@/lib/format";
import { gradeSwatch } from "@/lib/grades";
import { READS } from "@/lib/saved-reads";
import { useReads } from "@/lib/use-reads";
import {
  GradeChart,
  LegendSwatch,
  loadRows,
  loadSports,
  PaceChart,
  SERIES,
  SPORT_COLOUR,
  WeeklyLoadChart,
  gradeRows,
} from "./charts";

const WEEKS = 8;

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(String(e), 0));

/** All / Running / Climbing / … at the top of the Dashboard (#46), in the same
 *  chip row as Sessions; remembered on this device. The tapped one shows as
 *  chosen at once, before any numbers change. */
export function SportFilterControl({ value }: { value: SportFilter }) {
  return (
    <ChipRow
      label="Show sport"
      value={value}
      onChange={saveSportFilter}
      options={SPORT_FILTERS.map((f) => ({ value: f, label: SPORT_FILTER_LABELS[f] }))}
    />
  );
}

/** Under the filter while numbers load: a spinner, or with reduced motion a
 *  still "Loading…". Screen readers hear "Loading…" either way. */
export function LoadingIndicator() {
  return (
    <span role="status" className="inline-flex items-center gap-1 text-meta leading-4 text-ink-muted">
      <SpinnerIcon size={16} data-testid="spinner" className="animate-spin motion-reduce:hidden" />
      <span className="sr-only motion-reduce:not-sr-only">Loading…</span>
    </span>
  );
}

/** A goals error shouldn't hide the training numbers. */
const DASHBOARD_READS = {
  load: { path: READS.loadBySport, get: (signal: AbortSignal) => getTrainingLoadBySport(WEEKS, signal) },
  progression: { path: READS.progression, get: (signal: AbortSignal) => getProgression(WEEKS, signal) },
  goals: { path: READS.goals, get: (signal: AbortSignal) => getGoals(signal) },
};
type Values = { [K in keyof typeof DASHBOARD_READS]: Awaited<ReturnType<(typeof DASHBOARD_READS)[K]["get"]>> };

export function DashboardView() {
  const sport = useSportFilter();
  // In the demo the Dashboard is in the menu, so it has no arrow.
  const demo = isDemoPath(usePathname() ?? "");
  // Every filter's load is in one answer (lib/dashboard-data.ts), so switching back and
  // forth draws at once without a request.
  const { values, failed: errors, age, changed } = useReads<Values>(DASHBOARD_READS);
  const { load, progression } = values;
  // Per sport, only with a backend that can't send them all at once.
  const [own, setOwn] = useState<{ of: TrainingLoad | undefined; loads: Loads; errors: Partial<Record<Sport, ApiError>> }>({ of: undefined, loads: {}, errors: {} });
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    const { signal } = controller;
    // An older backend sent no per-sport numbers: prefetch them now, in the
    // background, so a switch is usually instant anyway.
    for (const s of missingSports(splitLoads(load))) {
      const add = (l: Loads, e: Partial<Record<Sport, ApiError>>) =>
        setOwn((prev) => {
          const last = prev.of === load ? prev : { loads: {}, errors: {} };
          return { of: load, loads: { ...last.loads, ...l }, errors: { ...last.errors, ...e } };
        });
      fetchSportLoad(WEEKS, s, signal)
        .then((l) => add({ [s]: l }, {}))
        .catch((e) => {
          if (!signal.aborted) add({}, { [s]: asApiError(e) });
        });
    }
    return () => controller.abort();
  }, [load]);

  /** Fetch again (Try again, or after a break ends), keeping what is shown meanwhile. */
  function refetch() {
    setRefreshing(true);
    void changed().finally(() => setRefreshing(false));
  }

  const settled = values.goals !== undefined || errors.goals !== undefined;
  const data = load && progression && settled ? { loads: { ...splitLoads(load), ...(own.of === load ? own.loads : {}) }, progression, goals: values.goals ?? null } : null;
  const error = data ? null : ((!load && errors.load) || (!progression && errors.progression) || null);
  const sportErrors = own.of === load ? own.errors : {};
  const shown = data ? shownFilter(data.loads, sport) : null;
  const sportError = sport === "all" ? undefined : sportErrors[sport];
  // The chosen filter's numbers aren't here yet: keep the last ones, dimmed.
  const pending = refreshing || age?.kind === "updating" || (data !== null && shown !== sport && !sportError);
  const firstLoad = data === null && error === null;
  const failed = error ?? sportError;

  // The banner goes away with its buttons when a break has ended, so the focus
  // goes to the week that leads the page, or to Try again when nothing came back.
  const page = useRef<HTMLDivElement>(null);
  const ended = useRef(false);
  useEffect(() => {
    if (!ended.current || refreshing) return;
    ended.current = false;
    page.current?.querySelector<HTMLElement>("[data-lead-title], [role=alert] button")?.focus();
  });

  return (
    <div ref={page} className="mx-auto max-w-content pb-12">
      <PageHeader title="Dashboard" back={demo ? undefined : "/you"} />
      <div className="mt-2 flex min-h-11 items-center gap-3">
        <SportFilterControl value={sport} />
      </div>

      {/* While it updates, the numbers are dim and the spinner says it. */}
      <SavedNote age={age?.kind === "old" ? age : null} className="mt-2" />

      <div className="relative mt-4">
        {/* In the gap under the filter: beside it, it would push a chip out of view. */}
        {(pending || firstLoad) && (
          <div className="absolute -top-4 right-0 flex">
            <LoadingIndicator />
          </div>
        )}
        {failed ? (
          <ErrorState offline={failed.status === null} message={failed.message} onRetry={refetch} />
        ) : data === null || shown === null ? (
          <LoadingDashboard />
        ) : (
          <div
            data-testid="dashboard-content"
            aria-busy={pending}
            className={`transition-opacity motion-reduce:transition-none ${pending ? "opacity-60" : ""}`}
          >
            <Dashboard
              load={data.loads[shown]!}
              progression={data.progression}
              sport={shown}
              onPauseEnded={() => {
                ended.current = true;
                refetch();
              }}
              onPauseEdited={refetch}
              // The goals come with the Dashboard's own load and follow the filter at once.
              goals={<GoalsSection sport={sport} initialGoals={data.goals} />}
            />
          </div>
        )}
      </div>
    </div>
  );
}

export function Dashboard({
  load,
  progression,
  sport = "all",
  onPauseEnded,
  onPauseEdited,
  goals = null,
}: {
  /** For `sport` only when one is chosen (the backend filters it). */
  load: TrainingLoad;
  progression: Progression;
  /** The Dashboard filter (#46): All shows the combined picture, a sport only its own. */
  sport?: SportFilter;
  /** After End break: reload, since trends change. */
  onPauseEnded?: () => void;
  onPauseEdited?: () => void;
  /** Between the number that leads and the rest: what the user is aiming for. */
  goals?: ReactNode;
}) {
  const { running, climbing } = progression;
  const noLoad = load.weekly.every((w) => w.sessions === 0);
  const nothing = running.sessions === 0 && climbing.sessions === 0 && noLoad;
  // Strength and Other (#100) have load but no progression of their own.
  const sportSessions = sport === "running" || sport === "climbing" ? progression[sport].sessions : 0;
  const noneOfSport = sport !== "all" && noLoad && sportSessions === 0;
  const nothingYet = nothing || noneOfSport;
  const pausedDays = progression.paused_days ?? 0;
  // The same three places whatever they hold, so the goals keep what they know when the filter changes.
  return (
    <div className="flex flex-col gap-4">
      {nothingYet ? null : (
        <div className="flex flex-col gap-4">
          {load.pause ? (
            // An edit reloads too: the planned end and reason feed the load numbers' context.
            <PauseBanner pause={load.pause} onEnded={() => onPauseEnded?.()} onEdited={() => onPauseEdited?.()} />
          ) : (
            pausedDays > 0 && (
              <p className="flex items-center gap-2 text-ink-muted">
                <PauseIcon size={18} className="shrink-0" />
                <span>
                  Trends leave out {pausedDays} {pausedDays === 1 ? "day" : "days"} from a break.
                </span>
              </p>
            )
          )}
          {/* A new filter counts something else, so it starts on its own week again. */}
          <LeadWeeks key={sport} load={load} progression={progression} sport={sport} />
        </div>
      )}
      {goals}
      {nothingYet ? (
        <EmptyState
          icon={<ChartIcon size={26} />}
          title={noneOfSport ? noneYetTitle(sport) : "Nothing to chart yet"}
          action={noneOfSport ? <ButtonLink href="/log">Log a session</ButtonLink> : <ButtonLink href="/coach">Tell the coach</ButtonLink>}
        >
          {noneOfSport
            ? `Nothing logged for ${sportNoun(sport)} in the last ${WEEKS} weeks. Choose All to see everything.`
            : "Log runs and climbing sessions with the coach, and your load and progress show up here."}
        </EmptyState>
      ) : (
        <div>
          <Summary load={load} progression={progression} sport={sport} />
          <DashboardGrid load={load} progression={progression} sport={sport} />
        </div>
      )}
    </div>
  );
}

const LEAD_COLOUR = { all: null, running: "running", climbing: "climbing", strength: null, other: null } as const;
const LEAD_WORD = { km: "km", sent: "sent", load: "load" } as const;

/** One week's number, what it is against the week before, and the weeks as bars
 *  to choose from. It opens on the last finished week. */
function LeadWeeks({ load, progression, sport }: SummaryProps) {
  const lead = leadWeeks(load, progression, sport);
  const [picked, setPicked] = useState<number | null>(null);
  const at = Math.min(picked ?? lead.first, lead.weeks.length - 1);
  const week = lead.weeks[at];
  if (!week) return null;
  const isThis = at === lead.weeks.length - 1;
  const unit = LEAD_WORD[lead.unit];
  return (
    <section aria-labelledby="lead-title">
      <div {...REVEAL_UNIT} className="-ml-1">
        <BigNumber value={week.text} unit={unit} />
      </div>
      <div className="mt-2 min-h-12">
        <h2 id="lead-title" data-lead-title="" tabIndex={-1} className="font-semibold">
          {isThis ? `This week, ${week.range}` : week.range}
        </h2>
        <p {...(isThis ? {} : SENSITIVE)} className="text-ink-muted">
          {isThis ? "This week is still going." : leadChange(lead, at)}
        </p>
      </div>
      <div className="mt-4">
        <Bars
          label={lead.label}
          bars={lead.weeks.map((w) => ({ key: w.start, label: String(Number(w.start.slice(-2))), name: w.range, value: w.value, text: w.text }))}
          chosen={at}
          onChoose={setPicked}
          unit={unit}
          sport={LEAD_COLOUR[sport]}
          number={null}
          height={150}
        />
      </div>
      <p className="mt-2 text-meta text-ink-muted">
        The last {lead.weeks.length} weeks.{lead.unit === "load" && " Load is minutes × effort (session RPE)."}
      </p>
      <NumbersTable caption={`${lead.label}, the last ${lead.weeks.length} weeks`} head={lead.head} rows={lead.weeks.map((w) => [shortDate(w.start), ...w.row])} />
    </section>
  );
}

type SummaryProps = { load: TrainingLoad; progression: Progression; sport: SportFilter };

/** Phones only (#59, design-visual V-M3): three headline numbers and one
 *  sentence first; the charts below start as rows. From `md` the grid shows all. */
function Summary(props: SummaryProps) {
  const density = useDensity();
  if (density === "full") return null; // "Everything open" (#61): the charts say it all
  return <SummaryTiles {...props} />;
}

/** The Dashboard density from the Account page (#61); "summary" on the server. */
function useDensity() {
  return useSyncExternalStore(subscribeChartPrefs, readDensity, () => "summary" as const);
}

const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** "3.1/wk avg" or "4/wk avg", or null without a complete week. */
function perWeek(load: TrainingLoad): string | null {
  const avg = sessionsPerWeek(load);
  return avg === null ? null : `${oneDecimal.format(avg)}/wk avg`;
}

function SummaryTiles({ load, progression, sport }: SummaryProps) {
  const thisWeek = load.weekly[load.weekly.length - 1];
  const lastWeek = load.weekly[load.weekly.length - 2];
  const view = ratioView(load);
  // A missing ratio says why in words, never a lone dash.
  const ratioValue =
    view.kind === "ok" ? view.ratio.toFixed(2) : view.kind === "paused" ? "Paused" : "Not yet";
  const tiles = [
    { label: "Load", value: nf.format(thisWeek?.load ?? 0), sub: lastWeek ? `${nf.format(lastWeek.load)} last week` : "this week" },
    { label: "Sessions", value: String(thisWeek?.sessions ?? 0), sub: perWeek(load) ?? "this week" },
    {
      label: "Ratio",
      value: ratioValue,
      // Just how far along, e.g. "1 week so far" (#126).
      sub:
        view.kind === "ok"
          ? changeWord(view.change)
          : view.kind === "paused"
            ? "on a break"
            : (ratioGap(view.historyDays).sofar ?? `after ${RATIO_MIN_HISTORY_DAYS / 7} weeks`),
    },
  ];
  return (
    <LineSection label="Summary" className="mb-4 md:hidden">
      <dl {...SENSITIVE} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-x-3 gap-y-3">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-w-0 flex-col">
            <dt className="text-meta text-ink-muted">{t.label}</dt>
            <dd>{/\d/.test(t.value) ? <BigNumber size="stat" as="span" sensitive={false} value={t.value} /> : <span className="text-lg leading-8">{t.value}</span>}</dd>
            <dd className="text-meta text-ink-muted">{t.sub}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3">{summarySentence(load, progression, sport)}</p>
    </LineSection>
  );
}

/** From `md`, where the summary tiles are hidden: the same assessment as one
 *  line above the cards, with sessions per week (#46). */
function Assessment({ load, progression, sport }: SummaryProps) {
  const avg = perWeek(load);
  return (
    <p className="mb-4 hidden md:block" aria-label="Assessment">
      {summarySentence(load, progression, sport)}
      {avg && (
        <span {...SENSITIVE} className="ml-1 text-ink-muted tabular-nums">
          {`Sessions: ${avg.replace("/wk avg", " a week on average")}.`}
        </span>
      )}
    </p>
  );
}

/** The cards for the chosen sport (#46): All shows the combined load and ratio
 *  and both sports' cards; a single sport shows its own load, ratio and charts. */
function DashboardGrid({ load, progression, sport }: SummaryProps) {
  const { running, climbing } = progression;
  return (
    <>
      <Assessment load={load} progression={progression} sport={sport} />
      <div className="flex flex-col gap-4">
        {sport === "running" && <AllRuns running={running} />}
        {/* Strength and other: the page's own bars are that sport's load already. */}
        {sport !== "strength" && sport !== "other" && <LoadCard load={load} sport={sport} />}
        <RatioCard load={load} sport={sport} />
        {(sport === "all" || sport === "running") && <PaceCard running={running} />}
        {(sport === "all" || sport === "climbing") && (
          <>
            <GradeCard climbing={climbing} />
            <SendRateCard climbing={climbing} />
          </>
        )}
      </div>
    </>
  );
}

/** The pace of every run of the last 2 weeks, against the 4 weeks before when
 *  both have enough runs. */
function AllRuns({ running }: { running: Progression["running"] }) {
  const t = running.trends.pace_min_per_km;
  if (!t || t.recent === null) return null;
  const seconds = t.trend === "not enough data" || t.baseline === null ? null : Math.round((t.baseline - t.recent) * 60);
  const than = "than in the 4 weeks before";
  const change = seconds === null ? trendGap(t, PACE_NOUN) : seconds === 0 ? "The same as in the 4 weeks before" : `${Math.abs(seconds)} ${Math.abs(seconds) === 1 ? "second" : "seconds"} ${seconds > 0 ? "faster" : "slower"} ${than}`;
  return (
    <LineSection label="All your runs, last 2 weeks">
      <div {...REVEAL_UNIT}>
        <BigNumber size="section" value={formatPace(t.recent)} unit="per km" />
        {change && (
          <p {...SENSITIVE} className="mt-1 text-ink-muted">
            {change}
          </p>
        )}
      </div>
    </LineSection>
  );
}

// --- Building blocks -----------------------------------------------------------

/** A chart card. Below 768 px it starts as a row (title, trend chip, chevron)
 *  that expands in place (#59, design-visual V-M3); from `md` it is always open. */
function Card({
  title,
  subtitle,
  aside,
  rowAside,
  className = "",
  children,
  labelledBy,
}: {
  title: string;
  subtitle?: ReactNode;
  aside?: ReactNode;
  /** Shown only on the collapsible phone row, e.g. the trend chip. */
  rowAside?: ReactNode;
  className?: string;
  children: ReactNode;
  labelledBy: string;
}) {
  // "Everything open" on the Account page (#61) starts each card open; a tap
  // still folds it. null = not tapped yet, so the setting decides.
  const density = useDensity();
  const [tapped, setOpen] = useState<boolean | null>(null);
  const open = tapped ?? density === "full";
  const bodyId = `${labelledBy}-body`;
  const shut = open ? "" : "max-md:hidden";
  return (
    // No card: a section label and the chart right on the page, with a divider above.
    <section aria-labelledby={labelledBy} className={`relative min-w-0 border-t border-line-strong pt-3 ${className}`}>
      {/* Its chips go under the title when they have no room beside it. */}
      <div className={`flex min-h-11 flex-wrap items-start justify-between gap-x-3 gap-y-1 md:mb-3 ${open ? "mb-3" : ""}`}>
        <div className="min-w-0">
          <h2 id={labelledBy} className="text-lg font-medium">
            {title}
          </h2>
          {subtitle && <p className={`text-meta text-ink-muted ${shut}`}>{subtitle}</p>}
        </div>
        {/* min-w-0: a longer "what's missing" chip wraps instead of widening the card (#126). */}
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {rowAside && <span className="flex min-w-0 items-center gap-2 md:hidden">{rowAside}</span>}
          {aside}
          <ChevronIcon
            size={18}
            className={`shrink-0 text-ink-muted transition-transform md:hidden ${open ? "rotate-90" : ""}`}
          />
        </div>
      </div>
      {/* The whole row is the tap target on phones; the heading names the button. */}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        aria-labelledby={labelledBy}
        onClick={() => setOpen(!open)}
        className="absolute inset-x-0 top-0 h-15 md:hidden"
      />
      <div id={bodyId} className={shut}>
        {children}
      </div>
    </section>
  );
}

const TREND_TEXT: Record<TrendWord, string> = {
  improving: "Improving",
  flat: "Flat",
  declining: "Declining",
  "not enough data": TOO_EARLY,
};

const PACE_NOUN: TrendNoun = { none: "runs", count: "runs" };
const SEND_NOUN: TrendNoun = { none: "sends", count: "sessions" };
const FLASH_NOUN: TrendNoun = { none: "flashes", count: "sessions" };
const RATE_NOUN: TrendNoun = { none: "climbs at this grade", count: "sessions" };

/** The backend's trend word, as a chip. Colour only adds to the word. Without
 *  a word yet, it says what's missing (`missing`, from trendGap) and may wrap,
 *  so a longer label never pushes the card wider than 375 px (#126). The words
 *  carry no values, so they stay readable in discreet mode. */
export function TrendChip({ trend, missing }: { trend: TrendWord; missing?: string | null }) {
  const look = trend === "improving" ? "bg-accent-soft text-accent" : "bg-sunken text-ink-muted";
  if (trend === "not enough data") {
    return (
      <span className={`inline-flex min-h-6 min-w-0 items-center rounded-md px-2 py-1 text-right text-meta font-medium ${look}`}>
        {missing ?? TOO_EARLY}
      </span>
    );
  }
  return (
    <span className={`inline-flex min-h-6 shrink-0 items-center rounded-md px-2 text-xs font-medium whitespace-nowrap ${look}`}>
      {TREND_TEXT[trend]}
    </span>
  );
}

/** A collapsed table with the chart's numbers: the chart's accessible twin. */
function NumbersTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="group mt-3 text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-sm text-ink-muted hover:text-ink">
        Show the numbers
      </summary>
      <div {...SENSITIVE} className="overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line text-xs text-ink-muted">
              {head.map((h, i) => (
                <th key={h} scope="col" className={`py-2 font-medium ${i > 0 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-line last:border-0">
                {r.map((cell, j) =>
                  j === 0 ? (
                    <th key={j} scope="row" className="py-2 font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={j} className="py-2 text-right">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Legend({ items }: { items: { swatch: ReactNode; label: string }[] }) {
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-1">
          {i.swatch}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

// --- Training load -------------------------------------------------------------

const SPORT_SERIES: Record<Sport, { label: string; colour: string }> = {
  running: { label: "Running", colour: SPORT_COLOUR.running },
  climbing: { label: "Climbing", colour: SPORT_COLOUR.climbing },
  strength: { label: "Strength", colour: SPORT_COLOUR.strength },
  other: { label: "Other", colour: SPORT_COLOUR.other },
};

function LoadCard({ load, sport, className }: { load: TrainingLoad; sport: SportFilter; className?: string }) {
  const rows = loadRows(load);
  const thisWeek = load.weekly[load.weekly.length - 1];
  const lastWeek = load.weekly[load.weekly.length - 2];
  const sports = loadSports(load, sport === "all" ? SPORTS : [sport]);
  return (
    <Card
      labelledBy="load-title"
      title={sport === "all" ? "Weekly load" : `Weekly ${sport} load`}
      subtitle={`Minutes × effort (session RPE), ${sport === "all" ? "by sport" : `${sport} only`}`}
      className={className}
    >
      <dl {...SENSITIVE} className="mb-3 grid grid-cols-2 gap-3">
        <div>
          <dt className="text-meta text-ink-muted">This week so far</dt>
          <dd>
            <BigNumber size="stat" as="span" sensitive={false} value={nf.format(thisWeek?.load ?? 0)} />
          </dd>
        </div>
        {lastWeek && (
          <div>
            <dt className="text-meta text-ink-muted">Last week</dt>
            <dd className="text-ink-muted">
              <BigNumber size="stat" as="span" sensitive={false} value={nf.format(lastWeek.load)} />
            </dd>
          </div>
        )}
      </dl>
      <Legend
        items={sports.map((s) => ({
          swatch: <LegendSwatch kind="bar" colour={SPORT_SERIES[s].colour} />,
          label: SPORT_SERIES[s].label,
        }))}
      />
      <WeeklyLoadChart load={load} sports={sports} />
      <NumbersTable
        caption={sport === "all" ? "Weekly load by sport" : `Weekly ${sport} load`}
        head={["Week of", ...sports.map((s) => SPORT_SERIES[s].label), ...(sport === "all" ? ["Total"] : []), "Sessions"]}
        rows={rows.map((r, i) => [
          r.label,
          ...sports.map((s) => nf.format(r[s])),
          ...(sport === "all" ? [nf.format(r.total)] : []),
          load.weekly[i].sessions,
        ])}
      />
    </Card>
  );
}

const SCALE_MAX = 2;

function RatioCard({ load, sport = "all" }: { load: TrainingLoad; sport?: SportFilter }) {
  const view = ratioView(load);
  const pct = (v: number) => `${(Math.min(v, SCALE_MAX) / SCALE_MAX) * 100}%`;
  return (
    <Card
      labelledBy="ratio-title"
      title="Acute:chronic ratio"
      subtitle={sport === "all" ? "Last 7 days vs last 28 days, all sports" : `Last 7 days vs last 28 days, ${sport} only`}
      aside={
        <span className="text-meta whitespace-nowrap text-ink-muted">Rough signal</span>
      }
    >
      {view.kind === "paused" ? (
        <div>
          <p className="text-2xl font-normal text-ink-muted">Paused</p>
          <p className="mt-1 text-sm text-ink-muted">Not counted while you&apos;re on a break.</p>
        </div>
      ) : view.kind === "not enough data" ? (
        <div>
          <p className="text-2xl font-normal text-ink-muted">{ratioGap(view.historyDays).need}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {ratioGap(view.historyDays).sofar && `${ratioGap(view.historyDays).sofar}. `}
            It compares this week with your usual, so it needs a few weeks first.
          </p>
        </div>
      ) : (
        <div>
          <BigNumber size="section" value={view.ratio.toFixed(2)} />
          {/* No band is shaded (#150): only 1, where the last 7 days match the last 28. */}
          <div
            role="img"
            aria-label={`Ratio ${view.ratio.toFixed(2)} on a scale from 0 to ${SCALE_MAX}, where 1 means the same as your 4-week average`}
            className="relative mt-5 mb-6 h-2 rounded-full bg-sunken"
          >
            <div aria-hidden="true" className="absolute inset-y-[-3px] w-px bg-control" style={{ left: pct(1) }} />
            <div
              className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-ink"
              style={{ left: pct(view.ratio) }}
            />
            {[
              { at: 0, text: "0" },
              { at: 1, text: "1 · usual" },
              { at: SCALE_MAX, text: String(SCALE_MAX) },
            ].map((t) => (
              <span
                key={t.at}
                aria-hidden="true"
                className="absolute top-3 -translate-x-1/2 text-xs whitespace-nowrap text-ink-muted tabular-nums"
                style={{ left: pct(t.at) }}
              >
                {t.text}
              </span>
            ))}
          </div>
          <p {...SENSITIVE} className="text-sm">
            Your last 7 days are {changeText(view.change)}.
          </p>
        </div>
      )}
      <dl {...SENSITIVE} className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 text-sm">
        <div>
          <dt className="text-meta text-ink-muted">7-day daily average</dt>
          <dd className="font-medium tabular-nums">{nf.format(load.acute_7d_avg)}</dd>
        </div>
        <div>
          <dt className="text-meta text-ink-muted">28-day daily average</dt>
          <dd className="font-medium tabular-nums">{nf.format(load.chronic_28d_avg)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-meta text-ink-muted">{RATIO_CAVEAT}</p>
    </Card>
  );
}

// --- Running -------------------------------------------------------------------

function PaceCard({ running, className }: { running: Progression["running"]; className?: string }) {
  const band = mainPaceBand(running);
  return (
    <Card
      labelledBy="pace-title"
      title="Running pace"
      subtitle="Per distance band, so long runs are compared with long runs. Higher is faster."
      rowAside={
        band && (
          <>
            <span className="text-meta text-ink-muted">{BAND_LABELS[band]}</span>
            <TrendChip trend={running.trends.pace_by_distance[band].trend} missing={trendGap(running.trends.pace_by_distance[band], PACE_NOUN)} />
          </>
        )
      }
      className={className}
    >
      {running.sessions === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No runs in the last {WEEKS} weeks.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {DISTANCE_BANDS.map((band) => {
            const rows = running.weekly.map((w) => ({
              label: shortDate(w.week_start),
              pace: w.pace_by_distance[band]?.pace_min_per_km ?? null,
              runs: w.pace_by_distance[band]?.runs ?? 0,
            }));
            const trend = running.trends.pace_by_distance[band];
            const any = rows.some((r) => r.pace !== null);
            return (
              <section key={band} aria-labelledby={`band-${band}`} className="min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`band-${band}`} className="section-label">
                    {BAND_LABELS[band]}
                  </h3>
                  <TrendChip trend={trend.trend} missing={trendGap(trend, PACE_NOUN)} />
                </div>
                <PaceTrendLine trend={trend} />
                {any ? (
                  <>
                    <PaceChart rows={rows} />
                    <NumbersTable
                      caption={`Pace per week, ${BAND_LABELS[band]}`}
                      head={["Week of", "Pace /km", "Runs"]}
                      rows={rows.map((r) => [r.label, r.pace === null ? "No runs" : formatPace(r.pace), r.runs])}
                    />
                  </>
                ) : (
                  <p className="py-6 text-center text-sm text-ink-muted">No runs in this band.</p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function PaceTrendLine({ trend }: { trend: Trend }) {
  if (trend.recent === null && trend.baseline === null) {
    return <p className="mb-1 text-meta text-ink-muted">No runs in the last 6 weeks</p>;
  }
  const part = (v: number | null, n: number, when: string) =>
    v === null ? `No runs ${when}` : `${formatPace(v)} ${when} (${n} ${n === 1 ? "run" : "runs"})`;
  return (
    <p {...SENSITIVE} className="mb-1 text-meta text-ink-muted tabular-nums">
      {part(trend.recent, trend.recent_sessions, "last 2 wks")} · {part(trend.baseline, trend.baseline_sessions, "4 wks before")}
    </p>
  );
}

// --- Climbing ------------------------------------------------------------------

/** The swatch of a grade on the main gym's scale (#98); null for V/Font. */
function scaleColour(climbing: Progression["climbing"], grade: Grade | null): string | null {
  return climbing.grade_scale_detail?.find((d) => d.name === grade)?.colour ?? null;
}

function GradeName({ grade, colour }: { grade: Grade | null; colour?: string | null }) {
  if (!grade) return <span className="text-ink-muted">None yet</span>;
  return (
    <span className="inline-flex items-center gap-1 capitalize">
      <GradeDot grade={grade} colour={colour} />
      {grade}
    </span>
  );
}

function GradeCard({ climbing, className }: { climbing: Progression["climbing"]; className?: string }) {
  const rows = gradeRows(climbing);
  const anySend = rows.some((r) => r.send !== null);
  const { avg_session_hardest_sent: send, avg_session_flash_grade: flash } = climbing.trends;
  return (
    <Card
      labelledBy="grade-title"
      title="Hardest grades"
      subtitle="Hardest send and hardest flash each week"
      rowAside={anySend && <TrendChip trend={send.trend} missing={trendGap(send, SEND_NOUN)} />}
      className={className}
    >
      {!anySend ? (
        <p className="py-6 text-center text-sm text-ink-muted">
          {climbing.sessions === 0 ? `No climbing in the last ${WEEKS} weeks.` : "No sends logged yet."}
        </p>
      ) : (
        <>
          <Legend
            items={[
              { swatch: <LegendSwatch kind="dot" colour={SERIES.CLIMB} />, label: "Hardest send" },
              { swatch: <LegendSwatch kind="diamond" colour={SERIES.MUTED} />, label: "Hardest flash (first try)" },
            ]}
          />
          <GradeChart climbing={climbing} />
          <dl className="mt-3 grid gap-2 border-t border-line pt-3 text-sm sm:grid-cols-2">
            {[
              { label: "Average hardest send per session", t: send, noun: SEND_NOUN },
              { label: "Average hardest flash per session", t: flash, noun: FLASH_NOUN },
            ].map(({ label, t, noun }) => (
              <div key={label}>
                <dt className="text-meta text-ink-muted">{label}</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <GradeName grade={t.recent_grade} colour={scaleColour(climbing, t.recent_grade)} />
                  <span className="text-meta text-ink-muted">last 2 wks, was</span>
                  <GradeName grade={t.baseline_grade} colour={scaleColour(climbing, t.baseline_grade)} />
                  <TrendChip trend={t.trend} missing={trendGap(t, noun)} />
                </dd>
              </div>
            ))}
          </dl>
          <NumbersTable
            caption="Hardest send and flash per week"
            head={["Week of", "Hardest send", "Hardest flash"]}
            rows={rows.map((r, i) => [
              r.label,
              <GradeName key="s" grade={r.sendGrade} colour={climbing.weekly[i].hardest_sent_colour ?? scaleColour(climbing, r.sendGrade)} />,
              <GradeName key="f" grade={r.flashGrade} colour={climbing.weekly[i].flash_colour ?? scaleColour(climbing, r.flashGrade)} />,
            ])}
          />
        </>
      )}
    </Card>
  );
}

function RateBar({
  grade,
  colour,
  rate,
  label,
}: {
  grade: Grade;
  colour: string | null;
  rate: number | null;
  label: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 min-w-0 text-meta text-ink-muted">{label}</span>
      <div className="h-2 min-w-12 flex-1 rounded-full bg-sunken">
        {rate !== null && rate > 0 && (
          <div
            className="h-2 rounded-full ring-1 ring-grade-ring"
            style={{ width: `${rate * 100}%`, background: gradeSwatch(grade, colour) ?? "var(--chart-climb)" }}
          />
        )}
      </div>
      <span {...SENSITIVE} className="w-10 shrink-0 text-right text-sm font-medium tabular-nums">
        {rate === null ? "No climbs yet" : formatRate(rate)}
      </span>
    </div>
  );
}

function SendRateCard({ climbing }: { climbing: Progression["climbing"] }) {
  // The main gym's grades in order, then grades from elsewhere ("V4", "blue (Klatreverket)")
  // in the backend's order, easiest first.
  const rates = climbing.trends.send_rate_by_grade;
  const grades = [
    ...climbing.grade_scale.filter((g) => rates[g]),
    ...Object.keys(rates).filter((g) => !climbing.grade_scale.includes(g)),
  ];
  return (
    <Card labelledBy="send-title" title="Send rate per grade" subtitle="Last 2 weeks vs the 4 weeks before">
      {grades.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No climbs in the last 6 weeks.</p>
      ) : (
        <ul className="space-y-4">
          {grades.map((g) => {
            const t = climbing.trends.send_rate_by_grade[g]!;
            return (
              <li key={g}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    <GradeName grade={g} colour={scaleColour(climbing, g)} />
                  </span>
                  <TrendChip trend={t.trend} missing={trendGap(t, RATE_NOUN)} />
                </div>
                <RateBar grade={g} colour={scaleColour(climbing, g)} rate={t.recent} label="Last 2 wks" />
                <RateBar grade={g} colour={scaleColour(climbing, g)} rate={t.baseline} label="4 wks before" />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

// --- Loading -------------------------------------------------------------------

function LoadingDashboard() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard" className="flex flex-col gap-4">
      <Skeleton className="h-32 w-52" />
      <Skeleton className="h-12 w-2/3" />
      <Skeleton className="h-44" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="border-t border-line pt-4 pb-3">
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="mt-2 h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}
