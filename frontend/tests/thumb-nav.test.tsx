import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/api";

const nav = vi.hoisted(() => ({ pathname: "/", replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: nav.replace, refresh: nav.refresh, push: vi.fn() }),
}));
const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getSessions: vi.fn(), createSession: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getSessions: api.getSessions,
  createSession: api.createSession,
}));

const { TabBar } = await import("@/components/nav");
const { PageHeader } = await import("@/components/page-header");
const { YouView } = await import("@/app/you/you-view");
const { AccountView } = await import("@/app/account/account-view");
const { LogShortcuts, takeRepeatIntent } = await import("@/components/log-shortcuts");
const { LogView } = await import("@/app/log/log-view");

const RUN: Session = { id: 3, sport: "running", date: "2026-11-12", duration_min: 31, effort: 4, distance_km: 5 };

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  nav.pathname = "/";
  auth.signOut.mockResolvedValue({});
  api.getSessions.mockResolvedValue([RUN]);
});

describe("the tab bar (N3)", () => {
  it("has five tabs: Today first (the start page), Plan, Coach, Sessions and You (#183)", () => {
    render(<TabBar />);
    const tabs = within(within(screen.getByRole("navigation", { name: "Main" })).getByRole("list")).getAllByRole("link");
    expect(tabs.map((t) => t.textContent)).toEqual(["Today", "Plan", "Coach", "Sessions", "You"]);
    expect(tabs.map((t) => t.getAttribute("href"))).toEqual(["/", "/plan", "/coach", "/sessions", "/you"]);
    for (const t of tabs) expect(t).toHaveClass("h-(--tab-bar-h)"); // 60 px tall, above 44 (tests/iphone-css.test.ts)
    for (const t of tabs) expect(t.querySelector("svg")).toBeNull(); // words only
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
  });

  it("marks a tab current on the pages under it too", () => {
    nav.pathname = "/plan/proposal";
    render(<TabBar />);
    expect(screen.getByRole("link", { name: "Plan" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("aria-current");
  });

  it("marks You on the pages that open from it and go back to it", () => {
    for (const path of ["/dashboard", "/account", "/gyms", "/templates", "/exercises"]) {
      nav.pathname = path;
      const { unmount } = render(<TabBar />);
      expect(screen.getByRole("link", { name: "You" }), path).toHaveAttribute("aria-current", "page");
      unmount();
    }
  });

  it("is solid, with a line over the current page and no tinted capsule behind it", () => {
    render(<TabBar />);
    const bar = screen.getByRole("navigation", { name: "Main" });
    expect(bar).toHaveClass("bg-canvas");
    expect(screen.getByRole("link", { name: "Today" })).toHaveClass("aria-[current=page]:border-ink");
    expect(bar.innerHTML).not.toContain("bg-accent-soft");
    expect(screen.getByRole("link", { name: "Today" })).not.toHaveAttribute("onclick");
  });

  it("is one menu at every width: at the bottom of a phone, at the top of a wide screen beside the logo", () => {
    render(<TabBar />);
    const bar = screen.getByRole("navigation", { name: "Main" });
    expect(bar.className).not.toMatch(/(^|\s)md:hidden/);
    expect(bar).toHaveClass("fixed", "bottom-0", "md:static");
    expect(within(bar).getByText("treningsagent")).toHaveClass("max-md:hidden");
  });

  it("is not shown on the sign-in page", () => {
    nav.pathname = "/sign-in";
    const { container } = render(<TabBar />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is on Privacy for who is signed in, under You, and not for a visitor", () => {
    nav.pathname = "/privacy";
    const { container, unmount } = render(<TabBar />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    document.cookie = "sb-x-auth-token=1; path=/";
    render(<TabBar />);
    expect(screen.getByRole("link", { name: "You" })).toHaveAttribute("aria-current", "page");
    document.cookie = "sb-x-auth-token=; path=/; max-age=0";
  });
});

describe("no top bar (fix/you-subpages-style)", () => {
  it("is gone: the layout renders none, and nav exports none", async () => {
    const navModule = await import("@/components/nav");
    expect("TopBar" in navModule).toBe(false);
  });

  it("each page's header has the discreet eye, at every width", () => {
    render(<PageHeader title="Gyms" back="/you" />);
    const eye = screen.getByRole("button", { name: /discreet mode/i });
    expect(eye.closest("header")).not.toBeNull();
    expect(eye.parentElement?.className ?? "").not.toMatch(/md:hidden/);
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/you");
  });
});

describe("the You page", () => {
  it("leads to Colours, with light or dark, and to Account, with Sign out in thumb reach", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<YouView />);
    expect(screen.getByRole("link", { name: /^Colours/ })).toHaveAttribute("href", "/you/colours");
    expect(screen.getByRole("link", { name: /^Account/ })).toHaveAttribute("href", "/account");
    unmount();
    render(<AccountView />);
    const signOut = screen.getByRole("button", { name: "Sign out" });
    expect(signOut).toHaveClass("min-h-12", "w-full"); // outlined, last on the page
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: "http://localhost:3000", replace });
    await user.click(signOut);
    expect(auth.signOut).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("http://localhost:3000/sign-in");
    vi.unstubAllGlobals();
  });
});

describe("the Coach log shortcuts", () => {
  it("offer Repeat (named after the last session) and Log a session, 44 px each", async () => {
    render(<LogShortcuts />);
    const repeat = await screen.findByRole("link", { name: "Repeat: Run 5 km" });
    const log = screen.getByRole("link", { name: "Log a session" });
    for (const l of [repeat, log]) {
      expect(l).toHaveAttribute("href", "/log");
      expect(l).toHaveClass("min-h-11");
    }
  });

  it("show only Log a session when there is nothing to repeat", async () => {
    api.getSessions.mockResolvedValue([]);
    render(<LogShortcuts />);
    expect(await screen.findByRole("link", { name: "Log a session" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Repeat/ })).not.toBeInTheDocument();
  });

  it("Repeat opens the Log form prefilled with the last session", async () => {
    render(<LogShortcuts />);
    const repeat = await screen.findByRole("link", { name: /^Repeat/ });
    repeat.addEventListener("click", (e) => e.preventDefault());
    await userEvent.click(repeat);
    document.body.innerHTML = "";

    render(<LogView />);
    expect(await screen.findByLabelText("Time (min)")).toHaveValue("31");
    expect(takeRepeatIntent()).toBe(false); // used once
  });
});
