import { expect, test } from "@playwright/test";

const OUT = "../docs/screenshots/readme";

test.beforeEach(async ({ page, baseURL }) => {
  // The same day in every picture, so a new run changes only what the design changed.
  await page.clock.setFixedTime(new Date("2027-01-13T09:00:00+01:00"));
  page.on("request", (r) => {
    if (!r.url().startsWith(baseURL!) && !/^(data|blob):/.test(r.url())) throw new Error(`the demo asked ${r.url()}`);
  });
});

test("today", async ({ page }) => {
  await page.goto("/demo");
  await expect(page.getByRole("button", { name: /Start session/ }).or(page.getByRole("link", { name: /Start session/ }))).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800); // the entry animation
  await page.screenshot({ path: `${OUT}/today.png` });
});

test("coach", async ({ page }) => {
  await page.goto("/demo/coach");
  await page.getByRole("button", { name: /taper/i }).first().click();
  const label = page.getByText(/Recorded answer/);
  await expect(label).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  await label.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/coach.png` });
});
