// An answer from an earlier day says things that were only true then: which session is
// today's, which week is this one. This moves them to today. Numbers stay as they were.

import type { Goal, Plan, PlannedSession, TrainingLoad } from "./api";
import { parseDay, toIso, weekStart } from "./format";
import { READS } from "./saved-reads";

const DAY = 86_400_000;
const daysFrom = (from: string, to: string) => Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / DAY);

/** The server's rule (plans.with_status) for a session that is open: only the day decides. */
function stateOn(s: PlannedSession, today: string): PlannedSession {
  if (s.state !== "today" && s.state !== "upcoming") return s;
  const state = s.date === today ? "today" : s.date > today ? "upcoming" : "not_done";
  return state === s.state ? s : { ...s, state };
}

export function planOn(plan: Plan, today: string): Plan {
  const inside = today >= plan.start_date && today <= plan.end_date;
  return {
    ...plan,
    today,
    current_week: inside ? Math.floor(daysFrom(plan.start_date, today) / 7) + 1 : null,
    // Worked out from what was run up to that day, so it is not true for another one.
    load_now: null,
    sessions: plan.sessions.map((s) => stateOn(s, today)),
  };
}

/** The weeks end with the one that holds today, as the server sends them. Nothing is logged
 *  in the new ones: a session logged here would have dropped the copy. */
export function loadOn<T extends TrainingLoad & { by_sport?: Record<string, TrainingLoad> }>(load: T, today: string): T {
  const now = weekStart(today);
  const last = load.weekly.at(-1)?.week_start;
  if (!last || last >= now) return load;
  const missed = Math.round(daysFrom(last, now) / 7);
  const added = Array.from({ length: missed }, (_, i) => {
    const d = parseDay(last);
    d.setDate(d.getDate() + 7 * (i + 1));
    return { week_start: toIso(d), load: 0, sessions: 0, load_by_sport: {} };
  });
  const out = { ...load, weekly: [...load.weekly, ...added].slice(-load.weekly.length) };
  if (load.by_sport) out.by_sport = Object.fromEntries(Object.entries(load.by_sport).map(([s, l]) => [s, loadOn(l, today)]));
  return out;
}

const goalOn = (g: Goal, today: string): Goal =>
  g.status === "active" && !g.progress.reached_on && g.target_date !== null ? { ...g, overdue: g.target_date < today } : g;

/** The answer of `path`, given on `day`, as it reads `today`. */
export function onDay<T>(path: string, body: T, day: string, today: string): T {
  if (day === today) return body;
  if (path === READS.plans) {
    const plans = body as { current: Plan | null };
    return { ...plans, current: plans.current && planOn(plans.current, today) } as T;
  }
  if (path === READS.goals) return (body as Goal[]).map((g) => goalOn(g, today)) as T;
  if (path === READS.weekLoad || path === READS.loadBySport) return loadOn(body as TrainingLoad, today) as T;
  return body;
}
