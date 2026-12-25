import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { answer, BREAK } from "./every-day-states";
import { sessionCookie } from "./mock-auth";
import { DAY, REST_STATES, restData } from "./rest-states";

// Sessions, the Dashboard and Your week (docs/sessions/okt-8.md, R2, R5 and R6):
// real keys, real widths and text at 200 %.

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
  await restData(page);
});

const go = async (page: Page, path: string) => {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
};
const wide = (page: Page) =>
  page.evaluate(() => [document.documentElement, document.querySelector("main")!].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 0));

test("arrow keys move the chosen bar and its number on the Dashboard and in Your week", async ({ page }) => {
  for (const path of ["/dashboard", "/review"]) {
    await go(page, path);
    const slider = page.getByRole("slider").first();
    await slider.focus();
    const before = await slider.getAttribute("aria-valuetext");
    await page.keyboard.press("ArrowLeft");
    expect(await slider.getAttribute("aria-valuetext"), path).not.toBe(before);
    const seen = await page.evaluate(() => {
      const bars = [...document.querySelectorAll("[data-bar]")];
      const grey = bars.map((b) => getComputedStyle(b.querySelector("[data-sensitive] > div:last-child")!).backgroundColor);
      const on = bars.findIndex((b) => b.getAttribute("data-bar") === "chosen");
      return { on, colours: new Set(grey.filter((_, i) => i !== on)).size, own: !grey.filter((_, i) => i !== on).includes(grey[on]) };
    });
    expect(seen, path).toEqual({ on: Number(await slider.inputValue()), colours: 1, own: true });
  }
});

test("nothing is wider than the page from 320 to 1280 px, also in the demo", async ({ page }) => {
  test.slow();
  for (const path of ["/dashboard", "/demo/dashboard", "/sessions", "/demo/sessions", "/review", "/demo/review"]) {
    await go(page, path);
    for (const width of [320, 375, 700, 768, 800, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(100);
      expect.soft(await wide(page), `${path} at ${width} px`).toEqual([]);
    }
  }
});

test("the charts are never drawn at width 0", async ({ page }) => {
  const said: string[] = [];
  page.on("console", (m) => { if (/width\(|height\(/.test(m.text())) said.push(m.text().slice(0, 120)); });
  await go(page, "/dashboard");
  await page.getByRole("button", { name: "Weekly load" }).click();
  await expect(page.locator(".recharts-surface").first()).toBeVisible();
  await page.getByRole("button", { name: "Weekly load" }).click();
  await page.getByRole("radio", { name: "Climbing" }).click();
  expect(said).toEqual([]);
});

/** Text or a control that is cut off by its own box, or that lies over its neighbour in a row. */
const cut = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const shown = document.querySelector("dialog[open]") ?? document.querySelector("main")!;
    for (const el of shown.querySelectorAll<HTMLElement>("*")) {
      const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!text || el.closest(".sr-only, svg, [aria-hidden=true]:not([data-day] *), details:not([open]) > :not(summary)") || !el.checkVisibility({ visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (r.width < 2) continue;
      const name = el.textContent!.trim().slice(0, 30);
      const row = el.closest('[role="radiogroup"]'); // the chips scroll in their own row
      if (!row && (r.left < -0.5 || r.right > innerWidth + 0.5)) out.push(`"${name}" runs out of the screen: ${Math.round(r.left)} to ${Math.round(r.right)}`);
      const day = el.closest("[data-day]")?.getBoundingClientRect();
      if (day && (r.left < day.left - 1 || r.right > day.right + 1)) out.push(`"${name}" is wider than its day`);
    }
    return out;
  });

test("text at 200 %, and 320 px: nothing is cut, and nothing scrolls sideways", async ({ page }) => {
  test.slow();
  const views: [string, string, ((p: Page) => Promise<unknown>)?][] = [
    ["/sessions", "Calendar"],
    ["/sessions", "List", (p) => p.getByRole("radio", { name: "List" }).click()],
    ["/sessions", "a session", REST_STATES["/sessions"].find((s) => s.name === "a climb, open")!.reach],
    ["/dashboard", "Dashboard"],
    ["/dashboard", "Running", (p) => p.getByRole("radio", { name: "Running" }).click()],
    ["/review", "Your week"],
  ];
  for (const [path, name, then] of views) {
    await page.setViewportSize({ width: 375, height: 667 });
    await go(page, path);
    await then?.(page);
    for (const [width, text] of [[320, "100%"], [375, "200%"], [320, "200%"]] as const) {
      await page.setViewportSize({ width, height: 667 });
      await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
      await page.waitForTimeout(150);
      expect.soft(await cut(page), `${name}, ${width} px, ${text}`).toEqual([]);
      expect.soft(await wide(page), `${name}, ${width} px, ${text}`).toEqual([]);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  }
});

test("open a climb, edit it, keep it, delete it, at 375 and 1280 px", async ({ page }) => {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const calls: string[] = [];
    await answer(page, "/sessions/*", {});
    page.on("request", (r) => { if (/\/sessions\/\d+$/.test(r.url()) && r.method() !== "OPTIONS") calls.push(r.method()); });
    await go(page, "/sessions");
    const row = page.getByRole("button", { name: /^Climbing on/ }).first();
    await row.click();
    const sheet = page.getByRole("dialog", { name: "Climbing" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
    await row.click();
    await sheet.getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: "Edit session" });
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet.getByRole("button", { name: "Edit" })).toBeFocused();
    await sheet.getByRole("button", { name: "Delete session" }).click();
    await sheet.getByRole("button", { name: "Keep" }).click();
    expect(calls).toEqual([]);
    await sheet.getByRole("button", { name: "Delete session" }).click();
    await sheet.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls).toEqual(["DELETE"]);
    // Not to the page's body: the row that was deleted is the one that had it.
    expect(await page.evaluate(() => document.activeElement?.tagName), `${width} px`).not.toBe("BODY");
    page.removeAllListeners("request");
  }
});

test("no sticky bar covers the control that has the focus in the edit form", async ({ page }) => {
  await go(page, "/sessions");
  await REST_STATES["/sessions"].find((s) => s.name === "the edit sheet")!.reach(page);
  for (const text of ["100%", "200%"]) {
    await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
    const behind: string[] = [];
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press("Tab");
      const bad = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const bar = document.querySelector('dialog [data-testid="form-submit"]');
        if (!bar || !el.closest("dialog") || bar.contains(el) || getComputedStyle(bar).position !== "sticky") return "";
        const [b, m] = [el.getBoundingClientRect(), bar.getBoundingClientRect()];
        return b.height < 200 && b.bottom > m.top + 0.5 ? `${el.tagName} ${el.id || el.getAttribute("aria-label")}: ${Math.round(b.bottom)} under ${Math.round(m.top)}` : "";
      });
      if (bad) behind.push(bad);
    }
    expect.soft(behind, text).toEqual([]);
  }
});

test("after a break ends, the keyboard stays in the Dashboard", async ({ page }) => {
  let on = true;
  await answer(page, "/pause/end", {});
  await page.route("**/training-load*", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback();
    const { DATA } = await import("../mock-api");
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { ...DATA.training_load, pause: on ? BREAK : null } });
  });
  await go(page, "/dashboard");
  await page.getByRole("button", { name: "End break" }).click();
  on = false;
  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(page.getByRole("region", { name: "On a break" })).toHaveCount(0);
  expect(await page.evaluate(() => !!document.activeElement?.closest("main") && document.activeElement !== document.querySelector("main"))).toBe(true);
});

test("the day the states use is the day of the data", async () => {
  expect(DAY).toBe("2026-12-24");
});
