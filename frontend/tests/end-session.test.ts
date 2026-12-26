import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = { signOut: vi.fn() };
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));

const { endSession, SERVER_WAIT_MS } = await import("@/lib/end-session");
const { SESSION_ENDED_KEY } = await import("@/lib/session-end");
const { saveChat, loadChat } = await import("@/lib/chat-storage");
const { hasSession } = await import("@/lib/supabase/session-cookie");

const COOKIES = ["sb-localhost-auth-token", "sb-localhost-auth-token.0", "sb-localhost-auth-token.1", "sb-localhost-auth-token-code-verifier"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  COOKIES.forEach((name) => (document.cookie = `${name}=x; path=/`));
  document.cookie = "theme=dark; path=/";
  saveChat("alice", { messages: [] });
});
afterEach(() => vi.useRealTimers());

function nothingLeft() {
  expect(hasSession()).toBe(false);
  expect(document.cookie).toBe("theme=dark");
  expect(loadChat("alice")).toBeNull();
  expect(localStorage.getItem(SESSION_ENDED_KEY)).not.toBeNull();
}

describe("the end of a session", () => {
  it("takes the hand-offs of this tab along, and leaves the rest", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    for (const k of ["previewProposal", "reviewDraft", "logPlanned", "openChat"]) sessionStorage.setItem(`treningsagent.${k}`, "private");
    sessionStorage.setItem("other", "x");
    await endSession("global");
    expect(sessionStorage.length).toBe(1);
  });

  it("clears again when the page goes, after Coach or a late answer saved something", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await endSession("local");
    saveChat("alice", { messages: [] });
    document.cookie = "sb-localhost-auth-token.0=x; path=/";
    window.dispatchEvent(new Event("pagehide"));
    nothingLeft();
  });

  it("ends it on every device, and here, when the server answers", async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await endSession("global");
    expect(auth.signOut).toHaveBeenNthCalledWith(1, { scope: "global" });
    nothingLeft();
  });

  it("does nothing in the demo: a real session in the same browser goes on", async () => {
    window.history.replaceState(null, "", "/demo/plan");
    await endSession("global");
    window.history.replaceState(null, "", "/");
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(hasSession()).toBe(true);
    expect(loadChat("alice")).not.toBeNull();
  });

  it("ends it here when the server can't be reached", async () => {
    auth.signOut.mockResolvedValue({ error: { name: "AuthRetryableFetchError", status: 0 } });
    await endSession("global");
    nothingLeft();
  });

  it("ends it here when the library throws", async () => {
    auth.signOut.mockRejectedValue(new Error("no network"));
    await endSession("local");
    nothingLeft();
  });

  it("waits a short time only for an answer that does not come", async () => {
    auth.signOut.mockReturnValue(new Promise(() => {}));
    const ended = endSession("global");
    await vi.advanceTimersByTimeAsync(SERVER_WAIT_MS - 1);
    expect(hasSession()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await ended;
    nothingLeft();
  });
});
