import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { cut, wide } from "./cut";
import { answer } from "./every-day-states";
import { sessionCookie } from "./mock-auth";
import { restData } from "./rest-states";
import { faults } from "./sweep";
import { firstVisit, intro, NOTES, YOU_STATES, youData } from "./you-states";

// You and its pages, and the intro (docs/sessions/okt-8.md, R1, R6 and R7):
// real keys, real storage, real widths and text at 200 %.

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
});

const go = async (page: Page, path: string) => {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
};
const INTRO = "treningsagent.intro";
const mark = (page: Page) => page.evaluate((k) => localStorage.getItem(k), INTRO);

/** Notes on the window if the intro is ever in the page, also for one frame. */
const watchForIntro = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { introSeen?: boolean };
    new MutationObserver(() => {
      if (document.querySelector('dialog[aria-label="How the app works"]')) w.introSeen = true;
    }).observe(document, { childList: true, subtree: true });
  });
const introSeen = (page: Page) => page.evaluate(() => !!(window as unknown as { introSeen?: boolean }).introSeen);

test("the intro shows once: read to the end, skipped or closed with Escape", async ({ page }) => {
  await firstVisit(page);
  const ways: [string, () => Promise<unknown>][] = [
    ["the last step", async () => {
      await page.keyboard.press("Tab"); // from the heading to the button after it
      await expect(intro(page).getByRole("button", { name: "Continue" })).toBeFocused();
      await page.keyboard.press("Enter");
      await intro(page).getByRole("button", { name: "Continue" }).click();
      await intro(page).getByRole("button", { name: "Get started" }).click();
    }],
    ["Skip", () => intro(page).getByRole("button", { name: "Skip" }).click()],
    ["Escape", () => page.keyboard.press("Escape")],
  ];
  for (const [name, end] of ways) {
    await go(page, "/");
    await page.evaluate((k) => localStorage.removeItem(k), INTRO);
    await page.reload();
    await expect(intro(page), name).toBeVisible();
    await end();
    await expect(intro(page), name).toHaveCount(0);
    expect(await mark(page), name).toBe("seen");
    expect(await page.evaluate(() => !!document.activeElement?.closest("main")), `${name}: the focus`).toBe(true);
    await watchForIntro(page);
    await page.reload();
    await page.waitForLoadState("networkidle");
    expect(await introSeen(page), `${name}: after a reload`).toBe(false);
  }
});

test("the intro never shows with sessions, with an error, in the demo or without storage", async ({ page }) => {
  await watchForIntro(page);
  await restData(page);
  await go(page, "/");
  expect(await introSeen(page), "sessions").toBe(false);
  await firstVisit(page);
  await go(page, "/demo");
  expect(await introSeen(page), "the demo").toBe(false);
  await answer(page, "/sessions*", { detail: "Down" }, 500);
  await page.evaluate(() => localStorage.clear()); // with a saved copy, Today shows that and no error
  await go(page, "/");
  expect(await introSeen(page), "an error").toBe(false);
  await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();

  await firstVisit(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("blocked", "SecurityError"); };
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await go(page, "/");
  expect(await introSeen(page), "no storage").toBe(false);
  await expect(page.locator("main")).not.toBeEmpty();
  expect(errors).toEqual([]);
});

test("on a low phone the intro's words are in view in each step", async ({ page }) => {
  await firstVisit(page);
  for (const [width, height] of [[375, 667], [390, 664], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(intro(page)).toBeVisible();
    for (let step = 1; step <= 3; step++) {
      const room = await intro(page).evaluate((d) => {
        const words = d.querySelector("h2")!.parentElement!.getBoundingClientRect();
        return { top: words.top, under: d.querySelector(".sticky")!.getBoundingClientRect().top - words.bottom };
      });
      expect.soft(room.top, `step ${step} at ${width}x${height}`).toBeGreaterThanOrEqual(0);
      expect.soft(room.under, `step ${step} at ${width}x${height}`).toBeGreaterThanOrEqual(0);
      if (step < 3) await intro(page).getByRole("button", { name: "Continue" }).click();
    }
  }
});

test("a note's menu and the line after a save are clear of the phone's menu", async ({ page }) => {
  await youData(page, { "/notes": NOTES.slice(0, 2) });
  const clear = (selector: string) =>
    page.evaluate((s) => document.querySelector("[data-tab-bar]")!.getBoundingClientRect().top - document.querySelector(s)!.getBoundingClientRect().bottom, selector);
  await go(page, "/you/notes");
  for (const note of await page.getByRole("button", { name: /^Actions for the note/ }).all()) {
    await note.click();
    expect.soft(await clear("[role=menu]")).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
  }
  await go(page, "/you/profile");
  await page.getByLabel("Climbing level").fill("V4");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/^Saved. The coach/)).toBeVisible();
  expect(await clear("main [role=status]")).toBeGreaterThanOrEqual(0);
});

test("the intro's cards come in one after the other, and stand still with reduced motion", async ({ page }) => {
  await firstVisit(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(intro(page)).toBeVisible();
  expect(await intro(page).evaluate((d) => d.getAnimations({ subtree: true }).filter((a) => (a as CSSTransition).transitionProperty === "scale").length)).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await intro(page).getByRole("button", { name: "Continue" }).click();
  expect(await intro(page).evaluate((d) => d.getAnimations({ subtree: true }).filter((a) => (a as CSSTransition).transitionProperty === "scale").length)).toBe(4);
});

test("keyboard only: from You to Colours, a palette, back, and sign out on Account", async ({ page }) => {
  await youData(page);
  await go(page, "/you");
  /** Tab until the control with this name has the focus. */
  const tabTo = async (name: RegExp) => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(() => { const el = document.activeElement as HTMLElement; return `${el.getAttribute("aria-label") ?? ""} ${el.textContent ?? ""}`.trim(); });
      if (name.test(at)) {
        // The menu does not cover what has the focus.
        expect(await page.evaluate(() => {
          const r = document.activeElement!.getBoundingClientRect();
          const top = document.querySelector("[data-tab-bar]")!.getBoundingClientRect().top;
          return document.activeElement!.closest("[data-tab-bar]") ? true : r.bottom <= top + 0.5 && r.top >= -0.5;
        }), String(name)).toBe(true);
        return;
      }
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await tabTo(/^Colours/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/you\/colours$/);
  await expect(page.getByRole("radiogroup", { name: "Colour palette" })).toBeVisible();
  await tabTo(/^Mist/);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Fjord" })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.dataset.palette)).toBe("fjord");
  // Shift+Tab, back to the way out.
  for (let i = 0; i < 20 && !(await page.getByRole("link", { name: "Back" }).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/you$/);
  await expect(page.getByRole("link", { name: "Colours Fjord" })).toBeVisible();
  // Set before the first paint, also after a reload.
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.palette)).toBe("fjord");
  await page.waitForLoadState("networkidle");
  await tabTo(/^Account/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await tabTo(/^Sign out/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("a sheet takes the focus and gives it back, and has no fault in it", async ({ page }) => {
  for (const [path, name, opener] of [["/gyms", "a colour's grade that was not saved", /^red/i], ["/exercises", "the sheet, not saved", /^Squat/]] as const) {
    const state = YOU_STATES[path].find((s) => s.name === name)!;
    await state.before?.(page);
    await go(page, path);
    await state.reach(page);
    for (const width of [320, 375])
      for (const colorScheme of ["dark", "light"] as const) {
        await page.setViewportSize({ width, height: 667 });
        await page.emulateMedia({ colorScheme });
        // The sheet lies over the menu on purpose.
        const found = (await faults(page)).filter((f) => !/^under the menu|^target: "(Today|Plan|Coach|Sessions|You)"/.test(f));
        expect.soft(found, `${path} at ${width} px, ${colorScheme}`).toEqual([]);
      }
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: opener }).first()).toBeFocused();
  }
});

test("a question on Account takes the focus and gives it back", async ({ page }) => {
  await youData(page);
  await go(page, "/account");
  const row = page.getByRole("button", { name: "Delete all chats" });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Keep" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toBeFocused();
});

test("no sticky bar covers what has the focus, in the form editor and the intro", async ({ page }) => {
  test.slow();
  const covered = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const b = el.getBoundingClientRect();
      if (el === document.body || b.height > 200 || b.height < 2) return "";
      // Behind an open dialog nothing is in the way, and the skip link lies over the page on purpose.
      if (el.matches('[href="#main"]')) return "";
      const bars = [...document.querySelectorAll<HTMLElement>(document.querySelector("dialog:modal") ? "dialog:modal *" : "main *, [data-tab-bar]")].filter((x) => /sticky|fixed/.test(getComputedStyle(x).position) && x.checkVisibility() && !x.contains(el) && !x.closest(".sr-only"));
      const hit = bars.find((x) => { const r = x.getBoundingClientRect(); return r.height > 20 && b.top < r.bottom - 0.5 && b.bottom > r.top + 0.5 && b.left < r.right && b.right > r.left; });
      return hit ? `${el.tagName} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").slice(0, 30)}"` : "";
    });
  const editor = YOU_STATES["/templates"].find((s) => s.name === "the editor with every field open once")!;
  for (const [path, state] of [["/templates", editor], ["/", YOU_STATES["/"][1]]] as const) {
    await state.before?.(page);
    await go(page, path);
    await state.reach(page);
    for (const text of ["100%", "200%"]) {
      await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
      for (const key of ["Tab", "Shift+Tab"]) {
        const behind = new Set<string>();
        for (let i = 0; i < 50; i++) {
          await page.keyboard.press(key);
          const bad = await covered();
          if (bad) behind.add(bad);
        }
        expect.soft([...behind], `${path}, ${key}, ${text}`).toEqual([]);
      }
    }
  }
});

test("text at 200 %, 320 px and 1280 px: nothing is cut, and nothing scrolls sideways", async ({ page }) => {
  test.setTimeout(400_000);
  for (const [path, states] of Object.entries(YOU_STATES)) {
    for (const s of states.filter((x) => x.name !== "an error")) {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await mockApi(page);
      await page.setViewportSize({ width: 375, height: 667 });
      await s.before?.(page);
      await go(page, path);
      await s.reach(page);
      for (const [width, text] of [[320, "100%"], [375, "200%"], [320, "200%"], [1280, "100%"]] as const) {
        await page.setViewportSize({ width, height: 667 });
        await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
        await page.waitForTimeout(120);
        expect.soft(await cut(page), `${path}, ${s.name}, ${width} px, ${text}`).toEqual([]);
        expect.soft(await wide(page), `${path}, ${s.name}, ${width} px, ${text}`).toEqual([]);
      }
    }
  }
});

test("the intro on a low phone: the whole picture is in view above the button", async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 1024, "a phone");
  await page.setViewportSize({ width: 375, height: 667 });
  for (const state of YOU_STATES["/"]) {
    await state.before?.(page);
    await page.goto("/");
    await state.reach(page);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const { picture, bar } = await intro(page).evaluate((d) => ({
      picture: Math.max(...[...d.querySelectorAll('[aria-hidden="true"] p')].map((p) => p.getBoundingClientRect().bottom)),
      bar: d.querySelector(".sticky")!.getBoundingClientRect().top,
    }));
    expect(picture, state.name).toBeLessThanOrEqual(bar);
  }
});
