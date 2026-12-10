// DESIGN.md, "Typography": no text is smaller than 12 px, the caption step.
// Tailwind takes any size in brackets (text-[10px]), so only this keeps it out.
import { describe, expect, it } from "vitest";
import { sources } from "./source-text";

/** Small text with a reason, per file. */
const SMALL: Record<string, string[]> = {
  // Twelve week labels share a phone's width under a proposed plan's bars.
  "components/plan-proposal-card.tsx": ["text-[11px]"],
};

/** Size classes with a px or rem value; a colour (text-[var(--x)]) has neither. */
const tooSmall = (text: string) =>
  [...text.matchAll(/(?<![\w-])text-\[(\d*\.?\d+)(px|rem)\]/g)]
    .filter(([, n, unit]) => Number(n) * (unit === "rem" ? 16 : 1) < 12)
    .map((m) => m[0]);

describe("text size", () => {
  it("is never below 12 px", () => {
    for (const { file, text } of sources) expect(tooSmall(text).filter((c) => !SMALL[file]?.includes(c)), file).toEqual([]);
  });

  it("has no exception that is no longer used", () => {
    for (const [file, classes] of Object.entries(SMALL)) {
      const found = tooSmall(sources.find((s) => s.file === file)?.text ?? "");
      for (const c of classes) expect(found, file).toContain(c);
    }
  });

  it("is caught in px and rem", () => {
    expect(tooSmall("text-[10px] sm:text-[0.625rem] text-[.7rem]")).toHaveLength(3);
    expect(tooSmall("text-[12px] text-[0.8125rem] text-[2rem] text-meta text-[var(--ink)]")).toEqual([]);
  });
});
