import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanChangeProposal, Session } from "@/lib/api";
import { pendingFromChat, pendingLabel } from "@/lib/coach-pending";
import { firstName } from "@/lib/user-name";

// The Coach empty state and what it reads (#182).

const meta = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { user_metadata: meta.value } } } }) },
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));
const api = vi.hoisted(() => ({ sendChat: vi.fn(), applyPlanChange: vi.fn(), getSessions: vi.fn(), getPlans: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sendChat: api.sendChat,
  applyPlanChange: api.applyPlanChange,
  getSessions: api.getSessions,
  getPlans: api.getPlans,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getGoals: () => Promise.reject(new Error("not under test")),
  getProfile: () => Promise.reject(new Error("not under test")),
}));

const { Chat, carryOver } = await import("@/app/chat");
const { saveChat } = await import("@/lib/chat-storage");
const { todayIso } = await import("@/lib/format");

const CHANGE: PlanChangeProposal = {
  change_proposal: true,
  stored: false,
  plan: { id: 7, name: "6 weeks to a red", start_date: "2026-11-23", weeks: 6, end_date: "2027-01-03" },
  version: "abc123",
  reason: "A calmer end to the week.",
  changes: [
    { index: 0, type: "move", label: "Move", description: "Move Thursday's Easy run to Friday" },
    { index: 1, type: "remove", label: "Skip", description: "Skip Saturday's Hangboard" },
  ],
  warnings: [],
  accept: { version: "abc123", changes: [{ type: "move" }, { type: "remove" }], context: {} },
};

describe("coach helpers", () => {
  it("take the first name from account metadata, and nothing else", () => {
    expect(firstName({ full_name: "Ada Lovelace" })).toBe("Ada");
    expect(firstName({ email: "ada@example.com" })).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });

  it("find open proposals in a saved chat and name the first", () => {
    const saved = {
      items: [{ id: "a", role: "agent", changes: [{ status: "accepted", proposal: CHANGE }] }],
      waiting: [{ id: "b", role: "agent", changes: [{ status: "open", proposal: CHANGE }] }],
    };
    const pending = pendingFromChat(saved);
    expect(pending).toHaveLength(1);
    expect(pendingLabel(pending[0])).toBe("Change waiting: move Thursday's Easy run to Friday (+1 more)");
    expect(pendingFromChat(null)).toEqual([]);
  });

  it("name a waiting change without a rule code", () => {
    const coded = { ...CHANGE, changes: [{ index: 0, type: "lighter", label: "Lighter", description: "Make week 3 lighter (L2, P27)" }] };
    const [waiting] = pendingFromChat({ waiting: [{ id: "b", role: "agent", changes: [{ status: "open", proposal: coded }] }] });
    expect(pendingLabel(waiting)).toBe("Change waiting: make week 3 lighter (the rule for lighter weeks)");
  });

  it("carry only open proposals into a new chat", () => {
    const waiting = carryOver({
      history: [],
      conversationId: "c1",
      items: [
        { id: "u", role: "user", text: "hi" },
        { id: "a", role: "agent", text: "Here", logged: [], changes: [{ key: "k", proposal: CHANGE, status: "open" }] },
        { id: "b", role: "agent", text: "Done", logged: [], changes: [{ key: "j", proposal: CHANGE, status: "dismissed" }] },
      ],
    });
    expect(waiting.map((w) => w.id)).toEqual(["a"]);
    expect(waiting[0].text).toBe("");
  });
});

describe("the Coach empty state", () => {
  const today = (): Session => ({ id: 1, sport: "running", date: todayIso(), duration_min: 30, effort: 4 });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    meta.value = {};
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    api.getSessions.mockResolvedValue([]);
    api.getPlans.mockResolvedValue({ current: null, plans: [] });
  });

  it("shows only the logo, the question and two ways to start: no greeting, no week glance, no goal line", async () => {
    meta.value = { full_name: "Ada Lovelace" };
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
    const logo = within(screen.getByRole("region", { name: "What should we work on today?" })).getByTestId("logo");
    expect(logo).toHaveAttribute("aria-hidden", "true"); // decorative
    expect(logo).toHaveClass("opacity-50"); // dim, and still
    expect(logo.getAttribute("class")).not.toMatch(/animate|transition/);
    expect(screen.queryByText(/Hi Ada|Hi there/)).toBeNull();
    expect(screen.queryByText(/This week so far|Your week/)).toBeNull();
    const quick = within(screen.getByRole("group", { name: "Quick replies" })).getAllByRole("button");
    expect(quick).toHaveLength(2); // at most two in a new chat
    for (const q of quick) expect(q).toHaveClass("min-h-14", "rounded-md", "bg-surface");
  });

  it("asks about today's planned session: before it, and how it felt once something is logged", async () => {
    const easy = {
      id: 3, plan_id: 9, date: todayIso(), slot: 0, sport: "running", template_id: null, title: "Easy run",
      target: { distance_km: 8 }, status: "planned", skip_reason: null, session_id: null, week: 1,
      planned_load: null, state: "today", done: null,
    };
    const plan = { id: 9, status: "active", start_date: "2000-01-01", end_date: "2999-12-31", sessions: [easy] };
    api.getPlans.mockResolvedValue({ current: plan, plans: [] });
    const { unmount } = render(<Chat />);
    expect(await screen.findByRole("heading", { name: "How do you feel before the 8 km easy run?" })).toBeInTheDocument();
    unmount();
    api.getSessions.mockResolvedValue([today()]);
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "How did the 8 km easy run feel?" })).toBeInTheDocument();
  });

  it("has no voice, so no microphone, and nothing says it is listening", async () => {
    render(<Chat />);
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /talk|dictate|voice|micro/i })).toBeNull();
    expect(screen.queryByText(/listening/i)).toBeNull();
  });

  it("starts a run or, on a day with a planned climb, a climb; the starters make room for the words", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Chat />);
    await user.click(await screen.findByRole("button", { name: /Log a session.*Ran 8 km, easy/ }));
    expect(screen.getByLabelText("Message")).toHaveValue("Ran  km in  min today, effort ");
    expect(screen.queryByRole("button", { name: /Log a session/ })).toBeNull();
    unmount();
    const climb = { id: 3, plan_id: 9, date: todayIso(), slot: 0, sport: "climbing", template_id: null, title: "Bouldering",
      target: { duration_min: 90 }, status: "planned", skip_reason: null, session_id: null, week: 1, planned_load: null, state: "today", done: null };
    api.getPlans.mockResolvedValue({ current: { id: 9, status: "active", start_date: "2000-01-01", end_date: "2999-12-31", sessions: [climb] }, plans: [] });
    render(<Chat />);
    await user.click(await screen.findByRole("button", { name: /Log a session.*Climbed 90 min/ }));
    expect(screen.getByLabelText("Message")).toHaveValue("Climbed for  min today, effort . Climbs: ");
  });

  it("keeps a waiting change from an earlier chat behind a chip that opens its card", async () => {
    const user = userEvent.setup();
    api.applyPlanChange.mockResolvedValue({ plan: { id: 7 }, applied: [] });
    saveChat("user-1", {
      items: [],
      history: [],
      conversationId: null,
      waiting: [{ id: "w1", role: "agent", text: "", logged: [], changes: [{ key: "k1", proposal: CHANGE, status: "open" }] }],
    });
    render(<Chat />);
    const chip = await screen.findByRole("button", { name: /Change waiting: move Thursday's Easy run to Friday/ });
    expect(chip).toHaveAttribute("aria-expanded", "false");
    expect(chip).toHaveClass("bg-elevated", "min-h-11"); // flat, not glass: it does not float
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-expanded", "true");
    const card = within(screen.getByRole("list", { name: "Waiting for you" })).getByRole("region", {
      name: "Proposed change: 6 weeks to a red",
    });
    expect(within(card).getByTestId("logo")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: /Accept/ }));
    expect(api.applyPlanChange).toHaveBeenCalledWith(7, expect.objectContaining({ version: "abc123" }));
    // The empty state stays: the waiting list isn't a conversation.
    expect(screen.getByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
  });

  it("New chat carries an open change over to the chip", async () => {
    const user = userEvent.setup();
    api.sendChat.mockResolvedValue({
      reply: "Here's what I'd change.",
      history: [{ role: "user", content: "Move it" }],
      conversation_id: "c1",
      logged_sessions: [],
      change_proposals: [CHANGE],
    });
    render(<Chat />);
    await user.type(await screen.findByLabelText("Message"), "Move it{Enter}");
    await screen.findByText("Here's what I'd change.");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByRole("button", { name: /Change waiting/ })).toBeInTheDocument();
    expect(screen.queryByText("Here's what I'd change.")).toBeNull();
  });
});
