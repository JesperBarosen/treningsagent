// No violet as decoration (DESIGN.md, "Defaults we avoid"): globals.css holds
// no purple hue, except the gym's purple grade, which is a real hold colour.
// The old strength violet #8f86ec must not come back anywhere in the app.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { css } from "./token-utils";

/** Hue in degrees, saturation and lightness (HSL) of a #rrggbb colour. */
function hsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

/** Purple: hue 240°–320° (the old violet #8f86ec is 245°), with enough colour to read as one. */
export const isPurple = (hex: string) => {
  const [h, s, l] = hsl(hex);
  return h >= 240 && h <= 320 && s >= 0.2 && l >= 0.1 && l <= 0.95;
};

const root = join(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe("no purple", () => {
  it("recognises the old violets and lets warm and steel colours through", () => {
    for (const hex of ["#8f86ec", "#5b4fc4", "#a85e9c", "#6446ff", "#9440b8"]) expect(isPurple(hex), hex).toBe(true);
    for (const hex of ["#b8c3d6", "#3c4d7c", "#924f70", "#616eff", "#ff9b7a", "#121010"]) expect(isPurple(hex), hex).toBe(false);
  });

  it("has no purple hue in globals.css apart from the purple grade", () => {
    const purple = css
      .split("\n")
      .filter((line) => !line.includes("--color-grade-purple"))
      .flatMap((line) => line.match(/#[0-9a-f]{6}\b/gi) ?? [])
      .filter(isPurple);
    expect(purple).toEqual([]);
  });

  it("would catch the old strength violet, checked on an in-memory copy", () => {
    const old = css.replace(/--chart-strength: light-dark\(#[0-9a-f]{6}/, "--chart-strength: light-dark(#8f86ec");
    expect((old.match(/#[0-9a-f]{6}\b/gi) ?? []).filter(isPurple)).toContain("#8f86ec");
  });

  it("never uses #8f86ec in the app's code", () => {
    for (const dir of ["app", "components", "lib"]) {
      for (const file of sources(join(root, dir))) {
        expect(readFileSync(file, "utf8").toLowerCase(), file).not.toContain("8f86ec");
      }
    }
  });
});
