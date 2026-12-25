// The landing page (app/welcome): what its code reaches (L3), how it moves, and
// that the menu's code stays away from it. The browser's side of this is in
// e2e/layout/landing.layout.ts.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { frame, progress, scrollFor, STEP_SCREENS } from "@/lib/landing-motion";
import { parse, walk } from "./source-text";

const nav = vi.hoisted(() => ({ segment: null as string | null }));
vi.mock("next/navigation", () => ({ useSelectedLayoutSegment: () => nav.segment }));
vi.mock("next/dynamic", () => ({ default: () => () => <nav aria-label="Main" /> }));
const { Menu } = await import("@/components/menu");

const root = join(__dirname, "..");
const find = (from: string, spec: string) => {
  const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  return base ? ([base, `${base}.ts`, `${base}.tsx`].find((p) => existsSync(p) && statSync(p).isFile()) ?? null) : null;
};

/** The files and packages that come with a file. What import() asks for later does not. */
function comesWith(...start: string[]): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = start.map((f) => join(root, f));
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    walk(parse(file, readFileSync(file, "utf8")), (n) => {
      if (!((ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) || (ts.isExportDeclaration(n) && !n.isTypeOnly))) return;
      if (!n.moduleSpecifier || !ts.isStringLiteral(n.moduleSpecifier)) return;
      const next = find(file, n.moduleSpecifier.text);
      if (next) queue.push(next);
      else packages.add(n.moduleSpecifier.text);
    });
  }
  return { files: [...files].map((f) => f.slice(root.length + 1).replaceAll("\\", "/")).sort(), packages: [...packages].sort() };
}

describe("L3: the landing page's code", () => {
  const all = comesWith("app/layout.tsx", ...readdirSync(join(root, "app/welcome")).filter((f) => /\.tsx?$/.test(f)).map((f) => `app/welcome/${f}`));
  // The rest is worked out on the server, when the page is built. The browser gets
  // the files marked "use client", and what they bring along.
  const page = comesWith(...all.files.filter((f) => /^"use client"/.test(readFileSync(join(root, f), "utf8"))));

  it("has neither the sign-in library, the charts nor the chat", () => {
    expect(page.files).toContain("app/welcome/landing.tsx"); // the walk works
    expect(page.files).toContain("components/menu.tsx");
    expect(page.packages.filter((p) => /supabase|recharts/.test(p))).toEqual([]);
    expect(page.files.filter((f) => /^(app\/chat|lib\/chat|lib\/api|lib\/supabase\/client|components\/(nav|chart|states)|lib\/demo\/data)/.test(f))).toEqual([]);
  });

  it("would find them where they are", () => {
    expect(comesWith("components/nav.tsx").packages).toContain("@supabase/ssr");
    expect(comesWith("app/chat.tsx").files).toContain("lib/api.ts");
  });

  it("sends none of the demo's data to the browser as code", () => {
    expect(comesWith("app/welcome/landing.tsx").files.filter((f) => /sample|demo|phone/.test(f))).toEqual([]);
  });
});

describe("the menu", () => {
  it("is on every page but the landing page, also when both are at the same address", () => {
    nav.segment = null; // Today, at "/"
    const { rerender } = render(<Menu />);
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    nav.segment = "welcome"; // the landing page, at "/"
    rerender(<Menu key="landing" />);
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("how the landing page moves", () => {
  const at = (p: number, wide = false) => frame(p, wide);
  beforeEach(() => { nav.segment = null; });

  it("goes from step to step with the scroll, and never back while it goes on", () => {
    let before = 0;
    for (let y = 0; y <= 2 * STEP_SCREENS * 800; y += 7) {
      const p = progress(y, 800);
      expect(p).toBeGreaterThanOrEqual(before);
      before = p;
    }
    expect([0, 1, 2].map((i) => progress(scrollFor(i, 800), 800))).toEqual([0, 1, 2]);
    expect([progress(-50, 800), progress(99_999, 800)]).toEqual([0, 2]); // an overscroll changes nothing
  });

  it("shows one step's text at a time", () => {
    for (let p = 0; p <= 2; p += 0.01) {
      expect(at(p).steps.filter((s) => s.opacity > 0).length, `at ${p}`).toBeLessThanOrEqual(1);
    }
    for (const i of [0, 1, 2]) expect(at(i).steps[i]).toEqual({ opacity: 1, y: 0 });
  });

  it("opens the phone at the second step only, and ends on the coach's answer with the level at the top", () => {
    expect([0, 1, 2].map((p) => at(p).open)).toEqual([0, 1, 0]);
    expect([0, 1, 2].map((p) => at(p).coach)).toEqual([0, 0, 1]);
    for (const wide of [false, true]) {
      expect(frame(0, wide).level).toBe(78);
      expect(frame(2, wide).level).toBe(0);
    }
  });

  it("stops the level under the text of the second step on a narrow screen", () => {
    expect(frame(1, false, { edge: 52 }).level).toBe(52);
    expect(frame(0, false, { edge: 52 }).level).toBe(78);
    expect(frame(2, false, { edge: 52 }).level).toBe(0);
  });

  it("starts as the style sheet draws it, so nothing jumps when the script comes", () => {
    const css = readFileSync(join(root, "app/welcome/landing.css"), "utf8");
    expect(css).toContain("transform: translateY(78%);");
    expect(css).toContain("transform: rotateY(-13deg);");
    expect([at(0).turn, at(0).size, at(0).across, at(0).up]).toEqual([-13, 1, 0, 0].map((n) => (n === 0 ? expect.closeTo(0) : n)));
    // The track is the way to scroll and the screen that stays.
    expect(css).toContain(`height: ${(2 * STEP_SCREENS + 1) * 100}lvh;`);
  });
});
