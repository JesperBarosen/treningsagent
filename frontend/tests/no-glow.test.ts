// @vitest-environment node
// No glass and no glow (DESIGN.md, "Defaults we avoid"): surfaces are solid, and
// the one gradient of a page is the light at its top. globals.css is only read.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { beforeAll, describe, expect, it } from "vitest";
import { css } from "./token-utils";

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

describe("no glass", () => {
  it("nothing blurs what is behind it: the menu, the sheet, the composer and popovers are solid", () => {
    for (const file of tsx) expect(readFileSync(file, "utf8"), rel(file)).not.toMatch(/backdrop-blur|\bglass\b/);
    expect(css).not.toContain("backdrop-filter");
  });
});

describe("no glow", () => {
  it("has no glow background or glow token left in globals.css", () => {
    expect(css).not.toContain("glow-bg");
    expect(css).not.toMatch(/--glow:/);
    expect(css).not.toContain("radial-gradient");
  });

  it("puts no glow or gradient on any screen, apart from the shared ones", () => {
    for (const file of tsx) {
      const text = readFileSync(file, "utf8");
      expect(text, rel(file)).not.toMatch(/glow-bg|today-hero|radial-gradient/);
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
  const source = `${readFileSync(join(root, "app", "globals.css"), "utf8")}\n@source inline("page-ground section-label");\n`;
  compiled = (await postcss([tailwindcss({ base: root })]).process(source, { from: join(root, "app", "globals.css") })).css;
}, 60_000);

describe("utilities and type", () => {
  it("the light at the top of a page fades into the canvas within 260 px, and scrolls away with the page", () => {
    const rule = compiled.slice(compiled.indexOf(".page-ground {"), compiled.indexOf(".page-ground {") + 300);
    expect(rule).toMatch(/linear-gradient\(var\(--top\), var\(--canvas\) 260px\)[^;]*\blocal\b/);
  });

  it("has one small label style: 14 px, 600, in ink and in sentence case", () => {
    const rule = compiled.slice(compiled.indexOf(".section-label {"), compiled.indexOf(".section-label {") + 300);
    expect(rule).toContain("font-size: 0.875rem");
    expect(rule).toContain("font-weight: 600");
    expect(rule).toContain("color: var(--ink)");
    expect(rule.slice(0, rule.indexOf("}"))).not.toContain("uppercase");
  });
});
