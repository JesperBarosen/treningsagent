import { describe, expect, it } from "vitest";
import type { PlannedSession, PlannedState } from "@/lib/api";
import { neededFor, planStreak, streakHint, streakText } from "@/lib/streak";

// A plan from Monday 2 Nov 2026. "Today" is Tuesday 1 Dec, so weeks 1-4 are
// over and week 5 is this week.
const START = "2026-11-02";

let nextId = 1;
function s(week: number, state: PlannedState, extra: Partial<PlannedSession> = {}): PlannedSession {
  const day = new Date(Date.parse(`${START}T00:00:00Z`) + (week - 1) * 7 * 86_400_000).toISOString().slice(0, 10);
  return {
    id: nextId++,
    plan_id: 1,
    date: day,
    slot: 0,
    sport: "running",
    template_id: null,
    title: "Easy run",
    target: {},
    status: "planned",
    skip_reason: null,
    session_id: null,
    week,
    planned_load: null,
    state,
    ...extra,
  };
}

/** `n` sessions in `week`, `done` of them done and the rest `rest`. */
function week(w: number, n: number, done: number, rest: PlannedState = "not_done"): PlannedSession[] {
  return Array.from({ length: n }, (_, i) => s(w, i < done ? "done" : rest));
}

const TODAY = "2026-12-01";
const plan = (sessions: PlannedSession[], weeks = 5) => ({ start_date: START, weeks, sessions });

describe("the plan streak (weeks with 80 % done)", () => {
  it("needs 80 % rounded up: 4 of 5, 3 of 4, 3 of 3, 2 of 2, 1 of 1", () => {
    expect([5, 4, 3, 2, 1].map(neededFor)).toEqual([4, 4, 3, 2, 1]);
    expect(neededFor(10)).toBe(8);
  });

  it("counts the finished weeks in a row, newest first", () => {
    const st = planStreak(plan([...week(1, 4, 4), ...week(2, 4, 3), ...week(3, 4, 4), ...week(4, 5, 4), ...week(5, 4, 0, "upcoming")]), TODAY);
    // Week 2 had 3 of 4 (75 %): short. Weeks 3 and 4 count.
    expect(st.perWeek.map((w) => w.result)).toEqual(["counts", "short", "counts", "counts", "open"]);
    expect(st.weeks).toBe(2);
    expect(streakText(st)).toBe("2 weeks on plan");
  });

  it("never lets this week break it, and adds it once it counts", () => {
    const open = planStreak(plan([...week(4, 3, 3), ...week(5, 3, 1, "upcoming")]), TODAY);
    expect(open.weeks).toBe(1);
    expect(streakHint(open)).toBe("2 more this week to keep it going");
    const counted = planStreak(plan([...week(4, 3, 3), ...week(5, 3, 3)]), TODAY);
    expect(counted.weeks).toBe(2);
    expect(streakHint(counted)).toBe("This week counts");
  });

  it("freezes a week with nothing to do (all skipped or paused): it neither counts nor breaks", () => {
    const st = planStreak(
      plan([...week(2, 3, 3), ...week(3, 3, 0, "paused"), ...week(4, 2, 0, "skipped"), ...week(5, 2, 0, "upcoming")]),
      TODAY,
    );
    expect(st.perWeek.map((w) => w.result)).toEqual(["frozen", "counts", "frozen", "frozen", "open"]);
    expect(st.weeks).toBe(1);
  });

  it("leaves skipped sessions out of the count, so skipping one isn't a miss", () => {
    const sessions = [...week(4, 4, 3), s(4, "skipped", { status: "skipped" })];
    expect(planStreak(plan(sessions), TODAY).perWeek[3]).toMatchObject({ done: 3, of: 4, result: "short" });
    const lighter = [...week(4, 3, 3), s(4, "skipped", { status: "skipped" })];
    expect(planStreak(plan(lighter), TODAY).perWeek[3]).toMatchObject({ done: 3, of: 3, result: "counts" });
  });

  it("shows nothing without a plan or before the first week counts, and says how to start one", () => {
    expect(planStreak(null, TODAY)).toEqual({ weeks: 0, thisWeek: null, perWeek: [] });
    const fresh = planStreak({ start_date: "2026-11-30", weeks: 4, sessions: week(1, 4, 1, "upcoming").map((x) => ({ ...x, date: "2026-12-02" })) }, TODAY);
    expect(streakText(fresh)).toBeNull();
    expect(streakHint(fresh)).toBe("3 more this week to start a streak");
  });

  it("ignores weeks that haven't started yet", () => {
    const st = planStreak({ start_date: START, weeks: 8, sessions: [...week(4, 2, 2), ...week(7, 3, 0, "upcoming")] }, TODAY);
    expect(st.perWeek).toHaveLength(5);
  });
});
