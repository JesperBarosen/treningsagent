// A copy from another day against the server itself: lib/demo/data holds what the API answered
// for one athlete on each day of a week, so Monday's plan moved to Tuesday must agree with
// the server's Tuesday.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Goal, Plan, TrainingLoad } from "@/lib/api";
import { loadOn, onDay } from "@/lib/saved-dates";
import { READS } from "@/lib/saved-reads";
import { todayPlan } from "@/lib/today";

type Day = { made_on: string; responses: { plans: { current: Plan }; training_load: TrainingLoad & { by_sport: Record<string, TrainingLoad> }; goals: Goal[] } };
const day = (n: number): Day => JSON.parse(readFileSync(join(__dirname, `../lib/demo/data/day-${n}.json`), "utf8"));
const DAYS = Array.from({ length: 7 }, (_, n) => day(n));
const open = (p: Plan) => p.sessions.filter((s) => s.state !== "done" && s.state !== "skipped");

describe("a copy from an earlier day", () => {
  for (let from = 0; from < 6; from++) {
    for (let to = from + 1; to < 7; to++) {
      it(`reads day ${from} on day ${to} as the server does`, () => {
        const { plans, goals } = DAYS[from].responses;
        const server = DAYS[to].responses;
        const today = DAYS[to].made_on;
        const moved = onDay(READS.plans, plans, DAYS[from].made_on, today).current;
        const now = new Map(open(server.plans.current).map((s) => [s.id, s.state]));
        const same = open(moved).filter((s) => now.has(s.id));
        expect(same.length).toBeGreaterThan(5);
        for (const s of same) expect([s.id, s.state]).toEqual([s.id, now.get(s.id)]);
        expect(moved.current_week).toBe(server.plans.current.current_week);
        expect(moved.today).toBe(today);
        expect(onDay(READS.goals, goals, DAYS[from].made_on, today).map((g) => g.overdue)).toEqual(server.goals.map((g) => g.overdue));
      });
    }
  }

  it("never leads Today with a session of another day", () => {
    for (const { made_on, responses } of DAYS.slice(0, 6)) {
      const next = DAYS[DAYS.findIndex((d) => d.made_on === made_on) + 1].made_on;
      const hero = todayPlan(onDay(READS.plans, responses.plans, made_on, next).current, next);
      if (hero.kind === "session") expect(hero.session.date).toBe(next);
    }
  });

  it("says nothing about the length of this week: that was worked out on the other day", () => {
    const plans = { current: { ...DAYS[0].responses.plans.current, load_now: { week: 2, text: "Week 2 is long." } } };
    expect(onDay(READS.plans, plans, "2026-12-21", "2026-12-22").current.load_now).toBeNull();
    expect(onDay(READS.plans, plans, "2026-12-21", "2026-12-21")).toBe(plans);
  });

  it("ends with the week that holds today, with nothing in it", () => {
    const load = DAYS[6].responses.training_load; // Sunday 27 December
    const weeks = load.weekly.length;
    const monday = loadOn(load, "2026-12-28");
    expect(monday.weekly).toHaveLength(weeks);
    expect(monday.weekly.at(-1)).toMatchObject({ week_start: "2026-12-28", load: 0, sessions: 0 });
    expect(monday.weekly.at(-2)).toEqual(load.weekly.at(-1));
    expect(monday.by_sport.running.weekly.at(-1)?.week_start).toBe("2026-12-28");
    expect(loadOn(load, "2027-01-12").weekly.slice(-3).map((w) => w.week_start)).toEqual(["2026-12-28", "2027-01-04", "2027-01-11"]);
  });
});
