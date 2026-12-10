// DESIGN.md, "Copy says something about training": no emoji and no exclamation
// marks in the app's own text. The coach's prompt says the same.
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { lineOf, parse, sources, texts } from "./source-text";

/** Emoji and pictographs. ©, ® and ™ count as pictographs in Unicode, but are plain text. */
const EMOJI = /(?![©®™])\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}/u;
/** An exclamation mark that ends a word, so `a !== b` in an inline script isn't one. */
const EXCLAIM = /(?:^|[\p{L}\p{N})’”"'])!(?=$|[\s.,)’”"'])/u;

const shouts = (tree: ts.SourceFile) =>
  texts(tree)
    .filter(({ text }) => EMOJI.test(text) || EXCLAIM.test(text))
    .map(({ text, node }) => `line ${lineOf(node)}: ${text.trim()}`);

describe("the app's copy", () => {
  it("has no emoji and no exclamation marks", () => {
    for (const { file, tree } of sources) expect(shouts(tree), file).toEqual([]);
  });

  it("is checked in strings and JSX, but not in class names or comments", () => {
    const check = (jsx: string) => shouts(parse("x.tsx", `const x = ${jsx};`)).length;
    expect(check("<p>Next set!</p>")).toBe(1);
    expect(check("<p>{name}! Well done</p>")).toBe(1);
    expect(check('"Saved 💪"')).toBe(1);
    expect(check('<p className="bg-danger!">Remove</p>')).toBe(0);
    expect(check('"" /* Done! */')).toBe(0);
    expect(check('"if (a !== b && !c) return"')).toBe(0);
  });
});
