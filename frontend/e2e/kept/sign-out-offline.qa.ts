import { chromium, expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { AUTH_URL, sessionCookie } from "../layout/mock-auth";

// Sign out must work on a phone with no network: after it nobody who picks up the phone
// opens a private page (lib/end-session.ts). It runs beside kept-page.qa.ts, in the full Chromium:
//   QA_DIR=e2e/kept npx playwright test -c playwright.qa.config.ts

async function signedIn(baseURL: string, viewport: { width: number; height: number } | null, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
  try {
    const page = await (await browser.newContext({ baseURL, viewport })).newPage();
    await mockApi(page);
    await page.context().addCookies([{ ...sessionCookie(), url: baseURL }]);
    await page.goto("/sessions");
    await expect(page.getByRole("heading", { name: "Sessions", level: 1 })).toBeVisible();
    await page.goto("/account");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await run(page);
  } finally {
    await browser.close();
  }
}

const cookies = async (page: Page) => (await page.context().cookies()).filter((c) => c.name.startsWith("sb-"));
const back = (page: Page) => page.evaluate(() => { setTimeout(() => history.back()); }).catch(() => page.goBack().catch(() => null));

/** Nothing of the person who signed out: not their sessions, and not the Account page. */
async function nothingPrivate(page: Page) {
  await page.waitForTimeout(1500);
  await expect(page.getByRole("heading", { name: "Sessions", level: 1 })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
}

test("sign out with no network leaves nothing to open on the device", async ({ baseURL, viewport }) => {
  test.setTimeout(90_000);
  await signedIn(baseURL!, viewport, async (page) => {
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => cookies(page), { timeout: 15_000 }).toEqual([]);
    await nothingPrivate(page);
    await back(page);
    await nothingPrivate(page);
    await page.reload().catch(() => null);
    await nothingPrivate(page);
    await page.goto("/sessions").catch(() => null);
    await nothingPrivate(page);

    await page.context().setOffline(false);
    for (const path of ["/sessions", "/account", "/coach"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/sign-in$/);
    }
    expect(await cookies(page)).toEqual([]);
  });
});

test("another open tab goes away too", async ({ baseURL, viewport }) => {
  await signedIn(baseURL!, viewport, async (page) => {
    const other = await page.context().newPage();
    await mockApi(other);
    await other.goto("/sessions");
    await expect(other.getByRole("heading", { name: "Sessions", level: 1 })).toBeVisible();
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => cookies(page), { timeout: 15_000 }).toEqual([]);
    await nothingPrivate(other);
  });
});

test("sign out with network ends the session on the server, on every device", async ({ baseURL, viewport }) => {
  await signedIn(baseURL!, viewport, async (page) => {
    const asked = page.waitForRequest((r) => r.method() === "POST" && r.url().startsWith(`${AUTH_URL}/auth/v1/logout`));
    await page.getByRole("button", { name: "Sign out" }).click();
    expect(new URL((await asked).url()).searchParams.get("scope")).toBe("global");
    await expect(page).toHaveURL(/\/sign-in$/);
    expect(await cookies(page)).toEqual([]);
  });
});
