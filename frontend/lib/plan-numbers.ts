// The numbers that lead Today and Plan: what a session, a week and the last
// weeks come to. Everything is added up from the plan and the log; when there is
// no number the pages say so in words.

import type { Plan, PlannedSession, Session, WeekKind, WeekMeta } from "./api";
import { formatPace, parseDay, toIso, weekStart } from "./format";
import { weekDays } from "./plans";

export type Unit = "km" | "minutes";
export type Amount = { value: string; unit: Unit };

/** 16.25 -> "16.3", 10 -> "10". */
export const oneDecimal = (n: number) => String(Math.round(n * 10) / 10);

/** "km" or "min", after a number in a list. */
export const shortUnit = (u: Unit) => (u === "km" ? "km" : "min");

type Counted = Pick<PlannedSession, "sport" | "target" | "done">;
/** What was logged, once it is; the plan's target before that. */
const numbers = (s: Counted) => (s.done?.duration_min ? s.done : (s.target ?? {}));

/** The one number of a session: kilometres for a run with a distance, else its
 *  minutes. Null when it has neither. */
export function sessionAmount(s: Counted): Amount | null {
  const n = numbers(s);
  if (s.sport === "running" && n.distance_km) return { value: oneDecimal(n.distance_km), unit: "km" };
  return n.duration_min ? { value: String(n.duration_min), unit: "minutes" } : null;
}

/** The facts beside that number: only the ones the session has. The pace is the
 *  planned one, or what was logged: distance and minutes, never a live reading. */
export function sessionFacts(s: Counted): { value: string; label: string }[] {
  const n = numbers(s);
  const facts: { value: string; label: string }[] = [];
  if (sessionAmount(s)?.unit === "km" && n.duration_min) {
    facts.push({ value: String(n.duration_min), label: "minutes" }, { value: formatPace(n.duration_min / n.distance_km!), label: "per km" });
  }
  if (n.effort) facts.push({ value: String(n.effort), label: "effort" });
  return facts;
}

/** "57 min", "1 h 51": a time in a short line. */
export function shortTime(min: number): string {
  if (min < 60) return `${min} min`;
  const m = min % 60;
  return `${Math.floor(min / 60)} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
}

/** The short line under a session's name: "57 min, effort 4" for a run, what it
 *  is about for the rest. */
export function sessionNote(s: PlannedSession): string | undefined {
  const facts = sessionFacts(s);
  const minutes = facts.find((f) => f.label === "minutes");
  const effort = facts.find((f) => f.label === "effort");
  const work = s.target?.workout?.trim() || (typeof s.target?.values?.routine === "string" ? s.target.values.routine : "");
  if (!minutes && work && !s.done) return work;
  const parts = [minutes && shortTime(Number(minutes.value)), effort && `effort ${effort.value}`].filter(Boolean).join(", ");
  return parts ? parts.charAt(0).toUpperCase() + parts.slice(1) : work || undefined;
}

const isOff = (s: PlannedSession) => s.state === "skipped" || s.status === "skipped";
const round = (n: number) => Math.round(n * 10) / 10;

/** What a set of planned sessions comes to. */
function planned(sessions: PlannedSession[]): { km: number; minutes: number } {
  let km = 0;
  let minutes = 0;
  for (const s of sessions) {
    if (isOff(s)) continue;
    if (s.sport === "running") km += s.target?.distance_km ?? 0;
    minutes += s.target?.duration_min ?? 0;
  }
  return { km: round(km), minutes };
}

// --- The plan's weeks ----------------------------------------------------------

export type WeekNumbers = { index: number; km: number; minutes: number; kind: WeekKind; from: string; to: string };

export function planWeeks(plan: { start_date: string; weeks: number; week_meta: WeekMeta[]; sessions: PlannedSession[] }): WeekNumbers[] {
  return Array.from({ length: plan.weeks }, (_, i) => {
    const days = weekDays(plan.start_date, i + 1);
    const dates = new Set(days);
    return {
      index: i + 1,
      ...planned(plan.sessions.filter((s) => dates.has(s.date))),
      kind: plan.week_meta.find((w) => w.index === i + 1)?.kind ?? "build",
      from: days[0],
      to: days[6],
    };
  });
}

/** What the bars count: kilometres as soon as any week has running with a
 *  distance, so the bars can be compared; minutes in a plan without. */
export const planUnit = (weeks: WeekNumbers[]): Unit => (weeks.some((w) => w.km > 0) ? "km" : "minutes");

/** One week's own number: kilometres when it has them, else minutes. */
export function weekAmount(w: WeekNumbers): Amount {
  return w.km > 0 ? { value: oneDecimal(w.km), unit: "km" } : { value: String(w.minutes), unit: "minutes" };
}

/** "2 km more than last week", or null when the two can't be compared. */
export function weekChange(weeks: WeekNumbers[], index: number, current: number | null): string | null {
  const now = weeks[index - 1];
  const before = weeks[index - 2];
  if (!now || !before) return null;
  const [a, b] = [weekAmount(now), weekAmount(before)];
  if (a.unit !== b.unit) return null;
  const than = index === current ? "last week" : "the week before";
  const diff = round(Number(a.value) - Number(b.value));
  if (diff === 0) return `The same as ${than}`;
  return `${oneDecimal(Math.abs(diff))} ${a.unit} ${diff > 0 ? "more" : "less"} than ${than}`;
}

/** "21–27 December", "30 November – 6 December". */
export function longRange(from: string, to: string): string {
  const [a, b] = [parseDay(from), parseDay(to)];
  const month = (d: Date) => d.toLocaleDateString("en-GB", { month: "long" });
  return month(a) === month(b)
    ? `${a.getDate()}–${b.getDate()} ${month(b)}`
    : `${a.getDate()} ${month(a)} – ${b.getDate()} ${month(b)}`;
}

/** "Thursday 24 December". */
export function longDay(iso: string): string {
  const d = parseDay(iso);
  return `${d.toLocaleDateString("en-GB", { weekday: "long" })} ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "long" })}`;
}

// --- One week, day by day, for the summary -------------------------------------

export type WeekDays = {
  unit: Unit;
  /** What is logged, and what the plan has for the whole week (null without one). */
  done: number;
  planned: number | null;
  days: { date: string; done: number; /** Still to come. */ ahead: number }[];
};

/** The week that holds `date`, in kilometres of running or in minutes of everything. */
export function weekByDay(plan: Plan | null, sessions: Session[], date: string, today: string, unit: Unit): WeekDays {
  const monday = parseDay(weekStart(date));
  const dates = Array.from({ length: 7 }, (_, i) => toIso(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i)));
  const mine = plan?.status === "active" ? plan.sessions.filter((s) => dates.includes(s.date) && s.state !== "paused") : [];
  const of = (list: PlannedSession[]) => planned(list)[unit === "km" ? "km" : "minutes"];
  const days = dates.map((d) => ({
    date: d,
    done: round(
      sessions
        .filter((s) => s.date === d)
        .reduce((sum, s) => sum + (unit === "minutes" ? s.duration_min : s.sport === "running" ? (s.distance_km ?? 0) : 0), 0),
    ),
    ahead: d < today ? 0 : of(mine.filter((s) => s.date === d && s.state !== "done")),
  }));
  return { unit, done: round(days.reduce((sum, d) => sum + d.done, 0)), planned: of(mine) || null, days };
}

// --- The last weeks, for Today -------------------------------------------------

/** How many weeks Today's bars show, this one last. */
export const RECENT_WEEKS = 7;

export type RecentWeeks = {
  unit: Unit;
  weeks: { from: string; to: string; value: number }[];
  /** What the plan has for this week; null without an active plan. */
  planned: number | null;
  /** Last week up to the same day; the whole of last week on a Monday before anything is logged. */
  before: { value: number; whole: boolean };
};

/** This week against the ones before: running in kilometres, or everything in
 *  minutes for someone who logs no distance. Null with nothing to show. */
export function recentWeeks(plan: Plan | null, sessions: Session[], today: string): RecentWeeks | null {
  const monday = (weeksAgo: number) => {
    const d = parseDay(weekStart(today));
    d.setDate(d.getDate() - 7 * weeksAgo);
    return toIso(d);
  };
  const plus = (iso: string, days: number) => {
    const d = parseDay(iso);
    d.setDate(d.getDate() + days);
    return toIso(d);
  };
  const days = Array.from({ length: RECENT_WEEKS }, (_, i) => monday(RECENT_WEEKS - 1 - i)).map((from) => ({ from, to: plus(from, 6) }));
  const mine = sessions.filter((s) => s.date >= days[0].from && s.date <= today);
  const thisWeek = days.at(-1)!;
  const goal =
    plan?.status === "active"
      ? planned(plan.sessions.filter((s) => s.date >= thisWeek.from && s.date <= thisWeek.to && s.state !== "paused"))
      : null;
  const unit: Unit = goal?.km || mine.some((s) => s.sport === "running" && s.distance_km) ? "km" : "minutes";
  const amount = (from: string, to: string) =>
    round(
      mine
        .filter((s) => s.date >= from && s.date <= to)
        .reduce((sum, s) => sum + (unit === "km" ? (s.sport === "running" ? (s.distance_km ?? 0) : 0) : s.duration_min), 0),
    );
  const all = days.map((d) => ({ ...d, value: amount(d.from, d.to) }));
  // The weeks before the first logged one say nothing. Two stay, so there is a week to compare with.
  const first = all.findIndex((w) => w.value > 0);
  const weeks = all.slice(Math.min(first < 0 ? all.length : first, all.length - 2));
  const aim = goal?.[unit === "km" ? "km" : "minutes"] || null;
  if (!aim && weeks.every((w) => !w.value)) return null;

  // Today counts in both weeks only once it is trained: a run still ahead is not behind, whatever else is logged.
  const trained = mine.some((s) => s.date === today && (unit !== "km" || s.sport === "running"));
  const last = days.at(-2)!;
  const until = plus(today, trained ? -7 : -8);
  const whole = until < last.from;
  return { unit, weeks, planned: aim, before: { value: amount(last.from, whole ? last.to : until), whole } };
}
