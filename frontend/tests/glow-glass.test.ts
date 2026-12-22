// @vitest-environment node
// Glass and glow after fix/redesign-polish (DESIGN.md, "Defaults we avoid"):
// glass only on things that float (tab bar, bottom sheet, composer, popovers),
// no radial glow background on any screen (the orb's own glow is the only
// glow), text contrast on glass, and the font. globals.css is only read.
import { readdirSync, readFileSync, statSync } from "node:fs";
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

const root = join(__dirname, "..");
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".tsx") ? [path] : [];
  });
}
const tsx = ["app", "components"].flatMap((d) => sources(join(root, d)));
const rel = (p: string) => p.slice(root.length + 1).replaceAll("\\", "/");

describe("glass", () => {
  for (const [name, selector] of Object.entries(THEMES)) {
    it(`${name}: text on glass over the canvas keeps its contrast`, () => {
      const t = tokens(selector);
      const glass = over(rgba(selector, "glass-fill"), t.canvas);
      expect(ratio(t.ink, glass)).toBeGreaterThanOrEqual(7);
      expect(ratio(t["ink-muted"], glass)).toBeGreaterThanOrEqual(7);
      expect(ratio(t.accent, glass)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("is only used by things that float: the tab bar, the composer and popovers", () => {
    const users = tsx.filter((f) => /["`\s]glass[\s"`]/.test(readFileSync(f, "utf8"))).map(rel).sort();
    expect(users).toEqual([
      "app/chat.tsx",
      "app/sessions/sessions-view.tsx",
      "components/bottom-sheet.tsx",
      "components/nav.tsx",
    ]);
    // The bottom sheet and the row menu use the nearly solid glass-sheet utility.
    expect(readFileSync(join(root, "components", "row-menu.tsx"), "utf8")).toContain("glass-sheet");
    expect(readFileSync(join(root, "components", "bottom-sheet.tsx"), "utf8")).toContain("glass-sheet");
  });
});

describe("no glow", () => {
  it("has no glow background or glow token left in globals.css", () => {
    expect(css).not.toContain("glow-bg");
    expect(css).not.toMatch(/--glow:/);
    expect(css).not.toContain("radial-gradient");
  });

  it("puts no glow, gradient or glowing shadow on any screen", () => {
    for (const file of tsx) {
      const text = readFileSync(file, "utf8");
      expect(text, rel(file)).not.toMatch(/glow-bg|today-hero|orb-pill|orb-heading|radial-gradient/);
      // The one gradient: a calendar day with two sports is split diagonally into
      // the two colours (a hard 50 % edge, data, not decoration).
      const gradients = text.match(/linear-gradient\([^`]*/g) ?? [];
      for (const g of gradients) {
        expect(rel(file), g).toBe("app/sessions/sessions-view.tsx");
        expect(g).toContain("135deg, ${tint(sports[0])} 50%, ${tint(sports[1])} 50%");
      }
    }
  });
});

let compiled = "";

beforeAll(async () => {
  // The utilities only compile when used, so a class list is appended in memory.
  const source = `${readFileSync(join(root, "app", "globals.css"), "utf8")}\n@source inline("glass label-caps");\n`;
  compiled = (await postcss([tailwindcss({ base: root })]).process(source, { from: join(root, "app", "globals.css") })).css;
}, 60_000);

describe("utilities and type", () => {
  it("glass is a translucent fill, a thin edge and a blur, with a control edge for Increase Contrast", () => {
    const rule = compiled.slice(compiled.indexOf(".glass {"), compiled.indexOf(".glass {") + 600);
    expect(rule).toContain("background-color: var(--glass-fill)");
    expect(rule).toContain("border: 1px solid var(--glass-line)");
    expect(rule).toMatch(/backdrop-filter: blur\(\d+px\)/);
    expect(rule).toMatch(/prefers-contrast: more\)[\s\S]*border-color: var\(--control\)/);
  });

  it("has one small uppercase label style", () => {
    const rule = compiled.slice(compiled.indexOf(".label-caps {"), compiled.indexOf(".label-caps {") + 300);
    expect(rule).toContain("text-transform: uppercase");
    expect(rule).toContain("color: var(--ink-muted)");
  });

  it("uses Schibsted Grotesk (400, 500, 700, 800) for text and headings, with a system fallback", () => {
    for (const token of ["--font-sans", "--font-display"]) {
      expect(css).toMatch(new RegExp(`${token}: var\\(--font-schibsted\\), [^;]*system-ui`));
    }
    const layout = readFileSync(join(root, "app", "layout.tsx"), "utf8");
    expect(layout).toMatch(/Schibsted_Grotesk\(\{[\s\S]*weight: \["400", "500", "700", "800"\]/);
    expect(layout).not.toContain("Inter_Tight");
  });
});
