// lib/report.ts: what reaches Sentry when the app fails in the browser, and what never does. A false
// Sentry keeps the raw bytes, so a test looks at what left and not at what we meant to send.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ from: () => ({ upsert: async () => ({ error: { message: saveError } }) }) }),
  accessToken: async () => TOKEN,
  currentUserId: async () => "alice",
}));

const CHAT = "my left kneecap hurts since the divorce";
const INJURY = "stress fracture in the pelvis";
const EMAIL = "kari.nordmann@example.com";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.c2VjcmV0.c2lnbmF0dXJl";
const ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const PRIVATE = [CHAT, INJURY, EMAIL, TOKEN, ID, "kneecap", "pelvis", "nordmann", "c2VjcmV0", "secret"];
const TEXT = PRIVATE.join(" / ");
const APP = window.location.origin;
let saveError = "";

type Call = { url: string; headers: IncomingHttpHeaders; body: string };
let calls: Call[] = [];
let sentry: Server;
let silent: Server;
const at = (s: Server) => `http://key@127.0.0.1:${(s.address() as AddressInfo).port}/42`;

const { ApiError, createSession, getGoals, getGyms, getPlans, getProfile, getResearchClaim, sendChat } = await import("@/lib/api");
const { browserOf, forgetReports, framesOf, LOOK_AGAIN_MS, NO_ANSWER_MS, reportCrash, routeOf, watchForCrashes } = await import("@/lib/report");
const { saveWeekReview } = await import("@/lib/week-review");
const { ErrorPage } = await import("@/components/error-page");

/** An error as Safari and Chrome make it in our own code, with private text wherever text can be. */
function crash(name = "TypeError"): Error {
  const error = new Error(TEXT);
  error.name = name;
  error.stack = `${name}: ${TEXT}\n    at ${APP}/plans/${ID} (${TEXT})\n    at save (${APP}/_next/static/chunks/0a1b.js?dpl=x:12:345)\n    at https://evil.example/_next/static/chunks/x.js:1:2\n    at ${APP}/_next/static/chunks/main.js:3:4`;
  return Object.assign(error, { cause: TEXT, user: EMAIL });
}
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const events = () => calls.map((c) => JSON.parse(c.body.trim().split("\n").at(-1)!));

/** What the network does with a call to the API. Sentry's own address is real. */
let api: (url: string, init?: RequestInit) => Promise<Response>;
/** vitest.setup.ts takes the network away, so the bytes go to the false Sentry by hand. */
let options: RequestInit | undefined;
const post = (url: string, init: RequestInit = {}) => new Promise<Response>((resolve, reject) => {
  options = init;
  const req = request(url, { method: init.method, headers: init.headers as Record<string, string> }, (res) => { res.resume(); resolve(new Response("{}")); });
  req.on("error", reject);
  req.end(init.body);
});

beforeAll(async () => {
  sentry = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      calls.push({ url: req.url!, headers: req.headers, body });
      res.setHeader("access-control-allow-origin", "*");
      res.end("{}");
    });
  });
  silent = createServer(() => {}); // it takes the call and says nothing
  await Promise.all([sentry, silent].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r))));
});
afterAll(() => [sentry, silent].forEach((s) => { s.closeAllConnections(); s.close(); }));
beforeEach(() => {
  calls = [];
  forgetReports();
  window.history.replaceState(null, "", `/plan/proposal?note=secret`);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", at(sentry));
  vi.stubEnv("NEXT_PUBLIC_RELEASE", "a1b2c3");
  document.cookie = `mail=${EMAIL}`;
  api = async () => new Response("[]");
  const later = globalThis.setTimeout; // the wait before the second look is short here
  vi.stubGlobal("setTimeout", (run: () => void, ms?: number) => later(run, ms === LOOK_AGAIN_MS ? 0 : ms));
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => (String(url).startsWith("http://127.0.0.1") ? post(url, init) : api(String(url), init)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const offline = async () => { throw new TypeError("Failed to fetch"); };

describe("E1: a crash", () => {
  it("sends the type, the place in our files, the page, the release and the browser, and nothing private", async () => {
    reportCrash(crash());
    await settle();
    expect(calls).toHaveLength(1);
    const [event] = events();
    expect(event).toEqual({
      event_id: expect.stringMatching(/^[0-9a-f]{32}$/), timestamp: expect.any(Number), platform: "javascript", level: "error",
      transaction: "/plan/proposal", release: "a1b2c3", tags: { browser: expect.any(String) },
      exception: { values: [{ type: "TypeError", stacktrace: { frames: [
        { filename: `${APP}/_next/static/chunks/main.js`, lineno: 3, colno: 4, in_app: true },
        { filename: `${APP}/_next/static/chunks/0a1b.js`, lineno: 12, colno: 345, in_app: true },
      ] } }] },
      sdk: { name: "treningsagent.frontend", version: "1", settings: { infer_ip: "never" } },
    });
    const all = JSON.stringify(calls);
    for (const text of PRIVATE) expect(all).not.toContain(text);
    // What the browser itself would add: no cookies, and no address of the page.
    expect(options).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", keepalive: true });
    // As Sentry's own library sends it (11.29.0).
    expect(calls[0].url).toBe("/api/42/envelope/?sentry_version=7&sentry_client=treningsagent%2F1&sentry_key=key");
    expect(calls[0].headers["content-type"]).toBe("text/plain;charset=UTF-8");
    expect(calls[0].body.split("\n")[1]).toBe('{"type":"event"}');
  });

  it("does not trust the name of an error", async () => {
    reportCrash(crash(EMAIL));
    reportCrash(crash("Kneecap"));
    await settle();
    expect(events().map((e) => e.exception.values[0].type)).toEqual(["Error"]);
  });

  it("reads the stack of Safari and of Firefox too", () => {
    expect(framesOf(`save@${APP}/_next/static/chunks/a.js:1:2\n@${APP}/_next/static/chunks/b.js:3:4`, APP)).toEqual([
      { filename: `${APP}/_next/static/chunks/b.js`, lineno: 3, colno: 4, in_app: true }, { filename: `${APP}/_next/static/chunks/a.js`, lineno: 1, colno: 2, in_app: true }]);
    expect(framesOf(`Error: ${"a/".repeat(50_000)}`, APP)).toEqual([]);
    expect(framesOf(undefined, APP)).toEqual([]);
  });

  it("knows every page of the app by its words, and calls the rest an id", () => {
    const words = (readdirSync(join(__dirname, "../app"), { recursive: true }) as string[])
      .map((f) => f.replaceAll("\\", "/")).filter((f) => /(?:^|\/)(?:page|route)\.tsx?$/.test(f))
      .flatMap((f) => f.split("/").slice(0, -1)).filter((p) => !/^[[(]/.test(p));
    expect(words.length).toBeGreaterThan(15);
    const calls = [...readFileSync(join(__dirname, "../lib/api.ts"), "utf8").matchAll(/request(?:<[^(]*>)?\(\s*["`](\/[^"`?]*)/g)].flatMap((m) => m[1].replaceAll(/\$\{[^}]*\}/g, "").split("/")).filter(Boolean);
    expect(calls.length).toBeGreaterThan(30);
    for (const w of [...words, ...calls]) expect(routeOf(`/${w}`), w).toBe(`/${w}`);
    expect(routeOf(`/plans/12/changes?x=${EMAIL}`)).toBe("/plans/[id]/changes");
    expect(routeOf(`/research/claims/bosquet`)).toBe("/research/claims/[id]");
    expect(routeOf("/my knee hurts")).toBe("/[id]");
    expect(routeOf("/")).toBe("/");
  });

  it("names the browser only", () => {
    expect(browserOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1")).toBe("Safari");
    expect(browserOf("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/150.0")).toBe("Edge");
    expect(browserOf("x")).toBe("Other");
  });
});

describe("E2: one fault is one event", () => {
  it("when the window hears it and the error page shows it, and when the page fails again", async () => {
    watchForCrashes();
    const error = crash();
    window.dispatchEvent(new ErrorEvent("error", { error }));
    render(<ErrorPage error={error} retry={() => {}} />);
    reportCrash(crash()); // a new error at the same place
    await settle();
    expect(calls).toHaveLength(1);
  });

  it("when the backend answered: that side has told of it", async () => {
    for (const status of [500, 502, 503]) {
      api = async () => new Response(JSON.stringify({ detail: "No" }), { status });
      await createSession({} as never).catch((e) => reportCrash(e, true));
    }
    await settle();
    expect(calls).toEqual([]);
  });

  it("and a page that fails in many places sends a few", async () => {
    for (let i = 0; i < 20; i++) reportCrash(Object.assign(new Error("x"), { stack: `Error\n at ${APP}/_next/static/chunks/a.js:${i + 1}:1` }));
    await settle();
    expect(calls).toHaveLength(5);
  });
});

describe("E3: an API that gives no answer", () => {
  const down = (health: () => Promise<Response>) => async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/health")) return offline();
    return init?.mode === "no-cors" ? new Response(null) : health();
  };

  it("is told once when its address answers and the API does not, also when a page asks for four things at once, again and again", async () => {
    const looks = vi.fn();
    api = (url, init) => { if (url.endsWith("/health")) looks(); return down(offline)(url, init); }; // Vercel's own error page: the browser may not read it
    for (let i = 0; i < 3; i++) {
      await Promise.all([getGoals(), getPlans(), getGyms(), getProfile()].map((p) => p.catch(() => {})));
      await settle();
    }
    expect(events().map((e) => [e.exception.values[0].type, e.transaction])).toEqual([["The API is down", "/health"]]);
    expect(looks).toHaveBeenCalledTimes(6); // two looks of three calls, and none after that
  });

  it("is not told when /health was lost once on a weak network", async () => {
    let asked = 0;
    api = down(async () => (++asked === 1 ? offline() : new Response("{}")));
    await getGoals().catch(() => {});
    await settle();
    expect(asked).toBe(2);
    expect(calls).toEqual([]);
  });

  it("is not told when the network went away while we looked", async () => {
    let asked = 0;
    api = async (url, init) => (init?.mode === "no-cors" && ++asked === 1 ? new Response(null) : offline());
    await getGoals().catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });

  it("is not told after 70 seconds in a tunnel", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    api = async (url, init) => {
      if (url.endsWith("/health")) return down(async () => new Response("{}"))(url, init);
      vi.setSystemTime(Date.now() + 70_000);
      return offline();
    };
    await getGoals().catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });

  it("is told when a message waited for minutes with the app in front", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const answers = async () => new Response("{}");
    api = async (url, init) => {
      if (url.endsWith("/health")) return down(answers)(url, init);
      vi.setSystemTime(Date.now() + NO_ANSWER_MS);
      return offline();
    };
    await sendChat(CHAT, [], null).catch(() => {});
    await getGoals().catch(() => {}); // the same fault on another route
    await settle();
    expect(events().map((e) => [e.exception.values[0].type, e.transaction])).toEqual([["The API gave no answer", "POST /chat"]]);
    expect(JSON.stringify(calls)).not.toContain("kneecap");
  });

  it("is not told when the phone was locked meanwhile", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    watchForCrashes();
    api = async (url, init) => {
      if (url.endsWith("/health")) return down(async () => new Response("{}"))(url, init);
      vi.setSystemTime(Date.now() + NO_ANSWER_MS);
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      return offline();
    };
    await getGoals().catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });

  it.each([
    ["no network", offline],
    ["a short break in the network", down(async () => new Response("{}"))],
  ])("%s sends nothing", async (_, network) => {
    api = network;
    await getGoals().catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });

  it("a request that the page stopped sends nothing", async () => {
    const stop = new AbortController();
    api = async (url, init) => { stop.abort(); return down(offline)(url, init); };
    await getResearchClaim("x", stop.signal).catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });
});

describe("E3: what is told, and what is no fault", () => {
  it("a week review that the database refused", async () => {
    saveError = TEXT;
    await saveWeekReview("2026-12-21", { status: "done", note: CHAT }).catch(() => {});
    await settle();
    expect(events().map((e) => e.exception.values[0].type)).toEqual(["Not saved: week review"]);
    for (const text of PRIVATE) expect(JSON.stringify(calls)).not.toContain(text);
  });

  it("but not without a network", async () => {
    saveError = "TypeError: Failed to fetch";
    await saveWeekReview("2026-12-21", { status: "done", note: CHAT }).catch(() => {});
    await settle();
    expect(calls).toEqual([]);
  });

  it.each([
    ["an answer from the API", new ApiError("Wrong", 422)],
    ["a lost connection", new TypeError("Load failed")],
    ["a request that was stopped", new DOMException("Aborted", "AbortError")],
    ["a file that did not load", Object.assign(new Error("Failed to load chunk /_next/static/chunks/a.js"), { name: "ChunkLoadError" })],
    ["no error at all", undefined],
    ["a text", CHAT],
  ])("%s sends nothing", async (_, error) => {
    reportCrash(error, true);
    await settle();
    expect(calls).toEqual([]);
  });

  it("the script of an extension sends nothing", async () => {
    watchForCrashes();
    window.dispatchEvent(new ErrorEvent("error", { error: Object.assign(new Error("x"), { stack: "Error\n at chrome-extension://abc/x.js:1:1" }) }));
    await settle();
    expect(calls).toEqual([]);
  });

  it("the demo sends nothing", async () => {
    window.history.replaceState(null, "", "/demo/plan");
    reportCrash(crash(), true);
    await settle();
    expect(calls).toEqual([]);
  });
});

describe("E4 and E5", () => {
  it("a Sentry that never answers holds nothing back", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", at(silent));
    const start = performance.now();
    reportCrash(crash());
    expect(performance.now() - start).toBeLessThan(50);
  });

  it.each(["", "not an address", "https://o1.ingest.de.sentry.io/42"])("without a good key (%j) nothing is sent or asked", async (dsn) => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", dsn);
    const asked = vi.fn();
    vi.stubGlobal("fetch", asked);
    reportCrash(crash(), true);
    if (!dsn) {
      const listens = vi.spyOn(window, "addEventListener");
      watchForCrashes();
      expect(listens).not.toHaveBeenCalled();
    }
    await settle();
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("the error page", () => {
  it("says the connection when a file of the app did not load", () => {
    render(<ErrorPage error={Object.assign(new Error("x"), { name: "ChunkLoadError" })} retry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This page did not load");
    expect(screen.getByRole("alert")).toHaveTextContent("Check your connection");
    expect(screen.getByRole("alert")).not.toHaveTextContent("fault in the app");
  });

  it("is calm, has a way on, and shows no error text", async () => {
    const retry = vi.fn();
    render(<ErrorPage error={crash()} retry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("This page stopped working");
    expect(screen.getByRole("alert").textContent).not.toContain("kneecap");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Go to Today" })).toHaveAttribute("href", "/");
  });
});
