// What is left on the device when a visit is over (session 11): the landing page and the sign-in
// page remove it when nobody is signed in, also when the session ended by itself.
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth: {} }), accessToken: async () => null, currentUserId: async () => null }));
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });

const { default: Welcome } = await import("@/app/welcome/page");
const { ForgetVisit } = await import("@/app/welcome/landing");
const { SignInForm } = await import("@/app/sign-in/sign-in-form");

const COOKIE = "sb-localhost-auth-token";
const LEFT = {
  "treningsagent.chat.v2.alice": "a chat",
  "treningsagent.chat.v2.bob": "a chat",
  "treningsagent.chat.owed.alice": "[]",
  "treningsagent.chat.v1": "from before chats had an owner",
  "treningsagent.saved.v1.alice./plans": "{}",
  "treningsagent.saved.v1.bob./goals": "{}",
  "treningsagent.saved.writes": "4",
};
const STAYS = { "treningsagent.live.alice": "a run that is not saved", "treningsagent.theme": "dark", "treningsagent.discreet": "1", other: "x" };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  for (const [k, v] of Object.entries({ ...LEFT, ...STAYS })) localStorage.setItem(k, v);
  sessionStorage.setItem("treningsagent.reviewDraft", "private");
  sessionStorage.setItem("other", "x");
});
afterEach(() => {
  document.cookie = `${COOKIE}=; path=/; max-age=0`;
  vi.restoreAllMocks();
});
const own = () => Object.keys(localStorage).filter((k) => k in LEFT || k in STAYS);
const settled = () => new Promise((r) => setTimeout(r, 50));

describe.each([
  ["the landing page", () => <Welcome />],
  ["the sign-in page", () => <SignInForm />],
])("%s", (_, page) => {
  it("leaves no copy of anyone when nobody is signed in, and keeps a run that is not saved and the look", async () => {
    render(page());
    await waitFor(() => expect(own().sort()).toEqual(Object.keys(STAYS).sort()));
    expect(Object.keys(sessionStorage)).toEqual(["other"]);
  });

  it("removes nothing while someone is signed in", async () => {
    document.cookie = `${COOKIE}=x; path=/`;
    render(page());
    await settled();
    expect(own()).toHaveLength(Object.keys({ ...LEFT, ...STAYS }).length);
    expect(sessionStorage.length).toBe(2);
  });
});

describe("the landing page", () => {
  it("asks for no more code when nothing is left, as for a first visitor", async () => {
    Object.keys(localStorage).filter((k) => k !== "other").forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
    const chats = await import("@/lib/forget-visit");
    const forget = vi.spyOn(chats, "forgetVisit");
    render(<ForgetVisit />);
    await settled();
    expect(forget).not.toHaveBeenCalled();
  });

  it("removes nothing when someone signed in, in another tab, while the code was on its way", async () => {
    render(<ForgetVisit />);
    document.cookie = `${COOKIE}=x; path=/`;
    await settled();
    expect(own()).toHaveLength(Object.keys({ ...LEFT, ...STAYS }).length);
  });

  it("works with blocked storage", async () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
    expect(() => render(<ForgetVisit />)).not.toThrow();
    await settled();
  });
});
