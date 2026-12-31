import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, Plan, PlannedSession } from "@/lib/api";
import { sayAccepted } from "@/lib/import-draft";

// The Plan view (docs/sessions/okt-8.md, decision 10; #118 and Q7). Its weeks and
// the actions on a day: plan-weeks.test.tsx.

vi.mock("next/navigation", () => ({
  usePathname: () => "/you",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getPlans: vi.fn(), getGoals: vi.fn(), changePlan: vi.fn(), leavePlan: vi.fn(), undoImport: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getPause: async () => ({ active: null, recent: null }),
  getResearchRules: async () => ({ rules: { L2: { text: "every 4th week is a lighter week", sources: ["bell-2023:c1"] } } }),
}));

const { PlanView } = await import("@/app/plan/plan-view");
const { YouView } = await import("@/app/you/you-view");
const { TabBar } = await import("@/components/nav");

const planned = (over: Partial<PlannedSession>): PlannedSession => ({
  id: 1, plan_id: 3, date: "2026-11-24", slot: 0, sport: "running", template_id: null, title: "Easy run",
  target: { duration_min: 35, effort: 4, distance_km: 6 }, status: "planned", skip_reason: null,
  session_id: null, week: 1, planned_load: 140, state: "upcoming", done: null, ...over,
});

const PLAN: Plan = {
  id: 3, name: "6 weeks to a red", goal_id: 12, start_date: "2026-11-23", end_date: "2027-01-03", weeks: 6,
  week_meta: [1, 2, 3, 4, 5, 6].map((index) => ({ index, kind: index === 4 ? "deload" : "build", note: null })),
  status: "active", ended_on: null, rationale: null, source: "coach", weekly: [],
  today: "2026-11-26", current_week: 1,
  sessions: [
    planned({ id: 1, date: "2026-11-23", sport: "climbing", title: "Limit bouldering",
      target: { duration_min: 90, effort: 8, grades: [{ system: "gym", grade: "red", count: 3 }] }, state: "done",
      done: { id: 51, date: "2026-11-23", duration_min: 85, effort: 8, distance_km: null } }),
    planned({ id: 2, date: "2026-11-24", state: "not_done" }),
    planned({ id: 3, date: "2026-11-26", sport: "other", title: "Hangboard",
      target: { values: { hangboard: { kg: 5, s: 10, sets: 6 } } }, state: "today" }),
    planned({ id: 4, date: "2026-11-28", sport: "climbing", title: "Volume bouldering", state: "upcoming",
      target: { duration_min: 75, effort: 6 } }),
    planned({ id: 5, date: "2026-12-01", week: 2, title: "Tempo run", state: "upcoming" }),
  ],
};
const GOAL = { id: 12, kind: "climb_grade", grade: "red", climb_mode: "send" } as Goal;

beforeEach(() => {
  vi.clearAllMocks();
  api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
  api.getGoals.mockResolvedValue([GOAL]);
  api.changePlan.mockResolvedValue({ ...PLAN, status: "paused" });
  api.leavePlan.mockResolvedValue({ ...PLAN, status: "left" });
});

const week = () => screen.getByRole("list", { name: /^Week \d/ });

/** A day's line opens its session in a sheet; this is one of its buttons or links. */
async function openDay(title: string) {
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(title) }));
  return screen.getByRole("dialog", { name: title });
}
async function openWhy(title: string) {
  await userEvent.click(within(await openDay(title)).getByRole("button", { name: "Why this session?" }));
}

describe("an imported plan", () => {
  const UNDO = { plan_id: 3, until: "2026-12-02", previous: { name: "Autumn base", status: "paused" } };

  it("can be undone from the top of Plan, and says what comes back", async () => {
    const user = userEvent.setup();
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [], can_import: true, undo: UNDO });
    api.undoImport.mockResolvedValue({ current: { ...PLAN, id: 2 } });
    render(<PlanView />);
    expect(await screen.findByText("You imported this plan. You can undo it until Wed 2 Dec.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo the import" }));
    const question = screen.getByRole("alertdialog", { name: "Undo the import" });
    expect(question).toHaveTextContent("“Autumn base” is your plan again, paused as it was. What you logged stays.");
    expect(within(question).getByRole("button", { name: "Undo the import" })).toHaveFocus();
    expect(api.undoImport).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo the import" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Undo the import" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Undo the import" }));
    expect(api.undoImport).toHaveBeenCalledWith(3);
    expect(api.getPlans).toHaveBeenCalledTimes(2);
  });

  it("right after Accept it says that the plan is saved, first on the page, and once", async () => {
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [], can_import: true, undo: UNDO });
    sayAccepted();
    const { unmount } = render(<PlanView />);
    const said = await screen.findByText("Your plan is saved. You can undo it here until Wed 2 Dec.");
    expect(said.compareDocumentPosition(week()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Undo the import" })).toHaveLength(1);
    unmount();
    render(<PlanView />);
    expect(await screen.findByText(/You imported this plan/)).toBeInTheDocument();
  });

  it("does not say that the plan is saved after its import is undone", async () => {
    sayAccepted();
    // The plan that comes back was imported too, and can itself be undone.
    api.getPlans.mockResolvedValueOnce({ current: PLAN, plans: [], can_import: true, undo: UNDO });
    api.getPlans.mockResolvedValue({ current: { ...PLAN, id: 2 }, plans: [], can_import: true, undo: { ...UNDO, plan_id: 2 } });
    api.undoImport.mockResolvedValue({ current: { ...PLAN, id: 2 } });
    render(<PlanView />);
    await userEvent.click(await screen.findByRole("button", { name: "Undo the import" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Undo the import" }));
    expect(await screen.findByText(/^You imported this plan/)).toBeInTheDocument();
    expect(screen.queryByText(/Your plan is saved/)).toBeNull();
  });
  it("says why an undo did not work", async () => {
    const user = userEvent.setup();
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [], undo: { ...UNDO, previous: null } });
    api.undoImport.mockRejectedValue(new Error("x"));
    render(<PlanView />);
    await user.click(await screen.findByRole("button", { name: "Undo the import" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("You have no plan then.");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Undo the import" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it.each([true, false])("the way to the import page shows only when it is open for the user: %s", async (can_import) => {
    api.getPlans.mockResolvedValue({ current: PLAN, plans: [], can_import });
    const { unmount } = render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryAllByRole("link", { name: "Import my plan" })).toHaveLength(can_import ? 1 : 0);
    expect(screen.queryByText(/You imported this plan/)).toBeNull();
    unmount();
    api.getPlans.mockResolvedValue({ current: null, plans: [], can_import });
    render(<PlanView />);
    await screen.findByText("No plan yet");
    expect(screen.queryAllByRole("link", { name: "Import my plan" })).toHaveLength(can_import ? 1 : 0);
  });
});

describe("the Plan view", () => {
  it("opens Why this session? from a day's session (#171)", async () => {
    const user = userEvent.setup();
    render(<PlanView />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
    await openWhy("Easy run");
    const sheet = screen.getByRole("dialog", { name: "Why this session?" });
    expect(within(sheet).getByText("A run in this week's plan.")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("an open sheet drops a note that was deleted since the page was drawn", async () => {
    const why = { notes: [{ id: 9, text: "Sleeps badly before night shifts", observed_on: "2026-11-20" }], claims: [] };
    const page = (mode: "visible" | "hidden") => <Activity mode={mode}><PlanView /></Activity>;
    api.getPlans.mockResolvedValueOnce({ current: { ...PLAN, sessions: PLAN.sessions.map((s) => ({ ...s, why })) }, plans: [] });
    const { rerender } = render(page("visible"));
    await screen.findByRole("heading", { level: 1 });
    rerender(page("hidden")); // away, where the user deletes the note
    let answer: (plans: unknown) => void = () => {};
    api.getPlans.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    rerender(page("visible")); // back, on the old page until the answer comes
    await openWhy("Easy run");
    expect(screen.getByRole("dialog")).toHaveTextContent("Sleeps badly");
    await act(async () => answer({ current: PLAN, plans: [] }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Sleeps badly");
  });

  it("shows the plan, its goal and this week, with today highlighted", async () => {
    render(<PlanView />);
    expect(await screen.findByRole("heading", { name: "6 weeks to a red" })).toBeInTheDocument();
    expect(screen.getByText(/Goal: send a red/)).toBeInTheDocument();
    expect(screen.getByText("5 weeks left")).toBeInTheDocument();
    // Counts up only: done of this week's sessions.
    expect(screen.getByText("1 of 4 this week")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Week 1 of 6" })).toBeInTheDocument();
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", expect.stringContaining("this week"));
    expect(screen.getByRole("rowheader", { name: "week 4, lighter" })).toBeInTheDocument();
    const days = within(week()).getAllByRole("listitem");
    expect(days).toHaveLength(7); // Monday to Sunday, rest days included
    const today = days.find((d) => d.getAttribute("aria-current") === "date")!;
    expect(today).toHaveTextContent("Hangboard");
    expect(today).toHaveTextContent("Today");
    expect(within(week()).getAllByText("Rest").length).toBe(3);
  });

  it("links a done session to what was logged, and keeps not done grey, never red (Q7)", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks to a red" });
    const notDone = screen.getByText(/^Not done/);
    expect(notDone).toHaveClass("text-ink-muted");
    expect(notDone.closest("li")!.innerHTML).not.toMatch(/danger|text-red/);
    expect(within(week()).getByRole("button", { name: /Limit bouldering, done/ }).querySelector("[data-done]")).not.toBeNull();
    expect(within(await openDay("Limit bouldering")).getByRole("link", { name: "Logged: 85 min · effort 8" })).toHaveAttribute("href", "/sessions");
    expect(document.body.textContent).not.toMatch(/missed|failed|behind/i);
  });

  it("blurs targets in discreet mode but keeps titles and days", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks to a red" });
    expect(screen.getByText("Limit bouldering").closest("[data-sensitive]")).toBeNull();
    for (const n of within(week()).getAllByText(/^\d+$/).filter((e) => e.className.includes("font-light"))) {
      expect(n.closest("[data-sensitive]")).not.toBeNull();
    }
    expect(within(await openDay("Hangboard")).getByText("5 kg · 10 s · 6 sets")).toHaveAttribute("data-sensitive");
  });

  it("leaves the plan only after a confirm, and deletes nothing", async () => {
    const user = userEvent.setup();
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks to a red" });
    await user.click(screen.getByRole("button", { name: "Leave plan" }));
    const ask = screen.getByRole("alertdialog");
    expect(ask).toHaveTextContent("Nothing is deleted");
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(api.leavePlan).not.toHaveBeenCalled();

    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    await user.click(screen.getByRole("button", { name: "Leave plan" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave plan" }));
    expect(api.leavePlan).toHaveBeenCalledWith(3);
    expect(await screen.findByText("You left the plan.")).toBeInTheDocument();
  });

  it("pauses, resumes and finishes with a confirm", async () => {
    const user = userEvent.setup();
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks to a red" });
    await user.click(screen.getByRole("button", { name: "Pause plan" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Pause plan" }));
    expect(api.changePlan).toHaveBeenCalledWith(3, { status: "paused" });

    api.getPlans.mockResolvedValue({ current: { ...PLAN, status: "paused" }, plans: [] });
    render(<PlanView />);
    await user.click((await screen.findAllByRole("button", { name: "Resume plan" }))[0]);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Resume plan" }));
    expect(api.changePlan).toHaveBeenCalledWith(3, { status: "active" });

    await user.click(screen.getAllByRole("button", { name: "Finish plan" })[0]);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Finish plan" }));
    expect(api.changePlan).toHaveBeenCalledWith(3, { status: "finished" });
  });

  it("shows the streak of weeks on plan once one counts, and how this week can count", async () => {
    // Today is in week 2; week 1 had 2 of 2 done, so it counts.
    const done = (id: number, date: string) =>
      planned({ id, date, state: "done", done: { id: 100 + id, date, duration_min: 35, effort: 4, distance_km: 6 } });
    api.getPlans.mockResolvedValue({
      current: {
        ...PLAN,
        today: "2026-12-01",
        current_week: 2,
        sessions: [done(1, "2026-11-23"), done(2, "2026-11-26"), planned({ id: 5, date: "2026-12-01", week: 2, state: "today" })],
      },
      plans: [],
    });
    render(<PlanView />);
    expect(await screen.findByTestId("plan-streak")).toHaveTextContent("1 week on plan");
    expect(screen.getByText(/1 more this week to keep it going/)).toBeInTheDocument();
  });

  it("shows no streak before a week counts, only how to start one", async () => {
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks to a red" });
    expect(screen.queryByTestId("plan-streak")).toBeNull();
    expect(screen.getByText(/more this week to start a streak/)).toBeInTheDocument();
  });

  it("without a plan, points to the coach", async () => {
    api.getPlans.mockResolvedValue({ current: null, plans: [] });
    render(<PlanView />);
    expect(await screen.findByText("No plan yet")).toHaveClass("text-title");
    expect(screen.getByRole("link", { name: "Ask the coach" })).toHaveAttribute("href", "/coach");
  });

  it("has a tab of its own since Today came (#183, replaces Q2), and You links to the Dashboard instead", () => {
    render(<TabBar />);
    expect(screen.getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/plan");
    document.body.innerHTML = "";
    render(<YouView />);
    expect(screen.queryByRole("link", { name: /^Plan$/ })).toBeNull();
    // Plan rules (the sources behind the load rules) is a setting, not the plan.
    expect(screen.getByRole("link", { name: /^Plan rules/ })).toHaveAttribute("href", "/you/rules");
    expect(screen.getByRole("link", { name: /^Dashboard/ })).toHaveAttribute("href", "/dashboard");
  });
});
