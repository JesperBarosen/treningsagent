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
  const line = page.getByRole("note").filter({ hasText: "113 if now" });
  await expect(line).toBeVisible();
  for (const [width, height] of [[375, 667], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.waitForTimeout(200);
    const menu = (await page.locator("[data-tab-bar]").boundingBox())!.y;
    const field = (await page.getByLabel("Message").boundingBox())!;
    expect.soft(field.y + field.height, `${width}`).toBeLessThanOrEqual(menu + 0.5);
    if (width === 375) expect.soft(await line.evaluate((e) => e.scrollHeight - e.clientHeight), `${width}: cut`).toBeLessThanOrEqual(1);
  }
});

for (const path of ["/coach", "/", "/plan"]) {
  test(`${path}: the line about pain is there without a scroll, on two lines at 375 px`, async ({ page }) => {
    await page.goto(path);
    const line = page.getByRole("note").filter({ hasText: "113 if now" });
    await expect(line).toBeInViewport({ ratio: 1 });
    expect((await line.boundingBox())!.height).toBeLessThanOrEqual(41);
    await page.screenshot({ path: `test-results/pain-line${path === "/" ? "/today" : path}.png` });
  });
}
