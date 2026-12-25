import { readFileSync } from "node:fs";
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

// The picture in a link preview of the landing page (app/welcome): its first step, without what can be tapped.
test("link preview, the landing page", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: "dark", isMobile: false, reducedMotion: "no-preference" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.addStyleTag({ content: "[data-marks], [data-cta], [data-stage] > header a { visibility: hidden; }" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  await page.screenshot({ path: "app/welcome/opengraph-image.png" });
  await page.close();
});

// The picture in a link preview of the demo (app/demo/layout.tsx): the two pictures above, on the app's own colours and font.
test("link preview", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1, colorScheme: "dark", isMobile: false });
  await page.goto("/demo/coach");
  await page.evaluate(() => document.fonts.ready);
  const [today, coach] = ["today", "coach"].map((n) => `data:image/png;base64,${readFileSync(`${OUT}/${n}.png`, "base64")}`);
  await page.evaluate(
    async ([a, b]) => {
      const phone = (src: string, top: number) =>
        `<img src="${src}" style="width:290px;border-radius:28px;border:1px solid var(--line);margin-top:${top}px;align-self:flex-start">`;
      const card = document.createElement("div");
      card.style.cssText =
        "position:fixed;inset:0;z-index:9999;display:flex;gap:28px;padding-left:64px;overflow:hidden;background:var(--canvas);color:var(--ink)";
      card.innerHTML = `
        <div style="width:460px;align-self:center;margin-right:16px">
          <p style="font-size:30px;font-weight:600;color:var(--ink)">treningsagent</p>
          <p style="font-size:58px;line-height:1.08;font-weight:300;margin-top:20px">An AI coach for running and climbing</p>
          <p style="font-size:30px;line-height:1.3;margin-top:28px;color:var(--ink-muted)">Try the demo. No account needed.</p>
        </div>${phone(a, 56)}${phone(b, 112)}`;
      document.body.append(card);
      await Promise.all([...card.querySelectorAll("img")].map((i) => i.decode()));
    },
    [today, coach],
  );
  await page.screenshot({ path: "app/demo/opengraph-image.png" });
  await page.close();
});
