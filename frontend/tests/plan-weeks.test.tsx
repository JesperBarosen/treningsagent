// E2 (docs/sessions/okt-8.md): the bars choose the week whose days show, and
// every action still calls what it called before.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlannedSession, PlanProposal } from "@/lib/api";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/plan", useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({
  getPlans: vi.fn(), getGoals: vi.fn(async () => []), createPlan: vi.fn(),
  getResearchRules: vi.fn(async () => ({ rules: {} })),
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { PlanView } = await import("@/app/plan/plan-view");
const { ProposalPreview } = await import("@/app/plan/proposal/proposal-preview");
const { handProposalToPreview, peekPreview, takeSettledProposal } = await import("@/lib/plan-preview");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");
const { beginLive, loadLive, pause, saveLive } = await import("@/lib/live-session");

const TODAY = "2026-12-03"; // a Thursday, in week 2
const planned = (over: Partial<PlannedSession>): PlannedSession => ({
  id: 1, plan_id: 9, date: TODAY, slot: 0, sport: "running", template_id: null, title: "Easy run", target: {}, status: "planned",
  skip_reason: null, session_id: null, week: 2, planned_load: null, state: "upcoming", done: null, ...over,
});
const SESSIONS = [
  planned({ id: 1, date: "2026-11-25", week: 1, title: "Long run", target: { distance_km: 16 }, state: "done",
    done: { id: 50, date: "2026-11-25", duration_min: 98, effort: 6, distance_km: 16.2 } }),
  planned({ id: 2, date: "2026-12-01", title: "Tempo run", target: { distance_km: 8, duration_min: 45, effort: 7 }, state: "not_done" }),
  planned({ id: 3, target: { distance_km: 10, duration_min: 57, effort: 4 }, state: "today" }),
  planned({ id: 4, date: "2026-12-06", sport: "climbing", title: "Bouldering", target: { duration_min: 90, effort: 7 } }),
  planned({ id: 5, date: "2026-12-08", week: 3, sport: "strength", title: "Legs and core", target: { duration_min: 40 } }),
];
const PLAN: Plan = {
  id: 9, name: "Half marathon", goal_id: null, start_date: "2026-11-23", end_date: "2026-12-13", weeks: 3,
  week_meta: [{ index: 1, kind: "build", note: null }, { index: 2, kind: "build", note: null }, { index: 3, kind: "deload", note: null }],
  status: "active", ended_on: null, rationale: null, source: "coach", sessions: SESSIONS, weekly: [], today: TODAY, current_week: 2,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
});

const days = () => within(screen.getByRole("list", { name: /^Week \d/ })).getAllByRole("listitem");
const choose = (week: number) => fireEvent.change(screen.getByRole("slider"), { target: { value: String(week - 1) } });
const number = () => document.querySelector('[data-big-number="page"]')!;

describe("the Plan's weeks", () => {
  it("opens on this week: its number, how it compares, and a line for every day", async () => {
    render(<PlanView />);
    expect(await screen.findByRole("heading", { level: 1, name: "Week 2 of 3" })).toBeInTheDocument();
    expect(number()).toHaveTextContent("18 km, 30 November – 6 December");
    expect(screen.getByText(/2 km more than last week/)).toBeInTheDocument();
    expect(days()).toHaveLength(7);
    expect(days()[0]).toHaveTextContent("Rest");
    expect(days()[1]).toHaveTextContent(/Tempo run.*not done/i);
    expect(days()[3]).toHaveAttribute("aria-current", "date");
    expect(screen.queryByRole("radio")).toBeNull(); // no Days / Weeks tabs
  });

  it("a bar shows that week's days; a week without running is in minutes", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    choose(1);
    expect(screen.getByRole("heading", { level: 1, name: "Week 1 of 3" })).toBeInTheDocument();
    expect(days()[2]).toHaveTextContent(/Long run, done.*16\.2 km/);
    choose(3);
    expect(number()).toHaveTextContent("40 minutes, 7–13 December");
    expect(screen.getByText(/Lighter week/)).toBeInTheDocument();
    expect(days()[1]).toHaveTextContent("Legs and core");
    await userEvent.click(screen.getByRole("button", { name: "Show this week" }));
    expect(screen.getByRole("heading", { level: 1, name: "Week 2 of 3" })).toBeInTheDocument();
  });

  it("Show this week keeps the keyboard's place, on the bars", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    choose(3);
    screen.getByRole("button", { name: "Show this week" }).focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByRole("button", { name: "Show this week" })).toBeNull();
    expect(screen.getByRole("slider")).toHaveFocus();
  });

  it("counts minutes in a plan without running", async () => {
    api.getPlans.mockResolvedValue({ current: { ...PLAN, sessions: [SESSIONS[3]] }, plans: [] });
    render(<PlanView />);
    expect(await screen.findByRole("slider", { name: "Minutes a week" })).toBeInTheDocument();
    expect(number()).toHaveTextContent("90 minutes, 30 November – 6 December");
  });

  it("a day opens its session: Start and Why this session? on today's", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(within(days()[3]).getByRole("button"));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Easy run" })).getByRole("button", { name: "Why this session?" }));
    const why = screen.getByRole("dialog", { name: "Why this session?" });
    await userEvent.click(within(why).getByRole("button", { name: "Close" }));
    await userEvent.click(within(days()[3]).getByRole("button"));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Easy run" })).getByRole("button", { name: "Start session" }));
    expect(loadLive()?.planned.id).toBe(3);
    expect(router.push).toHaveBeenCalledWith("/session");
  });

  it("today's says Carry on while a session is on pause, and does not replace it", async () => {
    beginLive({ ...SESSIONS[1], id: 99, title: "Long run" });
    saveLive(pause(loadLive()!, Date.now()));
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(within(days()[3]).getByRole("button"));
    const sheet = within(screen.getByRole("dialog", { name: "Easy run" }));
    expect(sheet.getByText("Long run is on pause.")).toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Carry on" }));
    expect(loadLive()?.planned.id).toBe(99);
    saveLive(null);
  });

  it("Log this hands over the planned session, also one that was not done, and never one that is done", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(within(days()[1]).getByRole("button"));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Tempo run" })).getByRole("button", { name: "Log this" }));
    expect(parseHandedPlanned(peekPlannedForForm())?.id).toBe(2);
    expect(router.push).toHaveBeenCalledWith("/log");
    expect(screen.queryByRole("dialog", { name: "Tempo run" })).toBeNull(); // not open on the way back
    choose(1);
    await userEvent.click(within(days()[2]).getByRole("button"));
    const done = screen.getByRole("dialog", { name: "Long run" });
    expect(within(done).queryByRole("button", { name: "Log this" })).toBeNull();
    expect(within(done).getByRole("link", { name: /Logged/ })).toHaveAttribute("href", "/sessions");
  });

  it("says that the plan waits while a break is on", async () => {
    api.getPlans.mockResolvedValue({ current: { ...PLAN, sessions: SESSIONS.map((s) => (s.date >= TODAY ? { ...s, state: "paused" as const } : s)) }, plans: [] });
    render(<PlanView />);
    expect(await screen.findByText(/You are on a break/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See or end the break" })).toHaveAttribute("href", "/you/break");
  });
});

describe("a proposed plan", () => {
  const PROPOSAL = {
    proposal: true, stored: false, goal: null, rules_applied: [],
    plan: { ...PLAN, id: null, status: "proposed", sessions: SESSIONS.map((s) => ({ ...s, id: null, done: null, state: undefined })), weekly_running_km: [] },
    accept: { name: PLAN.name, start_date: PLAN.start_date, weeks: 3, goal_id: null, rationale: "", source: "coach", week_meta: [], sessions: [] },
  } as unknown as PlanProposal;

  it("keeps Accept, Ask for something else and Dismiss together, and asking leaves the proposal open", async () => {
    handProposalToPreview({ itemId: "i", key: "k" }, PROPOSAL);
    render(<ProposalPreview />);
    const bar = screen.getByTestId("proposal-actions");
    expect(within(bar).getAllByRole("button").map((b) => b.textContent)).toEqual(["Accept", "Ask for something else", "Dismiss"]);
    await userEvent.click(within(bar).getByRole("button", { name: "Ask for something else" }));
    expect(router.push).toHaveBeenCalledWith("/coach");
    expect(peekPreview()).not.toBeNull();
    expect(takeSettledProposal()).toBeNull();
    expect(api.createPlan).not.toHaveBeenCalled();
    // The next page brings the message field. Its focus ends the search, which would outlive the test.
    render(<textarea id="message" aria-label="Message" />);
    await waitFor(() => expect(screen.getByLabelText("Message")).toHaveFocus());
  });

  it("can be read in full: every week, and a session's whole target, with nothing to log", async () => {
    handProposalToPreview({ itemId: "i", key: "k" }, PROPOSAL);
    render(<ProposalPreview />);
    choose(2);
    await userEvent.click(within(days()[3]).getByRole("button"));
    const sheet = screen.getByRole("dialog", { name: "Easy run" });
    expect(sheet).toHaveTextContent("57 min · effort 4 · 10 km");
    expect(within(sheet).queryByRole("button", { name: /Log this|Start/ })).toBeNull();
  });
});
