import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { cut, wide } from "./cut";
import { sessionCookie } from "./mock-auth";

// The landing page (DESIGN.md, "The landing page"): who gets it, that it moves
// with the page's own scroll and never hides its text or its button, and that
// it is a plain page where motion or room is missing.

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
});

const STEP = 1.4; // screens, lib/landing-motion.ts
const H1 = "A coach that shows its reasons";
const demo = (page: Page) => page.getByRole("link", { name: "Try the demo" });
const isStage = (page: Page) => page.evaluate(() => getComputedStyle(document.querySelector("[data-stage]")!).position === "sticky");
const signIn = async (page: Page, baseURL: string) => page.context().addCookies([{ ...sessionCookie(), url: baseURL }]);

/** Scroll, and wait until what follows the scroll stands still. */
async function scrollTo(page: Page, screens: number) {
  await page.evaluate((s) => window.scrollTo(0, s * window.innerHeight), screens);
  await still(page);
}
const still = (page: Page) =>
  page.evaluate(async () => {
    const look = () => [...document.querySelectorAll<HTMLElement>("[data-step], [data-tilt]")].map((el) => el.style.cssText).join();
    for (let same = 0, before = ""; same < 4; ) {
      await new Promise((r) => requestAnimationFrame(r));
      same = look() === before ? same + 1 : 0;
      before = look();
    }
  });

/** Text a visitor can see that lies over other text, the phone or the button. */
const overlaps = (page: Page) =>
  page.evaluate(() => {
    // A big number's line is lower than its font: the line counts.
    const box = (el: Element) => { if (el.matches("[data-big-number]")) return el.getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); };
    const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const texts = [...document.querySelectorAll("header a, header span, [data-step] :is(h1, p, li, [data-said], [data-big-number])")]
      .filter((el) => shown(el) && el.textContent!.trim() && !el.querySelector(":scope p, :scope li"))
      .map((el) => ({ name: el.textContent!.trim().slice(0, 24), r: box(el), el }))
      .filter((t) => t.r.width > 1 && t.r.bottom > 0 && t.r.top < innerHeight);
    const hit = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
    const out: string[] = [];
    texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => { if (!a.el.contains(b.el) && !b.el.contains(a.el) && hit(a.r, b.r)) out.push(`"${a.name}" and "${b.name}"`); }));
    const staged = getComputedStyle(document.querySelector("[data-stage]")!).position === "sticky";
    if (staged) {
      const button = document.querySelector("[data-cta] a")!.getBoundingClientRect();
      const phone = [...document.querySelectorAll("[data-layer]")].filter(shown).map((el) => el.getBoundingClientRect());
      for (const t of texts) {
        if (hit(t.r, button)) out.push(`"${t.name}" and the button`);
        if (t.r.bottom > innerHeight) out.push(`"${t.name}" is below the screen`);
        // At rest the phone is a box. While it turns, its corners cut across.
        if (phone.some((p) => hit(t.r, p))) out.push(`"${t.name}" and the phone`);
      }
    }
    return out;
  });

test("signed out, / is the landing page, for a crawler too, and its own address leads to /", async ({ page, request, baseURL }) => {
  for (const method of ["get", "head"] as const) {
    const res = await request[method]("/", { maxRedirects: 0, headers: { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" } });
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-store");
  }
  await page.goto("/welcome");
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(page.getByRole("heading", { level: 1, name: H1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://treningsagent.vercel.app");
});

test("signed in, / and the landing page's own address are Today", async ({ page, baseURL }) => {
  await signIn(page, baseURL!);
  await mockApi(page);
  for (const path of ["/", "/welcome"]) {
    await page.goto(path);
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("link", { name: "Today" })).toBeVisible();
    await expect(page.getByRole("heading", { name: H1 })).toHaveCount(0);
  }
});

test("the back button never shows the page of the other: after signing in, and after signing out", async ({ page, baseURL }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: H1 })).toBeVisible();
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  // What a right password does: the cookie, and then "/" in this page's place (sign-in-form.tsx).
  await signIn(page, baseURL!);
  await page.evaluate(() => window.location.replace("/"));
  await expect(page.getByRole("link", { name: "Today" })).toBeVisible();
  await page.goBack(); // to the "/" that was the landing page
  await expect(page.getByRole("link", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { name: H1 })).toHaveCount(0);

  await page.getByRole("link", { name: "You", exact: true }).last().click();
  await expect(page).toHaveURL(/\/you$/);
  await page.getByRole("link", { name: /^Account/ }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByLabel("Password")).toBeVisible();
  for (let i = 0; i < 4 && new URL(page.url()).pathname !== "/"; i++) {
    await page.goBack();
    await page.waitForLoadState("networkidle");
    expect(["/", "/sign-in"]).toContain(new URL(page.url()).pathname);
  }
  // What Back itself gave. This browser keeps no whole pages: e2e/kept has that side.
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(page.getByRole("heading", { name: H1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
});

test("a phone that goes into split screen after the page has loaded still shows each step", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  expect(await isStage(page)).toBe(true);
  await scrollTo(page, STEP);
  await page.setViewportSize({ width: 412, height: 450 });
  await expect.poll(() => isStage(page)).toBe(false);
  for (const [i, layer] of ["today", "paper", "coach"].entries()) {
    await expect(page.locator(`[data-step="${i}"]`)).toHaveCSS("opacity", "1");
    await expect(page.locator(`[data-layer="${layer}"]`)).toBeVisible();
  }
  expect(await overlaps(page)).toEqual([]);
  // A lower screen that keeps the stage: the steps stand in their new places, and the
  // end of the scroll is the third step.
  await page.setViewportSize({ width: 412, height: 915 });
  await page.reload();
  for (const height of [780, 600]) {
    await page.setViewportSize({ width: 412, height });
    await page.waitForTimeout(300);
    for (const i of [0, 1, 2]) {
      await scrollTo(page, i * STEP);
      const step = page.locator(`[data-step="${i}"]`);
      await step.scrollIntoViewIfNeeded(); // on the plain page the steps are further apart
      await expect.soft(step, `${height}: step ${i + 1}`).toHaveCSS("opacity", "1");
      expect.soft(await overlaps(page), `${height}: step ${i + 1}`).toEqual([]);
    }
  }
});

test("loads neither the sign-in library, the charts nor the chat", async ({ page }) => {
  const code: Promise<[string, string]>[] = [];
  page.on("response", (r) => { if (r.request().resourceType() === "script") code.push(r.text().then((t) => [r.url(), t])); });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const scripts = await Promise.all(code);
  expect(scripts.length).toBeGreaterThan(3);
  expect(scripts.filter(([, t]) => /GoTrueClient|recharts-surface|Message sent to the coach|sendChat/.test(t)).map(([url]) => url)).toEqual([]);
});

for (const [width, height] of [[375, 667], [390, 844], [768, 1024], [1280, 800], [1366, 640], [1920, 1080]]) {
  test(`${width}x${height}: each step can be read, and Try the demo is in view all the way`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    expect(await isStage(page)).toBe(true);
    for (const [i, title] of [H1, "10%", "27 studies"].entries()) {
      await scrollTo(page, i * STEP);
      const text = page.locator(`[data-step="${i}"]`);
      await expect(text).toHaveCSS("opacity", "1");
      await expect(text).toContainText(title);
      expect.soft(await overlaps(page), `step ${i + 1}`).toEqual([]);
      expect.soft(await cut(page), `step ${i + 1}`).toEqual([]);
    }
    for (let y = 0; y <= 2 * STEP + 0.01; y += STEP / 5) {
      await page.evaluate((s) => window.scrollTo(0, s * window.innerHeight), y);
      await expect(demo(page)).toBeInViewport({ ratio: 1 });
      // Nothing lies over it, and it takes a tap.
      expect(await demo(page).evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    }
    expect(await wide(page)).toEqual([]);
    await demo(page).click();
    await expect(page).toHaveURL(/\/demo$/);
  });
}

for (const [width, height] of [[320, 700], [375, 667], [390, 698], [430, 780], [768, 1024]]) {
  test(`${width}x${height}: the whole open phone shows between the text and the button`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForLoadState("networkidle"); // the phone moves only once the page has its code
    await scrollTo(page, STEP);
    const at = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const layers = [...document.querySelectorAll("[data-layer]")].filter((el) => el.checkVisibility({ visibilityProperty: true })).map(box);
      return {
        layers: layers.length,
        left: Math.min(...layers.map((r) => r.left)),
        right: Math.max(...layers.map((r) => r.right)),
        top: Math.min(...layers.map((r) => r.top)),
        bottom: Math.max(...layers.map((r) => r.bottom)),
        text: box(document.querySelector('[data-step="1"]')!).bottom,
        button: box(document.querySelector("[data-cta] a")!).top,
      };
    });
    expect(at.layers).toBe(4); // the case, the plan, the paper and Today
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.right).toBeLessThanOrEqual(width);
    expect(at.top).toBeGreaterThanOrEqual(at.text);
    expect(at.bottom).toBeLessThanOrEqual(at.button);
    // Large enough to read as a phone, not only small enough to fit.
    expect(at.right - at.left).toBeGreaterThan(width * 0.5);
  });
}

test("the keys and the three marks lead through the steps, and the focus shows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
  const step = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-step]")].findIndex((el) => Number(getComputedStyle(el).opacity) === 1));
  const settled = async () => { await page.waitForTimeout(400); await still(page); };
  await page.keyboard.press("End");
  await settled();
  expect(await step()).toBe(2);
  await page.keyboard.press("Home");
  await settled();
  expect(await step()).toBe(0);
  for (const key of ["PageDown", "Space"]) {
    const seen = new Set<number>();
    for (let i = 0; i < 5; i++) {
      seen.add(await step());
      await page.keyboard.press(key);
      await settled();
    }
    seen.add(await step());
    for (const i of [0, 1, 2]) expect([...seen], key).toContain(i);
    await page.keyboard.press("Home");
    await settled();
  }
  // Tab meets the ways on in the order of the page, and each is in view.
  const names: string[] = [];
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    await settled();
    names.push(await page.evaluate(() => document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.textContent!));
    await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
    // Also the link in the third step: the page went there.
    if (names.at(-1) === "How it is built") expect(await step()).toBe(2);
    expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe("none");
  }
  expect(names).toEqual(["Skip to content", "Sign in", "How it is built", "Try the demo", "Start", "The limit", "The research"]);
  await page.keyboard.press("Enter");
  await settled();
  expect(await step()).toBe(2);
  await expect(page.getByRole("button", { name: "The research" })).toHaveAttribute("aria-current", "step");
  await page.getByRole("button", { name: "The limit" }).click();
  await settled();
  expect(await step()).toBe(1);
});

test.describe("a plain page", () => {
  const allSteps = async (page: Page, what: string) => {
    expect(await isStage(page), what).toBe(false);
    for (const i of [0, 1, 2]) {
      const text = page.locator(`[data-step="${i}"]`);
      await expect(text).toHaveCSS("opacity", "1");
      await expect(text).toHaveCSS("transform", "none");
      // Its last line can be scrolled clear of the button.
      const clear = await text.evaluate((el) => {
        el.scrollIntoView({ block: "end" });
        return document.querySelector("[data-cta]")!.getBoundingClientRect().top - el.getBoundingClientRect().bottom;
      });
      expect.soft(clear, `${what}, step ${i + 1}`).toBeGreaterThanOrEqual(0);
      expect.soft(await overlaps(page), `${what}, step ${i + 1}`).toEqual([]);
    }
    await expect(demo(page)).toBeInViewport({ ratio: 1 });
    expect.soft([...(await wide(page)), ...(await cut(page))], what).toEqual([]);
  };

  test("with reduced motion: nothing moves, and all three steps are there", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, height] of [[320, 568], [375, 667], [844, 390], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      await allSteps(page, `${width}x${height}`);
      expect(await page.locator("[data-tilt]").evaluate((el) => getComputedStyle(el).display)).toBe("contents");
    }
  });

  test("on a low screen, and with text at 200 %", async ({ page }) => {
    for (const [width, height, text] of [[844, 390, "100%"], [320, 568, "200%"], [375, 667, "200%"], [844, 390, "200%"], [1280, 800, "200%"]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
      await page.waitForTimeout(300);
      await allSteps(page, `${width}x${height}, text ${text}`);
    }
  });

  test("turning reduced motion on and off changes the page at once", async ({ page }) => {
    await page.goto("/");
    expect(await isStage(page)).toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => isStage(page)).toBe(false);
    await expect(page.locator('[data-step="2"]')).toHaveCSS("opacity", "1");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(() => isStage(page)).toBe(true);
  });
});

test("whatever the size, no text lies over other text, the phone or the button", async ({ page }) => {
  test.slow();
  for (const [width, height] of [[320, 568], [320, 700], [360, 640], [412, 915], [600, 700], [899, 700], [900, 700], [1024, 768], [1024, 600], [1200, 630], [1366, 640], [1536, 730], [2560, 1300]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);
    for (const i of [0, 1, 2]) {
      if (await isStage(page)) await scrollTo(page, i * STEP);
      else await page.locator(`[data-step="${i}"]`).evaluate((el) => el.scrollIntoView({ block: "center" }));
      expect.soft([...(await overlaps(page)), ...(await wide(page))], `${width}x${height}, step ${i + 1}`).toEqual([]);
    }
  }
});

test("without scripts the first step can be read and the demo opens", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL, javaScriptEnabled: false, viewport: { width: 375, height: 667 } });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: H1 })).toBeVisible();
  await expect(page.locator('[data-step="2"]')).toHaveCSS("opacity", "1");
  await expect(demo(page)).toBeInViewport({ ratio: 1 });
  await demo(page).click();
  await expect(page).toHaveURL(/\/demo$/);
  await page.close();
});

test("it is dark whatever the visitor chose, and it hides no numbers", async ({ page }) => {
  await page.addInitScript(() => {
    document.documentElement.setAttribute("data-theme", "light");
    document.documentElement.setAttribute("data-discreet", "");
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  const bg = await page.evaluate(() => { const c = document.createElement("canvas").getContext("2d")!; c.fillStyle = getComputedStyle(document.body).backgroundColor; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); });
  expect(Math.max(...bg)).toBeLessThan(60);
  expect(await page.evaluate(() => [...document.querySelectorAll("[data-site] *")].filter((el) => getComputedStyle(el).filter !== "none").length)).toBe(0);
});

test("nothing jumps while it loads", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { shift: number };
    w.shift = 0;
    new PerformanceObserver((list) => { for (const e of list.getEntries()) w.shift += (e as unknown as { value: number }).value; }).observe({ type: "layout-shift", buffered: true });
  });
  for (const [width, height] of [[375, 667], [844, 390], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect.soft(await page.evaluate(() => (window as unknown as { shift: number }).shift), `${width}x${height}`).toBeLessThan(0.02);
  }
});
