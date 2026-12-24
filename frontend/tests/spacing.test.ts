// DESIGN.md, "Spacing": every gap, padding and margin is one of eight steps.
// Tailwind accepts any number (gap-1.5, mt-7), so only this keeps them out.
// Widths, heights and positions (size-*, top-*, inset-*) are not spacing.
import { describe, expect, it } from "vitest";
import { sources } from "./source-text";

const STEPS = ["0", "px", "1", "2", "3", "4", "5", "6", "8", "12", "auto"];

/** Offsets that have to match another element's size, per file. */
const OFFSETS: Record<string, string[]> = {
  // A 20 px checkbox centred on the first 24 px line of its label.
  "app/account/auto-save-setting.tsx": ["mt-0.5"],
  "app/account/chart-settings.tsx": ["mt-0.5"],
  // The same; pl-11 lines the text up under the title, past the 32 px logo and its gap.
  "components/plan-change-card.tsx": ["mt-0.5", "pl-11"],
  "components/plan-proposal-card.tsx": ["pl-11"],
  "components/draft-card.tsx": ["pl-11"],
  "components/session-card.tsx": ["pl-11"],
  // The goal's name centred on the 44 px "⋯" button beside it.
  "components/goals-panel.tsx": ["pt-2.5"],
  // Room for the bar that floats over the end of the workout.
  "components/workout-screen.tsx": ["pb-44"],
};

/** A spacing class and its value. `[max(…env(safe-area…))]` and other arbitrary values keep their brackets. */
const CLASS = /(?<![\w-])-?(gap(?:-[xy])?|p[xytblrse]?|m[xytblrse]?|space-[xy])-(\[[^\]\s]+\]|px|auto|\d+(?:\.\d+)?)(?![\w.-])/g;

/** An arbitrary value is allowed when it only adds the phone's safe area to a step. */
function allowed(value: string): boolean {
  if (STEPS.includes(value)) return true;
  if (!/env\(safe-area-inset-/.test(value)) return false;
  const rem = /max\(([\d.]+)rem/.exec(value);
  return !rem || STEPS.includes(String(Number(rem[1]) * 4));
}

const offScale = (text: string, offsets: string[] = []) =>
  [...text.matchAll(CLASS)].filter((m) => !allowed(m[2]) && !offsets.includes(m[0])).map((m) => m[0]);

describe("spacing", () => {
  it("only uses the eight steps", () => {
    for (const { file, text } of sources) {
      const wrong = text.split("\n").flatMap((line, i) => offScale(line, OFFSETS[file]).map((c) => `line ${i + 1}: ${c}`));
      expect(wrong, file).toEqual([]);
    }
  });

  it("has no exception that is no longer used", () => {
    for (const [file, offsets] of Object.entries(OFFSETS)) {
      const text = sources.find((s) => s.file === file)?.text ?? "";
      for (const o of offsets) expect(offScale(text), `${file}: ${o}`).toContain(o);
    }
  });

  it("is caught as half steps, unlisted steps and pixel values", () => {
    expect(offScale("gap-1.5 -my-0.5 sm:px-3.5")).toEqual(["gap-1.5", "-my-0.5", "px-3.5"]);
    expect(offScale("mt-7 mt-10 p-[13px] pt-[max(0.625rem,env(safe-area-inset-top))]")).toHaveLength(4);
    expect(offScale("gap-2 -mx-4 sm:px-6 mx-auto pt-px m-0 size-3.5 top-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]")).toEqual([]);
  });
});
