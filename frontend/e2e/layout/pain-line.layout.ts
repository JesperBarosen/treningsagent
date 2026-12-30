import { expect, test } from "@playwright/test";
import { mockApi } from "../mock-api";
import { onPlanDay } from "./every-day-states";
import { sessionCookie } from "./mock-auth";

// The fixed line about pain (components/pain-line.tsx), in a real browser at 375 px.

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own sizes");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
  await onPlanDay(page);
});

test("a new chat with very large text: the field stays above the menu, and all of the line can be read", async ({ page }) => {
  await page.goto("/coach");
  const line = page.getByRole("note").filter({ hasText: "call 113" });
  await expect(line).toBeVisible();
  for (const [width, height] of [[375, 667], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(200);
    const menu = (await page.locator("[data-tab-bar]").boundingBox())!.y;
    const field = (await page.getByLabel("Message").boundingBox())!;
    expect.soft(field.y + field.height, `${width}`).toBeLessThanOrEqual(menu + 0.5);
    expect.soft(await line.evaluate((e) => e.scrollHeight - e.clientHeight), `${width}: cut`).toBeLessThanOrEqual(1);
  }
});

for (const [width, height, text] of [[375, 667, "200%"], [844, 390, "100%"], [667, 375, "100%"]] as const) {
  test(`the demo's questions can be tapped and the field is on the screen, at ${width} x ${height} with text at ${text}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/demo/coach");
    const replies = page.getByRole("group", { name: "Quick replies" }).getByRole("button");
    await expect(replies).toHaveCount(4);
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
    await page.waitForTimeout(200);
    await expect(page.getByLabel("Message")).toBeInViewport({ ratio: 1 });
    await replies.last().click();
    await expect(page.getByTestId("messages").getByRole("listitem").first()).toBeVisible();
  });
}

test("a new chat with the phone's keyboard open: the field stays above it, also with very large text", async ({ page }) => {
  await page.goto("/coach");
  await expect(page.getByRole("note").filter({ hasText: "call 113" })).toBeVisible();
  // A phone's keyboard makes the visible part of the window smaller, not the window.
  await page.evaluate(() => Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => window.innerHeight - 260 }));
  for (const [width, height, text] of [[375, 667, "100%"], [375, 667, "200%"], [320, 568, "200%"]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
    await page.getByLabel("Message").focus();
    await page.evaluate(() => window.visualViewport!.dispatchEvent(new Event("resize")));
    await page.waitForTimeout(200);
    const field = (await page.getByLabel("Message").boundingBox())!;
    expect.soft(field.y, `${width}, ${text}`).toBeGreaterThanOrEqual(0);
    expect.soft(field.y + field.height, `${width}, ${text}`).toBeLessThanOrEqual(height - 260 + 0.5);
  }
});

test("on a phone held sideways, a new chat keeps its two quick replies", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto("/coach");
  await expect(page.getByRole("button", { name: /Am I improving/ })).toBeVisible();
  await expect(page.getByLabel("Message")).toBeInViewport({ ratio: 1 });
});

for (const path of ["/coach", "/", "/plan"]) {
  test(`${path}: the line about pain is there without a scroll, on two lines at 375 px`, async ({ page }) => {
    await page.goto(path);
    const line = page.getByRole("note").filter({ hasText: "call 113" });
    await expect(line).toBeInViewport({ ratio: 1 });
    expect((await line.boundingBox())!.height).toBeLessThanOrEqual(41);
    await page.screenshot({ path: `test-results/pain-line${path === "/" ? "/today" : path}.png` });
  });
}
