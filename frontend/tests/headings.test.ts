// DESIGN.md, "Type": a heading is thin and large (300), the small title of a page
// or a row (500), or a small heading or section label (600). Tailwind resets
// headings to the body's 400, so each one has to name its weight.
import { expect, it } from "vitest";
import { attribute, lineOf, sources, tags } from "./source-text";

it("every heading names one of the three weights", () => {
  let seen = 0;
  const wrong: string[] = [];
  for (const { file, tree } of sources) {
    for (const tag of tags(tree, /^h[1-6]$/)) {
      seen++;
      const cls = attribute(tag, "className");
      if (/\bsr-only\b/.test(cls)) continue;
      if (/\bfont-(thin|extralight|normal|bold|extrabold|black)\b/.test(cls) || !/\b(section-label|font-light|font-medium|font-semibold)\b/.test(cls)) {
        wrong.push(`${file}:${lineOf(tag)} ${cls}`);
      }
    }
  }
  expect(seen).toBeGreaterThan(30);
  expect(wrong).toEqual([]);
});
