import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = { getSession: vi.fn(), signOut: vi.fn() };
let userId: string | null = null;
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth }),
  accessToken: async () => "tok",
  currentUserId: async () => userId,
}));
const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => router }));

const { chatKey, clearSavedChats, loadChat, saveChat } = await import("@/lib/chat-storage");
const { Chat } = await import("@/app/chat");
const { noteSessionEnd } = await import("@/lib/session-end");
const { AccountView } = await import("@/app/account/account-view");
const { SignInForm } = await import("@/app/sign-in/sign-in-form");
const { TabBar } = await import("@/components/nav");
const { getSessions } = await import("@/lib/api");

const chatWith = (text: string) => ({
  items: [{ id: "1", role: "user", text }],
  history: [{ role: "user", content: text }],
  conversationId: null,
});

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  auth.signOut.mockResolvedValue({ error: null });
  userId = null;
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

describe("chat storage", () => {
  it("keeps each user's chat under their own key", () => {
    saveChat("alice", chatWith("alice's run"));
    expect(loadChat("alice")).toEqual(chatWith("alice's run"));
    expect(loadChat("bob")).toBeNull();
    expect(chatKey("alice")).not.toBe(chatKey("bob"));
  });

  it("clears every saved chat but leaves other settings alone", () => {
    saveChat("alice", chatWith("a"));
    saveChat("bob", chatWith("b"));
    localStorage.setItem("treningsagent.chat.v2", "{}"); // from before chats were per user
    localStorage.setItem("treningsagent.theme", "dark");

    clearSavedChats();

    expect(Object.keys(localStorage)).toEqual(["treningsagent.theme"]);
  });

  it("survives blocked storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(loadChat("alice")).toBeNull();
    vi.restoreAllMocks();
  });
});

describe("Chat", () => {
  it("restores the signed-in user's own chat", async () => {
    saveChat("alice", chatWith("Ran 12 km, knee felt off"));
    userId = "alice";
    render(<Chat />);
    expect(await screen.findByText("Ran 12 km, knee felt off")).toBeInTheDocument();
  });

  it("never shows another user's chat on the same browser", async () => {
    saveChat("alice", chatWith("Ran 12 km, knee felt off"));
    userId = "bob";
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
    expect(screen.queryByText("Ran 12 km, knee felt off")).toBeNull();
  });

  it("drops a chat saved before chats were per user", async () => {
    localStorage.setItem("treningsagent.chat.v2", JSON.stringify(chatWith("whose is this?")));
    userId = "bob";
    render(<Chat />);
    expect(await screen.findByRole("heading", { name: "What should we work on today?" })).toBeInTheDocument();
    expect(screen.queryByText("whose is this?")).toBeNull();
    expect(localStorage.getItem("treningsagent.chat.v2")).toBeNull();
  });
});

describe("signing out", () => {
  it("clears the saved chat before signing out", async () => {
    saveChat("alice", chatWith("private"));
    const replace = vi.fn();
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", replace, reload });
    render(<><TabBar /><AccountView /></>); // Sign out lives on You → Account (there is no top bar)
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(loadChat("alice")).toBeNull();
    expect(auth.signOut).toHaveBeenCalled();
    // A full page load: nothing of this visit stays in memory for the back button.
    expect(replace).toHaveBeenCalledWith("http://localhost:3000/sign-in");
    // The browser may keep this page whole, and show it again on Back. By then
    // someone else may be signed in, so the missing cookie can't tell it.
    document.cookie = "sb-localhost-auth-token.0=x";
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    document.cookie = "sb-localhost-auth-token.0=; max-age=0";
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("clears the saved chat when the backend ends the session (401)", async () => {
    saveChat("alice", chatWith("private"));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", replace: vi.fn() });
    await expect(getSessions(7)).rejects.toMatchObject({ status: 401 });
    expect(loadChat("alice")).toBeNull();
  });
});

// The browser may keep a page whole and show it again on Back (pageshow, persisted).
describe("a page the browser kept", () => {
  const COOKIE = "sb-localhost-auth-token.0";
  const reload = vi.fn();
  const comesBack = (persisted = true) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
  const open = (pathname: string) => vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", pathname, replace: vi.fn(), reload });
  beforeEach(() => {
    document.cookie = `${COOKIE}=x`;
    open("/plan");
    render(<TabBar />);
  });
  afterEach(() => {
    document.cookie = `${COOKIE}=; max-age=0`;
  });

  it("another open tab loads anew when the session ends, and not for the sign-in page alone", () => {
    const wrote = (key: string) => window.dispatchEvent(new StorageEvent("storage", { key }));
    wrote("treningsagent.signed-out");
    expect(reload).not.toHaveBeenCalled(); // someone is signed in, and nothing ended since this page came
    noteSessionEnd(); // the sign-in page, opened while the check of the session failed
    wrote("treningsagent.session-ended");
    expect(reload).not.toHaveBeenCalled();
    sessionStorage.setItem("treningsagent.reviewDraft", "private");
    wrote("treningsagent.signed-out");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("treningsagent.reviewDraft")).toBeNull();
    open("/demo/plan");
    wrote("treningsagent.signed-out");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("stays as it is while the same visit lasts", () => {
    comesBack();
    expect(reload).not.toHaveBeenCalled();
  });

  it("loads anew when nobody is signed in any more, and a page that was just loaded does not", () => {
    document.cookie = `${COOKIE}=; max-age=0`;
    comesBack(false);
    expect(reload).not.toHaveBeenCalled();
    comesBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("loads anew after a 401, also when someone else has signed in since", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 401 })));
    await expect(getSessions(7)).rejects.toMatchObject({ status: 401 });
    expect(document.cookie).not.toContain(COOKIE);
    document.cookie = `${COOKIE}=x`; // someone else signs in
    comesBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("loads anew when the session ended by itself and someone else signed in", () => {
    render(<SignInForm />); // where a page without a session is sent
    comesBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does not take the wait for an email link for a session", () => {
    document.cookie = `${COOKIE}=; max-age=0`;
    document.cookie = "sb-localhost-auth-token-code-verifier=x";
    comesBack();
    document.cookie = "sb-localhost-auth-token-code-verifier=; max-age=0";
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("is left alone in the demo and on a page that anyone may open", () => {
    document.cookie = `${COOKIE}=; max-age=0`;
    for (const path of ["/demo/plan", "/sign-in"]) {
      open(path);
      comesBack();
    }
    expect(reload).not.toHaveBeenCalled();
  });
});
