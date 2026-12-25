// E3 (docs/sessions/okt-8.md): the codes of the plan rules (L1a, L2b, P31) are
// for the code and the coach. A user reads the rule in words, also when the
// server's own text has a code in it.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanChangeProposal, PlanProposal, RuleProposal } from "@/lib/api";

vi.mock("next/navigation", () => ({ usePathname: () => "/plan", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getRuleProposals: vi.fn(), getResearchRules: vi.fn(), createPlan: vi.fn(), decideRuleProposal: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { ApiError } = await import("@/lib/api");
const { PlanChangeCard } = await import("@/components/plan-change-card");
const { PlanProposalCard } = await import("@/components/plan-proposal-card");
const { RuleProposalCard } = await import("@/components/rule-proposal-card");
const { RulesView } = await import("@/app/you/rules/rules-view");
const { ProposalPreview } = await import("@/app/plan/proposal/proposal-preview");
const { Markdown } = await import("@/lib/markdown");
const { handProposalToPreview } = await import("@/lib/plan-preview");

const CODE = /\b[LP]\d{1,2}[a-c]?\b/;
/** Every text and every name on the page, for eyes and for a screen reader. */
const everything = () =>
  [document.body.textContent, ...[...document.querySelectorAll("[aria-label], [title]")].map((e) => `${e.getAttribute("aria-label")} ${e.getAttribute("title")}`)].join("\n");

const RATIONALE = "Runs grow at most 10% (L1a, P31); week 4 is lighter (L2, P27). Most of it stays easy (L8).";
const REFUSED = "week 2 has 20 km, more than 10% above week 1 (L1b, P29/P30), and the long run is too long (L1a, P31 (Frandsen 2025))";
const CHANGE = {
  proposal: true, stored: false, reason: "Your calf hurts, so L1a holds.", plan: { id: 3, name: "6 weeks" }, because: null,
  changes: [{ index: 0, type: "lighter", label: "Lighter", description: "Week 3 gets less volume (L2)" }],
  warnings: [
    "How much lighter has no sourced number yet (L2b, needs source): this is the coach's own guess.",
    "Week 3 goes 12% above the last full week (L1b).", "This goes past L1b.",
  ],
  rule_sources: { L1b: ["damsted-2019:c1"] },
} as unknown as PlanChangeProposal;
const PLAN = {
  proposal: true, stored: false, goal: null, rules_applied: ["L1a: x"], short_start: "Week 1 stays short (L1a).",
  load_advice: { text: "Week 2 grows by 20% (L1b)." },
  plan: { id: null, status: "proposed", name: "4 weeks", goal_id: null, start_date: "2026-11-23", end_date: "2026-12-20", weeks: 4, rationale: RATIONALE,
    source: "coach", week_meta: [], sessions: [], weekly: [], weekly_running_km: [] },
  accept: {},
} as unknown as PlanProposal;
const RULE = {
  id: 1, rule: "max_weekly_run_increase", code: "L1b", value: 0.05, status: "pending", text: "weekly running at most 5% up", default_text: "weekly running at most 10% up",
  quote: "5% a week", quote_match: null, cite: "Lee 2024", title: "Running", journal: "BJSM", year: 2024, grade: "trial", reason: "Closer to L1b's limit.", link: "https://example.org",
} as unknown as RuleProposal;

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

describe("no rule code reaches the user", () => {
  it("on a plan change, whose warnings keep their sources", () => {
    render(<PlanChangeCard proposal={CHANGE} status="open" onAccept={vi.fn()} onDismiss={vi.fn()} onCite={vi.fn()} />);
    expect(everything()).not.toMatch(CODE);
    expect(everything()).not.toMatch(/needs source/);
    expect(screen.getByText(/goes 12% above the last full week \(the rule for weekly running\)/)).toBeInTheDocument();
    expect(screen.getAllByTestId("citation-chip").length).toBeGreaterThan(0);
  });

  it("on a proposed plan, also in what the server answers when it refuses", async () => {
    render(<PlanProposalCard proposal={PLAN} status="open" onAccept={() => Promise.reject(new ApiError(REFUSED, 422))} onDismiss={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Frandsen 2025");
    expect(everything()).not.toMatch(CODE);
    expect(screen.getByText(/Runs grow at most 10%/)).toHaveTextContent("the rule for the longest run");
  });

  it("on the proposed plan's own page", async () => {
    api.createPlan.mockRejectedValue(new ApiError(REFUSED, 422));
    handProposalToPreview({ itemId: "i", key: "k" }, PLAN);
    render(<ProposalPreview />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("week 2 has 20 km");
    expect(everything()).not.toMatch(CODE);
  });

  it("on a proposed source and on Plan rules", async () => {
    const { unmount } = render(<RuleProposalCard proposal={RULE} onDecided={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Weekly running: proposed source" })).toBeInTheDocument();
    expect(everything()).not.toMatch(CODE);
    unmount();
    api.getRuleProposals.mockResolvedValue({ pending: [RULE], approved: [], decided: [{ ...RULE, id: 2, status: "rejected" }] });
    api.getResearchRules.mockResolvedValue({ rules: { L1a: { text: "no run over 10% longer", sources: ["x-2020:c1"] }, L8: { text: "most running is easy", sources: [] } } });
    render(<RulesView />);
    expect(await screen.findByText("Longest run")).toBeInTheDocument();
    expect(screen.getByText("Easy running")).toBeInTheDocument();
    expect(everything()).not.toMatch(CODE);
  });

  it("in the coach's words on the screen", () => {
    render(<Markdown text={"Your week stays inside the limits (rules L1a and L1b). **L2** gives a lighter week."} />);
    expect(everything()).not.toMatch(CODE);
    expect(screen.getByText(/stays inside the limits/)).toHaveTextContent("(the rule for the longest run and the rule for weekly running)");
  });
});
