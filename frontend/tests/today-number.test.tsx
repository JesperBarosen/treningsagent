// E1 (docs/sessions/okt-8.md): the number that leads Today is what the day is
// about: kilometres, minutes, days to the goal, or words when there is none.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, Plan, PlannedSession } from "@/lib/api";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: { user: { user_metadata: name.value } } } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => null,
}));
const name = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => router }));
const api = vi.hoisted(() => ({ getPlans: vi.fn(), getGoals: vi.fn(), getTrainingLoad: vi.fn(), getSessions: vi.fn(), getProfile: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { TodayView } = await import("@/app/today/today-view");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");

const TODAY = "2026-12-24"; // a Thursday

const planned = (p: Partial<PlannedSession>): PlannedSession => ({
  id: 1, plan_id: 9, date: TODAY, slot: 0, sport: "running", template_id: null, title: "Easy run", target: {},
  status: "planned", skip_reason: null, session_id: null, week: 6, planned_load: null, state: "today", done: null, ...p,
});
const makePlan = (sessions: PlannedSession[], over: Partial<Plan> = {}): Plan => ({
  id: 9, name: "Half marathon and a red", goal_id: null, start_date: "2026-11-16", end_date: "2027-02-07", weeks: 12, week_meta: [],
  status: "active", ended_on: null, rationale: null, source: "coach", sessions, weekly: [], today: TODAY, current_week: 6, ...over,
});
const GOAL: Goal = {
  id: 3, kind: "run_pace", band: "over_15km", target_pace: 5.5, start_pace: null, target_date: "2027-02-07", status: "active",
  achieved_on: null, created_on: "2026-11-01", overdue: false,
  progress: { start_pace: null, now_pace: 6, target_pace: 5.5, fraction: null, reached_on: null },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  name.value = {};
  api.getGoals.mockResolvedValue([GOAL]);
  api.getTrainingLoad.mockRejectedValue(new Error("not under test"));
  api.getSessions.mockResolvedValue([]);
  api.getProfile.mockRejectedValue(new Error("not under test"));
});
afterEach(() => vi.useRealTimers());

const show = async (plan: Plan | null) => {
  api.getPlans.mockResolvedValue({ current: plan, plans: [] });
  const view = render(<TodayView />);
  const title = await screen.findByRole("heading", { level: 1 });
  return { ...view, title, number: view.container.querySelector('[data-big-number="hero"]') };
};

describe("Today's number", () => {
  it("is the kilometres of a run with a distance, with its minutes, pace and effort beside it", async () => {
    const { title, number } = await show(makePlan([planned({ target: { distance_km: 10, duration_min: 57, effort: 4 } })]));
    expect(title).toHaveTextContent("Easy run");
    expect(number).toHaveTextContent("10 km, Thursday 24 December");
    const facts = screen.getByRole("region", { name: "Today" });
    expect(facts).toHaveTextContent("57 minutes");
    expect(facts).toHaveTextContent("5:42 per km");
    expect(facts).toHaveTextContent("4 effort");
  });

  it.each([
    ["a run without a distance", planned({ target: { duration_min: 45, effort: 6 } }), "45 minutes, Thursday 24 December"],
    ["a climb", planned({ sport: "climbing", title: "Bouldering", target: { duration_min: 90, effort: 7 } }), "90 minutes, Thursday 24 December"],
    ["strength", planned({ sport: "strength", title: "Strength", target: { duration_min: 40 } }), "40 minutes, Thursday 24 December"],
  ])("is the minutes of %s", async (_, session, text) => {
    const { number } = await show(makePlan([session]));
    expect(number).toHaveTextContent(text);
  });

  it("is what was logged once the session is done", async () => {
    const { title, number } = await show(
      makePlan([
        planned({
          state: "done", target: { distance_km: 10, duration_min: 57, effort: 4 },
          done: { id: 5, date: TODAY, duration_min: 61, effort: 5, distance_km: 10.6 },
        }),
      ]),
    );
    expect(title).toHaveTextContent("Easy run, done");
    expect(number).toHaveTextContent("10.6 km, Thursday 24 December");
    expect(screen.getByRole("region", { name: "Today" })).toHaveTextContent("61 minutes");
  });

  it("is the days to the goal on a rest day", async () => {
    const { title, number } = await show(makePlan([]));
    expect(title).toHaveTextContent("Thursday 24 December, rest");
    expect(number).toHaveTextContent("45 days to your goal");
    expect(screen.getByRole("link", { name: "Log something anyway" })).toHaveAttribute("href", "/log");
  });

  it.each([["no goal", []], ["a goal without a date", [{ ...GOAL, target_date: null }]], ["a goal whose date has passed", [{ ...GOAL, target_date: "2026-12-01" }]]])(
    "is said in words on a rest day with %s",
    async (_, goals) => {
      api.getGoals.mockResolvedValue(goals);
      const { number } = await show(makePlan([]));
      expect(number).toBeNull();
      expect(screen.getByRole("heading", { name: "Rest day" })).toBeInTheDocument();
    },
  );

  it("is said in words when the session has no numbers", async () => {
    const { title, number } = await show(makePlan([planned({ sport: "climbing", title: "Bouldering" })]));
    expect(number).toBeNull();
    expect(title).toHaveTextContent("Bouldering");
    expect(screen.getByRole("button", { name: "Start session" })).toBeInTheDocument();
  });

  it("says that a break is on, with a way to it", async () => {
    await show(makePlan([planned({ state: "paused", target: { distance_km: 10 } })]));
    expect(screen.getByRole("heading", { name: "You are on a break" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start session" })).toBeNull();
    expect(screen.getByRole("link", { name: "See or end the break" })).toHaveAttribute("href", "/you/break");
  });
});

describe("Coming up and the week", () => {
  const next = (id: number, date: string, over: Partial<PlannedSession> = {}) => planned({ id, date, state: "upcoming", ...over });

  it("shows the next four sessions, today's second one first, and opens one", async () => {
    await show(
      makePlan([
        planned({ target: { distance_km: 10 } }),
        planned({ id: 2, slot: 1, sport: "strength", title: "Core", target: { duration_min: 20 } }),
        next(3, "2026-12-25", { sport: "strength", title: "Strength", target: { duration_min: 40 } }),
        next(4, "2026-12-26", { status: "skipped", state: "skipped", title: "Skipped one" }),
        next(5, "2026-12-27", { title: "Long run", target: { distance_km: 19 } }),
        next(6, "2026-12-28", { sport: "other", title: "Mobility", target: { duration_min: 15 } }),
        next(7, "2026-12-29", { title: "Tempo run", target: { distance_km: 10 } }),
      ]),
    );
    const items = within(screen.getByRole("region", { name: "Coming up" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringMatching(/Today.*20 min.*Core/), expect.stringMatching(/Fri 25.*40 min.*Strength/),
      expect.stringMatching(/Sun 27.*19 km.*Long run/), expect.stringMatching(/Mon 28.*15 min.*Mobility/),
    ]);
    await userEvent.click(within(items[2]).getByRole("button"));
    const sheet = screen.getByRole("dialog", { name: "Long run" });
    await userEvent.click(within(sheet).getByRole("button", { name: "Log this" }));
    expect(parseHandedPlanned(peekPlannedForForm())?.id).toBe(5);
    expect(router.push).toHaveBeenCalledWith("/log");
  });

  it("compares this week's running with the same days of last week", async () => {
    const run = (id: number, date: string, distance_km: number) => ({ id, sport: "running", date, duration_min: 50, effort: 4, distance_km });
    api.getSessions.mockResolvedValue([run(1, "2026-12-22", 9), run(2, "2026-12-20", 18), run(3, "2026-12-17", 10), run(4, "2026-12-15", 8), run(5, "2026-11-10", 6)]);
    await show(
      makePlan([
        planned({ id: 8, date: "2026-12-22", state: "done", target: { distance_km: 9 } }),
        planned({ target: { distance_km: 10 } }), next(5, "2026-12-27", { target: { distance_km: 19 } }),
      ]),
    );
    const week = screen.getByRole("region", { name: "Running this week" });
    expect(week).toHaveTextContent("9 of 38 km");
    // Nothing is logged today yet, so last week counts to Wednesday too: 8 km, not 18.
    expect(week).toHaveTextContent("8 km by now last week");
    expect(within(week).getAllByRole("row")).toHaveLength(7); // seven weeks at most, from the first one with a run
    expect(within(week).queryByRole("slider")).toBeNull();
  });
});

describe("the avatar", () => {
  it("has the first letter of the name, or a person without one, and links to You", async () => {
    name.value = { first_name: "ada" };
    const { unmount } = await show(makePlan([]));
    const you = screen.getByRole("link", { name: "You" });
    expect(you).toHaveAttribute("href", "/you");
    expect(await within(you).findByText("A")).toBeInTheDocument();
    unmount();
    name.value = {};
    await show(makePlan([]));
    expect(screen.getByRole("link", { name: "You" }).querySelector("svg")).not.toBeNull();
  });
});
