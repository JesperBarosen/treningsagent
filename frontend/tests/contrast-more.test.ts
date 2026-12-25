// #60 (design-visual V-M4): with the system's Increase Contrast setting
// (prefers-contrast: more), edges and dividers become real outlines and
// secondary text uses ink. Measured from globals.css, which is only read.
import { describe, expect, it } from "vitest";
import { PALETTE_IDS } from "@/lib/palettes";
import { block, css, MODES, ratio, tokens } from "./token-utils";

const start = css.indexOf("@media (prefers-contrast: more) {");
const body = block("  :root:root", css.slice(start));

describe("prefers-contrast: more (#60)", () => {
  it("comes after the palettes and the dark moments, with a selector that wins over them", () => {
    expect(start).toBeGreaterThan(css.lastIndexOf("[data-palette-swatch"));
    expect(css.slice(start)).toMatch(/^[^{]*\{\s*:root:root,\s*:root:root \[data-moment\] \{/);
  });

  it("makes dividers, edges and secondary text ink", () => {
    for (const name of ["line", "control", "ink-muted"]) expect(body, name).toContain(`--${name}: var(--ink);`);
  });

  for (const mode of MODES) {
    it(`${mode}: is stronger than the default edges, and 4.5:1 on every ground, in every palette`, () => {
      for (const id of PALETTE_IDS) {
        const t = tokens(mode, id);
        for (const bg of ["canvas", "top", "surface", "sunken", "elevated"]) expect(ratio(t.ink, t[bg]), `${id} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t.ink, t.surface)).toBeGreaterThan(ratio(t.control, t.surface));
      }
    });
  }
});
