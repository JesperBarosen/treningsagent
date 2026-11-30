// @vitest-environment node
// The glow look (DESIGN.md, Glow and glass): the --glow, --glass-fill and
// --glass-line tokens in every theme, text contrast on top of them (measured on
// the colour they make over the canvas), and the glow-bg and glass utilities as
// Tailwind compiles them. globals.css is only read, never edited.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { beforeAll, describe, expect, it } from "vitest";
import { css, ratio, THEMES, tokens } from "./token-utils";

/** `--name: rgb(r g b / a);` from the first block that starts with `selector {`. */
function rgba(selector: string, name: string): [number, number, number, number] {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const m = body.match(new RegExp(`--${name}:\\s*rgb\\((\\d+) (\\d+) (\\d+) / ([\\d.]+)\\)`));
  if (!m) throw new Error(`--${name} not found in ${selector}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
}

/** The hex colour `top` makes over the opaque `under`. */
function over([r, g, b, a]: [number, number, number, number], under: string): string {
  const base = [1, 3, 5].map((i) => parseInt(under.slice(i, i + 2), 16));
  return `#${[r, g, b].map((c, i) => Math.round(c * a + base[i] * (1 - a)).toString(16).padStart(2, "0")).join("")}`;
}

describe("glow and glass tokens", () => {
  for (const [name, selector] of Object.entries(THEMES)) {
    const t = tokens(selector);

    it(`${name}: the glow stays soft (at most 0.25 opacity)`, () => {
      expect(rgba(selector, "glow")[3]).toBeLessThanOrEqual(0.25);
    });

    it(`${name}: text keeps its contrast on the glow at its strongest`, () => {
      const glow = over(rgba(selector, "glow"), t.canvas);
      expect(ratio(t.ink, glow)).toBeGreaterThanOrEqual(7);
      expect(ratio(t["ink-muted"], glow)).toBeGreaterThanOrEqual(7);
      expect(ratio(t.accent, glow)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${name}: text on glass over the canvas keeps its contrast`, () => {
      const glass = over(rgba(selector, "glass-fill"), t.canvas);
      expect(ratio(t.ink, glass)).toBeGreaterThanOrEqual(7);
      expect(ratio(t["ink-muted"], glass)).toBeGreaterThanOrEqual(7);
      expect(ratio(t.accent, glass)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

const root = join(__dirname, "..");
const from = join(root, "app", "globals.css");
let compiled = "";

beforeAll(async () => {
  // The utilities only compile when used, so a class list is appended in memory.
  const source = `${readFileSync(from, "utf8")}\n@source inline("glow-bg glass");\n`;
  compiled = (await postcss([tailwindcss({ base: root })]).process(source, { from })).css;
}, 60_000);

describe("glow and glass utilities", () => {
  it("glow-bg is a radial glow in --glow that fades out", () => {
    const rule = compiled.slice(compiled.indexOf(".glow-bg {"));
    expect(rule).toMatch(/radial-gradient\([^;]*var\(--glow\)[^;]*transparent/);
  });

  it("glass is a translucent fill, a thin edge and a blur, with a control edge for Increase Contrast", () => {
    const rule = compiled.slice(compiled.indexOf(".glass {"), compiled.indexOf(".glass {") + 600);
    expect(rule).toContain("background-color: var(--glass-fill)");
    expect(rule).toContain("border: 1px solid var(--glass-line)");
    expect(rule).toContain("backdrop-filter: blur(12px)");
    expect(rule).toMatch(/prefers-contrast: more\)[\s\S]*border-color: var\(--control\)/);
  });

  it("sets tabular numbers on the body, so every stat lines up", () => {
    expect(compiled).toMatch(/body \{[^}]*font-variant-numeric: tabular-nums/);
  });

  it("uses Inter Tight for text and headings, with a system fallback", () => {
    for (const token of ["--font-sans", "--font-display"]) {
      expect(css).toMatch(new RegExp(`${token}: var\\(--font-inter-tight\\), [^;]*system-ui`));
    }
    const layout = readFileSync(join(root, "app", "layout.tsx"), "utf8");
    expect(layout).toMatch(/Inter_Tight\(\{[\s\S]*weight: \["400", "500", "600", "700"\]/);
  });
});
