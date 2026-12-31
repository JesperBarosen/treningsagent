import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, Plan, PlannedSession, TrainingLoad } from "@/lib/api";
import {
  coachQuestion,
  dayMonth,
  daysUntil,
  doneInput,
  sessionPhrase,
  todayPlan,
  weekday,
  weekLoad,
  weekStrip,
} from "@/lib/today";
import { sessionFacts } from "@/lib/plan-numbers";

// The Today screen (docs/sessions/okt-8.md, feat/design-every-day). What its number
// is on each kind of day: today-number.test.tsx.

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
  getResearchRules: vi.fn(async () => ({ rules: { L8: { text: "most running is easy", sources: ["munoz-2014:c1"] } } })),
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { TodayView } = await import("@/app/today/today-view");
const { saveChat } = await import("@/lib/chat-storage");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");
const { beginLive, loadLive, pause, saveLive } = await import("@/lib/live-session");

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
    expect(strip[0].marks).toEqual([{ sport: "running", done: false }]);
    expect(strip[2].marks).toEqual([{ sport: "climbing", done: true }]);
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
    expect(sessionFacts(EASY).map((s) => s.label)).toEqual(["minutes", "per km", "effort"]);
    expect(sessionFacts(planned({ date: TODAY, title: "Easy run", target: { distance_km: 6 } }))).toEqual([]);
    expect(sessionFacts(planned({ date: TODAY, sport: "climbing", title: "Bouldering", target: { duration_min: 90, effort: 7 } }))).toEqual([
      { value: "7", label: "effort" },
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

  it("counts days and words the date without a greeting", () => {
    expect(daysUntil("2026-12-20", TODAY)).toBe(20);
    expect(weekday(TODAY)).toBe("Monday");
    expect(dayMonth(TODAY)).toBe("30 November");
  });

  it("words Coach's question from today's plan", () => {
    expect(sessionPhrase({ title: "Easy run", target: { distance_km: 8 } })).toBe("8 km easy run");
    expect(sessionPhrase({ title: "Tempo", target: { duration_min: 45 } })).toBe("45 min tempo");
    expect(coachQuestion(todayPlan(PLAN, TODAY), false)).toBe("How do you feel before the 6 km easy run?");
    expect(coachQuestion(todayPlan(PLAN, TODAY), true)).toBe("How did the 6 km easy run feel?");
    expect(coachQuestion(todayPlan(null, TODAY), false)).toBe("What should we work on today?");
  });
});

describe("the colours", () => {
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

  it("shows the weeks-on-plan streak beside This week once a week counts", async () => {
    api.getPlans.mockResolvedValue({
      current: makePlan([
        planned({ id: 20, date: "2026-11-24", week: 1, title: "Easy run", state: "done" }),
        planned({ id: 21, date: "2026-11-29", week: 1, title: "Long run", state: "done" }),
        EASY,
      ]),
      plans: [],
    });
    render(<TodayView />);
    expect(await screen.findByTestId("today-streak")).toHaveTextContent("1 week on plan");
  });

  it("shows no streak while no week has counted", async () => {
    render(<TodayView />);
    await screen.findByRole("heading", { level: 1, name: "Easy run" });
    expect(screen.queryByTestId("today-streak")).toBeNull();
  });

  it("leads with what the day is, no greeting and no card", async () => {
    render(<TodayView />);
    expect(await screen.findByRole("heading", { level: 1, name: "Easy run" })).toBeInTheDocument();
    expect(screen.getByText("km, Monday 30 November")).toBeInTheDocument();
    expect(screen.queryByText(/Morning|Afternoon|Evening|Ada/)).toBeNull();
    expect([...document.querySelectorAll(".rounded-lg")].filter((e) => !e.closest("[role=dialog]"))).toHaveLength(0);
  });

  it("shows today's session, this week, and the goal and the load under them", async () => {
    render(<TodayView />);
    const facts = await screen.findByRole("region", { name: "Today" });
    expect(facts).toHaveTextContent("Conversational pace, keep it relaxed");
    expect(facts).toHaveTextContent("35 minutes");
    const week = screen.getByRole("region", { name: "This week" });
    expect(within(week).getByRole("listitem", { current: "date" })).toHaveAccessibleName("Mon 30, today: running, planned");
    expect(within(week).getByRole("listitem", { current: "date" }).querySelector('[data-mark="circle"]')).not.toHaveAttribute("data-done");
    expect(screen.getByRole("button", { name: /7–15 km at 5:30 \/km/ })).toHaveTextContent("20 days left, Sunday 20 December");
    expect(screen.getByRole("button", { name: /Week load/ })).toHaveTextContent("210 of 1,450 planned");
    expect(screen.getByRole("link", { name: "Log a session" })).toHaveAttribute("href", "/log");
  });

  it("has last week's review as a row, with Look back and Skip", async () => {
    render(<TodayView />);
    const row = await screen.findByRole("region", { name: /Your week, 23/ });
    expect(row).toHaveTextContent("3 sessions · load 900");
    expect(row.className).not.toMatch(/rounded|bg-/);
    expect(within(row).getByRole("link", { name: "Look back" })).toHaveAttribute("href", "/review");
  });

  it("Start session opens the screen during the session for that planned session", async () => {
    render(<TodayView />);
    await userEvent.click(await screen.findByRole("button", { name: "Start session" }));
    expect(loadLive()?.planned.id).toBe(11);
    expect(router.push).toHaveBeenCalledWith("/session");
    // The Log form isn't handed anything until the session is over.
    expect(parseHandedPlanned(peekPlannedForForm())).toBeNull();
  });

  it("says Carry on while the session is on pause, and opens it with its time", async () => {
    beginLive(EASY);
    const paused = pause(loadLive()!, Date.now());
    saveLive(paused);
    render(<TodayView />);
    const carryOn = await screen.findByRole("button", { name: "Carry on" });
    expect(screen.queryByRole("button", { name: "Start session" })).toBeNull();
    expect(screen.getByText("Easy run is on pause.")).toBeInTheDocument();
    // Marked as done, it would wait to be saved a second time.
    expect(screen.queryByRole("button", { name: "Mark Easy run as done" })).toBeNull();
    await userEvent.click(carryOn);
    expect(loadLive()).toMatchObject({ planned: { id: 11 }, startedAt: paused.startedAt, pausedAt: null });
    expect(router.push).toHaveBeenCalledWith("/session");
    saveLive(null);
  });

  it("never throws away another session that is on pause", async () => {
    beginLive({ ...EASY, id: 99, title: "Long run" });
    saveLive(pause(loadLive()!, Date.now()));
    render(<TodayView />);
    expect(await screen.findByText("Long run is on pause. End it before you start this one.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark Easy run as done" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Carry on" }));
    expect(loadLive()?.planned.id).toBe(99);
  });

  it("has Carry on for a session on pause on a day with nothing planned too", async () => {
    beginLive({ ...EASY, id: 99, title: "Long run" });
    saveLive(pause(loadLive()!, Date.now()));
    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    render(<TodayView />);
    await userEvent.click(await screen.findByRole("button", { name: "Carry on" }));
    expect(loadLive()?.planned.id).toBe(99);
  });

  it("Mark as done logs it from the plan's target, linked to the planned session, with Undo", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    api.createSession.mockResolvedValue({ id: 77 });
    render(<TodayView />);
    const done = await screen.findByRole("button", { name: "Mark Easy run as done" });
    expect(done).toHaveClass("min-h-11");
    api.getPlans.mockResolvedValue({ current: makePlan([{ ...EASY, state: "done" }]), plans: [] });
    await user.click(done);
    expect(api.createSession).toHaveBeenCalledWith(expect.objectContaining({ planned_id: 11, duration_min: 35, effort: 4 }));
    expect(await screen.findByRole("heading", { level: 1, name: "Easy run, done" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Logged Easy run as done.");

    api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(api.deleteSession).toHaveBeenCalledWith(77);
    expect(await screen.findByRole("button", { name: "Start session" })).toBeInTheDocument();
  });

  it("says that the user is on a break, also on a day with nothing planned or without a plan", async () => {
    const pause = { id: 1, start_date: "2026-11-28", planned_end: null, ended_on: null, reason: "travel", body_part: null, pain: null, note: null, resume_choice: null };
    api.getTrainingLoad.mockResolvedValue({ ...LOAD, pause });
    api.getPlans.mockResolvedValue({ current: makePlan([]), plans: [] });
    const { unmount } = render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "You are on a break" })).toBeInTheDocument();
    expect(screen.getByText(/Your plan waits/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See or end the break" })).toHaveAttribute("href", "/you/break");
    expect(screen.queryByText(/Nothing is planned today|, rest/)).toBeNull();
    unmount();

    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "You are on a break" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Your plan waits/);
  });

  it("knows the break from the plan when the week's load did not load", async () => {
    api.getTrainingLoad.mockRejectedValue(new Error("offline"));
    api.getPlans.mockResolvedValue({ current: makePlan([planned({ id: 12, date: "2026-12-01", title: "Tempo", state: "paused" })]), plans: [] });
    render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "You are on a break" })).toBeInTheDocument();
  });

  it("never says that nothing was planned when neither a plan nor the log is known", async () => {
    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    api.getSessions.mockRejectedValue(new Error("offline"));
    const { unmount } = render(<TodayView />);
    expect(await screen.findByText("Couldn't load your sessions.")).toBeInTheDocument();
    const week = () => within(screen.getByRole("region", { name: "This week" })).getAllByRole("listitem").map((d) => d.getAttribute("aria-label"));
    expect(week()).toHaveLength(7);
    for (const day of week()) expect(day).toMatch(/: not loaded$/);
    unmount();

    // With a plan the empty days are known.
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
    render(<TodayView />);
    await screen.findByRole("button", { name: "Start session" });
    expect(week()[2]).toBe("Wed 2: nothing planned");
  });

  it("says a rest day kindly, and offers the coach when there is no plan", async () => {
    api.getPlans.mockResolvedValue({ current: makePlan([]), plans: [] });
    const { unmount } = render(<TodayView />);
    expect(await screen.findByRole("heading", { level: 1, name: "Monday 30 November, rest" })).toBeInTheDocument();
    expect(screen.getByText(/Recovery counts too/)).toBeInTheDocument();
    unmount();

    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    api.getGoals.mockResolvedValue([]);
    api.getTrainingLoad.mockRejectedValue(new Error("offline"));
    render(<TodayView />);
    expect(await screen.findByRole("heading", { name: "No plan for today" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ask the coach" })).toHaveAttribute("href", "/coach");
    expect(screen.getByRole("link", { name: /None yet/ })).toHaveAttribute("href", "/dashboard");
    expect(screen.getByText("Couldn't load your week load.")).toBeInTheDocument(); // it failed: not "Nothing yet"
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
    expect(within(card).getByTestId("logo")).toBeInTheDocument();
  });

  it("fades in once (150 ms) on first load, with no staggered pop-in and no replay", async () => {
    render(<TodayView />);
    const head = await screen.findByRole("heading", { level: 1, name: "Easy run" });
    const fading = document.querySelectorAll(".animate-fade");
    expect(fading).toHaveLength(1);
    expect(fading[0]).toHaveClass("motion-reduce:animate-none");
    expect(document.querySelector(".animate-pop, [style*='animation-delay']")).toBeNull();
    act(() => void window.dispatchEvent(new Event("treningsagent:today-replay")));
    expect(screen.getByRole("heading", { level: 1, name: "Easy run" })).toBe(head); // nothing remounts
  });

  it("ticks a done session with the one short check animation", async () => {
    api.getPlans.mockResolvedValue({ current: makePlan([{ ...EASY, state: "done" }]), plans: [] });
    render(<TodayView />);
    const done = await screen.findByRole("heading", { level: 1, name: "Easy run, done" });
    expect(done.querySelector(".animate-check")).toHaveClass("motion-reduce:animate-none");
  });

  it("opens a session from Coming up: page behind dimmed and inert, focus inside, Escape closes and returns focus", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    render(<TodayView />);
    const opener = await screen.findByRole("button", { name: /Bouldering/ });
    await user.click(opener);
    const sheet = screen.getByRole("dialog", { name: "Bouldering" });
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(within(sheet).getByText("Tue 1 Dec · planned")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Close" })).toHaveFocus();
    expect(within(sheet).queryByRole("button", { name: "Start session" })).toBeNull(); // only today's can start
    const behind = opener.closest("[inert]");
    expect(behind).toHaveClass("opacity-40", "scale-[0.96]");
    expect(behind?.className).not.toMatch(/blur/);

    // Tab stays inside: from the last item back to the first.
    within(sheet).getByRole("link", { name: "Ask the coach" }).focus();
    await user.tab();
    expect(within(sheet).getByRole("button", { name: "Close" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("opens Why this session? for today's, and from a coming session's sheet (#171)", async () => {
    const user = userEvent.setup({ advanceTimers: () => {} });
    render(<TodayView />);
    await user.click(await screen.findByRole("button", { name: "Why this session?" }));
    expect(within(screen.getByRole("dialog", { name: "Why this session?" })).getByText("Easy run")).toBeInTheDocument();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: /Bouldering/ }));
    await user.click(within(screen.getByRole("dialog", { name: "Bouldering" })).getByRole("button", { name: "Why this session?" }));
    const why = screen.getByRole("dialog", { name: "Why this session?" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(why).getByText("Bouldering")).toBeInTheDocument();
    await user.click(within(why).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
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
    await user.click(load.previousElementSibling!); // the dimmed page behind this sheet
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
