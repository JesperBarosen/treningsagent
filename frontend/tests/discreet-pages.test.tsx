// The eye (lib/discreet.ts) hides every personal number on Today, Plan, a
// proposed plan, Coach and the break page: any text with a digit that is not a date or
// the plan's calendar must be inside data-sensitive.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Goal, NoteProposal, Plan, PlanChangeProposal, PlannedSession, PlanProposal, ProfileUpdate } from "@/lib/api";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("@/lib/chat-storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/chat-storage")>()), loadChat: () => chat }));
const chat = vi.hoisted(() => ({
  items: [{ role: "agent", changes: [{ status: "open", proposal: { changes: [{ description: "Make the long run 19 → 15 km" }], reason: "" } }] }],
}));
const api = vi.hoisted(() => ({
  getPlans: vi.fn(), getGoals: vi.fn(), getTrainingLoad: vi.fn(), getSessions: vi.fn(), getPause: vi.fn(), createPlan: vi.fn(),
  getProfile: vi.fn(async () => { throw new Error("not under test"); }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { ApiError } = await import("@/lib/api");
const { Chat } = await import("@/app/chat");
const { TodayView } = await import("@/app/today/today-view");
const { PlanView } = await import("@/app/plan/plan-view");
const { ProposalPreview } = await import("@/app/plan/proposal/proposal-preview");
const { BreakView } = await import("@/app/you/break/break-view");
const { handProposalToPreview } = await import("@/lib/plan-preview");
const { PAIN_LINE } = await import("@/components/pain-line");

const TODAY = "2026-12-24";
const planned = (p: Partial<PlannedSession>): PlannedSession => ({
  id: 1, plan_id: 9, date: TODAY, slot: 0, sport: "running", template_id: null, title: "Easy run",
  target: { distance_km: 10, duration_min: 57, effort: 4, workout: "4 x 20 s strides" },
  status: "planned", skip_reason: null, session_id: null, week: 6, planned_load: null, state: "today", done: null, ...p,
});
const logged = (id: number, date: string) => ({ id, sport: "running", date, duration_min: 50, effort: 4, distance_km: 9 });
/** Seven days a week, all done, so there is a streak and a count. */
const past = Array.from({ length: 38 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 10, 16 + i)).toISOString().slice(0, 10);
  return planned({ id: 100 + i, date, week: Math.floor(i / 7) + 1, state: "done", done: logged(100 + i, date) });
});
const PLAN: Plan = {
  id: 9, name: "Half marathon", goal_id: 3, start_date: "2026-11-16", end_date: "2027-02-07", weeks: 12, week_meta: [], status: "active",
  ended_on: null, rationale: null, source: "coach", today: TODAY, current_week: 6,
  sessions: [...past, planned({}), planned({ id: 2, date: "2026-12-27", state: "upcoming", title: "Long run", target: { distance_km: 19 } })],
  weekly: [{ week_start: "2026-12-21", planned_load: 1450, sessions: 7 }], load_now: { text: "This week is 21% above the last four." },
  load_choice: { choice: "faster", max_pct: 20.8, default_pct: 10, limit_pct: 30, chosen_on: "2026-12-01" },
} as unknown as Plan;
const GOAL: Goal = {
  id: 3, kind: "run_pace", band: "over_15km", target_pace: 5.5, start_pace: null, target_date: "2027-02-07", status: "active",
  achieved_on: null, created_on: "2026-11-01", overdue: false,
  progress: { start_pace: null, now_pace: 6, target_pace: 5.5, fraction: null, reached_on: null },
} as unknown as Goal;
const PROPOSAL = {
  proposal: true, stored: false, goal: GOAL, rules_applied: [], short_start: "Week 1 stays at 20 km.", load_advice: { text: "Week 2 grows by 20%." },
  context: { user_said: ["I ran 30 km last week"] },
  plan: { ...PLAN, id: null, status: "proposed", rationale: "Week 1 builds on your 18 km long run.", weekly_running_km: [] },
  accept: {},
} as unknown as PlanProposal;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  localStorage.clear();
  sessionStorage.clear();
  api.getPlans.mockResolvedValue({ current: PLAN, plans: [] });
  api.getGoals.mockResolvedValue([GOAL]);
  api.getSessions.mockResolvedValue([logged(1, "2026-12-22"), logged(2, "2026-12-15")]);
  api.getTrainingLoad.mockResolvedValue({ weekly: [{ week_start: "2026-12-21", load: 900, sessions: 3 }] });
  api.getPause.mockResolvedValue({ active: null, recent: null });
});
afterEach(() => vi.useRealTimers());

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
/** Dates and the plan's own calendar say nothing about how someone trains. */
const CALENDAR = [
  new RegExp(`\\d{1,2}(?: ${MONTH})?\\s*–\\s*\\d{1,2} ${MONTH}`, "g"), new RegExp(`\\b\\d{1,2} ${MONTH}(?: \\d{4})?`, "g"),
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}\b/g, /\bWeek \d+(?: of \d+)?/gi, /\b\d+ weeks?(?: left)?\b(?! on plan)/g, /\b\d+ days? (?:left|to)\b/g,
];

/** Visible texts with a digit that the eye does not hide. */
function readable(): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement!;
    if (el.closest("[data-sensitive], .sr-only, script, style")) continue;
    if (n.textContent === PAIN_LINE) continue; // the same for everyone: its number is the ambulance
    // The countdown to the goal's date is the calendar too.
    if (el.closest('[data-big-number="hero"]')?.textContent?.includes("to your goal")) continue;
    // The number of a day or of a week under its bar.
    if (/^\d{1,2}$/.test(n.textContent!) && el.closest('[aria-hidden="true"]')) continue;
    // React splits "{a} of {b}" in pieces: judge the whole of the element's own text.
    const whole = CALENDAR.reduce((t, re) => t.replace(re, ""), [...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(""));
    if (/\d/.test(whole)) out.push(whole.trim());
  }
  return [...new Set(out)];
}

describe("with the eye on, no personal number can be read", () => {
  it("on Today", async () => {
    render(<TodayView />);
    expect(await screen.findByText(/The coach suggests/)).toBeInTheDocument();
    expect(screen.getByText(/weeks on plan/)).toBeInTheDocument();
    expect(readable()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: /km at 5:30/ }));
    expect(await screen.findByRole("dialog", { name: /km at 5:30/ })).toBeInTheDocument();
    expect(readable()).toEqual([]);
  });

  it("on a rest day", async () => {
    api.getPlans.mockResolvedValue({ current: { ...PLAN, sessions: PLAN.sessions.filter((s) => s.date !== TODAY) }, plans: [] });
    render(<TodayView />);
    expect(await screen.findByText(/the longest week/)).toBeInTheDocument();
    expect(readable()).toEqual([]);
  });

  it("on Plan", async () => {
    render(<PlanView />);
    expect(await screen.findByText(/than last week/)).toBeInTheDocument();
    expect(screen.getByText(/A week counts when/)).toBeInTheDocument();
    expect(readable()).toEqual([]);
  });

  it("on a proposed plan, also in the server's refusal", async () => {
    api.createPlan.mockRejectedValue(new ApiError("week 2 has 20 km", 422));
    handProposalToPreview({ itemId: "i", key: "k" }, PROPOSAL);
    render(<ProposalPreview />);
    screen.getByRole("button", { name: "Accept" }).click();
    expect(await screen.findByRole("alert")).toHaveTextContent("20 km");
    expect(screen.getByText(/I ran 30 km/)).toBeInTheDocument();
    expect(readable()).toEqual([]);
  });

  it("on Coach: an answer, its sources and every card", async () => {
    const agent = {
      id: "a", role: "agent" as const,
      text: "13 s faster per km than a month ago. You ran 42 km. [[bell-2023:c1]]",
      citations: [{ claim_id: "bell-2023:c1", cite: "Bell et al.", paper_key: "bell-2023", evidence: "moderate" as const }],
      logged: [{ id: 5, sport: "running" as const, date: TODAY, duration_min: 47, effort: 4, distance_km: 8 }],
      drafts: [{ key: "d", status: "open" as const, draft: { sport: "running" as const, date: TODAY, duration_min: 51, effort: 6 } }],
      proposals: [{ key: "p", status: "open" as const, proposal: PROPOSAL }],
      profileUpdates: [{ key: "u", status: "open" as const, update: { changes: { sessions_per_week: 4 }, before: { sessions_per_week: 3 } } as unknown as ProfileUpdate }],
      notes: [{ key: "n", status: "open" as const, proposal: { note: { text: "Knee hurts after 12 km", observed_on: TODAY } } as unknown as NoteProposal }],
      changes: [{ key: "c", status: "open" as const, proposal: {
        change_proposal: true, stored: false, version: "v", plan: { id: 7, name: "Half marathon", start_date: TODAY, weeks: 6, end_date: TODAY },
        reason: "You ran 42 km last week.", changes: [{ index: 0, type: "lighter", label: "Lighter", description: "Easy run 40 to 30 min" }],
        warnings: ["Your week goes from 30 to 41 km."], accept: { version: "v", changes: [{}], context: {} } } as unknown as PlanChangeProposal }],
    };
    const { items } = chat;
    Object.assign(chat, { items: [{ id: "u", role: "user", text: "I ran 42 km" }, agent], history: [{ role: "user", content: "x" }], conversationId: "c1", stored: true, saved: false,
      waiting: [{ ...agent, id: "w", text: "", logged: [], drafts: [], proposals: [], profileUpdates: [], notes: [], changes: [{ ...agent.changes[0], key: "cw", proposal: { ...agent.changes[0].proposal, changes: [{ index: 0, type: "lighter", label: "Lighter", description: "Make the long run 19 to 15 km" }] } }] }] });
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    render(<Chat />);
    expect(await screen.findByRole("region", { name: "Where it comes from" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Proposed plan/ })).toBeInTheDocument();
    expect(screen.getByText("Your week goes from 30 to 41 km.")).toBeInTheDocument();
    expect(screen.getByText(/Change waiting: make the long run 19 to 15 km/)).toBeInTheDocument();
    expect(readable()).toEqual([]);
    Object.assign(chat, { items, history: undefined, conversationId: undefined, stored: undefined, saved: undefined, waiting: undefined });
  });

  it("on the break page, with an answer for the pain and with a break on", async () => {
    const { unmount } = render(<BreakView />);
    (await screen.findByRole("radio", { name: "Injury" })).click();
    const slider = (await screen.findByRole("slider")) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "4" } });
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(readable()).toEqual([]);
    unmount();
    api.getPause.mockResolvedValue({ active: { id: 1, start_date: "2026-12-20", planned_end: "2027-01-03", ended_on: null, reason: "injury", body_part: "knee", pain: 4, note: null, resume_choice: null }, recent: null });
    render(<BreakView />);
    expect(await screen.findByRole("region", { name: "On a break" })).toBeInTheDocument();
    expect(readable()).toEqual([]);
  });
});
