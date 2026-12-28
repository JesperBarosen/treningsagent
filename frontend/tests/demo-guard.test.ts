// Guards that keep the demo alive when the screens change (D3, D7, D9): every
// module the demo pages can reach uses the link and storage helpers, the data
// is plain API responses, and app/demo/ holds no copy of a screen.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { parse, walk } from "./source-text";

const root = join(__dirname, "..");
const rel = (p: string) => p.slice(root.length + 1).replaceAll("\\", "/");
const files = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : [path];
      })
    : [];

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? join(root, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((p) => existsSync(p) && statSync(p).isFile()) ?? null;
}

/** Every module the demo pages and the root layout reach by static or dynamic import. */
function reachable(): string[] {
  const seen = new Set<string>();
  const queue = [...files(join(root, "app", "demo")), join(root, "app", "layout.tsx")].filter((f) => /\.tsx?$/.test(f));
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const tree = parse(file, readFileSync(file, "utf8"));
    walk(tree, (n) => {
      let spec: ts.Expression | undefined;
      if ((ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) || ts.isExportDeclaration(n)) spec = n.moduleSpecifier;
      else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) spec = n.arguments[0];
      const next = spec && ts.isStringLiteral(spec) ? resolveImport(file, spec.text) : null;
      if (next && /\.tsx?$/.test(next)) queue.push(next);
    });
  }
  return [...seen].map(rel).sort();
}

const modules = reachable();
const source = (f: string) => readFileSync(join(root, f), "utf8");

describe("what the demo pages reach", () => {
  it("includes the five real screens", () => {
    for (const f of ["app/today/today-view.tsx", "app/plan/plan-view.tsx", "app/chat.tsx", "app/sessions/sessions-view.tsx", "app/dashboard/dashboard-view.tsx"]) {
      expect(modules).toContain(f);
    }
  });

  it("links and navigates only through components/app-link.tsx", () => {
    const bare = modules.filter(
      (f) =>
        f !== "components/app-link.tsx" &&
        (/from "next\/link"/.test(source(f)) ||
          /\buseRouter\b[^;]*from "next\/navigation"/.test(source(f)) ||
          // A plain anchor to an app path: only the demo's own way out to sign in.
          (f !== "components/demo/demo-bar.tsx" && /<a\s[^>]*href=["{]["'`]?\//.test(source(f)))),
    );
    expect(bare).toEqual([]);
  });

  it("calls supabaseBrowser() only where the demo is refused first", () => {
    // Each of these returns early in the demo.
    const guarded = ["lib/supabase/client.ts", "lib/end-session.ts", "lib/events.ts", "lib/week-review.ts", "lib/user-name.ts"];
    // A new caller on a screen the demo shows: give it an isDemo() answer first.
    const direct = modules.filter((f) => !guarded.includes(f) && /\bsupabaseBrowser\s*\(/.test(source(f)));
    expect(direct).toEqual([]);
  });

  it("reaches storage only through lib/demo/storage.ts", () => {
    // Theme and palette are only read by the demo (their writers live on You).
    // app-session.ts: only the iPhone app loads it, before it knows the page, and its mark holds no data.
    const allowed = ["lib/demo/storage.ts", "lib/theme.ts", "lib/palettes.ts", "lib/app-session.ts"];
    const raw = modules.filter(
      (f) => !allowed.includes(f) && /\b(localStorage|sessionStorage)\s*(\.|\[|\)|;)/.test(source(f).replace(/`[^`]*`|\/\/.*|\/\*[\s\S]*?\*\//g, "")),
    );
    expect(raw).toEqual([]);
  });
});

describe("D9", () => {
  it("app/demo holds only thin pages, not a copy of a screen", () => {
    const pages = files(join(root, "app", "demo")).filter((f) => f.endsWith("page.tsx"));
    expect(pages.length).toBeGreaterThanOrEqual(5);
    for (const p of pages) {
      const text = readFileSync(p, "utf8");
      expect(text.split("\n").length, rel(p)).toBeLessThan(30);
      expect(text, rel(p)).not.toMatch(/\buse(State|Effect)\b/);
    }
  });

  it("the data is plain API responses: no style, component or class name", () => {
    const data = files(join(root, "lib", "demo", "data"));
    expect(data.length).toBe(9);
    for (const f of data) {
      expect(readFileSync(f, "utf8"), rel(f)).not.toMatch(/"(className|class|style_name|component|css)"\s*:|\b(bg|text|border)-(accent|canvas|surface|elevated|ink)\b|<[A-Z][A-Za-z]+[ />]|var\(--/);
    }
  });
});
