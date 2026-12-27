// The base of the design (DESIGN.md): what the font, the logo and the tokens
// must be, that nothing of the design before it is left, and that a test run
// can choose its ports.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_PALETTE_KEY, PALETTE_IDS, PALETTE_SCRIPT, readAppPalette } from "@/lib/palettes";
import { block, css } from "./token-utils";

const root = join(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(join(root, path)).isDirectory()) return files(path);
    return /\.(tsx?|mjs|css|svg)$/.test(name) ? [path] : [];
  });
}
const code = ["app", "components", "lib", "scripts", "e2e"].flatMap(files).map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

describe("what a saved palette gives", () => {
  const start = (saved: string | null) => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-palette");
    if (saved) localStorage.setItem(APP_PALETTE_KEY, saved);
    new Function(PALETTE_SCRIPT)();
    return document.documentElement.getAttribute("data-palette");
  };

  it("is Mist when nothing is saved: no attribute, so the :root block", () => {
    expect(start(null)).toBeNull();
    expect(readAppPalette()).toBe("mist");
  });

  it("is the saved one for each of the seven before it, also a saved Alpenglød, before the first paint", () => {
    const seven = ["alpenglod", "fjord", "gran", "myr", "tjaere", "kobber", "papir"];
    expect(PALETTE_IDS).toEqual(["mist", ...seven]);
    for (const id of seven) {
      expect(start(id)).toBe(id);
      expect(readAppPalette()).toBe(id);
      expect(css).toContain(`:root[data-palette="${id}"]`);
    }
  });
});

describe("nothing of the design before this one is left", () => {
  it("has no Schibsted Grotesk, no orb and no glass", () => {
    for (const gone of ["components/coach-orb.tsx", "lib/orb.ts"]) expect(existsSync(join(root, gone)), gone).toBe(false);
    for (const { file, text } of code) {
      expect(text, file).not.toMatch(/schibsted/i);
      expect(text, file).not.toMatch(/--orb|CoachOrb|coach-orb/);
      expect(text, file).not.toMatch(/--glass|["'\s]glass(-sheet)?["'\s]/);
    }
  });

  it("uses every colour token that globals.css sets", () => {
    const set = [...block('[data-palette-swatch="mist"]').matchAll(/--([\w-]+):/g)].map((m) => m[1]);
    expect(set.length).toBeGreaterThan(20);
    const all = code.map((c) => c.text).join("\n");
    // Used by its variable, or by a utility that @theme makes of it (bg-canvas, border-line/60).
    const unused = set.filter((name) => {
      const direct = all.split(`var(--${name})`).length - 1 - (css.includes(`--color-${name}: var(--${name})`) ? 1 : 0);
      const utility = new RegExp(`(?<![\\w-])(?:bg|text|border(?:-[trblxy])?|ring|outline|fill|stroke|divide|accent|decoration|from|to|placeholder:text)-${name}(?![\\w-])`);
      return direct <= 0 && !utility.test(all);
    });
    expect(unused).toEqual([]);
  });
});

describe("the font", () => {
  it("is Figtree, 300 to 700, with the letters of Norwegian and a system font until it is there", () => {
    const layout = readFileSync(join(root, "lib/font.ts"), "utf8");
    expect(readFileSync(join(root, "app/layout.tsx"), "utf8")).toContain("${figtree.variable}");
    expect(layout).toMatch(/Figtree\(\{[\s\S]*weight: \["300", "400", "500", "600", "700"\]/);
    expect(layout).toMatch(/subsets: \["latin"\]/); // æ, ø and å are in latin
    for (const token of ["--font-sans", "--font-display"]) {
      expect(css).toMatch(new RegExp(`${token}: var\\(--font-figtree\\), [^;]*system-ui`));
    }
  });
});

describe("the ports of the test runs", () => {
  const NAMES = ["QA_PORT", "LAYOUT_PORT", "README_PORT", "MOCK_API_PORT", "MOCK_AUTH_PORT"];
  afterEach(() => vi.unstubAllEnvs());

  /** What the configs and mocks use with these environment variables. */
  async function ports(env: Record<string, string>) {
    for (const name of NAMES) vi.stubEnv(name, env[name]);
    vi.resetModules();
    const [qa, layout, readme] = [
      (await import("../playwright.qa.config")).default,
      (await import("../playwright.layout.config")).default,
      (await import("../playwright.readme.config")).default,
    ];
    const server = (c: typeof qa) => c.webServer as { command: string; env: Record<string, string> };
    return [
      ...[qa, layout, readme].map((c) => c.use?.baseURL),
      (await import("../e2e/layout/mock-auth")).AUTH_URL,
      (await import("../e2e/mock-api")).API,
      server(qa).env.NEXT_PUBLIC_API_URL,
      server(layout).env.NEXT_PUBLIC_SUPABASE_URL,
      server(layout).command,
    ];
  }

  it("are the usual ones when nothing is set", async () => {
    expect(await ports({})).toEqual([
      "http://localhost:3200", "http://localhost:3100", "http://localhost:3211", "http://localhost:54329", "http://127.0.0.1:8099",
      "http://127.0.0.1:8099", "http://localhost:54329", "npx next dev --port 3100",
    ]);
  }, 30_000);

  it("come from the environment, so two sessions can run at once", async () => {
    expect(await ports({ QA_PORT: "3280", LAYOUT_PORT: "3180", README_PORT: "3291", MOCK_API_PORT: "8098", MOCK_AUTH_PORT: "54829" })).toEqual([
      "http://localhost:3280", "http://localhost:3180", "http://localhost:3291", "http://localhost:54829", "http://127.0.0.1:8098",
      "http://127.0.0.1:8098", "http://localhost:54829", "npx next dev --port 3180",
    ]);
  }, 30_000);
});
