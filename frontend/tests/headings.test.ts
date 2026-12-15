// DESIGN.md, "Type": a heading is a section label (label-caps, 500), a heading
// (700) or a page title or hero (800). Tailwind resets headings to the body's
// 400, so each one has to name its weight.
import { expect, it } from "vitest";
import { attribute, lineOf, sources, tags } from "./source-text";

/** Muted on purpose: the line above the running timer, where the time is the hero. */
const MEDIUM = ["app/session/live-view.tsx"];

it("every heading names one of the three weights", () => {
  let seen = 0;
  const wrong: string[] = [];
  for (const { file, tree } of sources) {
    for (const tag of tags(tree, /^h[1-6]$/)) {
      seen++;
      const cls = attribute(tag, "className");
      if (/\bsr-only\b/.test(cls)) continue;
      if (MEDIUM.includes(file) && /\bfont-medium\b/.test(cls)) continue;
      if (/\bfont-(thin|extralight|light|normal|medium|semibold|black)\b/.test(cls) || !/\b(label-caps|font-bold|font-extrabold)\b/.test(cls)) {
        wrong.push(`${file}:${lineOf(tag)} ${cls}`);
      }
    }
  }
  expect(seen).toBeGreaterThan(30);
  expect(wrong).toEqual([]);
});
