import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/api";
import { addMonths, canGo, HISTORY_DAYS, monthBounds, monthGrid, sessionsInWeek, sportsByDay } from "@/lib/calendar";

// Sessions as a calendar (fix/redesign-polish): a month grid on top, the day below.

const api = vi.hoisted(() => ({ getSessions: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));
vi.mock("next/navigation", () => ({ usePathname: () => "/sessions", useRouter: () => ({ push: vi.fn() }) }));

const { SessionsView } = await import("@/app/sessions/sessions-view");

const TODAY = "2026-12-01"; // a Tuesday
const LONG = "Limit bouldering on the steep wall, then core and stretching"; // 60 characters

const s = (id: number, date: string, sport: Session["sport"], over: Partial<Session> = {}): Session => ({
  id, date, sport, duration_min: 45, effort: 5, load: 225, ...over,
});

const SESSIONS: Session[] = [
  s(1, "2026-11-24", "running", { distance_km: 8, pace_min_per_km: 5.5 }),
  s(2, "2026-11-24", "climbing"),
  s(3, "2026-11-24", "strength"),
  s(4, "2026-11-24", "other"),
  s(5, TODAY, "climbing", { template: LONG }),
  s(6, TODAY, "running", { distance_km: 5 }),
  s(7, TODAY, "strength"),
  s(8, "2026-11-30", "running", { distance_km: 10 }),
];

describe("the calendar's rules", () => {
  it("lays a month out Monday first and leaves the days outside it empty", () => {
    const grid = monthGrid({ year: 2026, month: 11 }); // December 2026 starts on a Tuesday
    expect(grid[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(grid.flat().filter(Boolean)).toHaveLength(31);
    expect(grid.every((w) => w.length === 7)).toBe(true);
  });

  it("goes back only as far as the sessions endpoint reaches (366 days), and not past this month", () => {
    expect(HISTORY_DAYS).toBe(366);
    expect(monthBounds(TODAY)).toEqual({ first: { year: 2025, month: 11 }, last: { year: 2026, month: 11 } });
    expect(canGo({ year: 2026, month: 11 }, 1, TODAY)).toBe(false);
    expect(canGo({ year: 2026, month: 11 }, -1, TODAY)).toBe(true);
    expect(canGo({ year: 2025, month: 11 }, -1, TODAY)).toBe(false);
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
  });

  it("lists each day's sports once, and a day's week Monday to Sunday", () => {
    expect(sportsByDay(SESSIONS).get("2026-11-24")).toEqual(["running", "climbing", "strength", "other"]);
    expect(sessionsInWeek(SESSIONS, TODAY).map((x) => x.id)).toEqual([5, 6, 7, 8]);
  });
});

describe("the Sessions screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 1, 9));
    vi.clearAllMocks();
    api.getSessions.mockResolvedValue(SESSIONS);
  });
  afterEach(() => vi.useRealTimers());
  const user = () => userEvent.setup({ advanceTimers: () => {} });

  it("loads the whole year once and has a header with + Log and the discreet eye", async () => {
    render(<SessionsView />);
    expect(await screen.findByRole("heading", { level: 1, name: "Sessions" })).toBeInTheDocument();
    expect(api.getSessions).toHaveBeenCalledWith(366, expect.anything());
    const log = screen.getByRole("link", { name: "Log" });
    expect(log).toHaveAttribute("href", "/log");
    expect(log).toHaveClass("min-h-11", "rounded-md", "bg-elevated", "text-accent");
    expect(screen.getByRole("button", { name: /discreet mode/i })).toBeInTheDocument();
  });

  it("marks today as a solid accent square and the selected day with an ink ring around the cell", async () => {
    render(<SessionsView />);
    await screen.findByRole("heading", { name: "December" });
    const today = screen.getByRole("button", { name: "1 December, today, 3 sessions: 1 climbing, 1 running, 1 strength" });
    expect(today).toHaveAttribute("aria-current", "date");
    expect(today).toHaveAttribute("aria-pressed", "true");
    expect(today).toHaveClass("ring-2", "ring-ink"); // the cell, so it never looks like a session
    expect(today.firstElementChild).toHaveClass("bg-accent", "text-on-accent");
  });

  it("fills a day with a session: a 36 px rounded square tinted with the sport, the number in its colour at 600", async () => {
    render(<SessionsView />);
    await screen.findByRole("heading", { name: "December" });
    await user().click(screen.getByRole("button", { name: /Previous month, November/ }));
    const run = screen.getByRole("button", { name: "30 November, 1 running session" });
    const shape = run.querySelector("[data-day-shape]") as HTMLElement;
    expect(shape).toHaveClass("size-9", "rounded-md", "font-semibold");
    expect(shape.style.backgroundColor).toContain("var(--chart-run) 22%");
    expect(shape.style.color).toBe("var(--day-run)");
    expect(run).toHaveAttribute("data-sports", "1");

    // Four sports: the first colour and a small "+", the same size.
    const busy = screen.getByRole("button", { name: /^24 November, 4 sessions/ });
    expect(within(busy).getByText("+")).toBeInTheDocument();
    expect(busy.querySelector("[data-day-shape]")).toHaveClass("size-9");

    // No sessions: the plain muted number, no shape.
    const quiet = screen.getByRole("button", { name: "13 November, no sessions" });
    expect(quiet.querySelector("[data-day-shape]")).toBeNull();
    expect(quiet.firstElementChild).toHaveClass("text-ink-muted");
  });

  it("changes month with the arrows and with a swipe, within what the endpoint returns", async () => {
    render(<SessionsView />);
    await screen.findByRole("heading", { name: "December" });
    expect(screen.getByRole("button", { name: /Next month/ })).toBeDisabled();
    const calendar = screen.getByTestId("month-calendar");
    fireEvent.touchStart(calendar, { touches: [{ clientX: 100 }] });
    fireEvent.touchEnd(calendar, { changedTouches: [{ clientX: 220 }] }); // swipe right: the month before
    expect(screen.getByRole("heading", { name: "November" })).toBeInTheDocument();
    fireEvent.touchStart(calendar, { touches: [{ clientX: 220 }] });
    fireEvent.touchEnd(calendar, { changedTouches: [{ clientX: 100 }] }); // swipe left: the next month
    expect(screen.getByRole("heading", { name: "December" })).toBeInTheDocument();
  });

  it("lists the selected day's sessions, today's filled apricot, a long name clamped to two lines, and no made-up times", async () => {
    render(<SessionsView />);
    const list = await screen.findByRole("list", { name: "Sessions this day" });
    const rows = within(list).getAllByRole("button");
    expect(rows).toHaveLength(3); // many on one day: all of them
    for (const row of rows) {
      expect(row).toHaveAttribute("data-today");
      expect(row).toHaveClass("bg-accent", "text-on-accent");
    }
    expect(within(list).getByText(LONG)).toHaveClass("line-clamp-2");
    expect(list.textContent).not.toMatch(/\d{1,2}:\d{2}(?! \/km)/); // no clock times, only paces
  });

  it("shows the week, with its count and load, on 'Show week' or when the day is empty", async () => {
    render(<SessionsView />);
    await screen.findByRole("list", { name: "Sessions this day" });
    await user().click(screen.getByRole("button", { name: "Show week" }));
    const week = screen.getByRole("list", { name: "Sessions this week" });
    expect(within(week).getAllByRole("button")).toHaveLength(4);
    expect(screen.getByText("4 sessions · load 900")).toHaveAttribute("data-sensitive");

    await user().click(screen.getByRole("button", { name: /^2 December, no sessions/ }));
    expect(screen.getByRole("list", { name: "Sessions this week" })).toBeInTheDocument(); // nothing that day
  });

  it("filters the dots and the list together", async () => {
    render(<SessionsView />);
    await screen.findByRole("list", { name: "Sessions this day" });
    await user().click(screen.getByRole("radio", { name: "Running" }));
    expect(within(screen.getByRole("list", { name: "Sessions this day" })).getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^1 December, today/ })).toHaveAttribute("data-sports", "1");
  });

  it("keeps the filter chips outlined, the chosen one filled, 40 px with a 44 px+ hit area", async () => {
    render(<SessionsView />);
    const chips = within(await screen.findByRole("radiogroup", { name: "Show" })).getAllByRole("radio");
    expect(chips.map((c) => c.textContent)).toEqual(["All", "Running", "Climbing", "Strength", "Other"]);
    for (const c of chips) expect(c).toHaveClass("rounded-md", "border-control", "aria-checked:bg-accent", "min-h-10", "before:-inset-y-1");
  });

  it("moves the climb legend into a popover behind an info button", async () => {
    render(<SessionsView />);
    await screen.findByRole("list", { name: "Sessions this day" });
    expect(screen.queryByText("not sent")).toBeNull();
    const info = screen.getByRole("button", { name: "What the climb marks mean" });
    await user().click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("not sent")).toBeInTheDocument();
    await user().keyboard("{Escape}");
    expect(screen.queryByText("not sent")).toBeNull();
  });

  it("shows skeleton rows while loading and a retry on an error", async () => {
    api.getSessions.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<SessionsView />);
    expect(screen.getByLabelText("Loading sessions")).toBeInTheDocument();
    unmount();
    api.getSessions.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(SESSIONS);
    render(<SessionsView />);
    await user().click(await screen.findByRole("button", { name: /Try again/ }));
    expect(await screen.findByRole("list", { name: "Sessions this day" })).toBeInTheDocument();
  });
});
