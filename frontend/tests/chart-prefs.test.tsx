// #61 (design-visual V-L1): a colour-blind friendly chart palette and the
// Dashboard density, chosen on the Account page and saved per device.
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChartSettings } from "@/app/account/chart-settings";
import {
  CHART_PREFS_SCRIPT,
  DENSITY_KEY,
  PALETTE_KEY,
  palettePreview,
  readDensity,
  readPalette,
  saveDensity,
  savePalette,
} from "@/lib/chart-prefs";
import { PALETTE_IDS, saveAppPalette } from "@/lib/palettes";
import { deltaE } from "./colour-check";
import { block, colours, MODES, ratio, tokens, type Mode } from "./token-utils";

const cvd = (mode: Mode) => colours(block(':root:root[data-chart-palette="cvd"]'), mode);
const SERIES = ["chart-run", "chart-climb", "chart-strength"];
const PAIRS = [[0, 1], [1, 2], [0, 2]].map(([a, b]) => [SERIES[a], SERIES[b]]);
const VISIONS = ["protan", "deutan", "tritan"] as const;
const worstCvd = (t: Record<string, string>) =>
  Math.min(...PAIRS.flatMap(([a, b]) => VISIONS.map((v) => deltaE(t[a], t[b], v))));

describe("colour-blind friendly palette in globals.css", () => {
  for (const theme of MODES) {
    const base = tokens(theme);
    const t = { ...base, ...cvd(theme) };

    it(`${theme}: every pair is apart for normal vision and all three deficiencies`, () => {
      for (const [a, b] of PAIRS) {
        expect(deltaE(t[a], t[b]), `${a}/${b} normal`).toBeGreaterThanOrEqual(15);
        for (const v of VISIONS) expect(deltaE(t[a], t[b], v), `${a}/${b} ${v}`).toBeGreaterThanOrEqual(8);
      }
    });

    it(`${theme}: every series is at least 3:1 on the surface`, () => {
      for (const s of SERIES) expect(ratio(t[s], t.surface), s).toBeGreaterThanOrEqual(3);
    });

    it(`${theme}: separates colour-blind vision better than the standard palette`, () => {
      expect(worstCvd(t)).toBeGreaterThan(worstCvd(base) + 5);
    });
  }

  it("keeps the Account page previews equal to the tokens", () => {
    const pick = (t: Record<string, string>) => [t["chart-run"], t["chart-climb"]];
    for (const id of PALETTE_IDS) {
      expect(palettePreview("cvd", id)).toEqual({ light: pick(cvd("light")), dark: pick(cvd("dark")) });
      expect(palettePreview("standard", id), id).toEqual({ light: pick(tokens("light", id)), dark: pick(tokens("dark", id)) });
    }
  });
});

describe("chart preferences", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => document.documentElement.removeAttribute("data-chart-palette"));

  it("defaults to the standard palette and summary first, storing nothing", () => {
    expect(readPalette()).toBe("standard");
    expect(readDensity()).toBe("summary");
    localStorage.setItem(PALETTE_KEY, "rainbow");
    localStorage.setItem(DENSITY_KEY, "huge");
    expect(readPalette()).toBe("standard");
    expect(readDensity()).toBe("summary");
  });

  it("saves the palette and sets it on <html>, and clears both for the default", () => {
    savePalette("cvd");
    expect(localStorage.getItem(PALETTE_KEY)).toBe("cvd");
    expect(document.documentElement).toHaveAttribute("data-chart-palette", "cvd");
    savePalette("standard");
    expect(localStorage.getItem(PALETTE_KEY)).toBeNull();
    expect(document.documentElement).not.toHaveAttribute("data-chart-palette");
  });

  it("saves the density", () => {
    saveDensity("full");
    expect(readDensity()).toBe("full");
    saveDensity("summary");
    expect(localStorage.getItem(DENSITY_KEY)).toBeNull();
  });

  it("applies a saved palette before the first paint", () => {
    localStorage.setItem(PALETTE_KEY, "cvd");
    new Function(CHART_PREFS_SCRIPT)();
    expect(document.documentElement).toHaveAttribute("data-chart-palette", "cvd");
  });

  it("previews the standard charts in the app's palette, and follows a change of it", () => {
    render(<ChartSettings />);
    const swatch = (name: RegExp) =>
      screen.getByRole("radio", { name }).closest("label")!.querySelector<HTMLElement>("span[style]")!.style.background;
    const friendly = swatch(/^Colour-blind friendly/);
    expect(swatch(/^Standard/)).toBe("rgb(45, 94, 180)"); // Mist's blue
    act(() => saveAppPalette("fjord"));
    expect(swatch(/^Standard/)).toBe("rgb(0, 92, 236)"); // Fjord's blue
    expect(swatch(/^Colour-blind friendly/)).toBe(friendly);
    act(() => saveAppPalette("mist"));
  });

  it("lets people pick both on the Account page", async () => {
    const user = userEvent.setup();
    render(<ChartSettings />);
    expect(screen.getByRole("radio", { name: /^Standard/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /^Summary first/ })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /^Colour-blind friendly/ }));
    await user.click(screen.getByRole("radio", { name: /^Everything open/ }));
    expect(screen.getByRole("radio", { name: /^Colour-blind friendly/ })).toBeChecked();
    expect(document.documentElement).toHaveAttribute("data-chart-palette", "cvd");
    expect(readDensity()).toBe("full");
    expect(screen.getByRole("group", { name: "Chart colours" })).toBeInTheDocument();
  });
});
