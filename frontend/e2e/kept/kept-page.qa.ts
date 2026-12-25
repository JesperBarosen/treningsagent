import { chromium, expect, test } from "@playwright/test";
import { API, mockApi } from "../mock-api";
import { sessionCookie } from "../layout/mock-auth";

// A browser can keep a page whole and show it again on Back (the bfcache). After a
// visit has ended, such a page would show someone's training to whoever holds the
// phone (components/nav.tsx, lib/session-end.ts). Playwright's small browser has no
// such store and the dev server keeps a page out of it, so this runs the full
// Chromium on a real build:
//   QA_DIR=e2e/kept npx playwright test -c playwright.qa.config.ts

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "375", "one size is enough");
});

for (const way of ["Sign out", "a 401 from the API"]) {
  test(`a page the browser kept does not come back after ${way}`, async ({ baseURL }) => {
    test.setTimeout(60_000);
    const browser = await chromium.launch({ channel: "chromium", ignoreDefaultArgs: ["--disable-back-forward-cache"] });
    try {
      const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
      const shows: boolean[] = [];
      let seen = "";
      await page.exposeFunction("shown", (kept: boolean, visibility: string) => { shows.push(kept); seen = visibility; });
      await page.addInitScript(() => {
        // In Chromium a message on the sign-in library's channel throws a kept page away.
        // Another browser need not do that, so the app may not count on it.
        delete (window as Partial<typeof globalThis>).BroadcastChannel;
        window.addEventListener("pageshow", (e) => {
          // After the app's own listener.
          setTimeout(() => (window as unknown as { shown(kept: boolean, visibility: string): void }).shown(e.persisted, getComputedStyle(document.documentElement).visibility));
        });
      });
      // page.goBack() waits for a load, and a kept page has none.
      const back = () => page.evaluate(() => { setTimeout(() => history.back()); });
      await mockApi(page);
      await page.context().addCookies([{ ...sessionCookie(), url: baseURL! }]);
      await page.goto("/sessions");
      const mine = page.getByRole("heading", { name: "Sessions", level: 1 });
      await expect(mine).toBeVisible();

      // While the visit lasts, the page is kept and comes back whole.
      await page.goto("/account");
      await back();
      await expect(page).toHaveURL(/\/sessions$/);
      await expect.poll(() => shows.at(-1)).toBe(true);
      expect(seen).toBe("visible");
      await expect(mine).toBeVisible();

      if (way === "Sign out") {
        await page.goto("/account");
        await page.getByRole("button", { name: "Sign out" }).click();
      } else {
        await page.route(`${API}/**`, (route) => route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, json: {} }));
        await page.goto("/plan");
      }
      await expect(page).toHaveURL(/\/sign-in$/);
      await expect(page.getByLabel("Password")).toBeVisible();

      shows.length = 0;
      await back(); // to Sessions: /sign-in took the place of the page after it
      await expect.poll(() => shows[0]).toBe(true); // the browser did bring the old page back
      expect(seen).toBe("hidden"); // and it was not to be seen while the answer was on its way
      await expect(page).toHaveURL(/\/sign-in$/);
      await expect(page.getByLabel("Password")).toBeVisible();
      await expect(mine).toHaveCount(0);
    } finally {
      await browser.close();
    }
  });
}
