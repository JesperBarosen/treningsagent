// Every palette in globals.css, in light and in dark: every token set, text and
// control contrast (also on the top gradient and on the dark full-screen
// moments), sport colours apart for colour-blind viewers, no purple.
import { describe, expect, it } from "vitest";
import { PALETTE_IDS, PALETTES, PALETTE_TOP } from "@/lib/palettes";
import { deltaE } from "./colour-check";
import { block, css, mix, MODES, ratio, tokens } from "./token-utils";

const CASES = PALETTE_IDS.flatMap((id) => MODES.map((mode) => [id, mode] as const));
const REQUIRED = Object.keys(tokens("light", "mist"));
const SPORTS = ["chart-run", "chart-climb", "chart-strength", "chart-other"];
const PAIRS = SPORTS.flatMap((a, i) => SPORTS.slice(i + 1).map((b) => [a, b] as const));

/** The accents people have saved, before the new design: they must not change. */
const SAVED: Record<string, [string, string]> = {
  alpenglod: ["#9a4d14", "#ff9b7a"],
  fjord: ["#005cec", "#5b9bff"],
  gran: ["#1f7748", "#4fd18b"],
  myr: ["#856313", "#e3b23c"],
  tjaere: ["#cc1835", "#f39aa8"],
  kobber: ["#1e708c", "#b9e2f0"],
  papir: ["#b5381a", "#ff9b7a"], // light only: dark is Alpenglød's
};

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

describe("palettes: the blocks", () => {
  it("are eight, with Mist first", () => {
    expect(PALETTES.map((p) => p.name)).toEqual(["Mist", "Alpenglød", "Fjord", "Gran", "Myr", "Tjære og rosa", "Is og kobber", "Papir"]);
    expect(PALETTES.map((p) => p.id)).toEqual([...PALETTE_IDS]);
  });

  it("give Mist without an attribute, in both modes", () => {
    const [light, dark] = [tokens("light", "mist"), tokens("dark", "mist")];
    expect([light.canvas, light.top, light.ink, light.accent, light.run, light.climb]).toEqual(["#eceff4", "#d5dbe5", "#1f2633", "#2b3a55", "#2f5fb3", "#0b7285"]);
    expect([dark.canvas, dark.top, dark.ink, dark.accent, dark.run, dark.climb]).toEqual(["#12161e", "#222a37", "#eef2f8", "#dbe5f5", "#8db4f5", "#6fd0d8"]);
  });

  it.each(Object.entries(SAVED))("keep %s as it was when someone has saved it", (id, accents) => {
    const both = MODES.map((m) => tokens(m, id as keyof typeof PALETTE_TOP));
    expect(both.map((t) => t.accent)).toEqual(accents);
    expect(both.map((t) => t.run)).toEqual(accents); // running always was the accent
  });

  it("show Alpenglød's dark in Papir, which is light only", () => {
    expect(tokens("dark", "papir")).toEqual(tokens("dark", "alpenglod"));
  });

  it("also reach the dark moments and the picker's swatches", () => {
    for (const id of PALETTE_IDS) {
      expect(css, id).toContain(`[data-palette-swatch="${id}"]`);
      expect(css, id).toContain(id === "mist" ? ":root [data-moment]" : `:root[data-palette="${id}"] [data-moment]`);
    }
  });

  it("give the browser's own bar the colour the page starts with", () => {
    for (const [id, mode] of CASES) expect(PALETTE_TOP[id][mode], `${id} ${mode}`).toBe(tokens(mode, id).top);
  });
});

describe.each(CASES)("palette %s, %s", (id, mode) => {
  const t = tokens(mode, id);

  it("sets every colour token", () => {
    for (const k of REQUIRED) expect(t[k], `--${k}`).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps text at 4.5:1 or more on every ground, also at the top of the gradient", () => {
    for (const ground of ["canvas", "top", "surface", "elevated", "sunken"]) {
      expect(ratio(t.ink, t[ground]), `ink on ${ground}`).toBeGreaterThanOrEqual(7);
      expect(ratio(t["ink-muted"], t[ground]), `muted on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.accent, t[ground]), `accent on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t.danger, t[ground]), `danger on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio(t["on-accent"], t.accent), "text on the accent").toBeGreaterThanOrEqual(4.5);
    expect(ratio(t.accent, t["run-soft"]), "accent on the selected tint").toBeGreaterThanOrEqual(4.5);
    for (const [text, soft] of [["ink", "run-soft"], ["ink-muted", "run-soft"], ["run", "run-soft"], ["ink-muted", "climb-soft"], ["climb", "climb-soft"], ["ink-muted", "danger-soft"], ["danger", "danger-soft"]]) {
      expect(ratio(t[text], t[soft]), `${text} on ${soft}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps controls and sport marks at 3:1 or more on every ground, also at the top of the gradient", () => {
    for (const ground of ["canvas", "top", "surface", "elevated", "sunken"]) {
      for (const k of ["control", "run", "climb"]) expect(ratio(t[k], t[ground]), `${k} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the calendar's day numbers 4.5:1 on every 22 % sport tint", () => {
    for (const s of SPORTS) {
      const tint = mix(t[s], t.canvas, 0.22);
      for (const k of ["day-run", "day-climb", "ink"]) expect(ratio(t[k], tint), `${k} on ${s}`).toBeGreaterThanOrEqual(4.5);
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
      expect(h >= 240 && h <= 320 && s >= 0.2 && l >= 0.1 && l <= 0.95, `--${k} ${v}`).toBe(false);
    }
  });
});

// Live, Effort and Summary: always the dark colours, with a level that rises.
describe.each(PALETTE_IDS)("the dark moments in %s", (id) => {
  const t = tokens("dark", id);
  const grounds = ["canvas", "level", "level-deep"];

  const moment = block(":root:root [data-moment]");
  /** A token's colour inside a moment, over `ground`: its own value there, or the palette's. */
  const inMoment = (name: string, ground: string): string => {
    const own = moment.match(new RegExp(`--${name}: ([^;]+);`))?.[1];
    if (!own) return t[name];
    const same = own.match(/^var\(--([\w-]+)\)$/)?.[1];
    if (same) return t[same];
    const share = Number(own.match(/^color-mix\(in srgb, var\(--ink\) (\d+)%, transparent\)$/)?.[1]) / 100;
    return mix(t.ink, ground, share);
  };

  it.each(["ink", "ink-muted", "accent", "run", "climb", "danger", "faint"])("keep text in --%s at 4.5:1 on the ground, on the level and on every surface", (text) => {
    for (const g of [...grounds, "surface", "elevated", "sunken", "run-soft", "climb-soft", "danger-soft"]) {
      const ground = g === "run-soft" ? inMoment(g, t.canvas) : t[g];
      expect(ratio(inMoment(text, ground), ground), g).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keep the words on the main button at 4.5:1", () => {
    expect(ratio(inMoment("on-accent", t.canvas), inMoment("accent", t.canvas))).toBeGreaterThanOrEqual(4.5);
  });

  it("keep control edges at 3:1", () => {
    for (const g of grounds) expect(ratio(inMoment("control", t[g]), t[g]), g).toBeGreaterThanOrEqual(3);
  });
});
