// Sessions, a session, the Dashboard and Your week in the Mist design
// (docs/sessions/okt-8.md, feat/design-rest): the number that leads each page,
// the bars that choose, and that nothing a page could do is gone.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Climb, Pause, Progression, Session, TrainingLoad, Trend } from "@/lib/api";

const api = vi.hoisted(() => ({
  getSessions: vi.fn(), getPlans: vi.fn(), getProgression: vi.fn(), getTrainingLoad: vi.fn(), getTrainingLoadBySport: vi.fn(),
  getGoals: vi.fn(), endPause: vi.fn(), deleteSession: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));
vi.mock("next/navigation", () => ({ usePathname: () => "/sessions", useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    from: () => ({ insert: async () => ({ error: null }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));

const { SessionsView } = await import("@/app/sessions/sessions-view");
const { DashboardView, Dashboard } = await import("@/app/dashboard/dashboard-view");
const { ReviewView } = await import("@/app/review/review-view");
const { saveSportFilter } = await import("@/lib/sport-filter");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

const LONG = "Limit bouldering on the steep wall, then core and stretching"; // 60 characters
const climb = (grade: string, over: Partial<Climb> = {}): Climb => ({ grade, style: "boulder", sent: true, attempts: 1, gym: "My gym", ...over });
const s = (id: number, date: string, sport: Session["sport"], over: Partial<Session> = {}): Session => ({
  id, date, sport, duration_min: 45, effort: 5, load: 225, ...over,
});
/** Wednesday 23 December: two sessions. */
const SESSIONS: Session[] = [
  s(1, "2026-12-23", "climbing", {
    duration_min: 95, effort: 6, load: 570, climbs_sent: 3, hardest_sent_grade: "purple", tags: ["tired"], notes: "Skin was thin",
    climbs: [climb("green"), climb("blue", { attempts: 2, notes: "The left arete" }), climb("purple", { attempts: 3 }), climb("purple", { attempts: 4, sent: false })],
  }),
  s(2, "2026-12-23", "strength", { template: LONG }),
  s(3, "2026-12-22", "running", { distance_km: 9, duration_min: 51, pace_min_per_km: 5.67 }),
  s(4, "2026-12-15", "running", { distance_km: 8, pace_min_per_km: 5.62, effort: 9 }),
  s(5, "2026-12-17", "running", { distance_km: 10, duration_min: 58 }),
  s(6, "2026-12-16", "climbing", { effort: 8, climbs: [climb("blue")], climbs_sent: 1 }),
];

const trend = (t: Trend["trend"], recent: number | null = null, baseline: number | null = null): Trend => ({ recent, baseline, recent_sessions: 3, baseline_sessions: 4, trend: t });
const WEEKS: [string, number, number, number][] = [["2026-11-30", 1776, 35, 5], ["2026-12-07", 1509, 25, 13], ["2026-12-14", 2756, 36, 13], ["2026-12-21", 870, 9, 7]];
const load = (over: Partial<TrainingLoad> = {}): TrainingLoad => ({
  daily: [],
  weekly: WEEKS.map(([week_start, l]) => ({ week_start, load: l, sessions: 5, load_by_sport: { running: l } })),
  acute_7d_avg: 80, chronic_28d_avg: 75, acute_chronic_ratio: 1.07, ratio_status: "ok", history_days: 50, pause: null,
  ...over,
});
const progression = (over: Partial<Progression> = {}) =>
  ({
    weeks: 8, today: "2026-12-24", trend_rule: "", paused_days: 0,
    running: {
      last_session: null, days_since_last_session: null, sessions: 12,
      weekly: WEEKS.map(([week_start, , km]) => ({ week_start, runs: 3, distance_km: km, duration_min: km * 6, pace_min_per_km: 6, pace_by_distance: {} })),
      trends: {
        distance_km_per_week: trend("flat"), duration_min_per_week: trend("flat"), pace_min_per_km: trend("improving", 5.8, 6),
        pace_by_distance: { under_7km: trend("flat"), "7_to_15km": trend("improving", 5.7, 5.9), over_15km: trend("flat") },
      },
    },
    climbing: {
      last_session: null, days_since_last_session: null, sessions: 6, grade_scale: ["green", "blue", "purple"],
      weekly: WEEKS.map(([week_start, , , sent]) => ({ week_start, sessions: 2, climbs: sent + 2, hardest_sent: "purple", flash_grade: "blue", send_rate_by_grade: { blue: { sent, tried: sent + 2, rate: 0.8 } } })),
      trends: {
        climbs_per_week: trend("flat"),
        avg_session_hardest_sent: { ...trend("improving"), recent_grade: "purple", baseline_grade: "blue" },
        avg_session_flash_grade: { ...trend("flat"), recent_grade: null, baseline_grade: null },
        send_rate_by_grade: { purple: trend("improving", 0.75, 0.31) },
      },
    },
    ...over,
  }) as unknown as Progression;

const user = () => userEvent.setup({ advanceTimers: () => {} });
/** The bars of the page's only slider, and which of them has a colour. */
const colours = () => [...document.querySelectorAll("[data-bar]")].map((b) => b.querySelector(".bg-run, .bg-climb, .bg-ink:not([data-bar-line])") !== null);
const chosen = () => [...document.querySelectorAll("[data-bar]")].findIndex((b) => b.getAttribute("data-bar") === "chosen");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 9)); // a Thursday
  vi.clearAllMocks();
  localStorage.clear();
  api.getSessions.mockResolvedValue(SESSIONS);
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getProgression.mockResolvedValue(progression());
  api.getTrainingLoad.mockResolvedValue(load());
  api.getTrainingLoadBySport.mockResolvedValue({ ...load(), by_sport: { running: load(), climbing: load(), strength: load(), other: load() } });
  api.getGoals.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("R2: the Dashboard's bars", () => {
  it("open on the last finished week, colour only that bar, and its number leads", async () => {
    saveSportFilter("running");
    render(<DashboardView />);
    const slider = await screen.findByRole("slider", { name: "Kilometres a week" });
    expect(colours()).toEqual([false, false, true, false]);
    const lead = screen.getByRole("region", { name: "14–20 December" });
    expect(lead.querySelector("[data-big-number=page]")).toHaveTextContent("36 km");
    expect(lead).toHaveTextContent("11 km more than the week before");
    expect(slider).toHaveAttribute("aria-valuetext", "14–20 December: 36 km");
  });

  it("move the choice, the number and the colour together, and say that this week is still going", async () => {
    saveSportFilter("running");
    render(<DashboardView />);
    fireEvent.change(await screen.findByRole("slider"), { target: { value: "3" } });
    expect(chosen()).toBe(3);
    expect(colours()).toEqual([false, false, false, true]);
    const lead = screen.getByRole("region", { name: "This week, 21–27 December" });
    expect(lead.querySelector("[data-big-number=page]")).toHaveTextContent("9 km");
    expect(lead).toHaveTextContent("This week is still going");
    expect(lead).not.toHaveTextContent("than the week before");
  });

  it("count sends for climbing, and load for all sports, with 'Show the numbers' under them", async () => {
    render(<DashboardView />);
    expect(await screen.findByRole("slider", { name: "Load a week" })).toBeInTheDocument();
    const lead = () => screen.getByRole("region", { name: "14–20 December" });
    expect(lead().querySelector("[data-big-number=page]")).toHaveTextContent("2,756");
    await user().click(screen.getByRole("radio", { name: "Climbing" }));
    expect(screen.getByRole("slider", { name: "Climbs sent a week" })).toBeInTheDocument();
    expect(lead().querySelector("[data-big-number=page]")).toHaveTextContent("13 sent");
    expect(lead()).toHaveTextContent("The same as the week before");
    const numbers = within(lead()).getByText("Show the numbers").closest("details")!;
    expect(within(numbers).getAllByRole("columnheader", { hidden: true }).map((h) => h.textContent)).toEqual(["Week of", "Sent", "Climbs", "Sessions"]);
  });
});

describe("the Dashboard keeps the keyboard when a break ends", () => {
  const BREAK: Pause = { id: 1, start_date: "2026-12-10", planned_end: null, ended_on: null, reason: "travel", body_part: null, pain: null, note: null, resume_choice: null };
  const endBreak = async () => {
    const u = user();
    await u.click(await screen.findByRole("button", { name: "End break" }));
    await u.click(screen.getByRole("button", { name: "Start fresh" }));
  };
  beforeEach(() => {
    api.endPause.mockResolvedValue({});
    api.getTrainingLoadBySport.mockResolvedValueOnce({ ...load({ pause: BREAK }), by_sport: { running: load(), climbing: load(), strength: load(), other: load() } });
  });

  it("on the week that leads the page", async () => {
    render(<DashboardView />);
    await endBreak();
    await waitFor(() => expect(screen.getByRole("heading", { name: "14–20 December" })).toHaveFocus());
  });

  it("on Try again when the numbers do not come back", async () => {
    render(<DashboardView />);
    await screen.findByRole("button", { name: "End break" });
    api.getTrainingLoadBySport.mockRejectedValue(new Error("offline"));
    await endBreak();
    await waitFor(() => expect(screen.getByRole("button", { name: /Try again/ })).toHaveFocus());
  });
});

describe("R2: Your week's bars", () => {
  it("lead with the kilometres, and show how hard each day was", async () => {
    const p = progression();
    // A fourth week, so there are three before the one that was the most.
    p.running.weekly.unshift({ ...p.running.weekly[0], week_start: "2026-11-23", distance_km: 32 });
    api.getProgression.mockResolvedValue(p);
    render(<ReviewView week="2026-12-14" />);
    expect(await screen.findByText("km, your most in 7 weeks")).toBeInTheDocument();
    const days = screen.getByRole("region", { name: "How hard each day was" });
    expect(within(days).getByRole("slider")).toHaveAttribute("aria-valuetext", "Tuesday: 9 of 10");
    expect(colours()).toEqual([false, true, false, false, false, false, false]); // the hardest day
    expect(days).toHaveTextContent("Run, 8 km at 5:37");
    fireEvent.change(within(days).getByRole("slider"), { target: { value: "2" } });
    expect(chosen()).toBe(2);
    expect(days.querySelector("[data-big-number=section]")).toHaveTextContent("8 of 10");
    expect(days).toHaveTextContent("Climbing, 1 of 1 sent");
    fireEvent.change(within(days).getByRole("slider"), { target: { value: "6" } });
    expect(days).toHaveTextContent("Rest");
  });

  it("does without the days when the sessions do not load, and still takes the note", async () => {
    api.getSessions.mockRejectedValue(new Error("offline"));
    render(<ReviewView week="2026-12-14" />);
    expect(await screen.findByLabelText("Note for next week")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "How hard each day was" })).toBeNull();
    expect(screen.getByRole("link", { name: "See this week's plan" })).toHaveAttribute("href", "/plan");
  });
});

describe("Sessions", () => {
  it("shows each day's amount in the calendar, and '2 done' on a day with two", async () => {
    render(<SessionsView />);
    const run = await screen.findByRole("button", { name: "22 December, 1 running session" });
    expect(run).toHaveTextContent("229 km"); // the day's number, then its distance
    expect(screen.getByRole("button", { name: /^23 December, 2 sessions/ })).toHaveTextContent("232 done");
  });

  it("outlines what the plan still has, with its amount", async () => {
    api.getPlans.mockResolvedValue({ current: { status: "active", sessions: [{ id: 9, date: "2026-12-26", sport: "running", title: "Long run", status: "planned", state: "upcoming", target: { distance_km: 19 }, done: null }] }, plans: [] });
    render(<SessionsView />);
    const day = await screen.findByRole("button", { name: "26 December, no sessions, running planned" });
    expect(day).toHaveTextContent("2619 km");
    expect(day.querySelector("[data-day-shape]")).toHaveClass("border-dashed");
  });

  it("lists every session by week, newest first, with the week's sum", async () => {
    render(<SessionsView />);
    await user().click(await screen.findByRole("radio", { name: "List" }));
    expect(screen.getByRole("heading", { level: 1, name: "Sessions" })).toBeInTheDocument();
    const week = screen.getByRole("region", { name: "This week" });
    expect(week).toHaveTextContent("9 km, 3 sent");
    expect(within(week).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(new RegExp(LONG)), expect.stringMatching(/^Climbing/), expect.stringMatching(/^Run/),
    ]);
    expect(screen.getByRole("region", { name: "14–20 December" })).toHaveTextContent("18 km, 1 sent");
    await user().click(screen.getByRole("radio", { name: "Strength" }));
    expect(screen.queryByRole("region", { name: "14–20 December" })).toBeNull();
    await user().click(screen.getByRole("radio", { name: "Other" }));
    await user().click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByRole("region", { name: "14–20 December" })).toBeInTheDocument();
  });

  it("with no session yet starts from 0, and leads to the coach or the form", async () => {
    api.getSessions.mockResolvedValue([]);
    render(<SessionsView />);
    expect(await screen.findByText("sessions so far")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tell the coach" })).toHaveAttribute("href", "/coach");
    expect(screen.getByRole("link", { name: "Fill in a form instead" })).toHaveAttribute("href", "/log");
  });
});

describe("a session", () => {
  const openClimb = async () => {
    render(<SessionsView />);
    await user().click(await screen.findByRole("button", { name: /^23 December/ }));
    await user().click(screen.getByRole("button", { name: /^Climbing on/ }));
    return screen.getByRole("dialog", { name: "Climbing" });
  };

  it("leads with what was sent, and has a circle for each climb with its tries", async () => {
    const page = await openClimb();
    expect(page.querySelector("[data-big-number=page]")).toHaveTextContent("3 of 4 sent, Wednesday 23 December");
    const climbs = within(page).getByRole("region", { name: "Climbs" });
    expect(within(climbs).getAllByRole("img").map((c) => c.getAttribute("aria-label"))).toEqual([
      "green at My gym boulder, flashed", "blue at My gym boulder, sent, 2 tries", "purple at My gym boulder, sent, 3 tries", "purple at My gym boulder, not sent, 4 tries",
    ]);
    expect(climbs).toHaveTextContent("The left arete");
    expect(page).toHaveTextContent("Skin was thin");
    expect(within(page).getByRole("list", { name: "How it felt" })).toBeInTheDocument();
    expect(await within(page).findByText("Purple: 75% sent in the last 2 weeks, 31% in the 4 weeks before.")).toBeInTheDocument();
  });

  it("edits from the header, and asks before it deletes", async () => {
    const page = await openClimb();
    await user().click(within(page).getByRole("button", { name: "Delete session" }));
    const question = within(page).getByRole("alertdialog");
    expect(question).toHaveTextContent("Delete this session?");
    expect(within(question).getByRole("button", { name: "Keep" })).toHaveFocus();
    await user().click(within(question).getByRole("button", { name: "Keep" }));
    expect(within(page).getByRole("button", { name: "Delete session" })).toHaveFocus();
    api.deleteSession.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    await user().click(within(page).getByRole("button", { name: "Delete session" }));
    await user().click(within(page).getByRole("button", { name: "Delete" }));
    expect(await within(page).findByRole("alert")).toHaveTextContent("Couldn't delete the session.");
    await user().click(within(page).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("heading", { name: "Edit session" })).toBeInTheDocument();
  });
});

it("a Dashboard without runs in its weeks falls back to load, never to 0 km", () => {
  const p = progression();
  p.running.weekly = [];
  render(<Dashboard load={load()} progression={p} sport="running" />);
  expect(screen.getByRole("slider", { name: "Load a week" })).toBeInTheDocument();
});
