// What a logged session, a day and a week come to on Sessions, a session's page
// and Your week. Everything is added up from the log; the backend's own trends
// are only put into words.

import type { Climb, DistanceBand, Progression, Session, Sport } from "./api";
import { BAND_LABELS } from "./dashboard";
import { formatPace, formatRate, parseDay, sportName, toIso } from "./format";
import { climbRank } from "./grades";
import { oneDecimal, shortUnit, sessionAmount } from "./plan-numbers";

/** The one number of a logged session: kilometres for a run with a distance, else its minutes. */
export function loggedAmount(s: Session): { value: string; unit: string } {
  const amount = sessionAmount({ sport: s.sport, target: {}, done: { id: s.id, date: s.date, duration_min: s.duration_min, effort: s.effort, distance_km: s.distance_km ?? null } });
  return amount ? { value: amount.value, unit: shortUnit(amount.unit) } : { value: String(s.duration_min), unit: "min" };
}

/** Minutes per kilometre. The server's is rounded, so it can be a second off what the form and the summary say. */
export const paceOf = (s: Session) => (s.distance_km ? s.duration_min / s.distance_km : (s.pace_min_per_km ?? null));

const sent = (s: Session) => s.climbs_sent ?? s.climbs?.filter((c) => c.sent).length ?? 0;

/** What is said beside that number: "7 of 8 sent", "5:40 per km", or how hard it was. */
export function loggedNote(s: Session): string {
  const pace = s.sport === "running" && s.distance_km ? paceOf(s) : null;
  if (s.climbs?.length) return `${sent(s)} of ${s.climbs.length} sent`;
  return pace ? `${formatPace(pace)} per km` : `effort ${s.effort}`;
}

/** The number that leads a session's own page, with the rest of its sentence. */
export function sessionLead(s: Session): { value: string; rest: string } {
  if (s.climbs?.length) return { value: String(sent(s)), rest: `of ${s.climbs.length} sent` };
  const { value, unit } = loggedAmount(s);
  return { value, rest: unit === "min" ? "minutes" : unit };
}

/** "36 km, 13 sent": what a week's sessions come to; how many there are when it has neither. */
export function weekSum(sessions: Session[]): string {
  const km = sessions.reduce((sum, s) => sum + (s.sport === "running" ? (s.distance_km ?? 0) : 0), 0);
  const climbs = sessions.some((s) => s.climbs?.length);
  const parts = [km > 0 && `${oneDecimal(km)} km`, climbs && `${sessions.reduce((sum, s) => sum + sent(s), 0)} sent`].filter(Boolean);
  return parts.join(", ") || `${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}`;
}

// --- A session's climbs --------------------------------------------------------

export type ClimbGroup = { key: string; grade: string; colour?: string; about: string; climbs: Climb[]; notes: string[] };

const STYLE: Record<Climb["style"], string> = { boulder: "Boulder", kilter: "Kilter board", rope: "Rope" };

/** One group a grade, easiest first: a gym's blue is not another gym's blue, and
 *  a style has its own. What all the climbs share is said once (`shared`). */
export function climbGroups(climbs: Climb[]): { groups: ClimbGroup[]; shared: string } {
  const about = (c: Climb) => [c.gym, STYLE[c.style]].filter(Boolean).join(", ");
  const same = new Set(climbs.map(about)).size === 1;
  const groups = new Map<string, ClimbGroup>();
  for (const c of [...climbs].sort((a, b) => climbRank(a) - climbRank(b))) {
    const key = `${c.grade_system ?? ""}|${c.grade}|${about(c)}`;
    const group = groups.get(key) ?? { key, grade: c.grade, colour: c.colour, about: same ? "" : about(c), climbs: [], notes: [] };
    group.climbs.push(c);
    if (c.notes) group.notes.push(c.notes);
    groups.set(key, group);
  }
  // Sent first, so the open rings stand together.
  for (const g of groups.values()) g.climbs.sort((a, b) => Number(b.sent) - Number(a.sent));
  return { groups: [...groups.values()], shared: same ? about(climbs[0]) : "" };
}

const bandOf = (km: number): DistanceBand => (km < 7 ? "under_7km" : km <= 15 ? "7_to_15km" : "over_15km");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** How this kind of session has gone lately: the backend's last 2 weeks against
 *  the 4 before. Only for a session that is in those 2 weeks, and only when both
 *  sides have numbers. */
export function compared(s: Session, p: Progression, today: string): string | null {
  const from = parseDay(today);
  from.setDate(from.getDate() - 13);
  if (s.date < toIso(from) || s.date > today) return null;
  if (s.sport === "running" && s.distance_km) {
    const band = bandOf(s.distance_km);
    const t = p.running.trends.pace_by_distance?.[band];
    if (!t || t.recent === null || t.baseline === null) return null;
    return `${BAND_LABELS[band]}: ${formatPace(t.recent)} per km in the last 2 weeks, ${formatPace(t.baseline)} in the 4 weeks before.`;
  }
  const hardest = s.climbs?.filter((c) => c.sent).sort((a, b) => climbRank(b) - climbRank(a))[0];
  if (!hardest) return null;
  const rates = p.climbing.trends.send_rate_by_grade;
  const t = rates[`${hardest.grade} (${hardest.gym})`] ?? rates[hardest.grade];
  if (!t || t.recent === null || t.baseline === null) return null;
  return `${capital(hardest.grade)}: ${formatRate(t.recent)} sent in the last 2 weeks, ${formatRate(t.baseline)} in the 4 weeks before.`;
}

// --- How hard each day of a week was -------------------------------------------

export type EffortDay = { date: string; effort: number; sport: Sport | null; sessions: Session[] };

/** Monday to Sunday: the hardest session's effort, and 0 on a day without one. */
export function effortDays(sessions: Session[], monday: string): EffortDay[] {
  const start = parseDay(monday);
  return Array.from({ length: 7 }, (_, i) => {
    const date = toIso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const mine = sessions.filter((s) => s.date === date).sort((a, b) => b.effort - a.effort);
    return { date, effort: mine[0]?.effort ?? 0, sport: mine[0]?.sport ?? null, sessions: mine };
  });
}

/** "Run, 8 km at 5:37", "Climbing, 7 of 9 sent", "Strength, 45 min". */
export function sessionLine(s: Session): string {
  const { value, unit } = loggedAmount(s);
  const pace = unit === "km" ? paceOf(s) : null;
  const what = s.climbs?.length ? loggedNote(s) : `${value} ${unit}${pace ? ` at ${formatPace(pace)}` : ""}`;
  return `${sportName(s)}, ${what}`;
}
