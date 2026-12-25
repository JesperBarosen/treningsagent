import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type PlannedSession, type RuleProposal, type RuleSources } from "@/lib/api";

// Rule proposals: a paper the coach found, proposed as the source for a plan
// rule's number. The card in the chat, the Plan rules page, and the chips
// for an approved source.

vi.mock("next/navigation", () => ({
  usePathname: () => "/you/rules",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({
  getProfile: vi.fn(),
  sendChat: vi.fn(),
  decideRuleProposal: vi.fn(),
  getRuleProposals: vi.fn(),
  getResearchRules: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getPause: async () => ({ active: null, recent: null }),
}));

const { Chat } = await import("@/app/chat");
const { RulesView } = await import("@/app/you/rules/rules-view");
const { YouView } = await import("@/app/you/you-view");
const { approvedChip, chipFor, onePerPaper } = await import("@/lib/citations");
const { PaperSheet } = await import("@/components/paper-sheet");
const rpc = await import("@/components/rule-proposal-card");
const { WhySessionSheet, resetRulesCache } = await import("@/components/why-session-sheet");

const PROPOSAL: RuleProposal = {
  id: 1, rule: "max_weekly_run_increase", code: "L1b", value: 0.05, status: "pending",
  text: "weekly running distance at most 5% above the last full (not lighter) week",
  default_value: 0.1,
  default_text: "weekly running distance at most 10% above the last full (not lighter) week, a cautious default: the 10% rule itself isn't evidence-based. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit",
  pmid: "38000002", cite: "Lee 2024", title: "Weekly increases and running injuries", journal: "Br J Sports Med",
  year: 2024, grade: "single trial", link: "https://pubmed.ncbi.nlm.nih.gov/38000002/",
  quote: "Runners who added 5% a week had fewer injuries", reason: "You had a calf strain this autumn.",
  created_at: "2026-12-07T10:00:00Z", decided_at: null,
};
const APPROVED: RuleProposal = { ...PROPOSAL, status: "approved", decided_at: "2026-12-07T10:05:00Z" };
const RULES: RuleSources = {
  L1a: { text: "no planned run more than 10% longer than the longest run in the 30 days before it", sources: ["frandsen-2025:c1"] },
  L1b: {
    text: PROPOSAL.text, sources: ["pmid:38000002"],
    live: [{ id: "pmid:38000002", cite: "Lee 2024", title: PROPOSAL.title, journal: PROPOSAL.journal, year: 2024,
             grade: "single trial", link: PROPOSAL.link, quote: PROPOSAL.quote }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetRulesCache();
  api.getProfile.mockResolvedValue({ onboarding: "done", injuries: [], preferred_days: [] });
});

describe("the card in the chat", () => {
  async function chatWithProposal() {
    api.sendChat.mockResolvedValue({
      reply: "I found a trial. It waits for you.", history: [{ role: "user", content: "x" }, { role: "assistant", content: [] }],
      conversation_id: "c1", logged_sessions: [], rule_proposals: [PROPOSAL],
    });
    const user = userEvent.setup();
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Is 10% a week too much for me?{Enter}");
    return { user, card: await screen.findByRole("region", { name: "Weekly running: proposed source" }) };
  }

  it("shows the new rule, the rule now, the quote and the paper, and changes nothing until Approve", async () => {
    const { user, card } = await chatWithProposal();
    expect(card).toHaveTextContent("Plan rule · waiting for you");
    expect(card).toHaveTextContent("Weekly running Weekly running distance at most 5% above");
    expect(card).toHaveTextContent("Now: Weekly running distance at most 10% above");
    expect(card).toHaveTextContent("“Runners who added 5% a week had fewer injuries”");
    expect(card).toHaveTextContent("Lee 2024 · Br J Sports Med · 2024 · A single trial");
    expect(card).toHaveTextContent("not reviewed by us");
    expect(within(card).getByRole("link", { name: "Read it on PubMed" })).toHaveAttribute("href", PROPOSAL.link);
    expect(within(card).getByRole("link", { name: "All plan rules" })).toHaveAttribute("href", "/you/rules");
    expect(within(card).getByRole("button", { name: "Approve" })).toHaveClass("min-h-11");
    expect(within(card).getByRole("button", { name: "Not now" })).toHaveClass("min-h-11");
    expect(api.decideRuleProposal).not.toHaveBeenCalled();

    api.decideRuleProposal.mockResolvedValue(APPROVED);
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    expect(api.decideRuleProposal).toHaveBeenCalledWith(1, "approve");
    expect(await within(card).findByText("Plan rule · approved by you, not reviewed")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Stop using it" })).toBeInTheDocument();
    api.sendChat.mockResolvedValue({ reply: "ok", history: [], conversation_id: "c1", logged_sessions: [] });
    await user.type(screen.getByLabelText("Message"), "Thanks{Enter}");
    expect(JSON.stringify(api.sendChat.mock.calls.at(-1)![1])).toContain(
      "[User approved Lee 2024 (pmid:38000002) as the source for L1b",
    );
  });

  it("Not now closes the card, calls nothing and leaves the proposal pending", async () => {
    const { user, card } = await chatWithProposal();
    await user.click(within(card).getByRole("button", { name: "Not now" }));
    expect(api.decideRuleProposal).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Weekly running: proposed source" })).toBeNull();
    expect(screen.getByText(/Weekly running: source left for later/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plan rules" })).toHaveAttribute("href", "/you/rules");
    api.sendChat.mockResolvedValue({ reply: "ok", history: [], conversation_id: "c1", logged_sessions: [] });
    const before = api.sendChat.mock.calls.length;
    await user.type(screen.getByLabelText("Message"), "OK{Enter}");
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(before + 1));
    expect(JSON.stringify(api.sendChat.mock.calls.at(-1)![1])).not.toContain("chose not to use");
  });

  it("an error on Approve shows on the card, and a 409 says it changed", async () => {
    const { user, card } = await chatWithProposal();
    api.decideRuleProposal.mockRejectedValueOnce(new Error("offline"));
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("That didn't go through");
    api.decideRuleProposal.mockRejectedValueOnce(new ApiError("this proposal is rejected", 409));
    await user.click(within(card).getByRole("button", { name: "Approve" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("changed in the meantime");
  });

  describe("and \"Why this session?\" on another screen", () => {
    const RUN: PlannedSession = {
      id: 1, plan_id: 1, slot: 1, week: 1, sport: "running", title: "Easy run", date: "2026-12-22", target: {},
      notes: null, planned_effort: 3, planned_duration_min: 40, session_id: null,
    } as unknown as PlannedSession;
    const BEFORE: RuleSources = { L1b: { text: PROPOSAL.default_text!, sources: ["damsted-2018:c1"] } };

    async function readRule(text: RegExp) {
      const { unmount } = render(<WhySessionSheet session={RUN} kind={null} onClose={vi.fn()} />);
      // In the sheet only: the chat card holds the same sentence.
      const sheet = screen.getByRole("dialog", { name: "Why this session?" });
      expect(await within(sheet).findByText(text)).toBeInTheDocument();
      unmount();
    }

    it("shows the approved number right after Approve in the chat, and the default after Stop", async () => {
      api.getResearchRules.mockResolvedValue({ rules: BEFORE });
      await readRule(/at most 10% above/); // fills the cache
      const { user, card } = await chatWithProposal();
      api.decideRuleProposal.mockResolvedValue(APPROVED);
      api.getResearchRules.mockResolvedValue({ rules: RULES });
      await user.click(within(card).getByRole("button", { name: "Approve" }));
      await within(card).findByText("Plan rule · approved by you, not reviewed");
      await readRule(/^Weekly running distance at most 5% above/);

      api.decideRuleProposal.mockResolvedValue({ ...PROPOSAL, status: "rejected" });
      api.getResearchRules.mockResolvedValue({ rules: BEFORE });
      await user.click(within(card).getByRole("button", { name: "Stop using it" }));
      await within(card).findByText("Plan rule · not used");
      await readRule(/^Weekly running distance at most 10% above/);
    });

    it("reads the rules again after a 409, as the proposal was decided elsewhere", async () => {
      api.getResearchRules.mockResolvedValue({ rules: BEFORE });
      await readRule(/at most 10% above/);
      const { user, card } = await chatWithProposal();
      api.decideRuleProposal.mockRejectedValue(new ApiError("this proposal is approved", 409));
      api.getResearchRules.mockResolvedValue({ rules: RULES });
      await user.click(within(card).getByRole("button", { name: "Approve" }));
      await within(card).findByRole("alert");
      await readRule(/^Weekly running distance at most 5% above/);
    });
  });

  it("puts the coach's reason behind the discreet mode", async () => {
    const { card } = await chatWithProposal();
    expect(within(card).getByText("You had a calf strain this autumn.").closest("[data-sensitive]")).not.toBeNull();
  });
});

describe("the number in the quote (P20)", () => {
  const MARKED: RuleProposal = {
    ...PROPOSAL, quote_match: { start: 18, end: 20 }, quote_value: "5% increase",
  };
  const { RuleProposalCard } = rpc;

  function card(p: RuleProposal, row = false) {
    render(<RuleProposalCard proposal={p} onDecided={vi.fn()} row={row} />);
    return screen.getByRole("region", { name: "Weekly running: proposed source" });
  }

  it("marks the number with a bold mark and keeps the quote whole", () => {
    expect(PROPOSAL.quote.slice(18, 20)).toBe("5%");
    const c = card(MARKED);
    const mark = within(c).getByText("5%");
    expect(mark.tagName).toBe("MARK");
    expect(mark).toHaveClass("font-semibold", "bg-accent-soft", "text-ink");
    expect(c).toHaveTextContent("“Runners who added 5% a week had fewer injuries”");
    expect(mark.className).not.toMatch(/#|\[/);
  });

  it("asks the user to judge the sentence, near Approve, and does not claim it was checked", () => {
    const c = card(MARKED);
    const line = within(c).getByText(/Check that the sentence says what the rule above says \(5% increase\)/);
    expect(line).toHaveTextContent("We only checked that the number is there.");
    expect(line.textContent).not.toMatch(/verified|confirmed/i);
    const approve = within(c).getByRole("button", { name: "Approve" });
    expect(line.compareDocumentPosition(approve) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the plain quote, never throws, for null or bad offsets", () => {
    for (const quote_match of [null, undefined, { start: 5, end: 5 }, { start: -1, end: 3 }, { start: 30, end: 999 },
      { start: 9, end: 4 }, { start: 1.5, end: 3 }]) {
      const { unmount } = render(
        <RuleProposalCard proposal={{ ...PROPOSAL, quote_match, quote_value: "5% increase" }} onDecided={vi.fn()} />,
      );
      const c = screen.getByRole("region", { name: "Weekly running: proposed source" });
      expect(c.querySelector("mark")).toBeNull();
      expect(c).toHaveTextContent("“Runners who added 5% a week had fewer injuries”");
      expect(c).toHaveTextContent("We did not check that.");
      unmount();
    }
  });

  it("keeps the mark when the quote is long: nothing is clamped", () => {
    const long = `${"Runners trained hard. ".repeat(30)}They added 5% a week.`;
    const at = long.indexOf("5%");
    const c = card({ ...MARKED, quote: long, quote_match: { start: at, end: at + 2 } });
    expect(within(c).getByText("5%").tagName).toBe("MARK");
    expect(c.querySelector("blockquote")!.className).not.toMatch(/line-clamp|truncate|overflow/);
  });

  it("marks the whole piece the coach named, not the same number earlier in the quote", () => {
    const quote = "Of 48 runners 40 per cent were women, and volume was cut by 20% in week 1 and 40 to 60% in week 2";
    const start = quote.indexOf("40 to 60%");
    const c = card({ ...MARKED, quote, quote_match: { start, end: start + 9 }, quote_value: "40% cut" });
    const marks = c.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent(/^40 to 60%$/);
    expect(marks[0].previousSibling).toHaveTextContent(/in week 1 and$/);
    expect(c).toHaveTextContent(`“${quote}”`);
  });

  it("marks the number in an approved row without a check line", () => {
    const c = card({ ...MARKED, status: "approved", in_use: true }, true);
    expect(within(c).getByText("5%").tagName).toBe("MARK");
    expect(c).not.toHaveTextContent("Check that the sentence");
  });

  it("marks it on You → Plan rules too", async () => {
    api.getRuleProposals.mockResolvedValue({ pending: [MARKED], approved: [], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    render(<RulesView />);
    const c = await screen.findByRole("region", { name: "Weekly running: proposed source" });
    expect(within(c).getByText("5%").tagName).toBe("MARK");
    expect(c).toHaveTextContent("Check that the sentence says what the rule above says (5% increase)");
  });
});

describe("You → Plan rules", () => {
  it("is a row on You", () => {
    render(<YouView />);
    expect(screen.getByRole("link", { name: /Plan rules/ })).toHaveAttribute("href", "/you/rules");
  });

  it("lists what waits, what is in use and every rule, and reloads after a decision", async () => {
    api.getRuleProposals.mockResolvedValue({ pending: [PROPOSAL], approved: [], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: { L1a: RULES.L1a } });
    const user = userEvent.setup();
    render(<RulesView />);
    expect(await screen.findByRole("heading", { name: "Waiting for you (1)" })).toBeInTheDocument();
    expect(screen.getByText(/From the research library: 1 finding/)).toBeInTheDocument();

    api.decideRuleProposal.mockResolvedValue(APPROVED);
    api.getRuleProposals.mockResolvedValue({ pending: [], approved: [APPROVED], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: RULES });
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("heading", { name: "Sources you approved" })).toBeInTheDocument();
    expect(screen.getByText("Nothing waiting.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Source you approved: Lee 2024")).toBeInTheDocument();
    expect(screen.getByText("Plan rule · approved by you, not reviewed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop using it" })).toBeInTheDocument();
    expect(api.getRuleProposals).toHaveBeenCalledTimes(2);
  });

  it("keeps a proposal pending after Not now in the chat: Don't use rejects it here", async () => {
    api.getRuleProposals.mockResolvedValue({ pending: [PROPOSAL], approved: [], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    api.decideRuleProposal.mockResolvedValue({ ...PROPOSAL, status: "rejected" });
    const user = userEvent.setup();
    render(<RulesView />);
    await screen.findByRole("heading", { name: "Waiting for you (1)" });
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    api.getRuleProposals.mockResolvedValue({ pending: [], approved: [], decided: [{ ...PROPOSAL, status: "rejected" }] });
    await user.click(screen.getByRole("button", { name: "Don't use" }));
    expect(api.decideRuleProposal).toHaveBeenCalledWith(1, "reject");
    expect(await screen.findByText("Not used")).toBeInTheDocument();
  });

  it("empty state has one action, to the coach", async () => {
    api.getRuleProposals.mockResolvedValue({ pending: [], approved: [], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    render(<RulesView />);
    expect(await screen.findByRole("link", { name: "Ask the coach" })).toHaveAttribute("href", "/coach");
  });

  it("shows an approved row outside the range as not in use", async () => {
    api.getRuleProposals.mockResolvedValue({
      pending: [], approved: [], decided: [{ ...APPROVED, in_use: false }],
    });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    render(<RulesView />);
    const earlier = await screen.findByRole("region", { name: "Earlier" });
    expect(earlier).toHaveTextContent("Not in use: outside the allowed range");
    expect(earlier).not.toHaveTextContent("approved by you");
  });

  it("on a 409, reloads the list and says it changed", async () => {
    api.getRuleProposals.mockResolvedValue({ pending: [PROPOSAL], approved: [], decided: [] });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    api.decideRuleProposal.mockRejectedValue(new ApiError("this proposal is rejected, so it can't be approved now", 409));
    const user = userEvent.setup();
    render(<RulesView />);
    const approve = await screen.findByRole("button", { name: "Approve" });
    api.getRuleProposals.mockResolvedValue({ pending: [], approved: [], decided: [{ ...PROPOSAL, status: "rejected" }] });
    await user.click(approve);
    expect(await screen.findByRole("status")).toHaveTextContent("That changed in the meantime");
    expect(await screen.findByText("Not used")).toBeInTheDocument();
    expect(api.getRuleProposals).toHaveBeenCalledTimes(2);
  });

  it("shows earlier decisions", async () => {
    api.getRuleProposals.mockResolvedValue({
      pending: [], approved: [], decided: [{ ...PROPOSAL, status: "replaced" }],
    });
    api.getResearchRules.mockResolvedValue({ rules: {} });
    render(<RulesView />);
    const earlier = await screen.findByRole("region", { name: "Earlier" });
    expect(earlier).toHaveTextContent("Weekly running Lee 2024");
    expect(earlier).toHaveTextContent("Replaced");
  });

  it("says when it can't load, with a retry", async () => {
    api.getRuleProposals.mockRejectedValue(new Error("boom"));
    api.getResearchRules.mockResolvedValue({ rules: {} });
    render(<RulesView />);
    expect(await screen.findByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });
});

describe("chips for an approved source", () => {
  it("say a paper sets a number only when the coach proposes it and you approve", () => {
    render(<PaperSheet citation={chipFor("pmid:1", [{ ...RULES.L1b.live![0], id: "pmid:1" }].map((l) => ({ ...approvedChip(l), approved: false })))} onClose={() => {}} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("only if the coach proposes it for a plan rule and you approve it");
  });

  it("show the paper's cite, marked live and approved", () => {
    const chip = chipFor("pmid:38000002", RULES.L1b.live!.map(approvedChip));
    expect(chip).toMatchObject({ cite: "Lee 2024", live: true, approved: true, grade: "single trial" });
  });

  it("count each live paper as its own paper", () => {
    expect(onePerPaper(["pmid:1", "pmid:2", "bosquet-2007:c1", "bosquet-2007:c2"])).toEqual([
      "pmid:1", "pmid:2", "bosquet-2007:c1",
    ]);
  });

  it("open a sheet that says Approved by you, not reviewed", () => {
    const chip = chipFor("pmid:38000002", RULES.L1b.live!.map(approvedChip));
    render(<PaperSheet citation={chip} onClose={() => {}} />);
    const sheet = screen.getByRole("dialog", { name: "Lee 2024" });
    expect(sheet).toHaveTextContent("Approved by you, not reviewed");
    expect(sheet).toHaveTextContent("You approved it as the source for a plan rule.");
  });
});
