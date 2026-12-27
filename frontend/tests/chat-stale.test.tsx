import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanChangeProposal, PlanProposal, ProfileUpdate, StoredChat } from "@/lib/api";

// #220, fix round 2: a card settled on another device writes nothing (D17), a
// reload in the middle of an answer keeps the message (D18), the row menu is
// readable over a message (D19).

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(),
  getLatestConversation: vi.fn(),
  getConversation: vi.fn(),
  postCardEvent: vi.fn(),
  deleteConversation: vi.fn(),
  createSession: vi.fn(),
  createPlan: vi.fn(),
  applyPlanChange: vi.fn(),
  saveProfile: vi.fn(),
  getSessions: vi.fn(),
  noteFoundTurn: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getPlans: () => Promise.resolve({ current: null, plans: [] }),
}));

const { Chat, ANSWER_POLL_MS, ANSWER_WAIT_MS, LATEST_WAIT_MS } = await import("@/app/chat");
const { LogView } = await import("@/app/log/log-view");
const { ProposalPreview } = await import("@/app/plan/proposal/proposal-preview");
const { RowMenu } = await import("@/components/row-menu");
const { ApiError } = await import("@/lib/api");
const { loadChat, saveChat } = await import("@/lib/chat-storage");
const { handDraftToForm } = await import("@/lib/chat-drafts");
const { handProposalToPreview } = await import("@/lib/plan-preview");

const T1 = "2026-12-22T10:00:00.000000+00:00";
const T2 = "2026-12-22T11:00:00.000000+00:00";

const DRAFT = { draft: true as const, sport: "running" as const, date: "2026-12-22", duration_min: 50, effort: 6, distance_km: 10 };

const SESSION = {
  date: "2026-11-24", sport: "running", title: "Easy run", duration_min: 40, effort: 4, run_type: "easy",
};
const PROPOSAL = {
  proposal: true,
  stored: false,
  plan: {
    id: null, status: "proposed", name: "4 weeks of steady running", goal_id: null, start_date: "2026-11-23",
    end_date: "2026-12-20", weeks: 4, rationale: "Easy start.", source: "coach",
    week_meta: [1, 2, 3, 4].map((index) => ({ index, kind: "build", note: null })),
    sessions: [{ ...SESSION, target: { duration_min: 40 }, id: null, plan_id: null, slot: 0, status: "planned", skip_reason: null,
      session_id: null, week: 1, planned_load: 160 }],
    weekly: [1, 2, 3, 4].map((index) => ({ index, kind: "build", week_start: "2026-11-23", sessions: 1, planned_load: 160 })),
  },
  accept: { name: "4 weeks of steady running", start_date: "2026-11-23", weeks: 4, goal_id: null, rationale: "…",
    source: "coach", week_meta: [], sessions: [SESSION] },
  goal: null,
  rules_applied: [],
} as unknown as PlanProposal;

const CHANGE = {
  change_proposal: true,
  stored: false,
  plan: { id: 7, name: "6 weeks to a red", start_date: "2026-11-23", weeks: 6, end_date: "2027-01-03" },
  version: "abc",
  reason: "A calmer week.",
  changes: [{ index: 0, type: "move", label: "Move", description: "Move Thursday's Easy run to Friday" }],
  warnings: [],
  accept: { version: "abc", changes: [{ type: "move", planned_id: 2, date: "2026-11-27" }] },
} as unknown as PlanChangeProposal;

const UPDATE = {
  profile_update: true, stored: false,
  changes: { sessions_per_week: 2 }, before: { sessions_per_week: 3 },
} as unknown as ProfileUpdate;

const turn = (user: string, reply: string) => [
  { role: "user", content: user },
  { role: "assistant", content: [{ type: "text", text: reply }] },
];

function server(turns: [string, string][], at = T1, extra: Record<string, unknown> = {}, id = "c1"): StoredChat {
  return {
    conversation_id: id,
    updated_at: at,
    history: turns.flatMap(([u, r]) => turn(u, r)),
    items: turns.flatMap(([u, r], i) => [
      { seq: i * 2, kind: "user", text: u },
      {
        seq: i * 2 + 1, kind: "agent", reply: r, citations: [], logged_sessions: [], drafts: [], proposals: [],
        change_proposals: [], profile_updates: [], rule_proposals: [], cards: [], ...(i === 0 ? extra : {}),
      },
    ]),
  } as StoredChat;
}

const answer = (reply: string, history: unknown[], more: Record<string, unknown> = {}) => ({
  reply, history, conversation_id: "c1", logged_sessions: [], saved: true, stored: true, reload: false, seq: 1,
  updated_at: T1, ...more,
});

const offline = () => new ApiError("Can't reach the backend.", null);
const tick = () => new Promise((r) => setTimeout(r, 20));

function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getConversation.mockRejectedValue(new ApiError("Chat not found.", 404));
  api.getLatestConversation.mockResolvedValue(null);
  api.postCardEvent.mockResolvedValue({ seq: 9 });
  api.createSession.mockResolvedValue({ id: 7, ...DRAFT });
  api.createPlan.mockResolvedValue({ id: 3, name: "P", weeks: 4, start_date: "2026-11-23" });
  api.applyPlanChange.mockResolvedValue({ plan: { id: 7 }, applied: [] });
  api.saveProfile.mockResolvedValue({});
  api.getSessions.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

const CARDS = [
  { type: "drafts", list: { drafts: [DRAFT] }, button: "Save", write: api.createSession,
    done: { status: "saved", data: { id: 7, ...DRAFT } }, shows: /Logged ·/ },
  { type: "proposals", list: { proposals: [PROPOSAL] }, button: "Accept", write: api.createPlan,
    done: { status: "dismissed", data: null }, shows: /Dismissed|draft please/ },
  { type: "change_proposals", list: { change_proposals: [CHANGE] }, button: "Accept", write: api.applyPlanChange,
    done: { status: "accepted", data: { applied: [0] } }, shows: /draft please/ },
  { type: "profile_updates", list: { profile_updates: [UPDATE] }, button: "Save", write: api.saveProfile,
    done: { status: "saved", data: null }, shows: /Profile updated/ },
];

/** Coach with one open card, as this device last saw it. */
async function openCard(list: Record<string, unknown>) {
  api.getLatestConversation.mockResolvedValue(server([["draft please", "Here it is"]], T1, list));
  render(<Chat />);
  await screen.findByText("Here it is");
}

describe("a card settled on another device (D17)", () => {
  it.each(CARDS)("writes nothing for $type and shows its real state", async ({ type, list, button, write, done, shows }) => {
    await openCard(list);
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"]], T1, { ...list, cards: [{ type, index: 0, ...done }] }),
    );
    await userEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(screen.queryByRole("button", { name: button })).toBeNull());
    expect(api.getConversation).toHaveBeenCalledWith("c1");
    expect(write).not.toHaveBeenCalled();
    expect(api.postCardEvent).not.toHaveBeenCalled();
    expect(screen.getAllByText(shows).length).toBeGreaterThan(0);
  });

  it.each(CARDS)("writes $type once when it is still open, also on a double tap", async ({ list, button, write }) => {
    await openCard(list);
    const check = later<StoredChat>();
    api.getConversation.mockReturnValue(check.promise);
    await userEvent.dblClick(screen.getByRole("button", { name: button }));
    check.resolve(server([["draft please", "Here it is"]], T1, list));
    await waitFor(() => expect(api.postCardEvent).toHaveBeenCalled());
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("works as before when the server can't be reached", async () => {
    await openCard({ drafts: [DRAFT] });
    api.getConversation.mockRejectedValue(offline());
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createSession).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Logged ·/)).toBeInTheDocument();
  });

  it("writes nothing when the chat was deleted elsewhere", async () => {
    await openCard({ drafts: [DRAFT] });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/This chat was deleted/)).toBeInTheDocument();
    expect(api.createSession).not.toHaveBeenCalled();
  });

  const cacheWith = (list: Record<string, unknown>) =>
    saveChat("user-1", {
      items: [{ id: "c1:1", role: "agent", text: "Here it is", logged: [], chatId: "c1", seq: 1, ...list }],
      history: turn("draft please", "Here it is"),
      conversationId: "c1",
      stored: true,
      updatedAt: T1,
    });

  it("writes nothing from the Log form either", async () => {
    cacheWith({ drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] });
    handDraftToForm({ itemId: "c1:1", key: "k" }, DRAFT);
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"]], T1, {
        drafts: [DRAFT], cards: [{ type: "drafts", index: 0, status: "saved", data: { id: 7, ...DRAFT } }],
      }),
    );
    render(<LogView />);
    await userEvent.click(await screen.findByRole("button", { name: /^Save the/ }));
    expect(await screen.findByText(/already answered on another device/)).toBeInTheDocument();
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("keeps what was typed in the Log form when the draft was answered elsewhere", async () => {
    cacheWith({ drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] });
    handDraftToForm({ itemId: "c1:1", key: "k" }, DRAFT);
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"]], T1, {
        drafts: [DRAFT], cards: [{ type: "drafts", index: 0, status: "dismissed", data: null }],
      }),
    );
    render(<LogView />);
    const before = await screen.findByRole("button", { name: /^Save the/ });
    const typed = document.querySelector("textarea")!;
    await userEvent.type(typed, "Windy by the river");
    await userEvent.click(before);
    await screen.findByText(/already answered on another device/);
    expect(document.querySelector("textarea")).toHaveValue("Windy by the river");
    expect(api.createSession).not.toHaveBeenCalled();
    // The user has read the line and saves it as a session of its own.
    await userEvent.click(screen.getByRole("button", { name: /^Save the/ }));
    await waitFor(() => expect(api.createSession).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(api.createSession.mock.calls[0][0])).toContain("Windy by the river");
  });

  it("drops the line about what was typed when the last session is repeated", async () => {
    cacheWith({ drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] });
    handDraftToForm({ itemId: "c1:1", key: "k" }, DRAFT);
    api.getSessions.mockResolvedValue([{ id: 3, ...DRAFT }]);
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"]], T1, {
        drafts: [DRAFT], cards: [{ type: "drafts", index: 0, status: "dismissed", data: null }],
      }),
    );
    render(<LogView />);
    await userEvent.click(await screen.findByRole("button", { name: /^Save the/ }));
    await screen.findByText(/already answered on another device/);
    await userEvent.click(screen.getByRole("button", { name: "Repeat last session" }));
    expect(screen.queryByText(/already answered on another device/)).toBeNull();
  });

  it("saves from the Log form when the chat was deleted elsewhere", async () => {
    cacheWith({ drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] });
    handDraftToForm({ itemId: "c1:1", key: "k" }, DRAFT);
    render(<LogView />);
    await userEvent.click(await screen.findByRole("button", { name: /^Save the/ }));
    await waitFor(() => expect(api.createSession).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/already answered on another device/)).toBeNull();
  });

  it("writes nothing from the plan preview either", async () => {
    cacheWith({ proposals: [{ key: "k", index: 0, status: "open", proposal: PROPOSAL }] });
    handProposalToPreview({ itemId: "c1:1", key: "k" }, PROPOSAL);
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"]], T1, {
        proposals: [PROPOSAL], cards: [{ type: "proposals", index: 0, status: "accepted", data: null }],
      }),
    );
    render(<ProposalPreview />);
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByText(/already answered on another device/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    expect(api.createPlan).not.toHaveBeenCalled();
  });

  it("fetches the chat again when the tab becomes visible", async () => {
    await openCard({ drafts: [DRAFT] });
    api.getConversation.mockResolvedValue(
      server([["draft please", "Here it is"], ["From the phone", "Phone reply"]], T2, { drafts: [DRAFT] }),
    );
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(await screen.findByText("Phone reply")).toBeInTheDocument();
  });
});

describe("a card tap that gets 404 during a send", () => {
  it("does not put the deleted chat's history back, and keeps the message", async () => {
    await openCard({ drafts: [DRAFT] });
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    api.postCardEvent.mockRejectedValue(new ApiError("Chat not found.", 404));
    await userEvent.type(screen.getByLabelText("Message"), "Mine{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss draft" }));
    await screen.findByText(/This chat was deleted/);
    reply.resolve(answer("Late reply", [...turn("draft please", "Here it is"), ...turn("Mine", "Late reply")], { saved: false, seq: null }));
    await tick();
    expect(screen.queryByText("Late reply")).toBeNull();
    expect(screen.queryByText(/This chat was not saved/)).toBeNull();
    expect(screen.getByLabelText("Message")).toHaveValue("Mine");
    expect(loadChat("user-1")).toMatchObject({ items: [], history: [], conversationId: null });
  });
});

const ID = "11111111-1111-4111-8111-111111111111";
const pendingItem = (over: Record<string, unknown> = {}) => ({
  id: "p", role: "user", text: "Second", messageId: ID, sentAt: Date.now(), after: null, ...over,
});
const newChat = (over: Record<string, unknown> = {}) =>
  saveChat("user-1", { items: [pendingItem(over)], history: [], conversationId: null });
const oldChat = (over: Record<string, unknown> = {}) =>
  saveChat("user-1", {
    items: [
      { id: "c1:0", role: "user", text: "First" },
      { id: "c1:1", role: "agent", text: "Reply 1", logged: [], chatId: "c1", seq: 1 },
      pendingItem(over),
    ],
    history: turn("First", "Reply 1"),
    conversationId: "c1",
    stored: true,
    updatedAt: T1,
  });
const thinking = () => screen.queryByRole("listitem", { name: "Coach is thinking" });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("a reload in the middle of an answer (D18)", () => {
  it("keeps the message id with the message", async () => {
    api.sendChat.mockReturnValue(new Promise(() => {}));
    const first = render(<Chat />);
    await userEvent.type(await screen.findByLabelText("Message"), "Second{Enter}");
    first.unmount();
    render(<Chat />);
    await screen.findByText("Second");
    expect(thinking()).toBeInTheDocument();
    expect((loadChat("user-1") as { items: { messageId: string }[] }).items[0].messageId)
      .toBe(api.sendChat.mock.calls[0][5].messageId);
  });

  it("shows the working state and then the answer, in a new chat", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    newChat();
    render(<Chat />);
    await screen.findByText("Second");
    await wait(0);
    expect(thinking()).toBeInTheDocument();
    api.getLatestConversation.mockResolvedValue(server([["Second", "Reply 2"]], T2));
    await wait(ANSWER_POLL_MS);
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(thinking()).toBeNull();
    expect(screen.getAllByText("Second")).toHaveLength(1);
    // The coach may have saved something in it, so the saved copies must hear of it.
    expect(api.noteFoundTurn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ history: turn("Second", "Reply 2") }));
  });

  it("tells the saved copies of an answer that a failed send left on the server", async () => {
    api.noteFoundTurn.mockClear();
    api.sendChat.mockImplementation(async () => {
      api.getLatestConversation.mockResolvedValue(server([["Second", "Reply 2"]], new Date().toISOString()));
      throw new ApiError("Down", 500);
    });
    render(<Chat />);
    await userEvent.type(await screen.findByLabelText("Message"), "Second{Enter}");
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(api.noteFoundTurn).toHaveBeenCalledOnce();
  });

  it("does not take an older chat for the answer", async () => {
    newChat({ after: T1 });
    api.getLatestConversation.mockResolvedValue(server([["Second", "Old reply"]], T1, {}, "c0"));
    render(<Chat />);
    await screen.findByText("Second");
    await tick();
    expect(screen.queryByText("Old reply")).toBeNull();
    expect(thinking()).toBeInTheDocument();
  });

  it("keeps the message in an existing chat and sends nothing else meanwhile", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    oldChat();
    api.getConversation.mockResolvedValue(server([["First", "Reply 1"]]));
    render(<Chat />);
    await screen.findByText("Second");
    await wait(ANSWER_POLL_MS);
    expect(screen.getByText("Second")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Message"), "Third{Enter}", { advanceTimers: vi.advanceTimersByTime });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(api.sendChat).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("Third");
    api.getConversation.mockResolvedValue(server([["First", "Reply 1"], ["Second", "Reply 2"]], T2));
    await wait(ANSWER_POLL_MS);
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("keeps a card that was saved here when its note did not reach the server", async () => {
    const note = { role: "user", content: "[User saved the draft]" };
    saveChat("user-1", {
      items: [
        { id: "c1:0", role: "user", text: "First" },
        { id: "c1:1", role: "agent", text: "Reply 1", logged: [], chatId: "c1", seq: 1,
          drafts: [{ key: "k", index: 0, status: "saved", draft: DRAFT, session: { id: 7, ...DRAFT } }] },
        pendingItem(),
      ],
      history: [...turn("First", "Reply 1"), note],
      conversationId: "c1", stored: true, updatedAt: T1, unsynced: true,
    });
    const theirs = server([["First", "Reply 1"], ["Second", "Reply 2"]], T2, { drafts: [DRAFT] });
    api.getConversation.mockResolvedValue(theirs);
    render(<Chat />);
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(thinking()).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getAllByText("Second")).toHaveLength(1);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ unsynced: true, history: [...theirs.history, note] }));
  });

  const savedNote = { role: "user", content: "[User saved the draft as: Run · 10 km (id 7).]" };
  const savedHere = (waiting: boolean) =>
    saveChat("user-1", {
      items: [
        { id: "c1:0", role: "user", text: "First" },
        { id: "c1:1", role: "agent", text: "Reply 1", logged: [], chatId: "c1", seq: 1,
          drafts: [{ key: "k", index: 0, status: "saved", draft: DRAFT }] },
        ...(waiting ? [pendingItem()] : []),
      ],
      history: [...turn("First", "Reply 1"), savedNote],
      conversationId: "c1", stored: true, updatedAt: T1,
    });

  it.each([
    ["while a message waits", true],
    ["on a plain open", false],
  ])("keeps a saved card when the app closed with its note on the way, %s", async (_, waiting) => {
    savedHere(waiting);
    const theirs = server(
      waiting ? [["First", "Reply 1"], ["Second", "Reply 2"]] : [["First", "Reply 1"]],
      T2, { drafts: [DRAFT] },
    );
    api.getConversation.mockResolvedValue(theirs);
    api.getLatestConversation.mockResolvedValue(theirs);
    render(<Chat />);
    await screen.findByText(waiting ? "Reply 2" : "Reply 1");
    await act(tick);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(loadChat("user-1")).toMatchObject({ unsynced: true, history: [...theirs.history, savedNote] });
  });

  it("takes the server's chat when the note did reach it", async () => {
    savedHere(false);
    const theirs = server([["First", "Reply 1"], ["From the phone", "Phone reply"]], T2, {
      drafts: [DRAFT], cards: [{ type: "drafts", index: 0, status: "saved", data: { id: 7, ...DRAFT } }],
    });
    theirs.history.splice(2, 0, savedNote);
    api.getLatestConversation.mockResolvedValue(theirs);
    render(<Chat />);
    expect(await screen.findByText("Phone reply")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await waitFor(() => expect((loadChat("user-1") as { unsynced?: boolean }).unsynced).toBeFalsy());
  });

  it("takes the answer that the screen left behind put in the cache", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    const first = render(<Chat />);
    await userEvent.type(await screen.findByLabelText("Message"), "Second{Enter}", { advanceTimers: vi.advanceTimersByTime });
    first.unmount();
    render(<Chat />);
    await screen.findByText("Second");
    await act(async () => reply.resolve(answer("Reply 2", turn("Second", "Reply 2"), { saved: false, stored: false, seq: null })));
    await wait(ANSWER_POLL_MS);
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(thinking()).toBeNull();
  });

  it("does not write the copy it read back over an answer that came meanwhile", async () => {
    oldChat();
    api.getConversation.mockResolvedValue(server([["First", "Reply 1"]]));
    const write = vi.spyOn(Storage.prototype, "setItem");
    render(<Chat />);
    await screen.findByText("Second");
    await act(tick);
    expect(write.mock.calls.filter(([, value]) => value.includes("Second"))).toEqual([]);
    write.mockRestore();
  });

  it("offers no Send again while the server can still answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    oldChat();
    api.getConversation.mockResolvedValue(server([["First", "Reply 1"]]));
    render(<Chat />);
    await screen.findByText("Second");
    await wait(290_000);
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
    expect(thinking()).toBeInTheDocument();
  });

  it("waits for the answer when the connection breaks while the coach works", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    render(<Chat />);
    await userEvent.type(await screen.findByLabelText("Message"), "Second{Enter}", { advanceTimers: vi.advanceTimersByTime });
    await wait(20_000);
    await act(async () => reply.reject(new ApiError("Can't reach the backend.", null, 20_000)));
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
    expect(thinking()).toBeInTheDocument();
    api.getLatestConversation.mockResolvedValue(server([["Second", "Reply 2"]], new Date(Date.now()).toISOString()));
    await wait(ANSWER_POLL_MS);
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(screen.getAllByText("Second")).toHaveLength(1);
  });

  it("offers Send again at once when the message never left, however long the app waited first", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    render(<Chat />);
    await userEvent.type(await screen.findByLabelText("Message"), "Second{Enter}", { advanceTimers: vi.advanceTimersByTime });
    await wait(20_000); // a slow token, say
    await act(async () => reply.reject(new ApiError("Can't reach the backend.", null, 40)));
    expect(await screen.findByRole("button", { name: "Send again" })).toBeEnabled();
  });

  it("asks at a calm pace and stops at the limit, then sends again with the same id", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    oldChat();
    api.getConversation.mockResolvedValue(server([["First", "Reply 1"]]));
    render(<Chat />);
    await screen.findByText("Second");
    await wait(ANSWER_WAIT_MS + ANSWER_POLL_MS);
    expect(await screen.findByText(/No answer to this message/)).toBeInTheDocument();
    expect(ANSWER_POLL_MS).toBeGreaterThanOrEqual(3000);
    expect(ANSWER_WAIT_MS).toBeGreaterThanOrEqual(300_000); // the server can still answer until then
    const asked = api.getConversation.mock.calls.length;
    expect(asked).toBeLessThanOrEqual(ANSWER_WAIT_MS / ANSWER_POLL_MS + 1);
    expect(thinking()).toBeNull();
    await wait(ANSWER_POLL_MS * 3);
    expect(api.getConversation).toHaveBeenCalledTimes(asked);
    api.sendChat.mockResolvedValue(answer("Reply 2", [...turn("First", "Reply 1"), ...turn("Second", "Reply 2")], { seq: 3 }));
    await userEvent.click(screen.getByRole("button", { name: "Send again" }), { advanceTimers: vi.advanceTimersByTime });
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    expect(api.sendChat.mock.calls[0][5].messageId).toBe(ID);
    expect(screen.getAllByText("Second")).toHaveLength(1);
    expect(screen.queryByText(/No answer to this message/)).toBeNull();
  });
});

describe("a cache and the server agree on what one note is", () => {
  const about = (text: string) => ({ role: "user", content: `[User ${text} the session Run (id 7).]` });
  /** Coach opens with these notes cached; the server has `theirs` of them and a newer turn. */
  async function open(mine: { content: string }[], theirs: { content: string }[], over: Record<string, unknown> = {}) {
    saveChat("user-1", {
      items: [
        { id: "c1:0", role: "user", text: "First" },
        { id: "c1:1", role: "agent", text: "Reply 1", logged: [], chatId: "c1", seq: 1 },
      ],
      history: [...turn("First", "Reply 1"), ...mine],
      conversationId: "c1", stored: true, updatedAt: T1, ...over,
    });
    const remote = server([["First", "Reply 1"], ["From the phone", "Phone reply"]], T2);
    remote.history.splice(2, 0, ...theirs);
    api.getLatestConversation.mockResolvedValue(remote);
    render(<Chat />);
    await screen.findByText("Reply 1");
    await act(tick);
  }
  const taken = () => {
    expect(screen.getByText("Phone reply")).toBeInTheDocument();
    expect((loadChat("user-1") as { unsynced?: boolean }).unsynced).toBeFalsy();
  };
  const kept = () => {
    expect(screen.queryByText("Phone reply")).toBeNull();
    expect(loadChat("user-1")).toMatchObject({ unsynced: true });
  };
  const [linked, unlinked] = [about("counted"), about("unlinked")];

  it("takes the server's chat for an old cache with the same note twice", async () => {
    await open([linked, linked], [linked]);
    taken();
  });

  it("takes it when the server holds link, undo, link", async () => {
    await open([linked, unlinked, linked], [linked, unlinked, linked]);
    taken();
  });

  it("keeps the cache when the second link is lost", async () => {
    await open([linked, unlinked, linked], [linked, unlinked]);
    kept();
  });

  it("clears the mark for a slow note that the server holds now", async () => {
    await open([linked], [linked], { unsynced: true });
    taken();
  });

  it("keeps the mark while the server lacks the note", async () => {
    await open([linked], [], { unsynced: true });
    kept();
  });
});

describe("a card note that stalls", () => {
  it("does not lock the composer, and counts as unsent", async () => {
    await openCard({ drafts: [DRAFT] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.postCardEvent.mockReturnValue(new Promise(() => {}));
    api.sendChat.mockReturnValue(new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: "Dismiss draft" }), { advanceTimers: vi.advanceTimersByTime });
    await userEvent.type(screen.getByLabelText("Message"), "Mine{Enter}", { advanceTimers: vi.advanceTimersByTime });
    await wait(LATEST_WAIT_MS + 1000);
    expect(api.sendChat).toHaveBeenCalledTimes(1);
    expect(loadChat("user-1")).toMatchObject({ unsynced: true });
  });
});

describe("a send that failed on a network that stalls", () => {
  it.each([
    ["offline", offline()],
    ["409", new ApiError("Another device wrote.", 409)],
  ])("can send again when the lookup never answers (%s)", async (_, error) => {
    await openCard({});
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getConversation.mockReturnValue(new Promise(() => {}));
    api.sendChat.mockRejectedValue(error);
    await userEvent.type(screen.getByLabelText("Message"), "Mine{Enter}", { advanceTimers: vi.advanceTimersByTime });
    await wait(LATEST_WAIT_MS + 1000);
    expect(screen.getByRole("button", { name: "Send again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "New chat" })).toBeEnabled();
    expect(thinking()).toBeNull();
  });
});

describe("the row menu over a message (D19)", () => {
  it("is solid, so the text behind it never shows through", async () => {
    render(<RowMenu label="Chat options" items={[{ label: "Delete chat", onSelect: () => {} }]} />);
    await userEvent.click(screen.getByRole("button", { name: "Chat options" }));
    expect(screen.getByRole("menu")).toHaveClass("bg-elevated");
  });
});
