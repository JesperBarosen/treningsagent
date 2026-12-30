// F3 and D6: the step about data in Coach. It comes before the first message, once for each user on a
// device, also to someone who has closed the intro, and until its button is tapped nothing can be sent.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The other tests of Coach are about what comes after this step, so vitest.setup.ts answers for it.
vi.unmock("@/lib/data-step");

const who = vi.hoisted(() => ({ id: "anna" }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getSession: async () => ({ data: { session: { user: { user_metadata: {} } } } }) } }),
  accessToken: async () => "tok",
  currentUserId: async () => who.id,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
const api = vi.hoisted(() => ({ sendChat: vi.fn(), getSessions: vi.fn(), getPlans: vi.fn(), getLatestConversation: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getGoals: () => Promise.reject(new Error("not under test")),
  getProfile: () => Promise.reject(new Error("not under test")),
}));

const { Chat } = await import("@/app/chat");
const { saveChat } = await import("@/lib/chat-storage");
const { INTRO_KEY } = await import("@/lib/intro");

const step = () => screen.findByRole("heading", { name: "Before you write" });
const noStep = () => expect(screen.queryByRole("heading", { name: "Before you write" })).toBeNull();
const message = () => screen.findByLabelText("Message");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  who.id = "anna";
  window.history.replaceState(null, "", "/coach");
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getSessions.mockResolvedValue([]);
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getLatestConversation.mockResolvedValue(null);
});

describe("the text about data before the first message", () => {
  it("shows with one button, and there is no way to write or send", async () => {
    render(<Chat />);
    await step();
    expect(screen.getByRole("button", { name: "I understand" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read all about your data" })).toHaveAttribute("href", "/privacy?from=coach");
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByRole("group", { name: "Quick replies" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Send|Log a session|Am I improving)/ })).toBeNull();
  });

  it("also shows to someone who has closed the intro", async () => {
    localStorage.setItem(INTRO_KEY, "seen");
    render(<Chat />);
    await step();
  });

  it("is gone after the tap, also next time, but not for another user on the device", async () => {
    const first = render(<Chat />);
    await step();
    fireEvent.click(screen.getByRole("button", { name: "I understand" }));
    noStep();
    expect(await message()).toBeInTheDocument();
    first.unmount();

    const again = render(<Chat />);
    expect(await message()).toBeInTheDocument();
    noStep();
    again.unmount();

    who.id = "ben";
    render(<Chat />);
    await step();
    expect(screen.queryByLabelText("Message")).toBeNull();
  });

  it("shows over a chat that is saved on the device, with none of its buttons", async () => {
    saveChat("anna", {
      history: [{ role: "user", content: "Am I improving?" }],
      conversationId: "c1",
      items: [{ id: "u1", role: "user", text: "Am I improving?" }, { id: "a1", role: "agent", text: "Yes, a little.", logged: [] }],
    });
    render(<Chat />);
    await step();
    expect(screen.queryByText("Yes, a little.")).toBeNull();
    expect(screen.queryByRole("group", { name: "Quick replies" })).toBeNull();
  });

  it("sends nothing from a link to a chat", async () => {
    window.history.replaceState(null, "", "/coach?chat=new");
    render(<Chat />);
    await step();
    expect(api.sendChat).not.toHaveBeenCalled();
  });

  it("sends once the button is tapped", async () => {
    api.sendChat.mockResolvedValue({ reply: "Hello", history: [], conversation_id: "c1", logged_sessions: [], saved: true, stored: false });
    render(<Chat />);
    await step();
    fireEvent.click(screen.getByRole("button", { name: "I understand" }));
    fireEvent.click(await screen.findByRole("button", { name: /Am I improving/ }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(1));
  });

  it("is not in the demo, which sends nothing", async () => {
    window.history.replaceState(null, "", "/demo/coach");
    render(<Chat />);
    expect(await message()).toBeInTheDocument();
    noStep();
  });
});

describe("the same text under You", () => {
  it("is a row that leads to the page", async () => {
    const { YouView } = await import("@/app/you/you-view");
    render(<YouView />);
    const link = await screen.findByRole("link", { name: /Privacy/ });
    expect(link).toHaveAttribute("href", "/privacy");
    expect(within(link).getByText("Privacy")).toBeInTheDocument();
  });
});
