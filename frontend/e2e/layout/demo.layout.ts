import { expect, test } from "@playwright/test";
import { API } from "../mock-api";
import { AUTH_URL } from "./mock-auth";

// The demo (/demo), signed out, at 375 and 1280 px: no page is wider than the
// screen, the demo's line never pushes content under the tab bar, Coach fits
// between the two, and nothing is asked of the API or Supabase.

const PAGES = [
  ["/demo", "Log a session"],
  ["/demo/plan", "Half marathon and a red"],
  ["/demo/plan/import", "The demo does not read plans"],
  ["/demo/coach", "What should we work on today?"],
  ["/demo/coach/chats", "No chats yet"],
  ["/demo/sessions", "Sessions"],
  ["/demo/dashboard", "Dashboard"],
  ["/demo/log", "Log a session"],
  ["/demo/review", "How hard each day was"],
  ["/demo/session", "No session running"],
] as const;

// The two widths are set here, so one of the config's projects is enough.
test.beforeEach(({ browserName }, info) => {
  test.skip(browserName !== "chromium" || info.project.name !== "phone-375x667", "sets its own viewports");
});

for (const viewport of [
  { width: 375, height: 667 },
  { width: 1280, height: 800 },
]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });

    for (const [path, text] of PAGES) {
      test(`${path} fits`, async ({ page }) => {
        const outside: string[] = [];
        page.on("request", (r) => {
          if (r.url().startsWith(API) || r.url().startsWith(AUTH_URL)) outside.push(r.url());
        });
        await page.goto(path);
        await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await page.waitForTimeout(500); // entry animations and late data
        const size = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          width: document.documentElement.clientWidth,
        }));
        expect(size.scroll).toBeLessThanOrEqual(size.width);

        const bar = (await page.getByTestId("demo-bar").boundingBox())!;
        // What every page keeps free for the tab bar (--tab-bar-h, globals.css).
        const free = viewport.height - (viewport.width < 768 ? 60 : 0);
        expect(bar.height).toBeLessThanOrEqual(44);
        const text_ = (await page.getByTestId("demo-bar").locator("p").boundingBox())!;
        // Two lines of 20 px at most, also with the sentence about charts and load.
        expect(text_.height).toBeLessThanOrEqual(40);
        expect((await page.getByRole("link", { name: "Sign in" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);

        if (path === "/demo/coach") {
          const column = (await page.getByTestId("coach").boundingBox())!;
          expect(Math.round(column.y)).toBe(Math.round(bar.y + bar.height));
          expect(Math.round(column.y + column.height)).toBe(viewport.height);
          // The composer is wholly above the tab bar.
          const composer = (await page.getByTestId("composer").boundingBox())!;
          expect(composer.y + composer.height).toBeLessThanOrEqual(free);
        } else {
          // Scrolled to the end, the page's last row is above the tab bar.
          const end = await page.evaluate(async () => {
            const main = document.querySelector("main")!;
            (main.scrollHeight > main.clientHeight ? main : document.scrollingElement!).scrollTo(0, 100_000);
            await new Promise((r) => requestAnimationFrame(r));
            const last = main.querySelector("[data-demo]")!.getBoundingClientRect().bottom;
            return last;
          });
          expect(end).toBeLessThanOrEqual(free + 0.5);
        }
        expect(outside).toEqual([]);
      });
    }

    test("a tapped suggestion plays its recorded answer", async ({ page }) => {
      await page.goto("/demo/coach");
      const chip = page.getByRole("button", { name: "Am I improving?" });
      await (viewport.width < 500 ? chip.tap() : chip.click());
      await expect(page.getByText(/^Recorded answer · /)).toBeVisible({ timeout: 20_000 });
    });
  });
}

// D15: the sheet's last link is above the tab bar.
test("demo: a source sheet on Coach clears the tab bar", async ({ page }) => {
  for (const [width, height] of [[375, 667], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/demo/coach");
    await page.getByRole("button", { name: "How long should I taper?" }).click();
    await page.getByTestId("citation-chip").first().click();
    const link = page.getByRole("link", { name: /^Read the paper/ });
    await link.waitFor();
    await page.waitForTimeout(600); // the sheet has slid in
    await link.scrollIntoViewIfNeeded();
    const onTop = await link.evaluate((a) => {
      const box = a.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.bottom - 2) === a;
    });
    expect(onTop, `${width}px: the link is not covered`).toBe(true);
  }
});

test("a link to the demo has a preview picture that opens without an account", async ({ playwright, baseURL }) => {
  const visitor = await playwright.request.newContext({ baseURL });
  for (const path of ["/demo", "/demo/plan"]) {
    const html = await (await visitor.get(path)).text();
    const tag = (p: string) => html.match(new RegExp(`<meta (?:property|name)="${p}" content="([^"]*)"`))?.[1];
    expect(tag("og:title"), path).toBe("An AI coach for running and climbing");
    expect(tag("twitter:card")).toBe("summary_large_image");
    expect(tag("og:image:alt")).toContain("Today page");
    expect([tag("og:image:width"), tag("og:image:height")]).toEqual(["1200", "630"]);
    const { pathname, search } = new URL(tag("og:image")!);
    const picture = await visitor.get(pathname + search, { maxRedirects: 0 });
    expect(picture.status()).toBe(200);
    expect(picture.headers()["content-type"]).toBe("image/png");
  }
  expect(await (await visitor.get("/sign-in")).text()).not.toContain("og:image");
  await visitor.dispose();
});
