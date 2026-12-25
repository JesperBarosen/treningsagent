import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { answer, BREAK, handProposal, onPlanDay } from "./every-day-states";
import { sessionCookie } from "./mock-auth";

// The pages of every day under a real finger, with the keyboard, with the eye on
// and with text at 200 % (docs/sessions/okt-8.md, E5 to E7).

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own sizes");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
  await onPlanDay(page);
});

const hideBadge = (page: Page) => page.addStyleTag({ content: "nextjs-portal { display: none }" }); // the dev server's own

/** A finger on step `i` of `count` of a range input. */
async function touch(page: Page, slider: Locator, i: number, count: number) {
  await slider.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const b = (await slider.boundingBox())!;
  await page.touchscreen.tap(b.x + (b.width * (i + 0.5)) / count, b.y + b.height / 2);
}

const eyeOn = (page: Page) => page.addInitScript(() => localStorage.setItem("treningsagent.discreet", "on"));

/** What a finger hides nothing of: text with a digit whose blur is small for its size. */
const readable = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const walk = document.createTreeWalker(document.querySelector("main")!, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const e = walk.currentNode.parentElement!;
      const text = walk.currentNode.textContent!.trim();
      if (!/\d/.test(text) || e.closest(".sr-only") || !e.closest("[data-sensitive]")) continue;
      let blur = 0;
      for (let p: Element | null = e; p; p = p.parentElement) blur = Math.max(blur, Number(/blur\(([\d.]+)px\)/.exec(getComputedStyle(p).filter)?.[1] ?? 0));
      const size = parseFloat(getComputedStyle(e).fontSize);
      if (blur < 5.99 || blur < size * 0.39) out.push(`${text}: ${size} px, blur ${blur}`);
    }
    return out;
  });

const PAGES: [string, string, ((page: Page) => Promise<unknown>) | null, ((page: Page) => Promise<unknown>) | null][] = [
  ["Today", "/", null, null],
  ["Plan", "/plan", null, null],
  ["the proposal", "/plan/proposal", handProposal, null],
  ["the break page", "/you/break", null, async (page) => {
    await page.getByRole("radio", { name: "Injury" }).click();
    await page.getByRole("slider").fill("8");
  }],
];
for (const [name, path, before, then] of PAGES) {
  test(`E7: with the eye on no number can be read on ${name}, at any size`, async ({ page }) => {
    await eyeOn(page);
    await before?.(page);
    await page.goto(path);
    await then?.(page);
    await expect(page.locator("main [data-big-number]").first()).toBeVisible();
    for (const [width, text] of [[375, "100%"], [1280, "100%"], [375, "200%"]] as const) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
      await page.waitForTimeout(250);
      expect.soft(await readable(page), `${width} px, ${text}`).toEqual([]);
    }
    // The slider's knob would give the number away.
    for (const knob of await page.locator("[data-knob]").all()) await expect(knob).toBeHidden();
    // One finger on the number shows it.
    await page.setViewportSize({ width: 375, height: 700 });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    const number = page.locator("main [data-big-number]").first();
    const b = (await number.boundingBox())!;
    await page.touchscreen.tap(b.x + 20, b.y + 50);
    await expect.poll(() => number.evaluate((el) => [...el.querySelectorAll("*")].every((e) => getComputedStyle(e).filter === "none"))).toBe(true);
  });
}

for (const [name, path, before] of [["Plan", "/plan", null], ["the proposal", "/plan/proposal", handProposal]] as const) {
  test(`E7: with the eye on, a finger shows the bars on ${name}, and the next one chooses`, async ({ page }) => {
    await eyeOn(page);
    await before?.(page);
    await page.goto(path);
    await hideBadge(page);
    const slider = page.getByRole("slider");
    await expect(slider).toBeVisible();
    const count = Number(await slider.getAttribute("max")) + 1;
    const was = await slider.inputValue();
    const other = was === "0" ? count - 1 : 0;
    const blurred = () => page.locator("[data-bar] [data-sensitive]").evaluateAll((els) => els.filter((e) => getComputedStyle(e).filter !== "none").length);
    expect(await blurred()).toBe(count);
    await touch(page, slider, other, count);
    await expect.poll(blurred).toBe(0);
    await expect(slider).toHaveValue(was);
    await touch(page, slider, other, count);
    await expect(slider).toHaveValue(String(other));
  });
}

test("E6: a first finger on 0 answers 0, and a scroll past the slider answers nothing", async ({ page }) => {
  await page.goto("/you/break");
  await hideBadge(page);
  await page.getByRole("radio", { name: "Injury" }).tap();
  const slider = page.getByRole("slider");
  await expect(slider).toHaveAttribute("aria-valuetext", "Not set");
  // A finger that starts on the slider and pulls the page.
  const b = (await slider.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = [b.x + b.width / 22, b.y + b.height / 2];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - i * 15 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(300);
  await expect(slider).toHaveAttribute("aria-valuetext", "Not set");
  await touch(page, slider, 0, 11);
  await expect(slider).toHaveAttribute("aria-valuetext", /^0 of 10/);
  for (const n of [5, 0, 10]) {
    await touch(page, slider, n, 11);
    await expect(slider).toHaveValue(String(n));
  }
});

test("the effort slider in the Log form answers a finger on its first dot, and on the one it stands on", async ({ page }) => {
  await page.goto("/log");
  await hideBadge(page);
  await page.getByRole("radio", { name: "Run", exact: true }).tap();
  const slider = page.getByRole("slider", { name: "How hard was it?" });
  await expect(slider).toBeVisible();
  const start = Number(await slider.inputValue());
  for (const n of [start, 1, 10, 1]) {
    await touch(page, slider, n - 1, 10);
    await expect(slider).toHaveValue(String(n));
  }
});

/** Pairs of neighbours whose text is closer than 2 px, or lies over the other. */
const crowded = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((els) => {
    const boxes = els.filter((e) => e.textContent!.trim() && getComputedStyle(e).visibility === "visible").map((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return { text: e.textContent!.trim(), r: range.getBoundingClientRect(), size: parseFloat(getComputedStyle(e).fontSize) };
    });
    const out = boxes.filter((b) => b.size < 12).map((b) => `${b.text}: ${b.size} px`);
    for (const a of boxes) for (const b of boxes) {
      if (a !== b && a.r.left <= b.r.left && a.r.top < b.r.bottom && b.r.top < a.r.bottom && a.r.right > b.r.left - 2) out.push(`${a.text} | ${b.text}`);
    }
    return out;
  });

test("text at 200 %: the reasons, the dates and the bars' labels stay apart", async ({ page }) => {
  await answer(page, "/pause", { active: null, recent: null });
  for (const [path, selector, ready] of [
    ["/you/break", '[role="radio"] span', "radio"],
    ["/", 'section[aria-label="This week"] li > span:nth-child(2), section li[data-look] > span:nth-child(2)', "listitem"],
    ["/plan", "[data-bar-label]", "slider"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole(ready).first()).toBeVisible();
    for (const [width, text] of [[320, "100%"], [375, "100%"], [375, "200%"], [320, "200%"]] as const) {
      await page.setViewportSize({ width, height: 667 });
      await page.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
      await page.waitForTimeout(150);
      expect(await page.locator(selector).count(), path).toBeGreaterThan(3);
      expect.soft(await crowded(page, selector), `${path}, ${width} px, ${text}`).toEqual([]);
    }
  }
});

test("Tab never puts the focus behind the menu", async ({ page }) => {
  test.slow();
  const paths: [string, ((page: Page) => Promise<unknown>) | null][] = [
    ["/you/break", (p) => p.getByRole("radio", { name: "Injury" }).click()],
    ["/", null], ["/plan", null], ["/log", (p) => p.getByRole("radio", { name: "Run", exact: true }).click()], ["/sessions", null], ["/dashboard", null], ["/you", null], ["/account", null],
  ];
  for (const [path, then] of paths) {
    await page.goto(path);
    await hideBadge(page);
    await page.waitForLoadState("networkidle");
    await then?.(page);
    const behind: string[] = [];
    await page.evaluate(() => { document.querySelector("main")!.scrollTo(0, 0); });
    let first = "";
    for (let i = 0; i < 70; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(() => {
        const el = document.activeElement!;
        const menu = document.querySelector("[data-tab-bar]")!;
        if (!el.closest("main") || el.closest("[role=dialog]")) return null;
        const [b, m] = [el.getBoundingClientRect(), menu.getBoundingClientRect()];
        const name = `${el.tagName} ${el.id || el.getAttribute("aria-label") || el.textContent!.slice(0, 30)}`;
        // One that is taller than the view cannot be whole in it.
        return { name, bad: b.height < m.top - 60 && b.bottom > m.top + 0.5 ? `${name}: ${Math.round(b.top)} to ${Math.round(b.bottom)}, menu ${m.top}` : "" };
      });
      if (!at) continue;
      if (at.name === first) break;
      first ||= at.name;
      if (at.bad) behind.push(at.bad);
    }
    expect.soft(first, path).not.toBe("");
    expect.soft(behind, path).toEqual([]);
  }
});

test("the chosen week's line stands under its number", async ({ page }) => {
  await page.goto("/plan");
  const label = page.locator('[data-bar="chosen"] [data-bar-label]');
  const [text, line] = await label.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.querySelector("span") ?? el);
    return [range.getBoundingClientRect(), (el.querySelector("[data-bar-line]") ?? el).getBoundingClientRect()].map((r) => ({ top: r.top, bottom: r.bottom }));
  });
  expect(line.top).toBeGreaterThanOrEqual(text.bottom - 4);
  expect(line.bottom - line.top).toBeCloseTo(3, 0);
});

test("the break page keeps the reader's place, by keyboard", async ({ page }) => {
  await page.route("**/pause**", (r) =>
    r.request().method() === "GET" || r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: BREAK }),
  );
  await answer(page, "/plans*", { current: null, plans: [] });
  await page.goto("/you/break");
  await page.getByRole("radio", { name: "Travel" }).click();
  await page.getByRole("button", { name: "Start the break" }).focus();
  const focused = () => page.evaluate(() => (document.activeElement === document.body ? "the body" : document.activeElement!.textContent!));
  await page.keyboard.press("Enter");
  await expect.poll(focused).toContain("The break has started");
  await page.getByRole("button", { name: "End break" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(focused).toContain("When the break ends");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Pick up where I left off" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(focused).toContain("The break is over");
});
