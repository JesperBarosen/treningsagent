// Past chats: the list (GET /conversations), and an old chat opened from it.
// The chat then follows the rules of the latest one (C6, C7).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredChat } from "@/lib/api";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(), getConversations: vi.fn(), getLatestConversation: vi.fn(), getConversation: vi.fn(),
  postCardEvent: vi.fn(), deleteConversation: vi.fn(), createSession: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getSessions: () => Promise.resolve([]),
  getPlans: () => Promise.resolve({ current: null, plans: [] }),
}));

const { ApiError } = await import("@/lib/api");
const { Chat } = await import("@/app/chat");
const { PastChatsView } = await import("@/app/coach/chats/past-chats-view");
const { groupChats, handChat, peekHandedChat } = await import("@/lib/past-chats");
const { loadChat, saveChat } = await import("@/lib/chat-storage");

const T_OLD = "2026-11-16T10:00:00.000000+00:00";
const T_NEW = "2026-12-24T10:00:00.000000+00:00";
const T_LATER = "2026-12-24T12:00:00.000000+00:00";

const turn = (user: string, reply: string) => [
  { role: "user", content: user },
  { role: "assistant", content: [{ type: "text", text: reply }] },
];
function stored(id: string, user: string, reply: string, at: string, extra: Record<string, unknown> = {}): StoredChat {
  return {
    conversation_id: id, updated_at: at, history: turn(user, reply),
    items: [
      { seq: 0, kind: "user", text: user },
      { seq: 1, kind: "agent", reply, citations: [], logged_sessions: [], drafts: [], proposals: [], change_proposals: [],
        profile_updates: [], rule_proposals: [], cards: [], ...extra },
    ],
  } as StoredChat;
}
const OLD = stored("old", "A plan for a half marathon", "Here is an old answer.", T_OLD);
const NEWEST = stored("new", "Am I improving?", "Here is the newest answer.", T_NEW);
const cache = (over: Record<string, unknown> = {}) => ({
  items: [
    { id: "new:0", role: "user", text: "Am I improving?" },
    { id: "new:1", role: "agent", text: "Here is the newest answer.", logged: [], chatId: "new", seq: 1 },
  ],
  history: NEWEST.history, conversationId: "new", stored: true, updatedAt: T_NEW, saved: true, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  api.getLatestConversation.mockResolvedValue(NEWEST);
  api.getConversation.mockImplementation(async (id: string) => {
    if (id === "old") return OLD;
    if (id === "new") return NEWEST;
    throw new ApiError("Chat not found.", 404);
  });
  api.postCardEvent.mockResolvedValue({ seq: 9 });
  api.deleteConversation.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("the groups", () => {
  const chat = (updated_at: string) => ({ conversation_id: updated_at, title: updated_at, updated_at });
  const local = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

  it("are this week, then the months, with the day beside each chat", () => {
    const groups = groupChats(
      [local(2026, 12, 24), local(2026, 12, 23), local(2026, 12, 21, 1), local(2026, 12, 20), local(2026, 11, 16), local(2025, 11, 2)].map(chat),
      new Date(2026, 11, 24, 18),
    );
    expect(groups.map((g) => [g.label, g.chats.map((c) => c.day)])).toEqual([
      ["This week", ["Today", "Yesterday", "Monday"]],
      ["December", ["20 Dec"]],
      ["November", ["16 Nov"]],
      ["November 2025", ["2 Nov"]],
    ]);
  });

  it("put yesterday in its month on a Monday", () => {
    const groups = groupChats([local(2026, 12, 21), local(2026, 12, 20)].map(chat), new Date(2026, 11, 21, 18));
    expect(groups.map((g) => [g.label, g.chats.map((c) => c.day)])).toEqual([["This week", ["Today"]], ["December", ["Yesterday"]]]);
  });
});

describe("the list", () => {
  const LIST = [
    { conversation_id: "new", title: "Am I improving?", updated_at: T_NEW },
    { conversation_id: "old", title: "A plan for a half marathon", updated_at: T_OLD },
  ];

  it("shows a row in each group, hidden by the eye, that hands the chat to Coach", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 24, 18));
    api.getConversations.mockResolvedValue(LIST);
    render(<PastChatsView />);
    expect(screen.getByRole("status", { name: "Loading your chats" })).toBeInTheDocument();
    const row = await screen.findByRole("link", { name: /A plan for a half marathon.*16 Nov/ });
    expect(within(screen.getByRole("region", { name: "This week" })).getByText("Am I improving?")).toHaveAttribute("data-sensitive");
    expect(within(screen.getByRole("region", { name: "November" })).getByText("A plan for a half marathon")).toBeInTheDocument();
    expect(row).toHaveAttribute("href", "/coach?chat=old");
    row.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(row);
    expect(peekHandedChat()).toEqual({ id: "old", newest: T_NEW });
  });

  it("says so when there are none", async () => {
    api.getConversations.mockResolvedValue([]);
    render(<PastChatsView />);
    // The large title of the page, and not a second one under it.
    expect(await screen.findByRole("heading", { name: "No chats yet", level: 1 })).toHaveClass("text-title");
    expect(screen.getByRole("link", { name: "Ask the coach" })).toHaveAttribute("href", "/coach");
  });

  it("offers Try again after an error", async () => {
    api.getConversations.mockRejectedValueOnce(new ApiError("Saved chats are not available.", 503)).mockResolvedValue(LIST);
    render(<PastChatsView />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Am I improving?")).toBeInTheDocument();
  });

  it("says that only the newest are here when the list is full", async () => {
    api.getConversations.mockResolvedValue(Array.from({ length: 50 }, (_, i) => ({ conversation_id: `c${i}`, title: `Chat ${i}`, updated_at: T_NEW })));
    render(<PastChatsView />);
    expect(await screen.findByText("Your 50 newest chats are here.")).toBeInTheDocument();
  });
});

describe("an old chat on Coach", () => {
  it("shows its messages, and a message sent in it goes to that chat (C7)", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    api.sendChat.mockResolvedValue({
      reply: "In the old chat.", history: [...OLD.history, ...turn("More", "In the old chat.")], conversation_id: "old",
      logged_sessions: [], saved: true, stored: true, seq: 3, updated_at: T_LATER,
    });
    render(<Chat />);
    expect(await screen.findByText("Here is an old answer.")).toBeInTheDocument();
    expect(screen.queryByText("Here is the newest answer.")).toBeNull();
    await userEvent.type(screen.getByLabelText("Message"), "More{Enter}");
    expect(await screen.findByText("In the old chat.")).toBeInTheDocument();
    const [message, history, id, , , how] = api.sendChat.mock.calls[0];
    expect([message, history, id, how.stored]).toEqual(["More", OLD.history, "old", true]);
  });

  it("shows nothing of the other chat and sends nothing until it is here", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    let arrive!: (c: StoredChat) => void;
    api.getConversation.mockReturnValue(new Promise((r) => (arrive = r)));
    render(<Chat />);
    expect(await screen.findByRole("status", { name: "Loading your chat" })).toBeInTheDocument();
    expect(screen.queryByText("Here is the newest answer.")).toBeNull();
    // New chat and Delete chat would act on the chat that is not on the screen.
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Chat options" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Message"), "Early{Enter}");
    expect(api.sendChat).not.toHaveBeenCalled();
    await act(async () => arrive(OLD));
    expect(await screen.findByText("Here is an old answer.")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveValue("Early");
  });

  it("stays when Coach opens again, brought up to date, and gives way only to a chat written in since", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    const first = render(<Chat />);
    await screen.findByText("Here is an old answer.");
    first.unmount();

    api.getConversation.mockResolvedValue({ ...OLD, items: [OLD.items[0], { ...OLD.items[1], reply: "Here is an old answer, settled." }] });
    const second = render(<Chat />);
    expect(await screen.findByText("Here is an old answer, settled.")).toBeInTheDocument();
    expect(screen.queryByText("Here is the newest answer.")).toBeNull();
    second.unmount();

    api.getLatestConversation.mockResolvedValue(stored("phone", "From my phone", "Written since.", T_LATER));
    render(<Chat />);
    expect(await screen.findByText("Written since.")).toBeInTheDocument();
  });

  it("goes when it was deleted on another device, and the newest chat does not take its place", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    const first = render(<Chat />);
    await screen.findByText("Here is an old answer.");
    first.unmount();
    api.getConversation.mockRejectedValue(new ApiError("Chat not found.", 404));
    render(<Chat />);
    await waitFor(() => expect(screen.queryByText("Here is an old answer.")).toBeNull());
    expect(screen.queryByText("Here is the newest answer.")).toBeNull();
    expect(screen.getByRole("button", { name: /Log a session/ })).toBeEnabled();
  });

  it("is the one that Delete chat deletes", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    render(<Chat />);
    await screen.findByText("Here is an old answer.");
    await userEvent.click(screen.getByRole("button", { name: "Chat options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(api.deleteConversation).toHaveBeenCalledWith("old");
    await waitFor(() => expect(screen.queryByText("Here is an old answer.")).toBeNull());
  });

  it("checks a card on the server before a tap writes", async () => {
    const DRAFT = { sport: "running", date: "2026-11-16", duration_min: 50, effort: 6 };
    const withDraft = (cards: unknown[]) => stored("old", "Ran 50 min", "Save it?", T_OLD, { drafts: [DRAFT], cards });
    handChat({ id: "old", newest: T_NEW });
    api.getConversation.mockResolvedValueOnce(withDraft([]));
    api.getConversation.mockResolvedValue(withDraft([{ type: "drafts", index: 0, status: "dismissed", data: null }]));
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("asks first when messages here are not saved (C6)", async () => {
    saveChat("user-1", cache({ saved: false }));
    handChat({ id: "old", newest: T_NEW });
    render(<Chat />);
    const box = await screen.findByRole("alertdialog", { name: "Open the other chat" });
    expect(box).toHaveTextContent("not saved will be lost");
    expect(screen.getByText("Here is the newest answer.")).toBeInTheDocument();
    expect(api.getConversation).not.toHaveBeenCalledWith("old");
    await userEvent.click(within(box).getByRole("button", { name: "Open chat" }));
    expect(await screen.findByText("Here is an old answer.")).toBeInTheDocument();
  });

  it("stays away when the answer is Keep", async () => {
    saveChat("user-1", cache({ saved: false }));
    handChat({ id: "old", newest: T_NEW });
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("Here is the newest answer.")).toBeInTheDocument();
    expect(loadChat("user-1")).toMatchObject({ conversationId: "new", saved: false });
  });

  it("waits while an answer comes in this chat, as New chat does", async () => {
    const waiting = { id: "u", role: "user", text: "How was it?", messageId: "m", sentAt: Date.now(), after: T_NEW };
    saveChat("user-1", cache({ items: [...cache().items, waiting] }));
    handChat({ id: "old", newest: T_NEW });
    render(<Chat />);
    expect(await screen.findByText(/The coach is still answering here/)).toBeInTheDocument();
    expect(screen.getByText("How was it?")).toBeInTheDocument();
    expect(api.getConversation).not.toHaveBeenCalledWith("old");
  });

  it("says so when it can't be opened, with Try again, and keeps the other chat", async () => {
    saveChat("user-1", cache());
    handChat({ id: "old", newest: T_NEW });
    api.getConversation.mockRejectedValueOnce(new ApiError("Can't reach the backend.", null));
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Here is an old answer.")).toBeInTheDocument();
  });

  it("says so when it is gone, and Send stays off", async () => {
    saveChat("user-1", cache());
    handChat({ id: "gone", newest: T_NEW });
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "This chat was deleted" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Message"), "Hi{Enter}");
    expect(api.sendChat).not.toHaveBeenCalled();
    expect(loadChat("user-1")).toMatchObject({ conversationId: "new" });
  });

  it("keeps a proposal from the chat it leaves", async () => {
    const change = { change_proposal: true, stored: false, version: "v", plan: { id: 1, name: "P" }, reason: "r",
      changes: [{ index: 0, type: "move", label: "Move", description: "Move intervals" }], warnings: [], accept: { changes: [] } };
    saveChat("user-1", cache({ items: [{ id: "new:1", role: "agent", text: "A change", logged: [], chatId: "new", seq: 1, changes: [{ key: "k", index: 0, status: "open", proposal: change }] }] }));
    handChat({ id: "old", newest: T_NEW });
    render(<Chat />);
    await screen.findByText("Here is an old answer.");
    expect(screen.getByRole("button", { name: /Change waiting: move intervals/ })).toBeInTheDocument();
  });
});

describe("a new chat from the list", () => {
  it("starts one, and the newest chat does not come back", async () => {
    handChat({ id: null, newest: T_NEW });
    render(<Chat />);
    expect(await screen.findByRole("button", { name: /Log a session/ })).toBeEnabled();
    await waitFor(() => expect(api.getLatestConversation).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText("Here is the newest answer.")).toBeNull();
  });

  it("asks first when messages are not saved", async () => {
    saveChat("user-1", cache({ saved: false }));
    handChat({ id: null, newest: T_NEW });
    render(<Chat />);
    expect(await screen.findByRole("alertdialog", { name: "New chat" })).toHaveTextContent("not saved will be lost");
    expect(screen.getByText("Here is the newest answer.")).toBeInTheDocument();
  });
});
