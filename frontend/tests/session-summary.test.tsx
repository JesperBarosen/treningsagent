import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlannedSession, Session } from "@/lib/api";

// The summary after a session (Summary.dc.html, no photos): numbers and wins.

const api = vi.hoisted(() => ({ getPlans: vi.fn(), getSessions: vi.fn(), createSession: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));
vi.mock("@/lib/supabase/client", () => ({ accessToken: async () => "tok", currentUserId: async () => "user-1" }));
vi.mock("next/navigation", () => ({ usePathname: () => "/log", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const { winsFor } = await import("@/lib/wins");
const { SessionSummary, summaryFacts, summaryLead } = await import("@/components/session-summary");
const { LogView } = await import("@/app/log/log-view");

let id = 100;
const run = (date: string, km: number, min: number, effort: number, over: Partial<Session> = {}): Session => ({
  id: id++,
  sport: "running",
  date,
  duration_min: min,
  effort,
  distance_km: km,
  ...over,
});

const TODAY = "2026-12-05";
const HISTORY = [
  run("2026-11-10", 8, 48, 6), // 6:00 /km
  run("2026-11-17", 10, 58, 7), // 5:48 /km
  run("2026-11-24", 9, 51, 7), // 5:40 /km
];

const planned = (over: Partial<PlannedSession>): PlannedSession => ({
  id: 1, plan_id: 3, date: "2026-11-30", slot: 0, sport: "running", template_id: null, title: "Easy run",
  target: {}, status: "planned", skip_reason: null, session_id: null, week: 2, planned_load: null, state: "done", ...over,
});

/** Week 2 of a plan from 23 Nov: `of` sessions, `done` of them done. */
function plan(done: number, of = 4): Plan {
  return {
    id: 3, name: "Base", goal_id: null, start_date: "2026-11-23", end_date: "2026-12-20", weeks: 4, status: "active",
    ended_on: null, rationale: null, source: "coach", weekly: [], today: TODAY, current_week: 2,
    week_meta: [1, 2, 3, 4].map((index) => ({ index, kind: "build", note: null })),
    sessions: [
      ...[0, 1, 2].map((i) => planned({ id: 10 + i, week: 1, date: `2026-11-2${3 + i}` })),
      ...Array.from({ length: of }, (_, i) => planned({ id: 20 + i, week: 2, date: `2026-12-0${1 + i}`, state: i < done ? "done" : "upcoming" })),
    ],
  } as Plan;
}

describe("the wins", () => {
  it("names the longest run, the fastest pace and the same pace for less effort", () => {
    const today = run(TODAY, 11, 61, 6); // 5:33 /km
    expect(winsFor(today, HISTORY, null, TODAY)).toEqual([
      "Longest run in 8 weeks",
      "Fastest pace over 11 km in 8 weeks",
      "Effort 6 at 5:33 /km, 1 lower than on 24 Nov",
    ]);
    const easier = run(TODAY, 9, 51, 5); // 5:40 /km like 24 Nov, at effort 5 instead of 7
    expect(winsFor(easier, HISTORY, null, TODAY)).toEqual(["Effort 5 at 5:40 /km, 2 lower than on 24 Nov"]);
  });

  it("finds nothing to beat in a first session, and never says what fell short", () => {
    expect(winsFor(run(TODAY, 5, 30, 4), [], null, TODAY)).toEqual([]);
    expect(winsFor(run(TODAY, 3, 25, 8), HISTORY, null, TODAY)).toEqual([]);
  });

  it("puts the plan first: a complete week, with the streak once there is one", () => {
    const linked = run(TODAY, 6, 36, 4, { plan_link: { linked: planned({ id: 23, week: 2 }) } });
    expect(winsFor(linked, HISTORY, plan(4), TODAY)[0]).toBe("Week 2 complete: 4 of 4 sessions, 2 weeks on plan");
    // 80 % rounded up: 4 of 5 counts, 3 of 4 doesn't yet.
    expect(winsFor(linked, HISTORY, plan(4, 5), TODAY)[0]).toBe("Week 2 now counts for your streak: 4 of 5");
    expect(winsFor(linked, HISTORY, plan(3), TODAY)).not.toContainEqual(expect.stringMatching(/^Week/));
  });

  it("compares sends within the same gym only, and other sports by their length", () => {
    const climb = (date: string, grades: [string, number, boolean][], min = 90): Session => ({
      id: id++, sport: "climbing", date, duration_min: min, effort: 7,
      climbs: grades.map(([grade, ord, sent]) => ({ grade, grade_ordinal: ord, sent, style: "boulder", gym_id: 1 })),
    });
    const before = [climb("2026-11-20", [["green", 2, true], ["blue", 3, false]], 80), climb("2026-11-27", [["green", 2, true]], 85)];
    expect(winsFor(climb(TODAY, [["blue", 3, true]], 95), before, null, TODAY)).toEqual([
      "Hardest send in 8 weeks: blue",
      "Longest climbing session in 8 weeks",
    ]);
    const otherGym = { ...climb(TODAY, [["red", 5, true]], 60) };
    otherGym.climbs = otherGym.climbs!.map((c) => ({ ...c, gym_id: 2 }));
    expect(winsFor(otherGym, before, null, TODAY)).toEqual([]);
  });
});

describe("the summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    api.getPlans.mockResolvedValue({ current: plan(4), plans: [] });
    api.getSessions.mockResolvedValue(HISTORY);
  });

  it("leads with km for a run and minutes for climbing, with only the facts the session has", () => {
    const long = run(TODAY, 14.2, 78, 6);
    expect(summaryLead(long)).toEqual({ value: "14.2", unit: "km" });
    expect(summaryFacts(long)).toEqual([
      { value: "1 h 18", label: "time" },
      { value: "5:30", label: "per km" },
      { value: "6", label: "effort" },
    ]);
    const climb: Session = { id: 1, sport: "climbing", date: TODAY, duration_min: 90, effort: 7, climbs: [
      { grade: "blue", sent: true, style: "boulder" }, { grade: "red", sent: false, style: "boulder" }] };
    expect(summaryLead(climb)).toEqual({ value: "90", unit: "minutes" });
    expect(summaryFacts(climb)).toEqual([
      { value: "1 of 2", label: "sent" },
      { value: "7", label: "effort" },
    ]);
  });

  it("shows the week day by day and what comes next, and never the log as nothing when it can't load", async () => {
    const next = planned({ id: 40, date: "2026-12-06", sport: "strength", title: "Strength", target: { duration_min: 40 }, state: "upcoming" });
    const longRun = planned({ id: 41, date: "2026-12-06", slot: 1, title: "Long run", target: { distance_km: 19 }, state: "upcoming" });
    api.getPlans.mockResolvedValue({ current: { ...plan(4), sessions: [next, longRun] }, plans: [] });
    api.getSessions.mockRejectedValueOnce(new Error("offline"));
    render(<SessionSummary session={run(TODAY, 10, 57, 4)} today={TODAY} onAnother={vi.fn()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load your week.");
    expect(screen.queryByText(/km this week/)).toBeNull();
    api.getSessions.mockResolvedValue([...HISTORY, run("2026-12-01", 9, 51, 5)]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    const week = await screen.findByRole("region", { name: "Kilometres this week" });
    expect(week).toHaveTextContent("19 of 19 km this week"); // the plan's whole week, whatever was run
    expect(within(week).getByRole("row", { name: "Tuesday 1 December 9 km" })).toBeInTheDocument();
    expect(within(week).getByRole("row", { name: "Sunday 6 December 19 km, planned" })).toBeInTheDocument();
    expect(screen.getByText("Tomorrow: strength, 40 minutes.")).toBeInTheDocument();
  });

  it("names a planned session by its title and lists the wins under it", async () => {
    const s = run(TODAY, 11, 61, 6, { plan_link: { linked: planned({ id: 23, week: 2, title: "Long run" }) } });
    render(<SessionSummary session={s} today={TODAY} onAnother={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Long run, done" })).toBeInTheDocument();
    expect(screen.getByText("Sat 5 Dec")).toBeInTheDocument();
    const wins = await screen.findByRole("region", { name: "Wins" });
    expect(await within(wins).findByText("Week 2 complete: 4 of 4 sessions, 2 weeks on plan")).toBeInTheDocument();
    expect(within(wins).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByRole("link", { name: "Done" })).toHaveAttribute("href", "/");
  });

  it("follows a save on the Log page, and Log another brings the form back", async () => {
    const user = userEvent.setup();
    api.createSession.mockResolvedValue(run(TODAY, 11, 61, 6, { plan_link: {} }));
    render(<LogView />);
    await user.click(await screen.findByRole("radio", { name: /run/i }));
    await user.type(screen.getByLabelText("Time (min)"), "61");
    await user.click(screen.getByRole("button", { name: /^Save the/ }));
    expect(await screen.findByRole("heading", { name: "Run, done" })).toBeInTheDocument();
    expect(screen.getByText(/Logged: Run/)).toBeInTheDocument();
    expect(await screen.findByText("Longest run in 8 weeks")).toBeInTheDocument();
    // The form waits, hidden, behind Log another.
    expect(screen.getByTestId("log-form")).toHaveClass("hidden");
    await user.click(screen.getByRole("button", { name: "Log another" }));
    expect(screen.queryByTestId("session-summary")).toBeNull();
    expect(screen.getByTestId("log-form")).not.toHaveClass("hidden");
  });
});
