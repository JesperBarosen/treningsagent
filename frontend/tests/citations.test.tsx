import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaperSheetData, PlanChangeProposal, PlannedSession, PlanProposal } from "@/lib/api";

// Citation chips, the paper sheet, sources on plan cards and "Why this
// session?" (#171, docs/research-library.md 7.2).

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(),
  getSessions: vi.fn(),
  getPlans: vi.fn(),
  getResearchClaim: vi.fn(),
  getResearchRules: vi.fn(),
  suggestPaper: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getGoals: () => Promise.reject(new Error("not under test")),
  getProfile: () => Promise.reject(new Error("not under test")),
}));

const { chipFor, citeFromKey, onePerPaper, ruleCodes, sourcesFor, splitCitations, stripCitations } = await import(
  "@/lib/citations"
);
const { Markdown } = await import("@/lib/markdown");
const { Chat } = await import("@/app/chat");
const { PlanChangeCard } = await import("@/components/plan-change-card");
const { PlanProposalCard, planSources } = await import("@/components/plan-proposal-card");
const { WhySessionSheet, resetRulesCache } = await import("@/components/why-session-sheet");
const { whySession } = await import("@/lib/why-session");

// The claim the research_used_for_why eval cites: Bell 2023 behind L2.
const BELL: PaperSheetData = {
  claim_id: "bell-2023:c1",
  claim: "Experts agreed that a lighter week every three to four weeks is common practice.",
  claim_evidence: "weak",
  paper_key: "bell-2023",
  cite: "Bell 2023",
  title: "Deloading practices in strength and physique sports",
  authors: ["Bell L", "Nolan D"],
  year: 2023,
  journal: "Sports Medicine - Open",
  study_type: "consensus",
  sample_size: 18,
  population: "coaches",
  evidence: "weak",
  evidence_reason: "Expert opinion from a Delphi panel, not a trial.",
  summary: "Coaches described how and when they plan lighter weeks.",
  limits: "Opinions of strength coaches, not runners; no outcomes were measured.",
  link: "https://pubmed.ncbi.nlm.nih.gov/36829052/",
};

const RULES = {
  L1a: { text: "no planned run more than 10% longer than the longest run in the 30 days before it", sources: ["frandsen-2025:c1"] },
  L1b: {
    text: "weekly running distance at most 10% above the last full (not lighter) week, a cautious default: the 10% rule itself isn't evidence-based. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit",
    sources: ["damsted-2018:c1", "damsted-2019:c1", "fredette-2022:c1", "fredette-2022:c2"],
  },
  L2: { text: "every 4th week is a lighter week", sources: ["bell-2023:c1", "bell-2023:c2"] },
  L8: { text: "most running is easy", sources: ["munoz-2014:c1"] },
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetRulesCache();
  api.getSessions.mockResolvedValue([]);
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getResearchClaim.mockResolvedValue(BELL);
  api.getResearchRules.mockResolvedValue({ rules: RULES });
});

describe("citation markers", () => {
  it("split the text at each marker and strip cleanly without chips", () => {
    expect(splitCitations("Lighter weeks help. [[bell-2023:c1]] More.")).toEqual([
      { text: "Lighter weeks help. " },
      { claim: "bell-2023:c1" },
      { text: " More." },
    ]);
    expect(stripCitations("Lighter weeks help. [[bell-2023:c1]]")).toBe("Lighter weeks help.");
  });

  it("name a chip from the reply's citations, else from the paper key", () => {
    expect(citeFromKey("damsted-2019")).toBe("Damsted 2019");
    expect(citeFromKey("van-der-berg-2020")).toBe("Van Der Berg 2020");
    expect(chipFor("bell-2023:c1").cite).toBe("Bell 2023");
    expect(chipFor("x-2020:c1", [{ claim_id: "x-2020:c1", cite: "Xu 2020", paper_key: "x-2020", evidence: "strong" }]).cite).toBe(
      "Xu 2020",
    );
  });

  it("find the rule codes a warning names and one claim per paper", () => {
    expect(ruleCodes("Above L1b, and L2b needs source (L1b)")).toEqual(["L1b", "L2b"]);
    expect(onePerPaper(["a-2020:c1", "a-2020:c2", "b-2021:c1"])).toEqual(["a-2020:c1", "b-2021:c1"]);
    expect(sourcesFor("This goes past L1b.", { L1b: RULES.L1b.sources })).toEqual([
      "damsted-2018:c1",
      "damsted-2019:c1",
      "fredette-2022:c1",
    ]);
    // A rule that still needs a source has nothing to cite.
    expect(sourcesFor("How much lighter has no sourced number yet (L2b, needs source)", {})).toEqual([]);
  });

  it("become chips in Markdown when it is given a chip, and inside bold too", () => {
    render(<Markdown text={"**Rest helps [[bell-2023:c1]]**\n- A list item [[bell-2023:c2]]"} cite={(id) => <i>{id}</i>} />);
    expect(screen.getByText("bell-2023:c1").closest("strong")).not.toBeNull();
    expect(screen.getByText("bell-2023:c2").closest("li")).not.toBeNull();
    expect(screen.queryByText(/\[\[/)).toBeNull();
  });
});

describe("the paper sheet in Coach", () => {
  it("shows the eval's citation as a chip that opens its paper", async () => {
    const user = userEvent.setup();
    api.sendChat.mockResolvedValue({
      reply: "Every 4th week is lighter so the work can settle. [[bell-2023:c1]]",
      history: [],
      conversation_id: "c1",
      logged_sessions: [],
      citations: [{ claim_id: "bell-2023:c1", cite: "Bell 2023", paper_key: "bell-2023", evidence: "weak" }],
    });
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Why a lighter week?{Enter}");

    const chip = await screen.findByRole("button", { name: "Source: Bell 2023" });
    expect(screen.queryByText(/\[\[bell/)).toBeNull();
    await user.click(chip);

    const sheet = await screen.findByRole("dialog", { name: "Bell 2023" });
    expect(api.getResearchClaim).toHaveBeenCalledWith("bell-2023:c1", expect.anything());
    expect(await within(sheet).findByText(BELL.claim)).toBeInTheDocument();
    expect(within(sheet).getByText("Weak evidence")).toBeInTheDocument();
    expect(within(sheet).getByText(BELL.evidence_reason)).toBeInTheDocument();
    expect(within(sheet).getByText(BELL.limits)).toBeInTheDocument();
    expect(within(sheet).getByText(/Expert consensus · 18 people · coaches/)).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Read the paper on PubMed" })).toHaveAttribute("href", BELL.link);

    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Try again when the paper can't be loaded", async () => {
    const user = userEvent.setup();
    api.getResearchClaim.mockRejectedValueOnce(new Error("boom"));
    api.sendChat.mockResolvedValue({
      reply: "Lighter weeks. [[bell-2023:c1]]",
      history: [],
      conversation_id: "c1",
      logged_sessions: [],
      citations: [],
    });
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Why?{Enter}");
    await user.click(await screen.findByRole("button", { name: "Source: Bell 2023" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(BELL.claim)).toBeInTheDocument();
    expect(api.getResearchClaim).toHaveBeenCalledTimes(2);
  });
});

describe("a paper found live (#173)", () => {
  // As the backend's citation() gives it for the research_live_when_library_empty eval.
  const LIVE = {
    claim_id: "pmid:90000004",
    cite: "Saunders 2019",
    paper_key: "pmid:90000004",
    evidence: null,
    live: true,
    title: "Altitude exposure and running economy: a meta-analysis",
    journal: "Sports Med",
    year: 2019,
    publication_type: "meta-analysis",
    grade: "review" as const,
    link: "https://pubmed.ncbi.nlm.nih.gov/90000004/",
  };

  async function openLive() {
    const user = userEvent.setup();
    api.sendChat.mockResolvedValue({
      reply: "A 2019 review I found, not yet checked by us, looked at running economy. [[pmid:90000004]]",
      history: [],
      conversation_id: "c1",
      logged_sessions: [],
      citations: [LIVE],
    });
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Does altitude help?{Enter}");
    const chip = await screen.findByRole("button", { name: "Source, not reviewed: Saunders 2019" });
    expect(chip).toHaveTextContent("Saunders 2019· not reviewed");
    await user.click(chip);
    return { user, sheet: await screen.findByRole("dialog", { name: "Saunders 2019" }) };
  }

  beforeEach(() => api.suggestPaper.mockReset());

  it("says on the chip and in its sheet that we haven't reviewed it, and never loads a library paper", async () => {
    const { sheet } = await openLive();
    expect(within(sheet).getByText("Found in PubMed, not reviewed")).toBeInTheDocument();
    expect(within(sheet).getByText("Not reviewed yet")).toBeInTheDocument();
    expect(within(sheet).getByText(LIVE.title)).toBeInTheDocument();
    expect(within(sheet).getByText("Sports Med · 2019 · Meta-analysis")).toBeInTheDocument();
    expect(within(sheet).getByText("A review of several studies")).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Read it on PubMed" })).toHaveAttribute("href", LIVE.link);
    expect(within(sheet).queryByText(/evidence$/)).toBeNull(); // no grade of ours
    expect(api.getResearchClaim).not.toHaveBeenCalled();
  });

  it("can be suggested for the library, and says so when that fails", async () => {
    api.suggestPaper.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ suggested: true });
    const { user, sheet } = await openLive();
    await user.click(within(sheet).getByRole("button", { name: "Suggest for the library" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent("didn't go through");
    await user.click(within(sheet).getByRole("button", { name: "Suggest for the library" }));
    expect(await within(sheet).findByRole("status")).toHaveTextContent("Suggested.");
    expect(api.suggestPaper).toHaveBeenLastCalledWith("90000004", LIVE.title);
    expect(within(sheet).queryByRole("button", { name: "Suggest for the library" })).toBeNull();
  });

  it("names an unknown live marker as PubMed", () => {
    expect(chipFor("pmid:123")).toMatchObject({ cite: "PubMed", live: true, paper_key: "pmid:123" });
  });
});

describe("sources on plan cards", () => {
  const CHANGE = {
    change_proposal: true,
    stored: false,
    plan: { id: 3, name: "Base", start_date: "2026-11-23", weeks: 4, end_date: "2026-12-20" },
    version: "v1",
    reason: "A calmer week.",
    changes: [{ index: 0, type: "add", label: "Add", description: "Add an easy run on Friday" }],
    warnings: ["Week 3 goes 12% above the last full week (L1b).", "How much lighter has no sourced number yet (L2b, needs source)."],
    rule_sources: { L1b: RULES.L1b.sources },
    accept: { version: "v1", changes: [], context: {} },
  } as PlanChangeProposal;

  it("puts a chip per paper under a warning that names a sourced rule, and none under one that needs a source", async () => {
    const onCite = vi.fn();
    render(<PlanChangeCard proposal={CHANGE} status="open" onAccept={vi.fn()} onDismiss={vi.fn()} onCite={onCite} />);
    const [sourced, unsourced] = within(screen.getByRole("list", { name: "Notes" })).getAllByRole("listitem");
    expect(within(sourced).getAllByTestId("citation-chip").map((c) => c.textContent)).toEqual([
      "Damsted 2018",
      "Damsted 2019",
      "Fredette 2022",
    ]);
    expect(within(unsourced).queryByTestId("citation-chip")).toBeNull();
    await userEvent.click(within(sourced).getByRole("button", { name: "Source: Damsted 2019" }));
    expect(onCite).toHaveBeenCalledWith(expect.objectContaining({ claim_id: "damsted-2019:c1" }));
  });

  it("shows no chips where nothing can open them", () => {
    render(<PlanChangeCard proposal={CHANGE} status="open" onAccept={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.queryByTestId("citation-chip")).toBeNull();
  });

  it("lists the papers a proposal is built on: L1a, L1b, L2, the taper rule and rules the rationale names", () => {
    const proposal = {
      plan: { rationale: "Most of it easy (L8).", weekly: [{ kind: "build" }, { kind: "taper" }] },
      rule_sources: { ...Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v.sources])), L3: ["bosquet-2007:c1"] },
    } as unknown as PlanProposal;
    expect(planSources(proposal)).toEqual([
      "frandsen-2025:c1",
      "damsted-2018:c1",
      "damsted-2019:c1",
      "fredette-2022:c1",
      "bell-2023:c1",
      "bosquet-2007:c1",
      "munoz-2014:c1",
    ]);
  });

  it("shows 'Built on' chips on the proposal card", () => {
    const proposal = {
      proposal: true,
      stored: false,
      plan: {
        id: null,
        status: "proposed",
        name: "Base",
        start_date: "2026-11-23",
        end_date: "2026-12-20",
        weeks: 1,
        week_meta: [],
        rationale: null,
        sessions: [],
        weekly: [{ index: 1, kind: "build", planned_load: 100, sessions: 3 }],
      },
      rule_sources: { L2: RULES.L2.sources },
      accept: {},
      goal: null,
      rules_applied: [],
    } as unknown as PlanProposal;
    render(<PlanProposalCard proposal={proposal} status="open" onAccept={vi.fn()} onDismiss={vi.fn()} onCite={vi.fn()} />);
    expect(screen.getByText("Built on:")).toBeInTheDocument();
    expect(screen.getAllByTestId("citation-chip").map((c) => c.textContent)).toEqual(["Bell 2023"]);
  });
});

describe("Why this session?", () => {
  const run = (over: Partial<PlannedSession> = {}) =>
    ({ id: 9, sport: "running", title: "Long run", target: { session_type: "long" }, week: 4, ...over }) as PlannedSession;

  it("says what the session and its week are for, with the rules behind them", () => {
    expect(whySession(run(), "deload")).toMatchObject({ rules: ["L2", "L1a", "L1b"] });
    expect(whySession(run(), "deload").week).toMatch(/lighter week/);
    expect(whySession(run({ sport: "climbing", target: {} }), "build")).toEqual({
      purpose: "A climbing session in this week's plan.",
      week: null,
      rules: [],
    });
  });

  it("shows the rules with a chip per paper, opens a paper in the same sheet and goes back", async () => {
    const user = userEvent.setup();
    render(<WhySessionSheet session={run()} kind="deload" onClose={vi.fn()} />);
    const sheet = screen.getByRole("dialog", { name: "Why this session?" });
    expect(within(sheet).getByText(/The long run builds endurance/)).toBeInTheDocument();
    expect(await within(sheet).findByText(/^Every 4th week is a lighter week\./)).toBeInTheDocument();
    expect(within(sheet).getByText(/^No planned run more than 10% longer/)).toBeInTheDocument();
    // L1b's four claims come from three papers: three chips.
    expect(within(sheet).getAllByTestId("citation-chip")).toHaveLength(1 + 1 + 3);

    await user.click(within(sheet).getByRole("button", { name: "Source: Bell 2023" }));
    expect(await screen.findByText(BELL.evidence_reason)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Bell 2023" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog", { name: "Why this session?" })).toBeInTheDocument();
    expect(api.getResearchRules).toHaveBeenCalledTimes(1);
  });

  it("still explains the session when the sources can't be loaded", async () => {
    api.getResearchRules.mockRejectedValueOnce(new Error("offline"));
    render(<WhySessionSheet session={run()} kind={null} onClose={vi.fn()} />);
    expect(await screen.findByText("The sources couldn't be loaded right now.")).toBeInTheDocument();
    expect(screen.getByText(/The long run builds endurance/)).toBeInTheDocument();
  });
});
