import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, Plan, PlannedSession, TrainingLoad } from "@/lib/api";
import { daysUntil, doneInput, greeting, heroStats, todayPlan, weekLoad, weekStrip } from "@/lib/today";
import { ratio, THEMES, tokens } from "./token-utils";

// The Today screen (#183, docs/design/redesign-2026-11-30/Home.dc.html).

const meta = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { user_metadata: meta.value } } } }) },
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => router }));
const api = vi.hoisted(() => ({
  getPlans: vi.fn(),
  getGoals: vi.fn(),
  getTrainingLoad: vi.fn(),
  getSessions: vi.fn(),
  createSession: vi.fn(),
  deleteSession: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { TodayView } = await import("@/app/today/today-view");
const { saveChat } = await import("@/lib/chat-storage");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");

const TODAY = "2026-11-30"; // a Monday

const planned = (p: Partial<PlannedSession> & Pick<PlannedSession, "date" | "title">): PlannedSession => ({
  id: 1,
  plan_id: 9,
  slot: 0,
  sport: "running",
  template_id: null,
  target: {},
  status: "planned",
  skip_reason: null,
  session_id: null,
  week: 2,
  planned_load: null,
  state: "upcoming",
  done: null,
  ...p,
});

const EASY = planned({
  id: 11,
  date: TODAY,
  title: "Easy run",
  state: "today",
  target: { distance_km: 6, duration_min: 35, effort: 4, workout: "Conversational pace, keep it relaxed" },
});

function makePlan(sessions: PlannedSession[], over: Partial<Plan> = {}): Plan {
  return {
    id: 9,
    name: "Half marathon build",
    goal_id: null,
    start_date: "2026-11-23",
    end_date: "2026-12-20",
    weeks: 4,
    week_meta: [],
    status: "active",
    ended_on: null,
    rationale: null,
    source: "coach",
    sessions,
    weekly: [{ index: 2, kind: "build", week_start: TODAY, sessions: 4, planned_load: 1450 }],
    ...over,
  };
}

const PLAN = makePlan([
  planned({ id: 10, date: "2026-11-29", title: "Long run", state: "done" }),
  EASY,
  planned({ id: 12, date: "2026-12-01", sport: "climbing", title: "Bouldering" }),
  planned({ id: 13, date: "2026-12-03", title: "Intervals" }),
  planned({ id: 14, date: "2026-12-05", title: "Hangboard", status: "skipped", state: "skipped" }),
]);

const GOAL: Goal = {
  id: 3,
  kind: "run_pace",
  band: "7_to_15km",
  target_pace: 5.5,
  start_pace: null,
  target_date: "2026-12-20",
  status: "active",
  achieved_on: null,
  created_on: "2026-11-01",
  overdue: false,
  progress: { start_pace: null, now_pace: 5.9, target_pace: 5.5, fraction: null, reached_on: null },
};

const LOAD = {
  daily: [],
  weekly: [
    { week_start: "2026-11-23", load: 900, sessions: 3, load_by_sport: {} },
    { week_start: TODAY, load: 210, sessions: 1, load_by_sport: {} },
  ],
  acute_7d_avg: 0,
  chronic_28d_avg: 0,
  acute_chronic_ratio: null,
  ratio_status: "ok",
  history_days: 60,
} as TrainingLoad;

describe("Today's rules", () => {
  it("builds the week strip Monday to Sunday: today, planned, done and rest", () => {
    const strip = weekStrip(PLAN, [{ id: 5, sport: "climbing", date: "2026-12-02", duration_min: 60, effort: 6 }], TODAY);
    expect(strip.map((d) => d.weekday)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(strip.map((d) => d.look)).toEqual(["planned", "planned", "done", "planned", "rest", "rest", "rest"]);
    expect(strip[0].today).toBe(true);
    expect(strip[1].sport).toBe("climbing");
    expect(strip[4].look).toBe("rest"); // a skipped session doesn't count as planned
  });

  it("names what today holds: a session, rest, done, paused, not started, or no plan", () => {
    expect(todayPlan(PLAN, TODAY)).toMatchObject({ kind: "session", session: { id: 11 }, more: 0 });
    expect(todayPlan(PLAN, "2026-12-02").kind).toBe("rest");
    expect(todayPlan(makePlan([{ ...EASY, state: "done" }]), TODAY).kind).toBe("done");
    expect(todayPlan(makePlan([EASY], { status: "paused" }), TODAY).kind).toBe("paused");
    expect(todayPlan(makePlan([EASY], { start_date: "2026-12-07" }), TODAY).kind).toBe("not-started");
    expect(todayPlan(null, TODAY).kind).toBe("no-plan");
    expect(todayPlan(makePlan([EASY], { status: "finished" }), TODAY).kind).toBe("no-plan");
  });

  it("shows only the numbers the target has", () => {
    expect(heroStats(EASY).map((s) => s.label)).toEqual(["distance", "minutes", "effort"]);
    expect(heroStats(planned({ date: TODAY, title: "Bouldering", target: { duration_min: 90 } }))).toEqual([
      { value: "90", label: "minutes" },
    ]);
  });

  it("logs as done straight from the target only with a duration and an effort", () => {
    expect(doneInput(EASY, TODAY)).toMatchObject({ duration_min: 35, effort: 4, distance_km: 6, planned_id: 11, date: TODAY });
    expect(doneInput({ ...EASY, target: { distance_km: 6 } }, TODAY)).toBeNull();
  });

  it("takes this week's load from the endpoint and the plan's planned load for the same week", () => {
    expect(weekLoad(LOAD, PLAN, TODAY)).toEqual({ done: 210, planned: 1450 });
    expect(weekLoad(LOAD, null, TODAY)).toEqual({ done: 210, planned: null });
    expect(weekLoad(null, PLAN, TODAY)).toBeNull();
    expect(weekLoad({ ...LOAD, weekly: [] }, null, TODAY)).toBeNull();
  });

  it("counts days and greets by the hour", () => {
    expect(daysUntil("2026-12-20", TODAY)).toBe(20);
    expect(greeting(8, "Ada")).toBe("Morning, Ada");
    expect(greeting(20, null)).toBe("Good evening");
  });
});

describe("the week strip's colours", () => {
  /** `share` % of `a` mixed with `b` in sRGB, as CSS color-mix does. */
  const mix = (a: string, b: string, share: number) =>
    `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)))
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")}`;

  it("keep the day number (ink) at 4.5:1 or more on planned and done chips, every sport and theme", () => {
    for (const selector of Object.values(THEMES)) {
      const t = { ...tokens(":root"), ...tokens(selector) };
      for (const sport of ["chart-run", "chart-climb", "chart-strength", "chart-other"]) {
        for (const share of [0.18, 0.4]) {
          expect(ratio(t.ink, mix(t[sport], t.surface, share)), `${sport} ${share} in ${selector}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("put no colour values in the Today view: tokens only", () => {
    const source = readFileSync(join(__dirname, "..", "app", "today", "today-view.tsx"), "utf8");
    expect(source).not.toMatch(/["'`(\s]#[0-9a-f]{6}\b/i); // a six-digit hex; "#183" in a comment is an issue
    expect(source).not.toMatch(/rgba?\(/);
  });
});

describe("the Today screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 30, 8, 30));
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    meta.value = { first_name: "Ada" };
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
    api.getGoals.mockResolvedValue([GOAL]);
    api.getTrainingLoad.mockResolvedValue(LOAD);
    api.getSessions.mockResolvedValue([]);
  });
  afterEach(() => vi.useRealTimers());

  it("shows the date, a greeting, today's session with its numbers, this week, the goal and the load", async () => {
    render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "Morning, Ada" })).toBeInTheDocument();
    expect(screen.getByText("Monday 30 November")).toBeInTheDocument();
    const hero = screen.getByRole("region", { name: "Easy run" });
    expect(within(hero).getByText("Conversational pace, keep it relaxed")).toBeInTheDocument();
    expect(within(hero).getByText("6 km")).toBeInTheDocument();
    expect(within(hero).getByText("35")).toBeInTheDocument();
    const week = screen.getByRole("region", { name: "This week" });
    expect(within(week).getByRole("listitem", { current: "date" })).toHaveAccessibleName("Mon 30, today: running, planned");
    const goal = screen.getByRole("button", { name: /7–15 km at 5:30 \/km/ });
    expect(goal).toHaveTextContent("20 days");
    expect(screen.getByRole("button", { name: /Week load/ })).toHaveTextContent("210 / 1,450");
    expect(screen.getByRole("link", { name: "Log a session" })).toHaveAttribute("href", "/log");
  });

  it("Start session opens the Log form for that planned session", async () => {
    render(<TodayView />);
    await userEvent.click(await screen.findByRole("button", { name: "Start session" }));
    expect(parseHandedPlanned(peekPlannedForForm())?.id).toBe(11);
    expect(router.push).toHaveBeenCalledWith("/log");
  });

  it("the done button logs it from the plan's target, linked to the planned session, with Undo", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    api.createSession.mockResolvedValue({ id: 77 });
    render(<TodayView />);
    const done = await screen.findByRole("button", { name: "Log Easy run as done" });
    expect(done).toHaveClass("size-14"); // 56 px
    api.getPlans.mockResolvedValue({ current: makePlan([{ ...EASY, state: "done" }]), plans: [] });
    await user.click(done);
    expect(api.createSession).toHaveBeenCalledWith(expect.objectContaining({ planned_id: 11, duration_min: 35, effort: 4 }));
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Logged Easy run as done.");

    api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(api.deleteSession).toHaveBeenCalledWith(77);
    expect(await screen.findByRole("button", { name: "Start session" })).toBeInTheDocument();
  });

  it("says a rest day kindly, and offers the coach when there is no plan", async () => {
    api.getPlans.mockResolvedValue({ current: makePlan([]), plans: [] });
    const { unmount } = render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "Rest day" })).toBeInTheDocument();
    expect(screen.getByText(/Recovery counts too/)).toBeInTheDocument();
    unmount();

    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    api.getGoals.mockResolvedValue([]);
    api.getTrainingLoad.mockRejectedValue(new Error("offline"));
    render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "No plan for today" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the coach" })).toHaveAttribute("href", "/coach");
    expect(screen.getByRole("link", { name: /No goal yet/ })).toHaveAttribute("href", "/dashboard");
    expect(screen.getByText("Nothing yet")).toBeInTheDocument(); // the load card, calmly
  });

  it("shows the coach's suggestion when a change waits in the Coach chat", async () => {
    saveChat("user-1", {
      items: [],
      history: [],
      conversationId: null,
      waiting: [
        {
          id: "w",
          role: "agent",
          changes: [{ status: "open", proposal: { reason: "", changes: [{ description: "Move Thursday's Intervals to Friday" }] } }],
        },
      ],
    });
    render(<TodayView />);
    const card = await screen.findByRole("link", { name: /The coach suggests: Move Thursday's Intervals to Friday/ });
    expect(card).toHaveAttribute("href", "/coach");
    expect(within(card).getByTestId("coach-orb-mark")).toBeInTheDocument();
  });

  it("pops the cards in 90 ms apart, not at all with reduced motion, and again on the Today tab", async () => {
    render(<TodayView />);
    const head = (await screen.findByRole("heading", { name: "Morning, Ada" })).closest(".animate-pop") as HTMLElement;
    const all = [...document.querySelectorAll<HTMLElement>(".animate-pop")];
    expect(all.map((c) => c.style.animationDelay).slice(0, 3)).toEqual(["0ms", "90ms", "180ms"]);
    for (const c of all) expect(c).toHaveClass("motion-reduce:animate-none");
    act(() => void window.dispatchEvent(new Event("treningsagent:today-replay")));
    const again = screen.getByRole("heading", { name: "Morning, Ada" }).closest(".animate-pop");
    expect(again).not.toBe(head); // remounted, so the animation runs again
  });

  it("opens a sheet from the hero: page behind dimmed and inert, focus inside, Escape closes and returns focus", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    render(<TodayView />);
    const opener = await screen.findByRole("button", { name: /Today · planned/ });
    await user.click(opener);
    const sheet = screen.getByRole("dialog", { name: "Easy run" });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(within(sheet).getByText("Mon 30 Nov · planned")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Close" })).toHaveFocus();
    expect(within(sheet).getByRole("button", { name: "Start session" })).toBeInTheDocument();
    const behind = opener.closest("[inert]");
    expect(behind).toHaveClass("opacity-40", "blur-[3px]", "scale-[0.96]");

    // Tab stays inside: from the last item back to the first.
    within(sheet).getByRole("button", { name: "Start session" }).focus();
    await user.tab();
    expect(within(sheet).getByRole("button", { name: "Close" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("closes the goal and load sheets with the X and the background, and shows only real numbers", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    render(<TodayView />);
    await user.click(await screen.findByRole("button", { name: /7–15 km/ }));
    const goal = screen.getByRole("dialog", { name: "7–15 km at 5:30 /km" });
    // Each stat is a dt then a dd (shown number first).
    expect(goal).toHaveTextContent("Days to go20");
    expect(goal).toHaveTextContent("Pace lately /km5:54");
    await user.click(within(goal).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: /Week load/ }));
    const load = screen.getByRole("dialog", { name: "Week load" });
    expect(load).toHaveTextContent("Done210");
    expect(load).toHaveTextContent("Planned1,450");
    await user.click(screen.getByTestId("sheet-backdrop"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
