// The demo renders the real screens. D3: every link stays in the demo. D5: no
// network and no Supabase. D7: no storage key of the real app is touched.
import { configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A whole screen loads here: one second is too short on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const supabaseCalls = vi.fn(() => {
  throw new Error("the demo must not use Supabase");
});
vi.mock("@supabase/ssr", () => ({ createBrowserClient: supabaseCalls, createServerClient: supabaseCalls }));

const { TodayView } = await import("@/app/today/today-view");
const { PlanView } = await import("@/app/plan/plan-view");
const { Chat } = await import("@/app/chat");
const { SessionsView } = await import("@/app/sessions/sessions-view");
const { DashboardView } = await import("@/app/dashboard/dashboard-view");
const { TabBar } = await import("@/components/nav");

const fetchSpy = vi.fn(async () => {
  throw new Error("the demo must not use fetch");
});

/** Theme, palette and discreet mode are the only keys the demo may read. */
const MAY_READ = ["treningsagent.theme", "treningsagent.palette", "treningsagent.chartPalette", "treningsagent.discreet"];
const SAVED_CHAT = JSON.stringify({ items: [{ id: "1", role: "user", text: "my own secret chat" }], history: [] });
const REAL = {
  "treningsagent.chat.v2.user-1": SAVED_CHAT,
  "treningsagent.chatAutoSave": "on",
  "treningsagent.live": "{}",
  "treningsagent.dashboardSport": "climbing",
  "treningsagent.dashboardDensity": "full",
};
const touched: string[] = [];
const spies: { mockRestore: () => void }[] = [];

beforeAll(() => {
  window.history.pushState({}, "", "/demo");
  Object.entries(REAL).forEach(([k, v]) => localStorage.setItem(k, v));
  const proto = Storage.prototype;
  const { getItem, setItem, removeItem, key, clear } = proto;
  spies.push(
    vi.spyOn(proto, "getItem").mockImplementation(function (this: Storage, k: string) {
      if (!MAY_READ.includes(k)) touched.push(`get ${k}`);
      return getItem.call(this, k);
    }),
    vi.spyOn(proto, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      touched.push(`set ${k}`);
      setItem.call(this, k, v);
    }),
    vi.spyOn(proto, "removeItem").mockImplementation(function (this: Storage, k: string) {
      touched.push(`remove ${k}`);
      removeItem.call(this, k);
    }),
    vi.spyOn(proto, "key").mockImplementation(function (this: Storage, i: number) {
      touched.push("key()");
      return key.call(this, i);
    }),
    vi.spyOn(proto, "clear").mockImplementation(function (this: Storage) {
      touched.push("clear()");
      clear.call(this);
    }),
  );
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterAll(() => spies.forEach((s) => s.mockRestore()));
beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
});

const SCREENS = [
  ["Today", "/demo", () => <TodayView />, () => screen.findByRole("link", { name: /Log a session/ })],
  ["Plan", "/demo/plan", () => <PlanView />, () => screen.findByRole("heading", { name: "Half marathon and a red" })],
  ["Coach", "/demo/coach", () => <Chat />, () => screen.findByRole("button", { name: "Am I improving?" })],
  ["Sessions", "/demo/sessions", () => <SessionsView />, () => screen.findByRole("radio", { name: "Running" })],
  ["Dashboard", "/demo/dashboard", () => <DashboardView />, () => screen.findByTestId("dashboard-content")],
] as const;

const hrefs = () => Array.from(document.querySelectorAll("a[href]"), (a) => a.getAttribute("href")!);

describe.each(SCREENS)("%s in the demo", (_, path, ui, ready) => {
  it("renders, with every app link inside /demo and nothing to /sign-in", async () => {
    window.history.pushState({}, "", path);
    render(
      <>
        {ui()}
        <TabBar />
      </>,
    );
    await ready();
    const links = hrefs();
    expect(links.length).toBeGreaterThan(0);
    for (const href of links.filter((h) => !/^(https?:|#)/.test(h))) {
      expect(href).toMatch(/^\/demo($|[/?#])/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(supabaseCalls).not.toHaveBeenCalled();
    expect(touched).toEqual([]);
  });
});

describe("the demo's tabs", () => {
  it("are Today, Plan, Coach, Sessions and Dashboard, without You", () => {
    window.history.pushState({}, "", "/demo");
    render(<TabBar />);
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Today", "Plan", "Coach", "Sessions", "Dashboard"]);
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Plan" })).not.toHaveAttribute("aria-current");
  });
});

describe("a recorded answer in the demo", () => {
  it("plays with its steps and date, and the chat is kept in memory only (D6, D7)", async () => {
    window.history.pushState({}, "", "/demo/coach");
    const first = render(<Chat />);
    await userEvent.click(await screen.findByRole("button", { name: "Am I improving?" }));
    expect(await screen.findByText(/Recorded answer · \d+ \w+ \d{4}/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("Calculated the trends")).toBeInTheDocument();
    // The asked question is gone, the others stay.
    expect(screen.queryByRole("button", { name: "Am I improving?" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "My knee hurts" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Message"), "Hello{Enter}");
    await waitFor(() => expect(screen.getByText(/needs an invite/)).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText("Demo message, not from the coach")).toBeInTheDocument();
    first.unmount();
    render(<Chat />);
    expect(await screen.findByText(/needs an invite/)).toBeInTheDocument();
    expect(screen.queryByText(/my own secret chat/)).not.toBeInTheDocument();
    expect(touched).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(supabaseCalls).not.toHaveBeenCalled();
  });

  it("leaves the signed-in user's storage as it was", () => {
    for (const [k, v] of Object.entries(REAL)) expect(localStorage.getItem(k)).toBe(v);
    touched.length = 0;
  });
});
