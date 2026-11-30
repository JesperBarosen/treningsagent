import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlannedSession } from "@/lib/api";
import { lookOf, timeline } from "@/lib/plan-days";
import { ratio, THEMES, tokens } from "./token-utils";

// The Plan view's Days mode (#184, docs/design/redesign-2026-11-30/Plan.dc.html).

vi.mock("next/navigation", () => ({ usePathname: () => "/plan", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getPlans: vi.fn(), getGoals: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { PlanDays } = await import("@/app/plan/plan-days");
const { PlanView } = await import("@/app/plan/plan-view");

const TODAY = "2026-12-03"; // a Thursday, in week 2

const planned = (over: Partial<PlannedSession> & Pick<PlannedSession, "id" | "date" | "title">): PlannedSession => ({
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
  ...over,
});

const SESSIONS = [
  planned({ id: 1, date: "2026-12-02", title: "Long run", state: "done", target: { distance_km: 14 },
    done: { id: 50, date: "2026-12-02", duration_min: 78, effort: 6, distance_km: 14.2 } }),
  planned({ id: 2, date: "2026-12-01", title: "Tempo run", state: "not_done" }),
  planned({ id: 3, date: TODAY, title: "Easy run", state: "today", target: { distance_km: 6, duration_min: 35 } }),
  planned({ id: 4, date: "2026-12-05", sport: "climbing", title: "Bouldering", target: { duration_min: 90, effort: 7 } }),
  planned({ id: 5, date: "2026-12-06", title: "Hills", status: "skipped", state: "skipped" }),
  planned({ id: 6, date: "2026-12-08", week: 3, sport: "strength", title: "Legs and core" }),
  planned({ id: 7, date: "2026-12-10", week: 3, title: "Easy run" }),
];

const makePlan = (over: Partial<Plan> = {}): Plan => ({
  id: 9,
  name: "Half marathon",
  goal_id: null,
  start_date: "2026-11-23",
  end_date: "2026-12-20",
  weeks: 4,
  week_meta: [
    { index: 1, kind: "build", note: null },
    { index: 2, kind: "build", note: null },
    { index: 3, kind: "taper", note: null },
    { index: 4, kind: "test", note: null },
  ],
  status: "active",
  ended_on: null,
  rationale: null,
  source: "coach",
  sessions: SESSIONS,
  weekly: [],
  today: TODAY,
  current_week: 2,
  ...over,
});

describe("the timeline's days", () => {
  it("runs from yesterday to Sunday, then folds next week into one row", () => {
    const { days, next } = timeline(makePlan(), TODAY);
    expect(days.map((d) => d.date)).toEqual(["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(days[1].today).toBe(true);
    expect(next?.label).toBe("Next week · taper, 2 sessions");
    expect(next?.days).toHaveLength(7);
  });

  it("on a Monday starts with Sunday, the day before", () => {
    expect(timeline(makePlan(), "2026-11-30").days[0].date).toBe("2026-11-29");
  });

  it("before the plan starts shows its first week; with no week after it, no next row", () => {
    expect(timeline(makePlan(), "2026-11-20").days[0].date).toBe("2026-11-23");
    expect(timeline(makePlan(), "2026-12-16").next).toBeNull();
  });

  it("leaves skipped sessions out of the count, and names a build week by its count alone", () => {
    expect(timeline(makePlan(), "2026-11-25").next?.label).toBe("Next week · 4 sessions"); // Hills is skipped
    expect(lookOf(SESSIONS[4])).toBe("skipped");
    expect(lookOf(SESSIONS[1])).toBe("missed");
  });
});

describe("PlanDays", () => {
  const onLog = vi.fn();
  beforeEach(() => onLog.mockClear());
  const row = (title: string) => screen.getAllByText(title)[0].closest("li")!;

  it("shows a done session grey and struck through, with the box ticked", () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const done = row("Long run");
    expect(within(done).getByText("Long run")).toHaveClass("line-through", "text-ink-muted");
    expect(done.querySelector("[data-look=done]")).toHaveClass("bg-sunken");
    expect(within(done).getByRole("img", { name: "Done" })).toBeInTheDocument();
    expect(within(done).getByText("Logged: 78 min · effort 6 · 14.2 km")).toHaveAttribute("data-sensitive");
  });

  it("highlights today under a TODAY line, with Start for the Log form", async () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const today = screen.getByRole("listitem", { current: "date" });
    expect(today).toHaveTextContent("TODAY");
    expect(today.querySelector(".today-hero")).not.toBeNull();
    const start = within(today).getByRole("button", { name: "Start" });
    expect(start).toHaveClass("min-h-11");
    await userEvent.click(start);
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }));
  });

  it("colours a planned block by its sport with a glow, and lets its box log it", async () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const climb = row("Bouldering");
    const block = climb.querySelector("[data-look=planned]") as HTMLElement;
    expect(block).toHaveClass("sport-block");
    expect(block.style.getPropertyValue("--sport")).toBe("var(--chart-climb)");
    expect(within(climb).getByText("90 min · effort 7")).toHaveAttribute("data-sensitive");
    const box = within(climb).getByRole("button", { name: "Log this: Bouldering" });
    expect(box).toHaveClass("size-11"); // 44 px
    await userEvent.click(box);
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  it("keeps skipped sessions grey and never red", () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const hills = row("Hills");
    expect(within(hills).getByText("Skipped")).toHaveClass("text-ink-muted");
    expect(hills.querySelector("[data-look=skipped]")).toHaveClass("bg-sunken");
    expect(hills.innerHTML).not.toMatch(/danger|red/);
  });

  it("shows a past session that wasn't done in grey, never red, and still offers to log it", () => {
    render(<PlanDays plan={makePlan()} today="2026-12-02" onLog={onLog} />);
    const tempo = row("Tempo run");
    expect(within(tempo).getByText("Not done")).toHaveClass("text-ink-muted");
    expect(within(tempo).getByText("Tempo run")).not.toHaveClass("line-through");
    expect(tempo.querySelector("[data-look=missed]")).toHaveClass("bg-sunken");
    expect(tempo.innerHTML).not.toMatch(/danger|red/);
    expect(within(tempo).getByRole("button", { name: "Log this: Tempo run" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/missed|failed|behind/i);
  });

  it("shows a rest day dashed, with a moon and 'Recovery counts'", () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const friday = screen.getByText("Fri").closest("li")!;
    expect(friday).toHaveTextContent("Rest");
    expect(friday).toHaveTextContent("Recovery counts");
    expect(friday.querySelector(".border-dashed")).not.toBeNull();
  });

  it("opens next week from its row", async () => {
    render(<PlanDays plan={makePlan()} today={TODAY} onLog={onLog} />);
    const toggle = screen.getByRole("button", { name: "Next week · taper, 2 sessions" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveClass("min-h-13");
    expect(screen.queryByText("Legs and core")).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(screen.getByRole("list", { name: "Next week" })).getByText("Legs and core")).toBeInTheDocument();
  });
});

describe("the Plan view's modes", () => {
  beforeEach(() => {
    api.getPlans.mockResolvedValue({ current: makePlan(), plans: [] });
    api.getGoals.mockResolvedValue([]);
  });

  it("opens on Days, and Weeks shows the week-by-week view", async () => {
    render(<PlanView />);
    const days = await screen.findByRole("radio", { name: "Days" });
    expect(days).toHaveAttribute("aria-checked", "true");
    expect(days).toHaveClass("min-h-11");
    expect(screen.getByRole("list", { name: "This week" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Weeks" }));
    expect(screen.getByRole("radiogroup", { name: "Week" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "This week" })).toBeNull();
  });
});

describe("the timeline's colours", () => {
  /** `share` of `a` mixed with `b` in sRGB, as color-mix does. */
  const mix = (a: string, b: string, share: number) =>
    `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)))
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")}`;

  it("keep the canvas-coloured icon at 3:1 or more on every sport block, top and bottom, in every theme", () => {
    for (const selector of Object.values(THEMES)) {
      const t = { ...tokens(":root"), ...tokens(selector) };
      for (const sport of ["chart-run", "chart-climb", "chart-strength", "chart-other"]) {
        expect(ratio(t.canvas, t[sport]), `${sport} top in ${selector}`).toBeGreaterThanOrEqual(3);
        expect(ratio(t.canvas, mix(t[sport], "#000000", 0.72)), `${sport} bottom in ${selector}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("put no colour values in the Days view: tokens only", () => {
    const source = readFileSync(join(__dirname, "..", "app", "plan", "plan-days.tsx"), "utf8");
    expect(source).not.toMatch(/["'`(\s]#[0-9a-f]{6}\b/i);
    expect(source).not.toMatch(/rgba?\(/);
  });
});
