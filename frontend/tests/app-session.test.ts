import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The iPhone app's sign-in with a made-up Keychain: it lasts, it ends, and a new install has none.
// e2e/app opens the built pages, and ios/App/AppUITests uses a real Keychain.

vi.stubEnv("NEXT_PUBLIC_APP", "ios");
const auth = { signOut: vi.fn(async () => ({ error: null })) };
vi.mock("@/lib/supabase/client", () => ({ supabaseBrowser: () => ({ auth }) }));

const NAME = "sb-localhost-auth-token";
const session = (id: string) => `base64-${btoa(JSON.stringify({ access_token: "a", user: { id } }))}`;

/** What iOS keeps, also when the app is deleted. */
let keychain: string | null;
let locked: boolean;
const store = {
  get: vi.fn(async () => (locked ? Promise.reject(new Error("locked")) : keychain)),
  set: vi.fn(async (value: string) => (locked ? Promise.reject(new Error("locked")) : void (keychain = value))),
  remove: vi.fn(async () => (locked ? Promise.reject(new Error("locked")) : void (keychain = null))),
};

/** A start of the app: all that was in memory is gone. */
async function start() {
  vi.resetModules();
  const app = await import("@/lib/app-session");
  await app.startAppSession(store);
  return { ...app, ...(await import("@/lib/supabase/cookie-jar")), ...(await import("@/lib/supabase/session-cookie")), ...(await import("@/lib/end-session")) };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  keychain = null;
  locked = false;
});
afterEach(() => expect(document.cookie).toBe(""));

describe("the sign-in of the iPhone app", () => {
  it("survives a restart, in one piece or in more", async () => {
    let app = await start();
    expect(app.hasSession()).toBe(false);
    app.appCookies.setAll([{ name: NAME, value: session("alice"), options: { maxAge: 1000 } }]);
    expect(await app.sessionKept()).toBe(true);
    app = await start();
    expect(app.sessionUserId()).toBe("alice");

    const [a, b] = [session("bob").slice(0, 30), session("bob").slice(30)];
    app.appCookies.setAll([{ name: NAME, value: "", options: { maxAge: 0 } }, { name: `${NAME}.0`, value: a }, { name: `${NAME}.1`, value: b }]);
    await app.sessionKept();
    app = await start();
    expect(app.sessionUserId()).toBe("bob");
    expect(app.appCookies.getAll()).toHaveLength(2);
  });

  it("is out of the Keychain when a sign-out is done", async () => {
    let app = await start();
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    await app.sessionKept();
    await app.endSession("global");
    expect(keychain).toBeNull();
    app = await start();
    expect(app.hasSession()).toBe(false);
  });

  it("is out of the Keychain after a sign-out on a page that could not read it, and stays after a 401 there", async () => {
    let app = await start();
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    await app.sessionKept();
    locked = true;
    app = await start();
    locked = false;
    await app.endSession("local");
    expect(keychain).not.toBeNull();
    await app.endSession("global");
    expect(keychain).toBeNull();
    app = await start();
    expect(app.hasSession()).toBe(false);
  });

  it("starts signed out after a new install, though iOS kept the Keychain", async () => {
    let app = await start();
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    await app.sessionKept();
    localStorage.clear(); // goes with the app
    expect(keychain).not.toBeNull();
    app = await start();
    expect(app.hasSession()).toBe(false);
    expect(keychain).toBeNull();
  });

  it("says when the Keychain did not take it, and never loses one that can't be read now", async () => {
    let app = await start();
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    await app.sessionKept();
    locked = true;
    app = await start();
    expect(app.hasSession()).toBe(false);
    app.appCookies.setAll([{ name: NAME, value: session("bob") }]);
    expect(await app.sessionKept()).toBe(false);
    locked = false;
    app = await start();
    expect(app.sessionUserId()).toBe("alice");
  });

  it("goes on when the Keychain does not answer", async () => {
    vi.useFakeTimers();
    try {
      store.remove.mockReturnValueOnce(new Promise(() => {}));
      const started = start();
      await vi.advanceTimersByTimeAsync(5000);
      const app = await started;
      expect(app.hasSession()).toBe(false);
      store.set.mockReturnValueOnce(new Promise(() => {}));
      app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await app.sessionKept()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes again when the app is back on the screen, after the phone was locked", async () => {
    const app = await start();
    locked = true;
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    expect(await app.sessionKept()).toBe(false);
    locked = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(keychain).toContain(NAME));
    expect(await app.sessionKept()).toBe(true);
  });

  it("starts signed out when what was kept is broken", async () => {
    localStorage.setItem((await start()).MARK, "1");
    for (const broken of ["{", "[1]", '{"a":1}', "null"]) {
      keychain = broken;
      expect((await start()).hasSession(), broken).toBe(false);
    }
  });

  it("sends each start where it belongs", async () => {
    const app = await start();
    expect(app.wayFrom("/coach", false, false)).toBe("/sign-in");
    expect(app.wayFrom("/", false, false)).toBe("/sign-in");
    expect(app.wayFrom("/sign-in", true, false)).toBeNull();
    expect(app.wayFrom("/demo/plan", false, true)).toBeNull();
    app.appCookies.setAll([{ name: NAME, value: session("alice") }]);
    expect(app.wayFrom("/", false, false)).toBeNull();
    expect(app.wayFrom("/coach", false, false)).toBeNull();
    expect(app.wayFrom("/sign-in", true, false)).toBe("/");
    expect(app.wayFrom("/welcome", false, false)).toBe("/");
  });
});
