// The plan streak: whole weeks in a row where most of the plan got done.
// It counts weeks, not days, so one missed session never breaks it, and rest
// days are part of the plan rather than gaps (redesign 2026-11-30, Q7: a
// missed session is never counted against you, only towards).

import type { PlannedSession } from "./api";

/** A week counts when at least this share of its sessions is done. */
export const STREAK_SHARE = 0.8;

export type WeekResult = "counts" | "short" | "frozen" | "open";

/** One plan week as the streak sees it. */
export type StreakWeek = { index: number; done: number; of: number; result: WeekResult };

export type Streak = {
  /** Whole weeks in a row that count, ending with the latest week that is over (or this week once it counts). */
  weeks: number;
  /** This week: done so far and how many it needs to count. Null outside the plan. */
  thisWeek: { done: number; of: number; needed: number } | null;
  perWeek: StreakWeek[];
};

/** How many done sessions a week of `of` needs: 80 % rounded up, so 4 of 5, 3 of 3, 2 of 2. */
export function neededFor(of: number): number {
  return Math.ceil(of * STREAK_SHARE - 1e-9);
}

/** The last day (Sunday) of plan week `index`, from the plan's start. */
function weekEnd(startDate: string, index: number): string {
  const ms = Date.parse(`${startDate}T00:00:00Z`) + (index * 7 - 1) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Each week of the plan up to today, and the streak. A week is:
 * - "counts" when 80 % of its sessions are done,
 * - "frozen" when it had nothing to do (everything skipped or paused), so it
 *   neither counts nor breaks the streak,
 * - "open" while it is still going and hasn't counted yet (never breaks it),
 * - "short" when it is over and fell short: the streak starts again after it.
 */
export function planStreak(
  plan: { start_date: string; weeks: number; sessions: PlannedSession[] } | null,
  today: string,
): Streak {
  if (!plan) return { weeks: 0, thisWeek: null, perWeek: [] };
  const perWeek: StreakWeek[] = [];
  let thisWeek: Streak["thisWeek"] = null;
  for (let index = 1; index <= plan.weeks; index++) {
    const start = new Date(Date.parse(`${plan.start_date}T00:00:00Z`) + (index - 1) * 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    if (start > today) break; // weeks ahead don't exist yet for the streak
    const mine = plan.sessions.filter(
      (s) => s.week === index && s.state !== "skipped" && s.state !== "paused" && s.status !== "skipped",
    );
    const of = mine.length;
    const done = mine.filter((s) => s.state === "done").length;
    const over = weekEnd(plan.start_date, index) < today;
    let result: WeekResult;
    if (of === 0) result = "frozen";
    else if (done >= neededFor(of)) result = "counts";
    else result = over ? "short" : "open";
    perWeek.push({ index, done, of, result });
    if (!over) thisWeek = of > 0 ? { done, of, needed: neededFor(of) } : null;
  }
  let weeks = 0;
  for (let i = perWeek.length - 1; i >= 0; i--) {
    const w = perWeek[i];
    if (w.result === "counts") weeks += 1;
    else if (w.result === "short") break;
    // "frozen" and "open" are passed over: they neither add nor break.
  }
  return { weeks, thisWeek, perWeek };
}

/** "3 weeks on plan", or null when there is no streak to show yet. */
export function streakText(s: Streak): string | null {
  if (s.weeks === 0) return null;
  return s.weeks === 1 ? "1 week on plan" : `${s.weeks} weeks on plan`;
}

/** "2 more this week to keep it going", "This week counts", or null. Never about what was missed. */
export function streakHint(s: Streak): string | null {
  const w = s.thisWeek;
  if (!w) return null;
  if (w.done >= w.needed) return "This week counts";
  const left = w.needed - w.done;
  return `${left} more this week ${s.weeks > 0 ? "to keep it going" : "to start a streak"}`;
}
