// @vitest-environment node
// Reduced motion is gentler, not none (DESIGN.md, Motion): everything is
// instant except `motion-fade`, which keeps a short opacity fade and drops
// translate and scale. globals.css is compiled with Tailwind and only read.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { beforeAll, describe, expect, it } from "vitest";

const root = join(__dirname, "..");
let compiled = "";

beforeAll(async () => {
  // Utilities only compile when used, so the classes are listed in memory.
  const classes = "motion-fade motion-reduce:opacity-0 motion-reduce:starting:opacity-0 starting:translate-y-[115%] ease-drawer ease-out-strong";
  const source = `${readFileSync(join(root, "app", "globals.css"), "utf8")}\n@source inline("${classes}");\n`;
  compiled = (await postcss([tailwindcss({ base: root })]).process(source, { from: join(root, "app", "globals.css") })).css;
}, 60_000);

/** The text of the first rule that starts with `selector {`, braces balanced. */
function rule(selector: string): string {
  const start = compiled.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`${selector} not found`);
  let depth = 0;
  for (let i = compiled.indexOf("{", start); i < compiled.length; i++) {
    if (compiled[i] === "{") depth++;
    if (compiled[i] === "}" && --depth === 0) return compiled.slice(start, i + 1);
  }
  throw new Error(`${selector} is not closed`);
}

/** The at-rules that open right before `selector`, up to the previous rule's end. */
function wrappers(selector: string): string {
  const at = compiled.indexOf(selector);
  if (at < 0) throw new Error(`${selector} not found`);
  return compiled.slice(compiled.lastIndexOf("}", at) + 1, at);
}

describe("reduced motion", () => {
  it("makes everything instant except motion-fade", () => {
    expect(compiled).toMatch(/\*:not\(\.motion-fade\),\s*\*::before,\s*\*::after\s*\{\s*animation-duration: 0\.01ms !important;\s*transition-duration: 0\.01ms !important;/);
  });

  it("gives motion-fade a 150 ms opacity fade and no movement, only under reduced motion", () => {
    // One rule, wrapped in the media query (Tailwind puts the @media around it).
    expect(compiled.split(".motion-fade {")).toHaveLength(2);
    expect(wrappers(".motion-fade {")).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*$/);
    const fade = rule(".motion-fade");
    expect(fade).toContain("transition-property: opacity, visibility !important");
    expect(fade).toContain("transition-duration: 150ms !important");
    expect(fade).toContain("translate: none !important");
    expect(fade).toContain("scale: none !important");
  });

  it("compiles the sheet's reduced-motion entrance as a starting style inside the media query", () => {
    const selector = ".motion-reduce\\:starting\\:opacity-0 {";
    expect(wrappers(selector)).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*@starting-style \{\s*$/);
    expect(rule(selector.slice(0, -2))).toMatch(/opacity: 0%?;/);
  });

  it("has the drawer and strong ease-out curves", () => {
    expect(compiled).toContain("--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)");
    expect(compiled).toContain("--ease-out-strong: cubic-bezier(0.23, 1, 0.32, 1)");
  });
});
