// @vitest-environment node
// D1: the demo is open to a signed-out visitor, and nothing else became open.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createServerClient = vi.fn(() => ({ auth: { getClaims: async () => ({ data: null }) } }));
vi.mock("@supabase/ssr", () => ({ createServerClient }));

const { proxy } = await import("@/proxy");
const { LANDING_PATH, PUBLIC_PATHS } = await import("@/lib/supabase/config");

const appDir = join(__dirname, "..", "app");

/** Every page's path, read from the folder, so a new page is covered. */
function pages(dir: string, path = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return pages(full, `${path}/${name.replace(/^\[.*\]$/, "x")}`);
    return /^(page\.tsx|route\.ts)$/.test(name) ? [path || "/"] : [];
  });
}

const all = pages(appDir);
const isDemo = (p: string) => p === "/demo" || p.startsWith("/demo/");
const isPublic = (p: string) => PUBLIC_PATHS.some((x) => p === x || p.startsWith(`${x}/`));

const visit = async (path: string) => {
  const res = await proxy(new NextRequest(`http://localhost:3000${path}`));
  return res.headers.get("location");
};

beforeEach(() => createServerClient.mockClear());

describe("a signed-out visitor", () => {
  // "/" has the landing page, and its own address leads there (tests/landing-proxy.test.ts).
  const landing = ["/", LANDING_PATH];
  it.each(all.filter((p) => !isDemo(p) && !isPublic(p) && !landing.includes(p)))("is sent from %s to /sign-in", async (path) => {
    expect(await visit(path)).toBe("http://localhost:3000/sign-in");
  });

  it.each(["/demo-x", "/demox/plan", "/x/demo"])("is sent from the look-alike %s to /sign-in", async (path) => {
    expect(await visit(path)).toBe("http://localhost:3000/sign-in");
  });

  it.each([
    "/demo",
    "/demo/plan",
    "/demo/coach",
    "/demo/sessions",
    "/demo/dashboard",
    "/demo/you",
    ...all.filter(isDemo),
  ])("may open %s, with no Supabase client at all", async (path) => {
    expect(await visit(path)).toBeNull();
    expect(createServerClient).not.toHaveBeenCalled();
  });
});
