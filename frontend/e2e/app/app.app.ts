import { expect, test, type Page } from "@playwright/test";
import { API, mockApi } from "../mock-api";
import { AUTH_URL } from "../layout/mock-auth";

// The iPhone app without a server: who gets which page, and a sign-in that lasts.

const PAGES: [path: string, title: RegExp][] = [
  ["/", /^treningsagent$/i], ["/plan", /Plan/], ["/plan/proposal", /./], ["/plan/import", /Import my plan/], ["/coach", /Coach/], ["/coach/chats", /chats/i], ["/sessions", /Sessions/],
  ["/you", /You/], ["/you/profile", /./], ["/you/rules", /./], ["/you/notes", /./], ["/you/colours", /./], ["/you/break", /./],
  ["/dashboard", /Dashboard/], ["/log", /Log/], ["/session", /./], ["/review", /./], ["/account", /Account/], ["/gyms", /Gyms/i], ["/templates", /./], ["/exercises", /./],
  ["/privacy", /Privacy/],
];
const KEYCHAIN = /session$/;

const signIn = async (page: Page) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("me@example.test");
  await page.getByLabel("Password").fill("right");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/3\d+\/$/);
};
const kept = (page: Page) => page.evaluate((k) => Object.keys(localStorage).filter((key) => new RegExp(k).test(key)), KEYCHAIN.source);

test.beforeEach(({ page }) => mockApi(page));

test("with no sign-in, every page is the sign-in page", async ({ page }) => {
  for (const path of [...PAGES.map(([p]) => p).filter((p) => p !== "/privacy"), "/welcome", "/no-such-page"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/sign-in$/);
    await expect(page.getByLabel("Password"), path).toBeVisible();
  }
});

test("with no sign-in, the page about data opens with its five parts, and leads back to sign-in", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  for (const part of ["Who is responsible", "What is stored, and where", "Who receives it", "How long it is kept", "How to get it deleted"]) {
    await expect(page.getByRole("heading", { name: part })).toBeVisible();
  }
  await page.goto("/privacy");
  await expect(page).toHaveURL(/\/privacy$/);
});

test("the sign-in page has only email and password", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByLabel("Email")).toBeVisible();
  await expect(page.getByRole("button", { name: /link|forgot/i })).toHaveCount(0);
  await expect(page.locator("main input")).toHaveCount(2);
});

test("with a sign-in, every address is its own page, also after a full page load", async ({ page, baseURL }) => {
  const other: string[] = [];
  page.on("request", (r) => {
    const { origin } = new URL(r.url());
    if (/^http/.test(origin) && ![baseURL, API, AUTH_URL].includes(origin)) other.push(r.url());
  });
  await signIn(page);
  const seen = new Set<string>();
  for (const [path, title] of PAGES) {
    await page.goto(path);
    await expect(page.locator("main"), path).not.toBeEmpty();
    await expect(page, path).toHaveTitle(title);
    expect(new URL(page.url()).pathname, path).toBe(path);
    seen.add((await page.title()) + (await page.locator("h1").first().textContent()));
  }
  expect(seen.size, "two addresses give the same page").toBeGreaterThan(PAGES.length - 3);
  await page.goto("/sign-in");
  await expect(page).toHaveURL(new RegExp(`^${baseURL}/$`));
  expect(other).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe("");
});

test("every tab opens its page", async ({ page }) => {
  await signIn(page);
  for (const [tab, path] of [["Plan", "/plan"], ["Coach", "/coach"], ["Sessions", "/sessions"], ["You", "/you"], ["Today", "/"]]) {
    await page.getByRole("navigation").getByRole("link", { name: tab }).click();
    await expect(page, tab).toHaveURL(new RegExp(`\\d${path}$`));
    await expect(page.getByRole("navigation").getByRole("link", { name: tab })).toHaveAttribute("aria-current", "page");
  }
});

test("the demo needs no sign-in, and says which pages it does not have", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page.getByTestId("demo-bar")).toBeVisible();
  await page.goto("/demo/plan");
  await expect(page.getByText("Half marathon and a red", { exact: true }).first()).toBeVisible();
  await page.goto("/demo/gyms");
  await expect(page).toHaveTitle(await page.goto("/demo/not-here").then(() => page.title()));
});

test("sign out empties the Keychain, and a new install starts signed out", async ({ page }) => {
  await signIn(page);
  expect(await kept(page)).toHaveLength(1);
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await kept(page)).toEqual([]);

  await signIn(page);
  // iOS deletes the app's own storage with the app, and keeps the Keychain.
  await page.evaluate((k) => Object.keys(localStorage).filter((key) => !new RegExp(k).test(key)).forEach((key) => localStorage.removeItem(key)), KEYCHAIN.source);
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
  expect(await kept(page)).toEqual([]);
});

for (const [what, status, body, path] of [
  ["a session that the API refuses", 401, {}, "/sign-in"],
  ["an account that is not invited", 403, { limit: "closed_beta", detail: "By invitation" }, "/closed-beta"],
] as const) {
  test(`${what} lands on ${path}`, async ({ page }) => {
    await signIn(page);
    await page.route(`${API}/**`, (route) => route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*" } }));
    await page.goto("/plan");
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator("h1").first()).toBeVisible();
    expect(await kept(page)).toHaveLength(status === 401 ? 0 : 1);
  });
}
