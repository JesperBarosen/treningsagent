// The month calendar on Sessions (fix/redesign-polish): which days a month
// shows, which sports each day had, and how far back it can go. Weeks run
// Monday to Sunday; days outside the month are left empty, not greyed.

import type { Session, Sport } from "./api";
import { parseDay, toIso, weekStart } from "./format";

/** How far back the sessions endpoint reaches: GET /sessions?days= allows 366
 *  at most (backend/api.py), so the calendar loads a year once and stops at
 *  the month that holds the oldest day it can return. */
export const HISTORY_DAYS = 366;

export type Month = { year: number; month: number }; // month 0-11

export const monthOf = (iso: string): Month => {
  const d = parseDay(iso);
  return { year: d.getFullYear(), month: d.getMonth() };
};

export const addMonths = ({ year, month }: Month, n: number): Month => {
  const d = new Date(year, month + n, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
};

const index = (m: Month) => m.year * 12 + m.month;
export const sameMonth = (a: Month, b: Month) => index(a) === index(b);

/** The oldest and newest months the calendar may show, from today. */
export function monthBounds(today: string): { first: Month; last: Month } {
  const oldest = parseDay(today);
  oldest.setDate(oldest.getDate() - (HISTORY_DAYS - 1));
  return { first: monthOf(toIso(oldest)), last: monthOf(today) };
}

export const canGo = (m: Month, step: -1 | 1, today: string) => {
  const { first, last } = monthBounds(today);
  const next = index(addMonths(m, step));
  return next >= index(first) && next <= index(last);
};

/** "November"; with `short`, "Nov". */
export const monthName = ({ year, month }: Month, short = false) =>
  new Date(year, month, 1).toLocaleDateString("en-GB", { month: short ? "short" : "long" });

/** The month's weeks, Monday first; null for the days outside the month. */
export function monthGrid({ year, month }: Month): (string | null)[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, i) => toIso(new Date(year, month, i + 1))),
  ];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Each day's sports, in the order they were logged, once each. */
export function sportsByDay(sessions: Session[]): Map<string, Sport[]> {
  const out = new Map<string, Sport[]>();
  for (const s of sessions) {
    const list = out.get(s.date) ?? [];
    if (!list.includes(s.sport)) list.push(s.sport);
    out.set(s.date, list);
  }
  return out;
}

/** The sessions in the Monday-to-Sunday week that holds `iso`. */
export function sessionsInWeek(sessions: Session[], iso: string): Session[] {
  const monday = weekStart(iso);
  const end = parseDay(monday);
  end.setDate(end.getDate() + 6);
  const sunday = toIso(end);
  return sessions.filter((s) => s.date >= monday && s.date <= sunday);
}

/** The sessions in a month. */
export const sessionsInMonth = (sessions: Session[], m: Month) =>
  sessions.filter((s) => sameMonth(monthOf(s.date), m));

const SPORT_WORDS: Record<Sport, string> = { running: "running", climbing: "climbing", strength: "strength", other: "other" };

/** The sessions of each day. */
export function sessionsByDay(sessions: Session[]): Map<string, Session[]> {
  const out = new Map<string, Session[]>();
  for (const s of sessions) out.set(s.date, [...(out.get(s.date) ?? []), s]);
  return out;
}

/** "1 running" or "3 climbing, 1 running": the most first, then in the usual sport order. */
function bySport(sessions: Session[]): string {
  const counts = new Map<Sport, number>();
  for (const s of sessions) counts.set(s.sport, (counts.get(s.sport) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([sport, n]) => `${n} ${SPORT_WORDS[sport]}`)
    .join(", ");
}

/** A calendar day's label: "15 November, 1 running session", "15 November, 2
 *  sessions: 1 running, 1 climbing", "13 November, no sessions". */
export function dayLabel(iso: string, sessions: Session[], extra: { today?: boolean; planned?: Sport | null } = {}): string {
  const date = parseDay(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const n = sessions.length;
  const what =
    n === 0 ? "no sessions" : n === 1 ? `1 ${SPORT_WORDS[sessions[0].sport]} session` : `${n} sessions: ${bySport(sessions)}`;
  const planned = n === 0 && extra.planned ? `, ${SPORT_WORDS[extra.planned]} planned` : "";
  return `${date}${extra.today ? ", today" : ""}, ${what}${planned}`;
}

/** The muted line under the month: "4 sessions · 3 climbing, 1 running".
 *  It counts what it is given, so with a filter on only that sport. */
export function monthSummary(sessions: Session[]): string {
  if (!sessions.length) return "No sessions";
  const n = sessions.length;
  return `${n} ${n === 1 ? "session" : "sessions"} · ${bySport(sessions)}`;
}

/** The colour of a day's number on its tinted square: a text step of the sport
 *  colour, so it keeps 4.5:1 on the 22 % tint (tests/sessions-calendar.test.tsx). */
export const SPORT_TEXT: Record<Sport, string> = {
  running: "var(--day-run)",
  climbing: "var(--day-climb)",
  strength: "var(--chart-strength)",
  other: "var(--ink)",
};

/** How strong a day's tint is: 22 % of the sport colour over the page. */
export const DAY_TINT = 22;
