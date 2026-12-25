// feat/palette-picker: You → Colours, a radio group of eight palettes saved per
// device in localStorage and set as data-palette on <html> before the first paint.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColoursView } from "@/app/you/colours/colours-view";
import { APP_PALETTE_KEY, PALETTE_SCRIPT, readAppPalette, saveAppPalette } from "@/lib/palettes";

vi.mock("next/navigation", () => ({
  usePathname: () => "/you",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn(), updateUser: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  getPause: vi.fn(async () => null),
}));

const root = () => document.documentElement;

beforeEach(() => {
  localStorage.clear();
  root().removeAttribute("data-palette");
});
afterEach(() => root().removeAttribute("data-palette"));

describe("palette storage", () => {
  it("defaults to Mist, with no attribute and nothing saved", () => {
    expect(readAppPalette()).toBe("mist");
    saveAppPalette("gran");
    expect(localStorage.getItem(APP_PALETTE_KEY)).toBe("gran");
    expect(root()).toHaveAttribute("data-palette", "gran");
    saveAppPalette("alpenglod"); // a choice like the others now
    expect(root()).toHaveAttribute("data-palette", "alpenglod");
    saveAppPalette("mist");
    expect(localStorage.getItem(APP_PALETTE_KEY)).toBeNull();
    expect(root()).not.toHaveAttribute("data-palette");
  });

  it("ignores a saved value that is not a palette", () => {
    localStorage.setItem(APP_PALETTE_KEY, "violet");
    expect(readAppPalette()).toBe("mist");
  });

  it("sets the saved palette before the first paint, and nothing for an unknown or default one", () => {
    const run = () => new Function(PALETTE_SCRIPT)();
    localStorage.setItem(APP_PALETTE_KEY, "papir");
    run();
    expect(root()).toHaveAttribute("data-palette", "papir");
    root().removeAttribute("data-palette");
    for (const v of ["violet", "mist"]) {
      localStorage.setItem(APP_PALETTE_KEY, v);
      run();
      expect(root()).not.toHaveAttribute("data-palette");
    }
  });
});

describe("the Colours screen", () => {
  it("is a radio group of eight tiles, each on its palette's own ground with its accent and its name, and a check on the chosen one", () => {
    render(<ColoursView />);
    expect(screen.getByRole("heading", { level: 1, name: "Colours" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back" })).toHaveAttribute("href", "/you");
    const group = screen.getByRole("radiogroup", { name: "Colour palette" });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(8);
    for (const r of radios) {
      expect(r.querySelector("[data-swatch-ground]")!.className).toContain("min-h-19"); // 76 px
      expect(r.querySelectorAll("[data-swatch-dot]")).toHaveLength(1);
      expect(r.querySelectorAll("[data-swatch-dot] svg")).toHaveLength(r.getAttribute("aria-checked") === "true" ? 1 : 0);
      expect(r.innerHTML).not.toMatch(/#[0-9a-f]{6}/i); // tokens only
    }
    expect(screen.getByRole("radio", { name: "Mist" })).toHaveAttribute("aria-checked", "true");
    expect(within(group).getAllByRole("radio", { checked: true })).toHaveLength(1);
    expect(screen.getByRole("radio", { name: "Papir" })).toHaveAccessibleDescription("Light only. Dark mode shows Alpenglød.");
  });

  it("applies and saves a palette on tap, and moves the check", async () => {
    render(<ColoursView />);
    await userEvent.click(screen.getByRole("radio", { name: "Fjord" }));
    expect(root()).toHaveAttribute("data-palette", "fjord");
    expect(localStorage.getItem(APP_PALETTE_KEY)).toBe("fjord");
    expect(screen.getByRole("radio", { name: "Fjord" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Mist" })).toHaveAttribute("aria-checked", "false");
  });

  it("moves with the arrow keys, with one tab stop", async () => {
    saveAppPalette("papir");
    render(<ColoursView />);
    const radios = within(screen.getByRole("radiogroup", { name: "Colour palette" })).getAllByRole("radio");
    expect(radios.filter((r) => r.tabIndex === 0)).toHaveLength(1);
    radios[7].focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(root()).not.toHaveAttribute("data-palette"); // wrapped to Mist
    expect(radios[0]).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(root()).toHaveAttribute("data-palette", "alpenglod");
  });

  it("is a row on You, under App, with the name of the palette", async () => {
    saveAppPalette("gran");
    const { YouView } = await import("@/app/you/you-view");
    render(<YouView />);
    const link = within(screen.getByRole("region", { name: "App" })).getByRole("link", { name: "Colours Gran" });
    expect(link).toHaveAttribute("href", "/you/colours");
  });
});
