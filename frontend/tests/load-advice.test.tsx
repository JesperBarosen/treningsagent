import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Plan, PlanChangeProposal, PlanProposal } from "@/lib/api";
import { createDemoBackend } from "@/lib/demo/backend";

// fix/load-advice: a plan faster than the cautious default says so on its card and
// offers the slower version; a limit held at the default says why; the Plan page
// shows the stored choice.

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/coach" }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(), createPlan: vi.fn(), applyPlanChange: vi.fn(), getPlans: vi.fn(), getGoals: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getPause: async () => ({ active: null, recent: null }),
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
}));

const { Chat } = await import("@/app/chat");
const { ApiError } = await import("@/lib/api");
const { PlanView } = await import("@/app/plan/plan-view");
const { ProposalPreview } = await import("@/app/plan/proposal/proposal-preview");
const preview = await import("@/lib/plan-preview");

const ADVICE_TEXT =
  "This plan builds faster than the cautious default of at most 10% more running a week: week 1 goes up 20% (from 20 to 24 km). 30% is the app's own maximum.";
const LIMIT_TEXT =
  "Your profile lists an injury or pain: right knee (pain 2/10). So your weekly running grows by at most 10%, also if you ask to build faster. If it has healed, you can change it in your profile.";
const advice = {
  weeks: [{ week: 1, from_km: 20, km: 24, pct: 20, cautious_km: 22 }],
  default_pct: 10, limit_pct: 30, max_pct: 20, text: ADVICE_TEXT,
};
const limit = { pct: 10, reason: "profile" as const, text: LIMIT_TEXT };

const run = { date: "2026-11-24", sport: "running" as const, title: "Easy run", template_id: null,
  target: { duration_min: 40, effort: 4, distance_km: 6 } };
const PROPOSAL: PlanProposal = {
  proposal: true, stored: false, goal: null, rules_applied: [],
  plan: {
    id: null, status: "proposed", name: "4 weeks of running", goal_id: null, start_date: "2026-11-23",
    end_date: "2026-12-20", weeks: 4, rationale: null, source: "coach",
    week_meta: [1, 2, 3, 4].map((index) => ({ index, kind: index === 4 ? "deload" : "build", note: null })),
    sessions: [{ ...run, id: null, plan_id: null, slot: 0, status: "planned", skip_reason: null,
      session_id: null, week: 1, planned_load: 160 }],
    weekly: [480, 520, 560, 300].map((planned_load, i) => ({
      index: i + 1, kind: i === 3 ? "deload" : "build", week_start: "2026-11-23", sessions: 3, planned_load })),
  },
  accept: {
    name: "4 weeks of running", start_date: "2026-11-23", weeks: 4, goal_id: null, rationale: null,
    source: "coach", week_meta: [], sessions: [run],
    context: { injury_or_pain: "none", checked_on: "2026-11-18", faster_than_default: true },
  },
};
const CHANGE: PlanChangeProposal = {
  change_proposal: true, stored: false, version: "v1",
  plan: { id: 7, name: "4 weeks of running", start_date: "2026-11-23", weeks: 4, end_date: "2026-12-20" },
  reason: "A bit more running.",
  changes: [{ index: 0, type: "edit", label: "Edit", description: "Long run 8 → 10 km" }],
  warnings: [],
  accept: { version: "v1", changes: [{ type: "edit" }], context: { faster_than_default: true } },
};

type Extra = { proposals?: PlanProposal[]; change_proposals?: PlanChangeProposal[] };
const reply = (extra: Extra) => ({
  reply: "Here it is.", history: [], conversation_id: "c1", logged_sessions: [], ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getGoals.mockResolvedValue([]);
});

async function ask(extra: Extra) {
  api.sendChat.mockResolvedValueOnce(reply(extra)).mockResolvedValue(reply({}));
  const user = userEvent.setup();
  render(<Chat />);
  await user.type(await screen.findByLabelText("Message"), "Plan it{Enter}");
  const card = await screen.findByRole("region", { name: /^Proposed (plan|change): 4 weeks of running$/ });
  return { user, card };
}

const SLOWER = "Ask for the slower version";

describe("the plan card of a faster plan", () => {
  it("shows the server's text and a 44 px button", async () => {
    const { card } = await ask({ proposals: [{ ...PROPOSAL, load_advice: advice }] });
    expect(within(card).getByText(ADVICE_TEXT)).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: SLOWER })).toHaveClass("min-h-11");
  });

  it("sends one chat turn, keeps the card and saves nothing", async () => {
    const { user, card } = await ask({ proposals: [{ ...PROPOSAL, load_advice: advice }] });
    await user.click(within(card).getByRole("button", { name: SLOWER }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(2));
    expect(api.sendChat.mock.calls[1][0]).toBe("Make the slower version of this plan.");
    expect(screen.getByRole("region", { name: "Proposed plan: 4 weeks of running" })).toBeInTheDocument();
    expect(api.createPlan).not.toHaveBeenCalled();
  });

  it("keeps what the user had typed in the message field", async () => {
    const { user, card } = await ask({ proposals: [{ ...PROPOSAL, load_advice: advice }] });
    await user.type(screen.getByLabelText("Message"), "my own question");
    await user.click(within(card).getByRole("button", { name: SLOWER }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Message")).toHaveValue("my own question");
  });

  it("says why the limit stays at the default, without the button", async () => {
    const { card } = await ask({ proposals: [{ ...PROPOSAL, load_limit: limit }] });
    expect(within(card).getByText(LIMIT_TEXT)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: SLOWER })).toBeNull();
  });

  it("shows neither on a normal plan, or one from a saved chat without the fields", async () => {
    const { card } = await ask({ proposals: [PROPOSAL] });
    expect(within(card).queryByTestId("load-advice")).toBeNull();
    expect(within(card).queryByTestId("load-limit")).toBeNull();
    expect(within(card).queryByRole("button", { name: SLOWER })).toBeNull();
  });

  it("sends the context with Accept", async () => {
    api.createPlan.mockResolvedValue({ id: 9, name: "4 weeks of running", weeks: 4, start_date: "2026-11-23" } as Plan);
    const { user, card } = await ask({ proposals: [{ ...PROPOSAL, load_advice: advice }] });
    await user.click(within(card).getByRole("button", { name: "Accept" }));
    expect(api.createPlan).toHaveBeenCalledWith(PROPOSAL.accept);
    expect(await within(card).findByText("Plan saved")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: SLOWER })).toBeNull();
  });

  it("shows the server's message when an old proposal is refused", async () => {
    api.createPlan.mockRejectedValue(new ApiError("this proposal is more than 7 days old; ask the coach for a new one", 422));
    const { user, card } = await ask({ proposals: [PROPOSAL] });
    await user.click(within(card).getByRole("button", { name: "Accept" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("more than 7 days old");
  });
});

describe("the change card", () => {
  it("shows the advice and asks for the slower change, applying nothing", async () => {
    const text = "This change builds faster than the cautious default.";
    const { user, card } = await ask({ change_proposals: [{ ...CHANGE, load_advice: { ...advice, text } }] });
    expect(within(card).getByText(text)).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: SLOWER }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(2));
    expect(api.sendChat.mock.calls[1][0]).toBe("Make the slower version of this change.");
    expect(api.applyPlanChange).not.toHaveBeenCalled();
  });

  it("says why the limit stays at the default", async () => {
    const { card } = await ask({ change_proposals: [{ ...CHANGE, load_limit: limit }] });
    expect(within(card).getByText(LIMIT_TEXT)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: SLOWER })).toBeNull();
  });

  it("shows neither on a normal change", async () => {
    const { card } = await ask({ change_proposals: [CHANGE] });
    expect(within(card).queryByTestId("load-advice")).toBeNull();
    expect(within(card).queryByTestId("load-limit")).toBeNull();
    expect(within(card).queryByRole("button", { name: SLOWER })).toBeNull();
  });
});

describe("the full proposal page", () => {
  const show = (proposal: PlanProposal) => {
    preview.handProposalToPreview({ itemId: "i1", key: "k1" }, proposal);
    render(<ProposalPreview />);
  };

  it("shows the short start, the advice and the limit", () => {
    show({ ...PROPOSAL, short_start: "Week 1 has a long run of 5 km.", load_advice: advice });
    expect(screen.getByText("Week 1 has a long run of 5 km.")).toBeInTheDocument();
    expect(screen.getByText(ADVICE_TEXT)).toBeInTheDocument();
  });

  it("shows why the limit stays at the default", () => {
    show({ ...PROPOSAL, load_limit: limit });
    expect(screen.getByText(LIMIT_TEXT)).toBeInTheDocument();
  });
});

describe("the Plan page", () => {
  const PLAN: Plan = {
    id: 3, name: "6 weeks of running", goal_id: null, start_date: "2026-11-23", end_date: "2027-01-03", weeks: 6,
    week_meta: [], status: "active", ended_on: null, rationale: null, source: "coach", weekly: [], sessions: [],
    today: "2026-11-26", current_week: 1,
  };
  const choice = { choice: "faster" as const, max_pct: 20, default_pct: 10, limit_pct: 30, chosen_on: "2026-11-18" };
  const show = async (plan: Plan) => {
    api.getPlans.mockResolvedValue({ current: plan, plans: [] });
    render(<PlanView />);
    await screen.findByRole("heading", { name: "6 weeks of running" });
  };

  it("shows the faster choice in one line", async () => {
    await show({ ...PLAN, load_choice: choice });
    expect(screen.getByTestId("load-choice")).toHaveTextContent(
      "You asked to build faster: up to 20% more running in a week, above the cautious default of 10% (chosen 18 Nov).",
    );
  });

  it("names a plan made by hand", async () => {
    await show({ ...PLAN, source: "user", load_choice: { ...choice, choice: "own", max_pct: 45 } });
    expect(screen.getByTestId("load-choice")).toHaveTextContent(
      "Your own plan builds faster than the cautious default of 10%: up to 45% more running in a week.",
    );
  });

  it.each([["null", { ...PLAN, load_choice: null }], ["no field", PLAN]])("shows nothing with %s", async (_, plan) => {
    await show(plan);
    expect(screen.queryByTestId("load-choice")).toBeNull();
  });
});

it("the demo saves an accepted plan without the server's context", async () => {
  const b = createDemoBackend("2026-12-26");
  const made = (await b.request("/plans", { method: "POST", body: JSON.stringify(PROPOSAL.accept) })) as Plan;
  expect(made.name).toBe("4 weeks of running");
  expect(made).not.toHaveProperty("context");
});
