// The Plan view's Days mode (#184, docs/design/redesign-2026-11-30/Plan.dc.html):
// which days the timeline shows and how each planned session looks. The
// numbers and states come from the backend (plans.py); "not done" is grey and
// never red (P17, P24, Q7).

import type { Plan, PlannedSession, PlannedState } from "./api";
import { parseDay, toIso, weekStart } from "./format";
import { KIND_WORD, weekContaining } from "./plans";

export type TimelineDay = {
  date: string;
  /** "Mon" */
  weekday: string;
  /** 30 */
  day: number;
  today: boolean;
  /** Sessions that day, skipped ones included (they show, in grey). */
  sessions: PlannedSession[];
};

/** How a planned session's block and card look. */
export type Look = "done" | "today" | "planned" | "missed" | "skipped" | "paused";

const LOOK: Record<PlannedState, Look> = {
  done: "done",
  today: "today",
  upcoming: "planned",
  not_done: "missed",
  skipped: "skipped",
  paused: "paused",
};

export const lookOf = (s: PlannedSession): Look =>
  s.status === "skipped" ? "skipped" : LOOK[s.state ?? "upcoming"];

/** Grey looks: done, and everything that didn't happen. Never red. */
export const isGrey = (look: Look) => look !== "today" && look !== "planned";

const addDays = (iso: string, n: number) => {
  const d = parseDay(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
};

function day(date: string, today: string, plan: Plan): TimelineDay {
  const d = parseDay(date);
  return {
    date,
    weekday: d.toLocaleDateString("en-GB", { weekday: "short" }),
    day: d.getDate(),
    today: date === today,
    sessions: plan.sessions.filter((s) => s.date === date).sort((a, b) => a.slot - b.slot),
  };
}

/** Dates from `from` to `to`, both included, kept inside the plan. */
function range(from: string, to: string, plan: Plan): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (d >= plan.start_date && d <= plan.end_date) out.push(d);
  }
  return out;
}

export type Timeline = {
  days: TimelineDay[];
  /** Next week, collapsed into one row until opened; null when the plan ends first. */
  next: { label: string; days: TimelineDay[] } | null;
};

/** Yesterday to the end of this week, then next week as one row. Before the
 *  plan starts it shows the first week; after it ends, the last one. */
export function timeline(plan: Plan, today: string): Timeline {
  const inPlan = today >= plan.start_date && today <= plan.end_date;
  const anchor = today < plan.start_date ? plan.start_date : today > plan.end_date ? plan.end_date : today;
  const sunday = addDays(weekStart(anchor), 6);
  const from = inPlan ? addDays(today, -1) : weekStart(anchor);
  const days = range(from, sunday, plan).map((d) => day(d, today, plan));

  const nextMonday = addDays(sunday, 1);
  const nextDates = range(nextMonday, addDays(nextMonday, 6), plan);
  if (!nextDates.length) return { days, next: null };
  const index = weekContaining(plan.start_date, plan.weeks, nextDates[0]);
  const kind = index ? plan.week_meta.find((w) => w.index === index)?.kind : undefined;
  const word = kind ? KIND_WORD[kind] : null;
  const count = plan.sessions.filter((s) => nextDates.includes(s.date) && lookOf(s) !== "skipped").length;
  const sessions = count === 1 ? "1 session" : `${count} sessions`;
  return {
    days,
    next: {
      label: `Next week · ${word ? `${word}, ` : ""}${sessions}`,
      days: nextDates.map((d) => day(d, today, plan)),
    },
  };
}
