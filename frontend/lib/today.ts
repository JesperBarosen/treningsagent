// What the Today screen shows (#183, docs/design/redesign-2026-11-30/Home.dc.html),
// worked out from what the API returned: the current plan, the goals, the
// training load and this week's sessions. Nothing here makes a number up; when
// something is missing the screen says so.

import type { Plan, PlannedSession, Session, SessionInput, Sport, TrainingLoad } from "./api";
import { parseDay, toIso, weekStart } from "./format";
import { RUN_TYPE_LABEL, targetText } from "./plans";

const DAY = 86_400_000;

/** The seven dates, Monday to Sunday, of the week that holds `iso`. */
export function weekOf(iso: string): string[] {
  const monday = parseDay(weekStart(iso));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return toIso(d);
  });
}

/** Whole days from `today` to `date`; negative once it has passed. */
export function daysUntil(date: string, today: string): number {
  return Math.round((parseDay(date).getTime() - parseDay(today).getTime()) / DAY);
}

/** A planned session still on: not skipped. */
const counts = (s: PlannedSession) => s.state !== "skipped" && s.status !== "skipped";

export type StripDay = {
  date: string;
  /** "Mon" */
  weekday: string;
  /** 30 */
  day: number;
  today: boolean;
  /** done: everything planned that day is done, or something was logged with
   *  nothing planned; planned: something is planned; rest: nothing either way. */
  look: "done" | "planned" | "rest";
  /** The day's sport, for its colour: the first planned session, else the first logged one. */
  sport: Sport | null;
  /** One mark per session that day, filled once it is done. */
  marks: { sport: Sport; done: boolean }[];
};

/** The "This week" strip: Monday to Sunday of the week that holds `today`. */
export function weekStrip(plan: Plan | null, sessions: Session[], today: string): StripDay[] {
  return weekOf(today).map((date) => {
    const planned = (plan?.sessions ?? []).filter((s) => s.date === date && counts(s));
    const logged = sessions.filter((s) => s.date === date);
    const d = parseDay(date);
    const allDone = planned.length > 0 && planned.every((s) => s.state === "done");
    const look = planned.length ? (allDone ? "done" : "planned") : logged.length ? "done" : "rest";
    return {
      date,
      weekday: d.toLocaleDateString("en-GB", { weekday: "short" }),
      day: d.getDate(),
      today: date === today,
      look,
      sport: planned[0]?.sport ?? logged[0]?.sport ?? null,
      marks: planned.length ? planned.map((s) => ({ sport: s.sport, done: s.state === "done" })) : logged.map((s) => ({ sport: s.sport, done: true })),
    };
  });
}

/** What today holds in the current plan. */
export type TodayPlan =
  | { kind: "no-plan" }
  | { kind: "paused"; plan: Plan }
  | { kind: "not-started"; plan: Plan }
  | { kind: "rest"; plan: Plan }
  /** Without a plan a break still leaves the days out of the trends. */
  | { kind: "break"; plan: Plan | null }
  | { kind: "session"; plan: Plan; session: PlannedSession; more: number }
  | { kind: "done"; plan: Plan; sessions: PlannedSession[] };

/** `onBreak`: the server says that a break is on. The plan's own paused days say
 *  it too, but only where something was planned. */
export function todayPlan(plan: Plan | null, today: string, onBreak = false): TodayPlan {
  const now = planOn(plan, today);
  const waits = now.kind === "rest" && now.plan.sessions.some((s) => s.date > today && s.state === "paused");
  if (now.kind === "session" || now.kind === "done" || !(onBreak || waits)) return now;
  return { kind: "break", plan: now.kind === "no-plan" ? null : now.plan };
}

function planOn(plan: Plan | null, today: string): TodayPlan {
  if (!plan || plan.status === "finished" || plan.status === "left") return { kind: "no-plan" };
  if (plan.status === "paused") return { kind: "paused", plan };
  if (today < plan.start_date) return { kind: "not-started", plan };
  if (today > plan.end_date) return { kind: "no-plan" };
  const mine = plan.sessions.filter((s) => s.date === today && counts(s));
  if (!mine.length) return { kind: "rest", plan };
  const open = mine.filter((s) => s.state !== "done");
  if (!open.length) return { kind: "done", plan, sessions: mine };
  if (open[0].state === "paused") return { kind: "break", plan };
  return { kind: "session", plan, session: open[0], more: open.length - 1 };
}

/** The next sessions of the plan, today's others first, without the one Today leads with. */
export function comingUp(plan: Plan | null, today: string, now: TodayPlan, count = 4): PlannedSession[] {
  if (!plan || now.kind === "no-plan" || plan.status !== "active") return [];
  const lead = now.kind === "session" ? now.session : null;
  return plan.sessions
    .filter((s) => s.date >= today && s !== lead && counts(s) && s.state !== "done" && s.state !== "paused")
    .sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot)
    .slice(0, count);
}

/** "Tomorrow: strength, 40 minutes.": what the plan has next, after a session.
 *  Null when there is nothing more. */
export function nextUp(plan: Plan | null, today: string): string | null {
  if (plan?.status !== "active") return null;
  const [s] = plan.sessions
    .filter((p) => p.date >= today && counts(p) && p.state !== "done" && p.state !== "paused")
    .sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot);
  if (!s) return null;
  const days = daysUntil(s.date, today);
  const when = days === 0 ? "Later today" : days === 1 ? "Tomorrow" : days < 7 ? weekday(s.date) : shortDay(s.date);
  const title = s.title.charAt(0).toLowerCase() + s.title.slice(1);
  const t = s.target ?? {};
  const amount = s.sport === "running" && t.distance_km ? `${t.distance_km} km` : t.duration_min ? `${t.duration_min} minutes` : null;
  return `${when}: ${[title, amount].filter(Boolean).join(", ")}.`;
}

/** The rest of the target, under Today's numbers: its workout, climbs, the log
 *  form's values and a distance that is no run. Minutes, effort and a run's
 *  kilometres are the numbers above it. "Easy" says nothing new about an easy run. */
export function sessionDetail(s: PlannedSession): string | null {
  const t = s.target ?? {};
  const type = t.session_type ? RUN_TYPE_LABEL[t.session_type] : "";
  const named = s.title.toLowerCase().includes(type.toLowerCase());
  const text = targetText(t, ["minutes", "effort", ...(named ? (["type"] as const) : []), ...(s.sport === "running" ? (["distance"] as const) : [])]);
  return text ? (s.done ? `Planned: ${text}` : text) : null;
}

/** "8 km easy run", "45 min tempo", "bouldering": a planned session in words,
 *  with its distance (or else its minutes) when the target has one. */
export function sessionPhrase(s: Pick<PlannedSession, "title" | "target">): string {
  const t = s.target ?? {};
  const title = s.title.charAt(0).toLowerCase() + s.title.slice(1);
  if (t.distance_km) return `${t.distance_km} km ${title}`;
  if (t.duration_min) return `${t.duration_min} min ${title}`;
  return title;
}

/** Coach's one question on a new chat, from today's plan: about the session
 *  once it is done (or anything logged today), before it while it is still
 *  ahead, and an open question otherwise. */
export function coachQuestion(today: TodayPlan, loggedToday: boolean): string {
  if (today.kind === "done") return `How did the ${sessionPhrase(today.sessions[0])} feel?`;
  if (today.kind === "session") {
    return loggedToday
      ? `How did the ${sessionPhrase(today.session)} feel?`
      : `How do you feel before the ${sessionPhrase(today.session)}?`;
  }
  return loggedToday ? "How did today's session feel?" : "What should we work on today?";
}

/** "Mark as done" saves the session straight from the plan's target, which
 *  needs a duration and an effort; otherwise it opens the Log form instead. */
export function doneInput(s: PlannedSession, today: string): SessionInput | null {
  const t = s.target ?? {};
  if (s.id == null || !t.duration_min || !t.effort) return null;
  return {
    sport: s.sport,
    date: s.date > today ? today : s.date,
    duration_min: t.duration_min,
    effort: t.effort,
    notes: t.workout ? `${s.title}: ${t.workout}` : null,
    ...(t.distance_km ? { distance_km: t.distance_km } : {}),
    ...(s.template_id != null ? { template_id: s.template_id, values: t.values } : {}),
    planned_id: s.id,
  };
}

/** This week's load so far and, with a plan, what the plan sets for the week.
 *  Null when the load endpoint has no week for it (nothing logged yet). */
export function weekLoad(
  load: TrainingLoad | null,
  plan: Plan | null,
  today: string,
): { done: number; planned: number | null } | null {
  if (!load) return null;
  const monday = weekStart(today);
  const week = load.weekly.find((w) => w.week_start === monday);
  const planned = plan?.status === "active" ? (plan.weekly.find((w) => w.week_start === monday)?.planned_load ?? null) : null;
  if (!week && planned == null) return null;
  return { done: week?.load ?? 0, planned: planned && planned > 0 ? planned : null };
}

/** "Monday": the small line above Today's date. */
export function weekday(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-GB", { weekday: "long" });
}

/** "30 November": Today's big date. */
export function dayMonth(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

/** "Mon 30 Nov". */
export function shortDay(iso: string): string {
  return parseDay(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

/** The CSS colour of a sport (the chart steps, which pass the 3:1 checks on the surface). */
export const SPORT_COLOUR: Record<Sport, string> = {
  running: "var(--chart-run)",
  climbing: "var(--chart-climb)",
  strength: "var(--chart-strength)",
  other: "var(--chart-other)",
};
