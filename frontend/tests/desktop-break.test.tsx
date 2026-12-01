// Starting and ending a break must work at every width. The break section lives
// on the You tab, which the tab bar (shown at every width since
// fix/you-subpages-style) opens on a desktop too. The Account page links to it.
// jsdom applies no media queries, so "desktop width" is checked through the
// responsive classes: nothing between the break control and the page is hidden
// from md.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pause } from "@/lib/api";

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn(), updateUser: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ getPause: vi.fn(), endPause: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getPause: api.getPause,
  endPause: api.endPause,
}));

const { default: AccountPage } = await import("@/app/account/page");
const { TabBar } = await import("@/components/nav");
const { YouView } = await import("@/app/you/you-view");

/** Classes that hide an element at desktop width (from md, 768 px). */
const HIDDEN_ON_DESKTOP = /(^|\s)(hidden|md:hidden|sr-only)(\s|$)/;

function hiddenOnDesktop(el: HTMLElement | null): boolean {
  for (let node = el; node; node = node.parentElement) {
    const cls = node.getAttribute("class") ?? "";
    // "hidden md:flex" is shown from md, so only a bare hidden without an md: display counts.
    const shownFromMd = /(^|\s)md:(flex|block|grid|inline-flex)(\s|$)/.test(cls);
    if (HIDDEN_ON_DESKTOP.test(cls) && !shownFromMd) return true;
  }
  return false;
}

const ACTIVE: Pause = {
  id: 1,
  start_date: "2026-11-10",
  planned_end: null,
  ended_on: null,
  reason: "injury",
  body_part: null,
  pain: null,
  note: null,
  resume_choice: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getPause.mockResolvedValue({ active: null });
});

// fix/you-subpages-style: there is no top bar, and the tab bar shows at every
// width, so You (and its break section) is reachable on a desktop too. The
// break lives on You only; Account links to it instead of a second control.
describe("breaks at desktop width", () => {
  it("the You tab shows at every width", () => {
    render(<TabBar />);
    expect(hiddenOnDesktop(screen.getByRole("link", { name: "You" }))).toBe(false);
  });

  it("You renders the break control, not hidden from md", async () => {
    render(<YouView />);
    const section = screen.getByRole("region", { name: "A break from training" });
    const start = await within(section).findByRole("button", { name: "Take a break" });
    expect(hiddenOnDesktop(start)).toBe(false);
    await userEvent.setup().click(start); // opens the form to start one
    expect(within(section).queryByRole("button", { name: "Take a break" })).toBeNull();
  });

  it("shows an active break on You, so it can be ended at desktop width", async () => {
    api.getPause.mockResolvedValue({ active: ACTIVE });
    render(<YouView />);
    const section = screen.getByRole("region", { name: "A break from training" });
    const end = await within(section).findByRole("button", { name: /End break/i });
    expect(hiddenOnDesktop(end)).toBe(false);
  });

  it("Account links to the break on You instead of showing the control twice", () => {
    render(<AccountPage />);
    const section = screen.getByRole("region", { name: "A break from training" });
    expect(within(section).getByRole("link", { name: /break on You/ })).toHaveAttribute("href", "/you");
    expect(within(section).queryByRole("button", { name: "Take a break" })).toBeNull();
  });
});
