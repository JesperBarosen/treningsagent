// Leaving a chat for another one: what the user did in the first chat is not
// undone by it, and nothing is stored twice. The server here is a small copy of
// the real one: a card note it takes is in the chat it gives back.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardEvent, StoredChat } from "@/lib/api";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: null } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(), getConversations: vi.fn(), getLatestConversation: vi.fn(), getConversation: vi.fn(), postCardEvent: vi.fn(),
  deleteConversation: vi.fn(), createSession: vi.fn(), createPlan: vi.fn(), applyPlanChange: vi.fn(), deleteSession: vi.fn(),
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
const { handChat, peekHandedChat } = await import("@/lib/past-chats");
const { loadChat, owe, saveChat } = await import("@/lib/chat-storage");
const { reportDraftSaved } = await import("@/lib/chat-drafts");

const T_A = "2026-12-24T10:00:00.000000+00:00";
const T_B = "2026-11-16T10:00:00.000000+00:00";
const DRAFT = { sport: "running", date: "2026-12-24", duration_min: 50, effort: 6 };
const SESSION = { id: 7, ...DRAFT };
const PLAN = {
  accept: {},
  plan: { name: "Half marathon", start_date: "2026-12-28", end_date: "2027-01-10", weeks: 2, sessions: [], rationale: "",
    week_meta: [{ index: 1, kind: "build", note: null }, { index: 2, kind: "build", note: null }],
    weekly: [{ index: 1, kind: "build", sessions: 3, planned_load: 0 }, { index: 2, kind: "build", sessions: 3, planned_load: 0 }] },
};
const CHANGE = {
  change_proposal: true, stored: false, version: "v", plan: { id: 1, name: "Half marathon" }, reason: "A busy week.", warnings: [], accept: { changes: [{}] },
  changes: [{ index: 0, type: "move", label: "Move", description: "Move intervals to Friday" }],
};

let server: Record<string, StoredChat>;
/** The server's answer to a card note, or what it throws. */
let noteFails: InstanceType<typeof ApiError> | null;

function chat(id: string, said: string, reply: string, at: string, cards: Record<string, unknown> = {}): StoredChat {
  return {
    conversation_id: id, updated_at: at,
    history: [{ role: "user", content: said }, { role: "assistant", content: [{ type: "text", text: reply }] }],
    items: [
      { seq: 0, kind: "user", text: said },
      { seq: 1, kind: "agent", reply, citations: [], logged_sessions: [], drafts: [], proposals: [], change_proposals: [], profile_updates: [], rule_proposals: [], cards: [], ...cards },
    ],
  } as unknown as StoredChat;
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/coach");
  noteFails = null;
  server = { b: chat("b", "Older words", "The older answer.", T_B) };
  api.getConversation.mockImplementation(async (id: string) => {
    if (!server[id]) throw new ApiError("Chat not found.", 404);
    return structuredClone(server[id]);
  });
  api.getLatestConversation.mockImplementation(async () => structuredClone(server.a ?? server.b));
  api.postCardEvent.mockImplementation(async (id: string, { note, card, status, data }: CardEvent) => {
    if (noteFails) throw noteFails;
    const to = server[id];
    to.history.push({ role: "user", content: note });
    const item = to.items.find((i) => i.seq === card?.seq);
    if (item?.kind === "agent") item.cards.push({ type: card!.type, index: card!.index, status, data: data ?? null } as never);
    return { seq: to.history.length };
  });
  api.deleteConversation.mockImplementation(async (id: string) => void delete server[id]);
  api.createSession.mockResolvedValue(SESSION);
  api.createPlan.mockResolvedValue({ id: 3, ...PLAN.plan });
  api.applyPlanChange.mockResolvedValue({});
});
afterEach(() => vi.useRealTimers());

/** Coach as Next keeps it: hidden while the user is on another page. */
function openCoach() {
  const view = render(<Activity mode="visible"><Chat /></Activity>);
  return {
    async away() {
      await act(async () => view.rerender(<Activity mode="hidden"><Chat /></Activity>));
    },
    async pick(id: string | null) {
      handChat({ id, newest: T_A });
      await act(async () => view.rerender(<Activity mode="visible"><Chat /></Activity>));
    },
    /** To Past chats, a tap on chat `id`, and back on Coach. */
    async open(id: string | null) {
      await this.away();
      await this.pick(id);
    },
  };
}
/** What is on the screen, and not in a hidden page. */
const seen = (text: string | RegExp) => screen.findByText(text);

const CARDS = [
  ["a draft", { drafts: [DRAFT] }, "Save", "createSession"],
  ["a plan", { proposals: [PLAN] }, "Accept", "createPlan"],
  ["a plan change", { change_proposals: [CHANGE] }, "Accept", "applyPlanChange"],
] as const;

describe.each(CARDS)("R1: %s that was answered stays answered", (_, cards, button, write) => {
  beforeEach(() => {
    server.a = chat("a", "Help me", "Look at this.", T_A, structuredClone(cards) as Record<string, unknown>);
  });
  const answered = async () => {
    await seen("Look at this.");
    await waitFor(() => expect(screen.queryByRole("button", { name: button })).toBeNull());
  };

  it("when its note failed at first: it is sent before the chat is left", async () => {
    const coach = openCoach();
    await seen("Look at this.");
    noteFails = new ApiError("Saved chats are not available.", 503);
    await userEvent.click(screen.getByRole("button", { name: button }));
    await answered();
    noteFails = null;
    await coach.open("b");
    await seen("The older answer.");
    expect(server.a.items[1]).toMatchObject({ cards: [{ index: 0 }] });
    await coach.open("a");
    await answered();
    expect(api[write]).toHaveBeenCalledTimes(1);
  });

  it("when its note never gets through: it asks first, and the card is still answered later", async () => {
    const coach = openCoach();
    await seen("Look at this.");
    noteFails = new ApiError("Can't reach the backend.", null);
    await userEvent.click(screen.getByRole("button", { name: button }));
    await answered();
    await coach.open("b");
    const box = await screen.findByRole("alertdialog", { name: "Open the other chat" });
    expect(box).toHaveTextContent("not sent yet");
    await userEvent.click(within(box).getByRole("button", { name: "Open chat" }));
    await seen("The older answer.");
    await coach.open("a");
    await answered();
    // And the server hears of it once it can, from another chat too.
    await coach.away();
    noteFails = null;
    await coach.pick("b");
    await waitFor(() => expect(server.a.items[1]).toMatchObject({ cards: [{ index: 0 }] }));
    expect(api[write]).toHaveBeenCalledTimes(1);
  });

  it("when the chat is left before the save returns", async () => {
    let saved!: (v: unknown) => void;
    api[write].mockReturnValue(new Promise((r) => (saved = r)));
    const coach = openCoach();
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: button }));
    await coach.open("b");
    await seen("The older answer.");
    await act(async () => saved(write === "createSession" ? SESSION : { id: 3, ...PLAN.plan }));
    await waitFor(() => expect(server.a.items[1]).toMatchObject({ cards: [{ index: 0 }] }));
    expect(screen.getByText("The older answer.")).toBeInTheDocument();
    await coach.open("a");
    await answered();
    expect(api[write]).toHaveBeenCalledTimes(1);
  });

  it("when the user is back before the save returns, and taps again", async () => {
    let saved!: (v: unknown) => void;
    api[write].mockReturnValue(new Promise((r) => (saved = r)));
    const coach = openCoach();
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: button }));
    await coach.open("b");
    await seen("The older answer.");
    await coach.open("a");
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: button }));
    await act(async () => saved(write === "createSession" ? SESSION : { id: 3, ...PLAN.plan }));
    await answered();
    expect(api[write]).toHaveBeenCalledTimes(1);
  });

  it("when the user goes to another page before the save returns", async () => {
    let saved!: (v: unknown) => void;
    api[write].mockReturnValue(new Promise((r) => (saved = r)));
    noteFails = new ApiError("Can't reach the backend.", null);
    const coach = openCoach();
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(api[write]).toHaveBeenCalled());
    await coach.away();
    await act(async () => saved(write === "createSession" ? SESSION : { id: 3, ...PLAN.plan }));
    await coach.pick("a");
    await answered();
  });
});

describe("R8: two answers to one card reach the server in the order they were given", () => {
  const undo = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await screen.findByText(/^Undone/);
  };
  const states = () => (server.a.items[1] as unknown as { cards: { status: string }[] }).cards.map((c) => c.status);
  beforeEach(() => {
    server.a = chat("a", "Help me", "Look at this.", T_A, { drafts: [DRAFT] });
    api.deleteSession.mockResolvedValue(undefined);
  });
  /** The next notes to the server fail as this says, one by one; then they pass. */
  const failing = (...fails: InstanceType<typeof ApiError>[]) => {
    const pass = api.postCardEvent.getMockImplementation()!;
    api.postCardEvent.mockImplementation(async (...args: unknown[]) => {
      const e = fails.shift();
      if (e) throw e;
      return pass(...args);
    });
  };
  const down = () => new ApiError("Saved chats are not available.", 503);

  it("when the first one is still on its way as the second is given, and then fails", async () => {
    openCoach();
    await seen("Look at this.");
    let fail!: (e: unknown) => void;
    api.postCardEvent.mockImplementationOnce(() => new Promise((_, no) => (fail = no)));
    await undo();
    await act(async () => fail(down()));
    await waitFor(() => expect(states()).toEqual(["saved", "removed"]));
  });

  it("when the first one fails again as the chat is left", async () => {
    const coach = openCoach();
    await seen("Look at this.");
    noteFails = down();
    await undo();
    noteFails = null;
    failing(down());
    await coach.open("b");
    // The first is not through, so the second waits for it.
    await screen.findByRole("alertdialog", { name: "Open the other chat" });
    expect(states()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Open chat" }));
    await seen("The older answer.");
    await coach.open(null);
    await waitFor(() => expect(states()).toEqual(["saved", "removed"]));
  });
});

it("N5: a card that another tab answered is not saved again, though the server has not heard of it", async () => {
  server.a = chat("a", "Help me", "Look at this.", T_A, { drafts: [DRAFT] });
  openCoach();
  await seen("Look at this.");
  const event = { note: "[User saved the draft as: x (id 7).]", card: { type: "drafts", seq: 1, index: 0 }, status: "saved", data: SESSION };
  owe("user-1", { chatId: "a", event } as never); // the other tab, on the same device
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(api.createSession).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument(); // the saved session's card
});

it("R1: a new chat asks too, and Keep changes nothing", async () => {
  server.a = chat("a", "Help me", "Look at this.", T_A, { drafts: [DRAFT] });
  openCoach();
  await seen("Look at this.");
  noteFails = new ApiError("Can't reach the backend.", null);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: "New chat" }));
  await userEvent.click(within(await screen.findByRole("alertdialog", { name: "New chat" })).getByRole("button", { name: "Keep" }));
  expect(screen.getByText("Look at this.")).toBeInTheDocument();
});

it("R1: a draft saved in the Log form settles its card, also when another chat is open by then", async () => {
  server.a = chat("a", "Help me", "Look at this.", T_A, { drafts: [DRAFT] });
  const coach = openCoach();
  await seen("Look at this.");
  await coach.open("b");
  await seen("The older answer.");
  await coach.away();
  reportDraftSaved({ itemId: "a:1", key: "a:1:drafts:0", place: { chatId: "a", seq: 1, index: 0 } } as never, SESSION as never);
  await coach.pick("a");
  await seen("Look at this.");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(server.a.items[1]).toMatchObject({ cards: [{ type: "drafts", index: 0, status: "saved" }] });
});

describe("R2: a message that got no answer", () => {
  const unanswered = (sentAt: number) =>
    saveChat("user-1", {
      items: [
        { id: "a:0", role: "user", text: "Help me" },
        { id: "a:1", role: "agent", text: "Look at this.", logged: [], chatId: "a", seq: 1 },
        { id: "u", role: "user", text: "Are you there?", messageId: "m", sentAt, after: T_A },
      ],
      history: server.a.history, conversationId: "a", stored: true, updatedAt: T_A, saved: true,
    });
  beforeEach(() => {
    server.a = chat("a", "Help me", "Look at this.", T_A);
  });

  it("asks, and opens the chat, when the wait for it is over", async () => {
    unanswered(Date.now() - 3_600_000);
    handChat({ id: "b", newest: T_A });
    render(<Chat />);
    const box = await screen.findByRole("alertdialog", { name: "Open the other chat" });
    expect(box).toHaveTextContent("no answer");
    await userEvent.click(within(box).getByRole("button", { name: "Open chat" }));
    await seen("The older answer.");
  });

  it("does the same for a new chat", async () => {
    unanswered(Date.now() - 3_600_000);
    handChat({ id: null, newest: T_A });
    render(<Chat />);
    const box = await screen.findByRole("alertdialog", { name: "New chat" });
    await userEvent.click(within(box).getByRole("button", { name: "Start new chat" }));
    expect(await screen.findByRole("button", { name: /Log a session/ })).toBeEnabled();
  });

  it("holds the pick while the answer can still come, and then asks", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    unanswered(Date.now());
    handChat({ id: "b", newest: T_A });
    render(<Chat />);
    await seen(/The coach is still answering here/);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    server.a.items.push({ seq: 2, kind: "user", text: "Are you there?" }, { ...(server.a.items[1] as object), seq: 3, reply: "Yes, I am." } as never);
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    await seen("Yes, I am.");
    expect(await screen.findByRole("alertdialog", { name: "Open the other chat" })).toHaveTextContent("The answer to your message here is in.");
  });
});

describe("R3: a slow delete of the chat that was left", () => {
  it("leaves the chat that is open now alone, on the screen and in the cache", async () => {
    server.a = chat("a", "Help me", "Look at this.", T_A);
    let done!: () => void;
    api.deleteConversation.mockReturnValue(new Promise<void>((r) => (done = r)));
    api.sendChat.mockResolvedValue({ reply: "Still here.", history: [], conversation_id: "b", logged_sessions: [], saved: true, stored: true, seq: 3, updated_at: T_A });
    const coach = openCoach();
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: "Chat options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteConversation).toHaveBeenCalledWith("a"));
    await coach.open("b");
    await seen("The older answer.");
    await act(async () => done());
    expect(screen.getByText("The older answer.")).toBeInTheDocument();
    expect(loadChat("user-1")).toMatchObject({ conversationId: "b" });
    await userEvent.type(screen.getByLabelText("Message"), "Hi{Enter}");
    await waitFor(() => expect(api.sendChat).toHaveBeenCalled());
    expect(api.sendChat.mock.calls[0][2]).toBe("b");
  });

  it("is remembered when Coach was closed meanwhile", async () => {
    server.a = chat("a", "Help me", "Look at this.", T_A);
    let done!: () => void;
    api.deleteConversation.mockReturnValue(new Promise<void>((r) => (done = r)));
    const coach = openCoach();
    await seen("Look at this.");
    await userEvent.click(screen.getByRole("button", { name: "Chat options" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete chat" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await coach.away();
    await act(async () => done());
    expect(loadChat("user-1")).toMatchObject({ conversationId: null, items: [] });
  });
});

describe("R6: the focus", () => {
  beforeEach(() => {
    server.a = chat("a", "Help me", "Look at this.", T_A);
  });

  it("goes to the messages after Open chat", async () => {
    saveChat("user-1", { items: [{ id: "x", role: "user", text: "Kept here" }], history: [{ role: "user", content: "x" }], conversationId: "a", stored: true, saved: false });
    handChat({ id: "b", newest: T_A });
    render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Open chat" }));
    await seen("The older answer.");
    expect(screen.getByTestId("messages")).toHaveFocus();
  });

  it.each(["Try again", "Back to the last chat"])("goes to the messages after %s", async (name) => {
    const coach = openCoach();
    await seen("Look at this.");
    api.getConversation.mockRejectedValueOnce(new ApiError("Can't reach the backend.", null));
    await coach.open("b");
    await userEvent.click(await screen.findByRole("button", { name }));
    await seen(name === "Try again" ? "The older answer." : "Look at this.");
    expect(screen.getByTestId("messages")).toHaveFocus();
  });
});

it("N3: with no chat to go back to, the button says what it does", async () => {
  server = {};
  api.getLatestConversation.mockResolvedValue(null);
  handChat({ id: "b", newest: T_A });
  render(<Chat />);
  await screen.findByRole("heading", { name: "This chat was deleted" });
  expect(screen.queryByRole("button", { name: "Back to the last chat" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Start a new chat" }));
  expect(await screen.findByRole("button", { name: /Log a session/ })).toBeEnabled();
});

describe("N1: a past chat in a new tab", () => {
  it("is in the address of its row, and a Ctrl click hands nothing over in this tab", async () => {
    api.getConversations.mockResolvedValue([{ conversation_id: "b", title: "Older words", updated_at: T_B }]);
    render(<PastChatsView />);
    const row = await screen.findByRole("link", { name: /Older words/ });
    expect(row).toHaveAttribute("href", "/coach?chat=b");
    const pencil = screen.getByRole("link", { name: "New chat" });
    for (const link of [row, pencil]) {
      link.addEventListener("click", (e) => e.preventDefault());
      fireEvent.click(link, { ctrlKey: true });
      fireEvent.click(link, { metaKey: true });
      expect(peekHandedChat()).toBeNull();
    }
  });

  it("opens from the address, which is then used up, and the newest chat does not take its place", async () => {
    server.a = chat("a", "Help me", "Look at this.", T_A);
    window.history.replaceState(null, "", "/coach?chat=b");
    const first = render(<Chat />);
    await seen("The older answer.");
    expect(window.location.search).toBe("");
    first.unmount();
    render(<Chat />);
    await seen("The older answer.");
    await act(async () => {});
    expect(screen.queryByText("Look at this.")).toBeNull();
  });
});
