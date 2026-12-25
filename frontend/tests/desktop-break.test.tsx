// Starting and ending a break must work at every width. The row on You, which the
// menu opens at every width, leads to the break's own page, and says when one is on.
// jsdom applies no media queries, so "desktop width" is checked through the
// responsive classes: nothing between the break control and the page is hidden
// from md.
import { render, screen, within } from "@testing-library/react";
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

const { BreakView } = await import("@/app/you/break/break-view");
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

describe("breaks at desktop width", () => {
  it("the You tab shows at every width", () => {
    render(<TabBar />);
    expect(hiddenOnDesktop(screen.getByRole("link", { name: "You" }))).toBe(false);
  });

  it("You leads to the break's page, not hidden from md", () => {
    render(<YouView />);
    const row = screen.getByRole("link", { name: "Take a break" });
    expect(hiddenOnDesktop(row)).toBe(false);
    expect(row).toHaveAttribute("href", "/you/break");
  });

  it("says on You that a break is on, and its page ends it at desktop width", async () => {
    api.getPause.mockResolvedValue({ active: ACTIVE });
    const { unmount } = render(<YouView />);
    expect(await screen.findByRole("link", { name: "Your break On now" })).toHaveAttribute("href", "/you/break");
    unmount();
    render(<BreakView />);
    expect(hiddenOnDesktop(await screen.findByRole("button", { name: /End break/i }))).toBe(false);
  });
});
