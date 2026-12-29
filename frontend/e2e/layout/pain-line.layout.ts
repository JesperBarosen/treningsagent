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

for (const path of ["/coach", "/", "/plan"]) {
  test(`${path}: the line about pain is there without a scroll, on two lines at 375 px`, async ({ page }) => {
    await page.goto(path);
    const line = page.getByRole("note").filter({ hasText: "113 if now" });
    await expect(line).toBeInViewport({ ratio: 1 });
    expect((await line.boundingBox())!.height).toBeLessThanOrEqual(41);
    await page.screenshot({ path: `test-results/pain-line${path === "/" ? "/today" : path}.png` });
  });
}
