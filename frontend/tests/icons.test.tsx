// DESIGN.md, "Icons": one stroke width on screen, whatever the icon's size,
// and real icons instead of typed symbols.
import { render } from "@testing-library/react";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CheckIcon, MoonIcon, PlanIcon, PlusIcon } from "@/components/icons";
import { attribute, lineOf, parse, sources, tags, texts, walk } from "./source-text";

describe("icon strokes", () => {
  it.each([12, 16, 20, 26])("are 1.75 px on screen at %i px", (size) => {
    for (const Icon of [CheckIcon, MoonIcon, PlanIcon, PlusIcon]) {
      const svg = render(<Icon size={size} />).container.querySelector("svg")!;
      expect((Number(svg.getAttribute("stroke-width")) * size) / 24).toBeCloseTo(1.75);
    }
  });

  it("are set only by Icon: no override on an icon or inside one", () => {
    for (const { file, tree } of sources) {
      for (const tag of tags(tree, file === "components/icons.tsx" ? /./ : /(Icon|Glyph)$/)) {
        const set = attribute(tag, "strokeWidth");
        if (set && !set.includes("ICON_STROKE")) expect.unreachable(`${file}:${lineOf(tag)} sets strokeWidth`);
      }
    }
  });

  it("stay readable: no icon is smaller than 12 px", () => {
    for (const { file, tree } of sources) {
      for (const tag of tags(tree, /(Icon|Glyph)$/)) {
        const size = Number(attribute(tag, "size").replace(/[{}]/g, "") || NaN);
        if (size < 12) expect.unreachable(`${file}:${lineOf(tag)} is ${size} px`);
      }
    }
  });
});

/** Symbols that only ever stand in for an icon. */
const PICTURES = /[☰≡⋮⋯✓✔✕✖✗✘★☆●○■□▲△▼▽▶▷◀◁⌄⌃]/u;
/** Symbols that are fine in running text, but not as a button's whole label. */
const LONE = /^\s*[-−–+×<>‹›«»←→↑↓]\s*$/u;

function glyphs(tree: ts.SourceFile): string[] {
  const found = texts(tree)
    .filter(({ text }) => PICTURES.test(text))
    .map(({ text, node }) => `line ${lineOf(node)}: ${text.trim()}`);
  walk(tree, (n) => {
    if (!ts.isJsxElement(n) || !/^(button|a|Button|Link)$/.test(n.openingElement.tagName.getText())) return;
    for (const child of n.children) {
      const text = ts.isJsxText(child)
        ? child.text
        : ts.isJsxExpression(child) && child.expression && ts.isStringLiteralLike(child.expression)
          ? child.expression.text
          : "";
      if (LONE.test(text)) found.push(`line ${lineOf(n)}: ${text.trim()}`);
    }
  });
  return found;
}

describe("typed symbols", () => {
  it("never stand in for an icon", () => {
    for (const { file, tree } of sources) expect(glyphs(tree), file).toEqual([]);
  });

  it("are caught as marks and as a button's label, and allowed in running text", () => {
    const check = (jsx: string) => glyphs(parse("x.tsx", `const x = ${jsx};`)).length;
    expect(check("<span>✓ Done</span>")).toBe(1);
    expect(check('<button>\n  −\n</button>')).toBe(1);
    expect(check('<Button>{"×"}</Button>')).toBe(1);
    expect(check("<p>Minutes × effort</p>")).toBe(0);
    expect(check("<button>+15</button>")).toBe(0);
    expect(check("<button><PlusIcon /> Add</button>")).toBe(0);
  });
});
