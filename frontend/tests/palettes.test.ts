// feat/palette-picker: every palette in globals.css, in both themes, passes the
// same colour checks as the default (Alpenglød): every token set, text and
// control contrast, sport colours apart for colour-blind viewers, no purple.
import { describe, expect, it } from "vitest";
import { PALETTE_IDS, PALETTES } from "@/lib/palettes";
import { deltaE } from "./colour-check";
import { css, ratio, THEMES, tokens } from "./token-utils";

const NO_CVD = ':not([data-chart-palette="cvd"])';
const OTHERS = PALETTE_IDS.filter((p) => p !== "alpenglod" && p !== "papir");

/** A palette block and its chart block, merged. */
const merged = (selector: string) => ({ ...tokens(selector), ...tokens(`${selector}${NO_CVD}`) });

/** Every palette and theme: [label, tokens]. Alpenglød is the default blocks. */
const CASES: [string, Record<string, string>][] = [
  ["alpenglod light", tokens(THEMES.light)],
  ["alpenglod dark", tokens(THEMES.dark)],
  ...OTHERS.flatMap((p): [string, Record<string, string>][] => [
    [`${p} light`, { ...tokens(THEMES.light), ...merged(`:root[data-palette="${p}"]`) }],
    [`${p} dark`, { ...tokens(THEMES.dark), ...merged(`:root[data-palette="${p}"][data-theme="dark"]`) }],
  ]),
  ["papir light", { ...tokens(THEMES.light), ...merged(':root[data-palette="papir"][data-theme="light"]') }],
];

const REQUIRED = [
  "canvas", "surface", "elevated", "sunken", "line", "control", "ink", "ink-muted", "faint", "accent", "on-accent",
  "accent-soft", "climb", "climb-soft", "danger", "danger-soft", "grade-ring", "day-run", "day-climb",
  "chart-run", "chart-climb", "chart-strength", "chart-other",
];
const SPORTS = ["chart-run", "chart-climb", "chart-strength", "chart-other"];
const PAIRS = SPORTS.flatMap((a, i) => SPORTS.slice(i + 1).map((b) => [a, b] as const));

function hsl(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}
const mix = (a: string, b: string, share: number) =>
  "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, "0")).join("");

describe("palettes: the blocks", () => {
  it("are seven, with Alpenglød first and the names from the table", () => {
    expect(PALETTES.map((p) => p.name)).toEqual(["Alpenglød", "Fjord", "Gran", "Myr", "Tjære og rosa", "Is og kobber", "Papir"]);
  });

  it.each(OTHERS)("%s has a light block, a dark block and an OS-dark block, and the two dark ones match", (p) => {
    const dark = merged(`:root[data-palette="${p}"][data-theme="dark"]`);
    const os = merged(`:root[data-palette="${p}"]:not([data-theme="light"])`);
    expect(os).toEqual(dark);
    expect(merged(`:root[data-palette="${p}"]`)).not.toEqual(dark);
  });

  it("Papir is light only: with Light or a light phone, and no dark block (dark shows Alpenglød dark)", () => {
    expect(merged(':root[data-palette="papir"]:not([data-theme="dark"])')).toEqual(merged(':root[data-palette="papir"][data-theme="light"]'));
    expect(css).not.toContain(':root[data-palette="papir"][data-theme="dark"]');
    expect(css).toMatch(/@media \(prefers-color-scheme: light\) \{\s*:root\[data-palette="papir"\]:not\(\[data-theme="dark"\]\)/);
  });

  it("set the chart colours only without the colour-blind chart palette, so that choice still wins", () => {
    const chartSets = [...css.matchAll(/^\s*(:root\[data-palette[^{]*)\{([^}]*)\}/gm)].filter(([, , body]) => body.includes("--chart-"));
    expect(chartSets.length).toBeGreaterThan(0);
    for (const [, selector] of chartSets) expect(selector).toContain(NO_CVD);
  });

  it("give the orb its colours from tokens, and every palette a preview swatch", () => {
    for (const p of PALETTE_IDS) {
      const sw = tokens(`[data-palette-swatch="${p}"]`);
      for (const k of ["orb", "orb-hi", "orb-ember", "accent", "climb", "chart-strength"]) expect(sw[k], `${p} --${k}`).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (const p of OTHERS) expect(tokens(`:root[data-palette="${p}"][data-theme="dark"]`)["orb-ember"]).toBeDefined();
  });
});

describe.each(CASES)("palette %s", (_, t) => {
  it("sets every colour token", () => {
    for (const k of REQUIRED) expect(t[k], `--${k}`).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps text readable: ink and muted 7:1, accent 4.5:1, on-accent 4.5:1, controls 3:1", () => {
    for (const ground of ["canvas", "surface", "elevated"]) {
      expect(ratio(t.ink, t[ground]), `ink on ${ground}`).toBeGreaterThanOrEqual(7);
      expect(ratio(t["ink-muted"], t[ground]), `muted on ${ground}`).toBeGreaterThanOrEqual(7);
      expect(ratio(t.accent, t[ground]), `accent on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.control, t[ground]), `control on ${ground}`).toBeGreaterThanOrEqual(3);
    }
    expect(ratio(t["on-accent"], t.accent), "text on the accent").toBeGreaterThanOrEqual(4.5);
    expect(ratio(t.accent, t["accent-soft"]), "accent on its tint").toBeGreaterThanOrEqual(4.5);
    expect(ratio(t.climb, t.surface), "climb on surface").toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the calendar's day numbers 4.5:1 on every 22 % sport tint", () => {
    for (const s of SPORTS) {
      const tint = mix(t[s], t.canvas, 0.22);
      expect(ratio(t["day-run"], tint), `day-run on ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t["day-climb"], tint), `day-climb on ${s}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(PAIRS)("keeps %s and %s apart, also for protan and deutan vision", (a, b) => {
    expect(deltaE(t[a], t[b])).toBeGreaterThanOrEqual(15);
    expect(deltaE(t[a], t[b], "protan")).toBeGreaterThanOrEqual(8);
    expect(deltaE(t[a], t[b], "deutan")).toBeGreaterThanOrEqual(8);
    expect(ratio(t[a], t.surface)).toBeGreaterThanOrEqual(3);
  });

  it("has no purple or violet", () => {
    for (const [k, v] of Object.entries(t)) {
      const { h, s, l } = hsl(v);
      const purple = h >= 240 && h <= 320 && s >= 0.2 && l >= 0.1 && l <= 0.95;
      expect(purple, `--${k} ${v}`).toBe(false);
    }
  });
});
