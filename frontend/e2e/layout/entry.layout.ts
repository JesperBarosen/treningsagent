import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { cut, wide } from "./cut";
import { askForLink, authAnswers, ENTRY_STATES, hideBadge, tryPassword, WRONG } from "./entry-states";
import { sessionCookie } from "./mock-auth";

// Sign-in and closed beta: with the keyboard open on a small phone, with large
// text, and the ways on from each.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
});

const PHONE = { width: 320, height: 568 };
/** What is left of a small phone above its keyboard. */
const WITH_KEYBOARD = { width: 320, height: 300 };

const inView = (page: Page, name: string | RegExp, role: "button" | "link" = "button") => expect(page.getByRole(role, { name, exact: typeof name === "string" })).toBeInViewport({ ratio: 1 });

test("with the keyboard open at 320 px, the field you type in and the ways on can be reached", async ({ page }) => {
  await authAnswers(page, "token", 400, WRONG);
  await page.setViewportSize(PHONE);
  await page.goto("/sign-in");
  await hideBadge(page);
  await page.getByLabel("Email").tap();
  await page.setViewportSize(WITH_KEYBOARD);
  await page.getByLabel("Email").pressSequentially("me@example.test");
  await expect(page.getByLabel("Email")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password")).toBeFocused();
  await expect(page.getByLabel("Password")).toBeInViewport({ ratio: 1 });
  await page.keyboard.type("wrong");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Wrong email or password/)).toBeVisible();
  for (const [name, role] of [["Sign in", "button"], ["Forgot password", "button"], ["Try the demo", "link"]] as const) {
    await page.getByRole(role, { name, exact: true }).scrollIntoViewIfNeeded();
    await inView(page, name, role);
  }
  await page.getByRole("link", { name: "Try the demo" }).click();
  await expect(page).toHaveURL(/\/demo$/);
});

test("sign-in and closed beta fill the screen and don't scroll on a phone with room", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/sign-in");
  await hideBadge(page);
  const spare = () => page.evaluate(() => { const main = document.querySelector("main")!; return main.scrollHeight - main.clientHeight; });
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(await spare()).toBe(0);
  await inView(page, "Forgot password");
  await page.context().addCookies([{ ...sessionCookie(), url: baseURL }]);
  await mockApi(page);
  await page.goto("/closed-beta");
  await expect(page.getByRole("heading", { name: "By invitation for now" })).toBeVisible();
  expect(await spare()).toBe(0);
});

test("a wrong password empties the password only, and the message says what to do", async ({ page }) => {
  await authAnswers(page, "token", 400, WRONG);
  await page.goto("/sign-in");
  await hideBadge(page);
  await tryPassword(page);
  await expect(page.getByText("Wrong email or password. No password yet? Use an email link, then set one under Account.")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("me@example.test");
  await expect(page.getByLabel("Password")).toHaveValue("");
});

test("a forgotten password leads to the email, and back", async ({ page }) => {
  await authAnswers(page, "otp", 200);
  await page.goto("/sign-in");
  await hideBadge(page);
  await askForLink(page);
  await expect(page.getByRole("status")).toContainText("If me@example.test has access");
  await page.getByRole("button", { name: "Use another email" }).click();
  await page.getByRole("button", { name: "Use a password" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("me@example.test");
});

const pages: [string, string, (page: Page) => Promise<unknown>][] = [
  ["sign-in", "/sign-in", async () => {}],
  ["closed beta", "/closed-beta", async () => {}],
  ...ENTRY_STATES["/sign-in"].map((s): [string, string, (page: Page) => Promise<unknown>] => [`sign-in, ${s.name}`, "/sign-in", async (page) => { await s.reach(page); }]),
];
for (const [name, path, reach] of pages) {
  test(`${name}: nothing is cut or too wide with text at 200 %, or on a low screen`, async ({ page, baseURL }) => {
    if (path === "/closed-beta") {
      await page.context().addCookies([{ ...sessionCookie(), url: baseURL }]);
      await mockApi(page);
    }
    await ENTRY_STATES[path]?.find((s) => name.endsWith(s.name))?.before?.(page);
    await page.goto(path);
    await reach(page);
    for (const text of ["100%", "200%"]) {
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
      for (const [width, height] of [[320, 568], [375, 667], [844, 390], [1280, 800]]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(100);
        expect.soft([...(await wide(page)), ...(await cut(page))], `${name}, ${text} at ${width}x${height}`).toEqual([]);
      }
    }
  });
}
