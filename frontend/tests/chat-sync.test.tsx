import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredChat } from "@/lib/api";

// #220: the server's chat is the truth, localStorage is a cache (D4, D7, D8, D12, D13).

let userId = "user-1";
// Held back by a test that needs the sign-in lookup to be slow.
let signIn: Promise<void> = Promise.resolve();
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => {
    await signIn;
    return userId;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(),
  getLatestConversation: vi.fn(),
  getConversation: vi.fn(),
  postCardEvent: vi.fn(),
  deleteConversation: vi.fn(),
  deleteConversations: vi.fn(),
  createSession: vi.fn(),
  updateSession: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getSessions: () => Promise.resolve([]),
  getPlans: () => Promise.resolve({ current: null, plans: [] }),
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
}));

const { Chat, LATEST_WAIT_MS } = await import("@/app/chat");
const { AccountView } = await import("@/app/account/account-view");
const { ApiError } = await import("@/lib/api");
const { loadChat, saveChat } = await import("@/lib/chat-storage");

const T1 = "2026-12-22T10:00:00.000000+00:00";
const T2 = "2026-12-22T11:00:00.000000+00:00";

const turn = (user: string, reply: string) => [
  { role: "user", content: user },
  { role: "assistant", content: [{ type: "text", text: reply }] },
];

const DRAFT = { sport: "running", date: "2026-12-22", duration_min: 50, effort: 6, distance_km: 10 };

/** The server's chat: each turn is a user item and an agent item. */
function server(id: string, turns: [string, string][], at = T1, extra: Record<string, unknown> = {}): StoredChat {
  return {
    conversation_id: id,
    updated_at: at,
    history: turns.flatMap(([u, r]) => turn(u, r)),
    items: turns.flatMap(([u, r], i) => [
      { seq: i * 2, kind: "user", text: u },
      {
        seq: i * 2 + 1, kind: "agent", reply: r, citations: [], logged_sessions: [], drafts: [], proposals: [],
        change_proposals: [], profile_updates: [], rule_proposals: [], cards: [], ...extra,
      },
    ]),
  } as StoredChat;
}

const answer = (reply: string, history: unknown[], more: Record<string, unknown> = {}) => ({
  reply, history, conversation_id: "c1", logged_sessions: [], saved: true, stored: true, reload: false, seq: 1,
  updated_at: T1, ...more,
});

const cached = (over: Record<string, unknown> = {}) => ({
  items: [
    { id: "c1:0", role: "user", text: "Hi coach" },
    { id: "c1:1", role: "agent", text: "Cached reply", logged: [] },
  ],
  history: turn("Hi coach", "Cached reply"),
  conversationId: "c1",
  stored: true,
  updatedAt: T1,
  saved: true,
  ...over,
});

beforeEach(() => {
  userId = "user-1";
  signIn = Promise.resolve();
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  api.getConversation.mockRejectedValue(new ApiError("Chat not found.", 404));
  api.getLatestConversation.mockResolvedValue(null);
  api.postCardEvent.mockResolvedValue({ seq: 9 });
  api.deleteConversation.mockResolvedValue(undefined);
  api.deleteConversations.mockResolvedValue(undefined);
});

async function send(text: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Message"), `${text}{Enter}`);
  return user;
}

const count = (text: string) => screen.queryAllByText(text).length;

describe("opening Coach", () => {
  it("shows the cache when the server can't be reached (D8)", async () => {
    saveChat("user-1", cached());
    api.getLatestConversation.mockRejectedValue(new ApiError("Can't reach the backend.", null));
    render(<Chat />);
    expect(await screen.findByText("Cached reply")).toBeInTheDocument();
    await waitFor(() => expect(api.getLatestConversation).toHaveBeenCalled());
    expect(count("Cached reply")).toBe(1);
  });

  it("shows the cache at once, then the server's version", async () => {
    saveChat("user-1", cached());
    let arrive!: (c: StoredChat) => void;
    api.getLatestConversation.mockReturnValue(new Promise((r) => (arrive = r)));
    render(<Chat />);
    expect(await screen.findByText("Cached reply")).toBeInTheDocument();
    arrive(server("c1", [["Hi coach", "Cached reply"], ["From the phone", "Server reply"]], T2));
    expect(await screen.findByText("Server reply")).toBeInTheDocument();
    expect(count("Cached reply")).toBe(1);
  });

  it("shows the latest chat on a browser with no cache", async () => {
    api.getLatestConversation.mockResolvedValue(server("c1", [["Ran 10 km", "Nice run"]]));
    render(<Chat />);
    expect(await screen.findByText("Nice run")).toBeInTheDocument();
    expect(screen.getByText("Ran 10 km")).toBeInTheDocument();
  });

  it("never shows another user's cache", async () => {
    saveChat("user-1", cached());
    userId = "user-2";
    render(<Chat />);
    await waitFor(() => expect(api.getLatestConversation).toHaveBeenCalled());
    expect(screen.queryByText("Cached reply")).toBeNull();
  });

  it("drops a stored chat that was deleted on another device", async () => {
    saveChat("user-1", cached());
    api.getLatestConversation.mockResolvedValue(null);
    render(<Chat />);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ items: [], leftAt: T1 }));
    expect(screen.queryByText("Cached reply")).toBeNull();
  });

  it("keeps a chat that has something unsaved", async () => {
    saveChat("user-1", cached({ saved: false }));
    api.getLatestConversation.mockResolvedValue(server("c2", [["Other", "Other reply"]], T2));
    render(<Chat />);
    await waitFor(() => expect(api.getLatestConversation).toHaveBeenCalled());
    expect(screen.getByText("Cached reply")).toBeInTheDocument();
    expect(screen.queryByText("Other reply")).toBeNull();
  });
});

describe("a chat from before the change (D4)", () => {
  const OLD = { items: cached().items, history: turn("Hi coach", "Cached reply"), conversationId: "c1" };

  it("is kept on open and imported by the next message, once", async () => {
    saveChat("user-1", OLD);
    api.getLatestConversation.mockResolvedValue(server("c9", [["Other", "Other reply"]], T2));
    const imported = [...OLD.history, ...turn("Second", "Reply 2")];
    api.sendChat.mockResolvedValue(answer("Reply 2", imported, { seq: 3 }));
    render(<Chat />);
    await send("Second");
    expect(await screen.findByText("Reply 2")).toBeInTheDocument();
    const [, history, id, , , turnInfo] = api.sendChat.mock.calls[0];
    expect(history).toEqual(OLD.history);
    expect(id).toBe("c1");
    expect(turnInfo).toMatchObject({ stored: false, messageId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    await send("Third");
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(2));
    expect(api.sendChat.mock.calls[1][5]).toMatchObject({ stored: true });
    expect(screen.queryByText("Other reply")).toBeNull();
  });
});

describe("New chat (D7)", () => {
  it("does not bring the old chat back after a reload, and keeps a waiting change", async () => {
    saveChat("user-1", cached({
      items: [{ id: "c1:1", role: "agent", text: "Here is a change", logged: [], chatId: "c1", seq: 1,
        changes: [{ key: "k", index: 0, status: "open", proposal: { reason: "r", changes: [{ index: 0, type: "move", label: "Move", description: "Move intervals" }], warnings: [], plan: { id: 1, name: "P" }, accept: { changes: [] } } }] }],
    }));
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Here is a change"]]));
    api.getLatestConversation.mockRejectedValueOnce(new ApiError("offline", null));
    const { unmount } = render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "New chat" }));
    unmount();
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Here is a change"]]));
    render(<Chat />);
    await waitFor(() => expect(api.getLatestConversation).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: /Change waiting/ })).toBeInTheDocument();
    expect(screen.queryByText("Hi coach")).toBeNull();
    expect(screen.queryByText("Here is a change")).toBeNull();
  });
});

describe("a chat that was not saved (D12, D13)", () => {
  it("shows the reply and a calm line until the next saved message", async () => {
    const h1 = turn("One", "Reply 1");
    const h2 = [...h1, ...turn("Two", "Reply 2")];
    api.sendChat.mockResolvedValueOnce(answer("Reply 1", h1, { saved: false, stored: false, seq: null, updated_at: null }));
    api.sendChat.mockResolvedValueOnce(answer("Reply 2", h2, { seq: 3 }));
    const { unmount } = render(<Chat />);
    await send("One");
    const line = await screen.findByText(/This chat was not saved/);
    expect(line.closest("[aria-live=polite]")).not.toBeNull();
    expect(screen.getByText("Reply 1")).toBeInTheDocument();
    unmount();
    render(<Chat />);
    expect(await screen.findByText(/This chat was not saved/)).toBeInTheDocument();
    await send("Two");
    await screen.findByText("Reply 2");
    expect(api.sendChat.mock.calls[1][1]).toEqual(h1);
    expect(screen.queryByText(/This chat was not saved/)).toBeNull();
  });
});

describe("a send that failed", () => {
  it("shows the turn once when the server had stored it (D8)", async () => {
    saveChat("user-1", cached());
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"]]));
    api.getConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"], ["Timed out", "Stored reply"]], T2));
    api.sendChat.mockRejectedValue(new ApiError("Can't reach the backend.", null));
    render(<Chat />);
    await screen.findByText("Cached reply");
    await send("Timed out");
    expect(await screen.findByText("Stored reply")).toBeInTheDocument();
    expect(count("Timed out")).toBe(1);
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  });

  it("sends again with the same message id", async () => {
    api.sendChat.mockRejectedValueOnce(new ApiError("Can't reach the backend.", null));
    api.sendChat.mockResolvedValueOnce(answer("Reply 1", turn("Hello", "Reply 1")));
    render(<Chat />);
    const user = await send("Hello");
    await user.click(await screen.findByRole("button", { name: "Send again" }));
    await screen.findByText("Reply 1");
    expect(api.sendChat.mock.calls[1][5].messageId).toBe(api.sendChat.mock.calls[0][5].messageId);
    expect(count("Hello")).toBe(1);
  });

  it("reloads the chat on 409 without losing what the user typed", async () => {
    saveChat("user-1", cached());
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"]]));
    api.getConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"], ["Elsewhere", "Phone reply"]], T2));
    let fail!: (e: unknown) => void;
    api.sendChat.mockReturnValue(new Promise((_, r) => (fail = r)));
    render(<Chat />);
    await screen.findByText("Cached reply");
    const user = await send("Mine");
    await user.type(screen.getByLabelText("Message"), "next thought");
    fail(new ApiError("This chat changed on another device while the coach answered. Load it again and resend your message.", 409));
    expect(await screen.findByText("Phone reply")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveValue("next thought");
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
    expect(screen.getByText(/Mine/)).toBeInTheDocument();
  });

  it("keeps the text in the field when the chat was deleted (404)", async () => {
    saveChat("user-1", cached());
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"]]));
    api.sendChat.mockRejectedValue(new ApiError("Chat not found.", 404));
    render(<Chat />);
    await screen.findByText("Cached reply");
    await send("Still there?");
    expect(await screen.findByText(/This chat was deleted/)).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveValue("Still there?");
    expect(screen.queryByText("Cached reply")).toBeNull();
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ conversationId: null, leftAt: T1 }));
  });

  it("fetches the chat again when the answer says reload", async () => {
    api.getConversation.mockResolvedValue(server("c1", [["From the phone", "Phone reply"], ["Hello", "Reply 1"]], T2));
    api.sendChat.mockResolvedValue(answer("Reply 1", turn("Hello", "Reply 1"), { reload: true, seq: 3 }));
    render(<Chat />);
    await send("Hello");
    expect(await screen.findByText("Phone reply")).toBeInTheDocument();
    expect(count("Reply 1")).toBe(1);
  });
});

describe("a declined first message", () => {
  it("leaves no chat id behind, so the next message is not taken for a deleted chat", async () => {
    api.sendChat.mockResolvedValueOnce(answer("I can't help with that.", [], { stored: false, seq: null, updated_at: null }));
    api.sendChat.mockResolvedValueOnce(answer("Reply 1", turn("Hello", "Reply 1")));
    render(<Chat />);
    await send("No");
    await screen.findByText("I can't help with that.");
    await send("Hello");
    await screen.findByText("Reply 1");
    expect(api.sendChat.mock.calls[1][2]).toBeNull();
  });
});

describe("cards (D5)", () => {
  const withDraft = server("c1", [["draft please", "Here is your run"]], T1, { drafts: [DRAFT] });

  it("sends a tap as a note event and appends the note to the history", async () => {
    api.getLatestConversation.mockResolvedValue(withDraft);
    api.sendChat.mockResolvedValue(answer("ok", [], { seq: 4 }));
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss draft" }));
    await waitFor(() => expect(api.postCardEvent).toHaveBeenCalled());
    const [id, event] = api.postCardEvent.mock.calls[0];
    expect(id).toBe("c1");
    expect(event).toMatchObject({ card: { type: "drafts", seq: 1, index: 0 }, status: "dismissed" });
    expect(event.note).toMatch(/^\[User dismissed the draft/);
    expect(JSON.stringify(loadChat("user-1"))).toContain("[User dismissed the draft");
  });

  it("keeps the note in the history when the server does not take it", async () => {
    api.getLatestConversation.mockResolvedValue(withDraft);
    api.postCardEvent.mockRejectedValue(new ApiError("down", 503));
    api.sendChat.mockResolvedValue(answer("ok", []));
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss draft" }));
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ unsynced: true }));
    await send("next");
    await waitFor(() => expect(api.sendChat).toHaveBeenCalled());
    expect(JSON.stringify(api.sendChat.mock.calls[0][1])).toContain("[User dismissed the draft");
  });

  it("sends an edit of a logged session as a note event, twice too", async () => {
    // jsdom has no showModal.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    const run = { id: 7, ...DRAFT };
    api.getLatestConversation.mockResolvedValue(server("c1", [["10 km today", "Logged"]], T1, { logged_sessions: [run] }));
    api.updateSession.mockImplementation(async (_id: number, input: object) => ({ ...run, ...input }));
    render(<Chat />);
    const user = userEvent.setup();
    for (const [n, km] of [[1, "12"], [2, "14"]] as const) {
      await user.click(await screen.findByRole("button", { name: "Edit" }));
      const sheet = screen.getByRole("dialog", { hidden: true });
      const field = within(sheet).getByLabelText("Distance (km)");
      await user.clear(field);
      await user.type(field, km);
      await user.click(within(sheet).getByRole("button", { name: "Save changes", hidden: true }));
      await waitFor(() => expect(api.postCardEvent).toHaveBeenCalledTimes(n));
      expect(api.postCardEvent.mock.calls[n - 1][1]).toMatchObject({
        card: { type: "logged_sessions", seq: 1, index: 0 },
        status: "edited",
        data: { distance_km: Number(km) },
      });
    }
    await waitFor(() => expect(loadChat("user-1")).not.toMatchObject({ unsynced: true }));
  });

  it("shows the card states that another device set", async () => {
    const saved = { id: 7, ...DRAFT };
    api.getLatestConversation.mockResolvedValue(
      server("c1", [["draft please", "Here is your run"]], T1, {
        drafts: [DRAFT],
        cards: [{ type: "drafts", index: 0, status: "saved", data: saved }],
      }),
    );
    render(<Chat />);
    expect(await screen.findByText(/Logged ·/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dismiss draft" })).toBeNull();
  });

  it("draws a closed card without buttons", async () => {
    api.getLatestConversation.mockResolvedValue(
      server("c1", [["draft please", "Here is your run"]], T1, {
        drafts: [DRAFT],
        cards: [{ type: "drafts", index: 0, status: "closed", data: null }],
      }),
    );
    render(<Chat />);
    const card = await screen.findByRole("region", { name: /Answered earlier/ });
    expect(within(card).queryByRole("button")).toBeNull();
  });
});

describe("deleting chats (D7)", () => {
  async function openMenu() {
    saveChat("user-1", cached());
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"]]));
    render(<Chat />);
    await screen.findByText("Cached reply");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    return user;
  }

  it("asks first, then deletes the chat and its cache", async () => {
    const user = await openMenu();
    const box = screen.getByRole("alertdialog", { name: "Delete chat" });
    expect(box).toHaveTextContent("Logged sessions stay");
    expect(api.deleteConversation).not.toHaveBeenCalled();
    await user.click(within(box).getByRole("button", { name: "Delete" }));
    expect(api.deleteConversation).toHaveBeenCalledWith("c1");
    await waitFor(() => expect(screen.queryByText("Cached reply")).toBeNull());
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ conversationId: null, leftAt: T1 }));
  });

  it("treats 404 as deleted", async () => {
    api.deleteConversation.mockRejectedValue(new ApiError("Chat not found.", 404));
    const user = await openMenu();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Cached reply")).toBeNull());
  });

  it("says when the chat was not deleted", async () => {
    api.deleteConversation.mockRejectedValue(new ApiError("Saved chats aren't available right now.", 503));
    const user = await openMenu();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The chat was not deleted");
    expect(screen.getByText("Cached reply")).toBeInTheDocument();
  });

  it("deletes all chats from Account after a confirm", async () => {
    saveChat("user-1", cached());
    render(<AccountView />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete all chats" }));
    const box = screen.getByRole("alertdialog", { name: "Delete all chats" });
    expect(box).toHaveTextContent("Logged sessions stay");
    await user.click(within(box).getByRole("button", { name: "Delete" }));
    expect(api.deleteConversations).toHaveBeenCalled();
    expect(await screen.findByText("All chats are deleted.")).toBeInTheDocument();
    expect(loadChat("user-1")).toBeNull();
  });
});

// --- Review round 1 ---------------------------------------------------------------------

/** A promise a test settles by hand. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const offline = () => new ApiError("Can't reach the backend.", null);
const tick = () => new Promise((r) => setTimeout(r, 20));
const dismiss = () => screen.queryByRole("button", { name: "Dismiss draft" });
const draftChat = (turns: [string, string][], at = T1) => {
  const chat = server("c1", turns, at);
  (chat.items[1] as { drafts: unknown[] }).drafts = [DRAFT];
  return chat;
};

describe("a card tapped during a send (R1)", () => {
  it("keeps its state when the chat has an unsaved turn and the answer says reload", async () => {
    const h1 = turn("draft please", "Here is your run");
    const h2 = [...h1, ...turn("Two", "Reply 2")];
    const h3 = [...h2, ...turn("Three", "Reply 3")];
    const third = later<unknown>();
    api.sendChat.mockResolvedValueOnce(answer("Here is your run", h1, { drafts: [DRAFT] }));
    api.sendChat.mockResolvedValueOnce(answer("Reply 2", h2, { saved: false, seq: null }));
    api.sendChat.mockReturnValueOnce(third.promise);
    api.getConversation.mockResolvedValue(draftChat([["draft please", "Here is your run"], ["Two", "Reply 2"], ["Three", "Reply 3"]], T2));
    render(<Chat />);
    await send("draft please");
    await screen.findByText("Here is your run");
    await send("Two");
    await screen.findByText("Reply 2");
    await send("Three");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss draft" }));
    third.resolve(answer("Reply 3", h3, { reload: true, seq: 5 }));
    await screen.findByText("Reply 3");
    await tick();
    expect(dismiss()).toBeNull();
    expect(JSON.stringify(loadChat("user-1"))).toContain("[User dismissed the draft");
  });

  it("keeps its state when the send gets no answer and the tap did not reach the server", async () => {
    saveChat("user-1", cached({
      items: [
        { id: "c1:0", role: "user", text: "draft please" },
        { id: "c1:1", role: "agent", text: "Here is your run", logged: [], chatId: "c1", seq: 1,
          drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] },
      ],
      history: turn("draft please", "Here is your run"),
    }));
    api.getLatestConversation.mockResolvedValue(draftChat([["draft please", "Here is your run"]]));
    api.getConversation.mockResolvedValue(draftChat([["draft please", "Here is your run"], ["Timed out", "Stored reply"]], T2));
    const post = later<unknown>();
    const answerOf = later<unknown>();
    api.postCardEvent.mockReturnValue(post.promise);
    api.sendChat.mockReturnValue(answerOf.promise);
    render(<Chat />);
    await screen.findByText("Here is your run");
    await tick();
    await send("Timed out");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss draft" }));
    answerOf.reject(offline());
    await tick();
    post.reject(offline()); // the post was still running when the send failed
    await tick();
    expect(dismiss()).toBeNull();
    expect(JSON.stringify(loadChat("user-1"))).toContain("[User dismissed the draft");
  });
});

describe("Delete chat when the cache does not know the chat is stored (R2)", () => {
  const OLD = { items: cached().items, history: turn("Hi coach", "Cached reply"), conversationId: "c1" };

  async function deleteIt() {
    saveChat("user-1", OLD);
    api.getLatestConversation.mockRejectedValue(offline());
    render(<Chat />);
    await screen.findByText("Cached reply");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Chat options" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
  }

  it("deletes it on the server too", async () => {
    await deleteIt();
    await waitFor(() => expect(screen.queryByText("Cached reply")).toBeNull());
    expect(api.deleteConversation).toHaveBeenCalledWith("c1");
  });

  it.each([["offline", null], ["a server error", 503]])("keeps the chat and says so: %s", async (_, status) => {
    api.deleteConversation.mockRejectedValue(new ApiError("no", status));
    await deleteIt();
    expect(await screen.findByRole("alert")).toHaveTextContent("The chat was not deleted");
    expect(screen.getByText("Cached reply")).toBeInTheDocument();
    expect(loadChat("user-1")).toMatchObject({ conversationId: "c1" });
  });
});

describe("a cache from before the change that the server has (R3)", () => {
  const OLD = { items: cached().items, history: turn("Hi coach", "Cached reply"), conversationId: "c1" };
  const mine = () => server("c1", [["Hi coach", "Cached reply"]]);
  const other = () => server("c9", [["Other", "Other reply"]], T2);

  it("is marked stored when it is the latest, so a delete elsewhere is seen", async () => {
    saveChat("user-1", OLD);
    api.getLatestConversation.mockResolvedValue(mine());
    const { unmount } = render(<Chat />);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ stored: true, conversationId: "c1" }));
    expect(api.getConversation).not.toHaveBeenCalled();
    unmount();
    api.getLatestConversation.mockResolvedValue(null);
    render(<Chat />);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ items: [] }));
    expect(screen.queryByText("Cached reply")).toBeNull();
  });

  it("is asked for by id once when another chat is the latest", async () => {
    saveChat("user-1", OLD);
    api.getLatestConversation.mockResolvedValue(other());
    api.getConversation.mockResolvedValue(mine());
    render(<Chat />);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ stored: true, conversationId: "c1" }));
    expect(api.getConversation).toHaveBeenCalledTimes(1);
    expect(api.getConversation).toHaveBeenCalledWith("c1");
    expect(count("Cached reply")).toBe(1);
  });

  it.each([["latest", true], ["the chat itself", false]])("is left alone when %s can't be fetched", async (_, latestFails) => {
    saveChat("user-1", OLD);
    if (latestFails) api.getLatestConversation.mockRejectedValue(offline());
    else api.getLatestConversation.mockResolvedValue(other());
    api.getConversation.mockRejectedValue(offline());
    render(<Chat />);
    await screen.findByText("Cached reply");
    await tick();
    expect(loadChat("user-1")).toEqual(OLD);
    expect(api.getConversation).toHaveBeenCalledTimes(latestFails ? 0 : 1);
  });

  it("keeps what only this device has, such as a card note", async () => {
    saveChat("user-1", { ...OLD, history: [...OLD.history, { role: "user", content: "[User dismissed the draft.]" }] });
    api.getLatestConversation.mockResolvedValue(mine());
    render(<Chat />);
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ stored: true, unsynced: true }));
    expect(JSON.stringify(loadChat("user-1"))).toContain("[User dismissed the draft.]");
  });
});

describe("a draft saved while the chat is fetched again", () => {
  it("still settles its card", async () => {
    const h1 = turn("draft please", "Here is your run");
    const h2 = [...h1, ...turn("Two", "Reply 2")];
    const saving = later<unknown>();
    api.createSession.mockReturnValue(saving.promise);
    api.sendChat.mockResolvedValueOnce(answer("Here is your run", h1, { drafts: [DRAFT], saved: false, stored: false, seq: null }));
    api.sendChat.mockResolvedValueOnce(answer("Reply 2", h2, { reload: true, seq: 3 }));
    api.getConversation.mockResolvedValue(draftChat([["draft please", "Here is your run"], ["Two", "Reply 2"]], T2));
    render(<Chat />);
    await send("draft please");
    await screen.findByText("Here is your run");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await send("Two");
    await screen.findByText("Reply 2");
    await tick();
    saving.resolve({ id: 7, ...DRAFT });
    await waitFor(() => expect(dismiss()).toBeNull());
    expect(api.postCardEvent.mock.calls[0][1]).toMatchObject({ card: { type: "drafts", seq: 1, index: 0 }, status: "saved" });
  });
});

describe("a message before the chat is restored", () => {
  it("is not sent, and stays in the field, until sign-in is known", async () => {
    saveChat("user-1", cached());
    const gate = later<void>();
    signIn = gate.promise;
    api.getLatestConversation.mockResolvedValue(server("c1", [["Hi coach", "Cached reply"]]));
    api.sendChat.mockResolvedValue(answer("Reply 2", []));
    render(<Chat />);
    await send("Early");
    expect(api.sendChat).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("Early");
    gate.resolve();
    expect(await screen.findByText("Cached reply")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveValue("Early");
  });

  it("is not mixed with another chat when a card post was still running", async () => {
    saveChat("user-1", cached({
      items: [{ id: "c1:1", role: "agent", text: "Cached reply", logged: [], chatId: "c1", seq: 1,
        drafts: [{ key: "k", index: 0, status: "open", draft: DRAFT }] }],
    }));
    sessionStorage.setItem("treningsagent.savedDraft", JSON.stringify({ ref: { itemId: "c1:1", key: "k" }, session: { id: 7, ...DRAFT } }));
    const post = later<unknown>();
    const reply = later<unknown>();
    api.postCardEvent.mockReturnValue(post.promise);
    api.sendChat.mockReturnValue(reply.promise);
    api.getLatestConversation.mockResolvedValue(server("c2", [["Other", "Other reply"]], T2));
    render(<Chat />);
    await screen.findByText("Cached reply");
    await send("Mine");
    post.resolve({ seq: 9 });
    await tick();
    expect(screen.queryByText("Other reply")).toBeNull();
    reply.resolve(answer("Reply to mine", turn("Mine", "Reply to mine"), { seq: 3 }));
    expect(await screen.findByText("Reply to mine")).toBeInTheDocument();
    expect(screen.queryByText("Other reply")).toBeNull();
  });
});

describe("leaving Coach before the answer", () => {
  it("keeps an answer that was not saved in the cache", async () => {
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    const { unmount } = render(<Chat />);
    await send("One");
    unmount();
    reply.resolve(answer("Reply 1", turn("One", "Reply 1"), { saved: false, stored: false, seq: null }));
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ saved: false, history: turn("One", "Reply 1") }));
    expect(JSON.stringify(loadChat("user-1"))).toContain('"text":"Reply 1"');
  });

  it("does not bring the chat back after sign-out", async () => {
    const reply = later<unknown>();
    api.sendChat.mockReturnValue(reply.promise);
    const { unmount } = render(<Chat />);
    await send("One");
    unmount();
    localStorage.clear();
    reply.resolve(answer("Reply 1", turn("One", "Reply 1"), { saved: false }));
    await tick();
    expect(loadChat("user-1")).toBeNull();
  });
});

describe("a card tap on a chat deleted elsewhere (404)", () => {
  it("drops the chat and says so, like a send", async () => {
    api.getLatestConversation.mockResolvedValue(draftChat([["draft please", "Here is your run"]]));
    api.postCardEvent.mockRejectedValue(new ApiError("Chat not found.", 404));
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss draft" }));
    expect(await screen.findByText(/This chat was deleted/)).toBeInTheDocument();
    expect(screen.queryByText("Here is your run")).toBeNull();
    await waitFor(() => expect(loadChat("user-1")).toMatchObject({ conversationId: null, leftAt: T1 }));
  });
});

describe("New chat with unsaved messages", () => {
  async function open() {
    saveChat("user-1", cached({ saved: false }));
    render(<Chat />);
    await screen.findByText("Cached reply");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "New chat" }));
    return user;
  }

  it("asks first and says what is lost", async () => {
    const user = await open();
    const box = screen.getByRole("alertdialog", { name: "New chat" });
    expect(box).toHaveTextContent("not saved will be lost");
    expect(screen.getByText("Cached reply")).toBeInTheDocument();
    await user.click(within(box).getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByText("Cached reply")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(screen.getByRole("button", { name: "Start new chat" }));
    expect(screen.queryByText("Cached reply")).toBeNull();
    expect(api.deleteConversation).not.toHaveBeenCalled();
  });
});

describe("live regions", () => {
  const nested = () => document.querySelectorAll("[aria-live] [role=status], [role=status] [aria-live]").length;

  it("has one for the unsaved line on Coach", async () => {
    saveChat("user-1", cached({ saved: false }));
    render(<Chat />);
    const line = await screen.findByText(/This chat was not saved/);
    expect(line.closest("[aria-live=polite]")).not.toBeNull();
    expect(line.closest("[role=status]")).toBeNull();
  });

  it("has one for the line on Account", async () => {
    render(<AccountView />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Delete all chats" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const line = await screen.findByText("All chats are deleted.");
    expect(line.closest("[aria-live=polite]")).not.toBeNull();
    expect(nested()).toBe(0);
  });
});

describe("opening Coach without a cache", () => {
  const loading = () => screen.queryByRole("status", { name: "Loading your chat" });

  it("shows a loading state and sends nothing until the latest chat arrives", async () => {
    const latest = later<StoredChat | null>();
    api.getLatestConversation.mockReturnValue(latest.promise);
    api.sendChat.mockResolvedValue(answer("Reply 2", [], { seq: 3 }));
    render(<Chat />);
    await waitFor(() => expect(loading()).not.toBeNull());
    expect(screen.queryByRole("button", { name: /Log a session/ })).toBeNull(); // no new chat yet
    await send("Early");
    expect(api.sendChat).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("Early");
    latest.resolve(server("c1", [["Ran 10 km", "Nice run"]]));
    expect(await screen.findByText("Nice run")).toBeInTheDocument();
    expect(loading()).toBeNull();
    await userEvent.type(screen.getByLabelText("Message"), "{Enter}");
    await waitFor(() => expect(api.sendChat).toHaveBeenCalled());
    expect(api.sendChat.mock.calls[0][2]).toBe("c1");
  });

  it("can be used when the request fails", async () => {
    api.getLatestConversation.mockRejectedValue(offline());
    api.sendChat.mockResolvedValue(answer("Reply 1", turn("Hello", "Reply 1")));
    render(<Chat />);
    expect(await screen.findByRole("button", { name: /Log a session/ })).toBeInTheDocument();
    expect(loading()).toBeNull();
    await send("Hello");
    expect(await screen.findByText("Reply 1")).toBeInTheDocument();
  });

  it("can be used when the request never answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.getLatestConversation.mockReturnValue(new Promise(() => {}));
      render(<Chat />);
      await waitFor(() => expect(loading()).not.toBeNull());
      await vi.advanceTimersByTimeAsync(LATEST_WAIT_MS - 1000);
      expect(loading()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(2000);
      await waitFor(() => expect(loading()).toBeNull());
      expect(screen.getByRole("button", { name: /Log a session/ })).toBeInTheDocument();
      expect(api.getLatestConversation.mock.calls[0][0].aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
