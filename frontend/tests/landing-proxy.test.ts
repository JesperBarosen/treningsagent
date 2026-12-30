// @vitest-environment node
// L1: who gets what at "/", and that a refreshed session is kept whatever the answer is.
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Claims = { data: { claims: { sub: string } } | null; error?: { status?: number } | null };
type SetAll = (cookies: { name: string; value: string; options: object }[], headers: Record<string, string>) => void;

const supabase: { claims: () => Promise<Claims>; refreshes: boolean } = { claims: async () => ({ data: null }), refreshes: false };
const createServerClient = vi.fn((_url: string, _key: string, { cookies }: { cookies: { setAll: SetAll } }) => ({
  auth: {
    getClaims: async () => {
      if (supabase.refreshes) cookies.setAll([{ name: "sb-x-auth-token", value: "new", options: { path: "/" } }], { "x-refreshed": "yes" });
      return supabase.claims();
    },
  },
}));
vi.mock("@supabase/ssr", () => ({ createServerClient }));
const { proxy } = await import("@/proxy");

const SIGNED_IN = async (): Promise<Claims> => ({ data: { claims: { sub: "user-1" } } });
const SIGNED_OUT = async (): Promise<Claims> => ({ data: null, error: null });
const visit = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { cookie: "sb-x-auth-token=old" } }));
/** What the visitor gets: a page at another address, a page shown under this one, or this page itself. */
const answer = (res: NextResponse) => {
  const at = (header: string) => { const url = res.headers.get(header); return url && new URL(url).pathname; };
  return { redirect: at("location"), shows: at("x-middleware-rewrite") };
};

beforeEach(() => {
  supabase.claims = SIGNED_OUT;
  supabase.refreshes = false;
  createServerClient.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("signed out", () => {
  it("on / gives the landing page, and the address stays", async () => {
    const res = await visit("/");
    expect(answer(res)).toEqual({ redirect: null, shows: "/welcome" });
    expect(res.status).toBe(200);
  });

  it("on / with a query gives the landing page too", async () => {
    expect(answer(await visit("/?utm_source=cv"))).toEqual({ redirect: null, shows: "/welcome" });
  });

  it.each(["/plan", "/coach", "/log", "/you", "/you/notes", "/sessions", "/account"])("on %s goes to /sign-in", async (path) => {
    expect(answer(await visit(path))).toEqual({ redirect: "/sign-in", shows: null });
  });

  it("opens /sign-in", async () => {
    expect(answer(await visit("/sign-in"))).toEqual({ redirect: null, shows: null });
  });
});

describe("signed in", () => {
  beforeEach(() => { supabase.claims = SIGNED_IN; });

  it("on / gives Today", async () => {
    expect(answer(await visit("/"))).toEqual({ redirect: null, shows: null });
  });

  it("on /sign-in goes to /", async () => {
    expect(answer(await visit("/sign-in"))).toEqual({ redirect: "/", shows: null });
  });
});

describe("the landing page's own address", () => {
  it.each([["signed in", SIGNED_IN], ["signed out", SIGNED_OUT]])("goes to / %s, with no Supabase work", async (_who, claims) => {
    supabase.claims = claims;
    expect(answer(await visit("/welcome"))).toEqual({ redirect: "/", shows: null });
    expect(createServerClient).not.toHaveBeenCalled();
  });
});

describe("a refreshed session", () => {
  beforeEach(() => { supabase.refreshes = true; });

  it.each([
    ["the landing page", "/", SIGNED_OUT],
    ["Today", "/", SIGNED_IN],
    ["a page", "/plan", SIGNED_IN],
    ["the way to sign in", "/plan", SIGNED_OUT],
    ["the way to Today", "/sign-in", SIGNED_IN],
  ])("is kept with %s", async (_what, path, claims) => {
    supabase.claims = claims;
    const res = await visit(path);
    expect(res.cookies.get("sb-x-auth-token")?.value).toBe("new");
    expect(res.headers.get("x-refreshed")).toBe("yes");
  });

  it("reaches the page that is rendered, too", async () => {
    supabase.claims = SIGNED_IN;
    expect((await visit("/")).headers.get("x-middleware-request-cookie")).toContain("sb-x-auth-token=new");
  });
});

// Today is an empty shell until the API has answered, and the API checks the session itself.
describe("a check that gives no answer", () => {
  it.each([
    ["the network is down", async () => ({ data: null, error: { status: 0 } })],
    ["Supabase is down", async () => ({ data: null, error: { status: 503 } })],
    ["there were too many", async () => ({ data: null, error: { status: 429 } })],
    ["it throws", async () => { throw new Error("boom"); }],
  ])("opens Today at / and no other page: %s", async (_why, claims) => {
    supabase.claims = claims as () => Promise<Claims>;
    expect(answer(await visit("/"))).toEqual({ redirect: null, shows: null });
    expect(answer(await visit("/plan"))).toEqual({ redirect: "/sign-in", shows: null });
  });

  it("that is a no, gives the landing page", async () => {
    supabase.claims = async () => ({ data: null, error: { status: 400 } });
    expect(answer(await visit("/")).shows).toBe("/welcome");
  });

  it("is given up at / after three seconds", async () => {
    vi.useFakeTimers();
    supabase.claims = () => new Promise(() => {});
    const res = visit("/");
    await vi.advanceTimersByTimeAsync(3000);
    expect(answer(await res)).toEqual({ redirect: null, shows: null });
  });
});

it("never lets a browser keep /, which is two pages at one address", async () => {
  for (const claims of [SIGNED_IN, SIGNED_OUT]) {
    supabase.claims = claims;
    expect((await visit("/")).headers.get("cache-control")).toMatch(/no-store/);
  }
});

// F8: the page about data is open to everyone (Apple asks for its address).
describe("/privacy", () => {
  it.each(["signed out", "signed in"])("is its own page when %s", async (who) => {
    supabase.claims = who === "signed out" ? SIGNED_OUT : SIGNED_IN;
    const res = await visit("/privacy");
    expect(answer(res)).toEqual({ redirect: null, shows: null });
    expect(res.status).toBe(200);
  });
});
