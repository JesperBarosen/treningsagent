// From Start to the summary, and Log, with a real finger, a real keyboard and
// real pixels: what a test without a layout can't see.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PALETTE_IDS } from "@/lib/palettes";
import { mockApi, PLAN } from "../mock-api";
import { answer } from "./every-day-states";
import { sessionCookie } from "./mock-auth";
import { EASY, INTERVALS, LOG_STATES, NOW, over, seedLive, SESSION_STATES, takeSaves } from "./session-states";
import { faults } from "./sweep";

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
});

const open = async (page: Page, path: string) => {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.querySelectorAll("nextjs-portal").forEach((el) => el.remove()));
};

/** One real touch in the middle, where nothing waits for the element to be ready. */
async function touch(page: Page, el: Locator) {
  await expect(page.locator("[data-leaving], [data-settling]")).toHaveCount(0);
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
}
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const focused = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? "the body" : (document.activeElement!.getAttribute("aria-label") ?? document.activeElement!.textContent!)));
const level = (page: Page) => page.locator("[data-level]").evaluate((el) => Math.round((el.getBoundingClientRect().height / innerHeight) * 100));

/** Today with a run to start. */
async function onToday(page: Page) {
  const run = { ...PLAN.sessions[0], id: 700, date: "2026-11-25", sport: "running", template_id: null, title: "Easy run", target: EASY, state: "today", status: "planned", session_id: null, done: null };
  await page.clock.setFixedTime(new Date(NOW));
  await answer(page, "/plans*", { current: { ...PLAN, sessions: [run] }, plans: [] });
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`one thing becomes the next, each with one touch (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await onToday(page);
    const sent = await takeSaves(page);
    await open(page, "/");
    // Whatever is laid over the page while things move.
    await page.evaluate(() => {
      const seen: string[] = ((window as never as { seen: string[] }).seen = []);
      new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach((n) => n instanceof HTMLElement && ["cover", "leaving"].forEach((k) => k in n.dataset && seen.push(k))))).observe(document.body, { childList: true, subtree: true });
    });
    await touch(page, button(page, "Start session"));
    await expect(page.getByText("minutes so far")).toBeVisible();
    await expect(page.locator("[data-cover]")).toHaveCount(0);
    expect(await level(page)).toBe(0);
    await page.clock.setFixedTime(new Date(NOW + 41 * 60_000));
    await expect.poll(() => level(page)).toBe(100);

    await touch(page, button(page, "Finish"));
    await expect(page.getByRole("heading", { name: "How hard was it?" })).toBeFocused();
    await expect.poll(() => level(page)).toBe(40);
    // The seventh dot, by finger.
    await expect(page.locator("[data-settling]")).toHaveCount(0);
    const slider = page.getByRole("slider", { name: "How hard was it?" });
    const b = (await slider.boundingBox())!;
    await page.touchscreen.tap(b.x + (b.width * 6.5) / 10, b.y + b.height / 2);
    await expect(slider).toHaveValue("7");
    await expect.poll(() => level(page)).toBe(70);

    await touch(page, button(page, "Save"));
    await expect(page.getByRole("heading", { name: "Run, done" })).toBeFocused();
    await expect.poll(() => level(page)).toBe(100);
    expect(sent).toEqual([{ sport: "running", date: "2026-11-25", duration_min: 41, effort: 7, notes: null, distance_km: 8, planned_id: 700 }]);
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    expect(await page.evaluate(() => (window as never as { seen: string[] }).seen)).toEqual(reducedMotion === "reduce" ? [] : ["cover", "leaving", "leaving"]);
    await expect(page.locator("[data-scene]")).toHaveCSS("opacity", "1");

    await touch(page, page.getByRole("link", { name: "Done" }));
    await expect(button(page, "Start session")).toBeVisible();
    await expect(page.locator("[data-tab-bar]")).toBeVisible();
  });
}

for (const [name, seed] of [
  ["Finish", { min: 41 }],
  ["End", { target: INTERVALS, min: 20, live: { index: 4, stepStartedAt: NOW - 30_000 } }],
] as const) {
  test(`a double tap on ${name} answers nothing on the next screen, and takes no focus`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" }); // the next screen stands still at once: the worst case
    await seedLive(page, seed);
    const sent = await takeSaves(page);
    await open(page, "/session");
    const b = (await button(page, name).boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height * 0.8]; // where the thumb has a button of both screens under it
    await page.touchscreen.tap(x, y);
    await expect(page.getByRole("heading", { name: "How hard was it?" })).toBeVisible({ timeout: 400 });
    // The second tap would land on a button: the test is worth nothing without that.
    const under = await page.evaluate(([x, y]) => [...document.querySelectorAll("[data-scene] button")].filter((el) => { const r = el.getBoundingClientRect(); return x > r.left && x < r.right && y > r.top && y < r.bottom; }).map((el) => el.textContent), [x, y]);
    expect(under).toEqual([name === "Finish" ? "Don't log it" : "Save"]);
    await page.touchscreen.tap(x, y);
    await expect(page.getByRole("heading", { name: "How hard was it?" })).toBeFocused();
    await page.waitForTimeout(700);
    expect(sent).toHaveLength(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "How hard was it?" })).toBeFocused();
    // After that moment they work, with one touch.
    await touch(page, button(page, "Save"));
    await expect(page.getByRole("link", { name: "Done" })).toBeVisible();
    expect(sent).toHaveLength(1);
  });
}

test("a double tap on the button for the next step takes one step", async ({ page }) => {
  await seedLive(page, { target: INTERVALS, min: 5, live: { index: 0, stepStartedAt: NOW - 30_000 } });
  await open(page, "/session");
  const step = page.getByTestId("step-label");
  await expect(step).toHaveText("Warm-up");
  const b = (await button(page, /^Start rep 1/).boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  await expect(step).toHaveText(/^Rep 1/);
  await page.waitForTimeout(600);
  await expect(step).toHaveText(/^Rep 1/);
  await page.touchscreen.tap(x, y);
  await expect(step).not.toHaveText(/^Rep 1/);
});

// Next keeps a page you leave in the document, hidden and with its state.
test("after a session logged by hand and Done, the menu is back and Log is a new form", async ({ page }) => {
  const sent = await takeSaves(page);
  await open(page, "/log");
  const save = page.getByRole("button", { name: /^Save/ });
  for (const n of [1, 2]) {
    await page.getByRole("radio", { name: "Run" }).click();
    await page.getByLabel(/^Distance/).fill("5");
    await page.getByLabel(/^Time/).fill("30");
    await save.click();
    await expect(page.locator("[data-moment-full]")).toBeVisible();
    await expect(page.locator("[data-tab-bar]")).toBeHidden();
    await page.getByRole("link", { name: "Done" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("[data-tab-bar]")).toBeVisible();
    expect(sent).toHaveLength(n);
    if (n === 1) await page.locator('a[href="/log"]:visible').first().click();
    if (n === 1) await expect(page).toHaveURL(/\/log$/);
  }
});

test("a save that is answered after you left Log does not take the menu away", async ({ page }) => {
  let answerNow = () => {};
  await takeSaves(page, { wait: new Promise((r) => (answerNow = r)) });
  await open(page, "/log");
  await page.getByRole("radio", { name: "Run" }).click();
  await page.getByLabel(/^Distance/).fill("5");
  await page.getByLabel(/^Time/).fill("30");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(button(page, "Saving…")).toBeVisible();
  await page.locator("[data-tab-bar]").getByRole("link", { name: "Today" }).click();
  await expect(page).toHaveURL(/\/$/);
  answerNow();
  // The summary comes in the hidden page.
  await expect(page.locator("[data-moment]")).toBeAttached();
  await expect(page.locator("[data-tab-bar]")).toBeVisible();
});

test("two touches on Save send one session", async ({ page }) => {
  await seedLive(page, { min: 41, live: over() });
  let answerNow = () => {};
  const sent = await takeSaves(page, { wait: new Promise((r) => (answerNow = r)) });
  await open(page, "/session");
  const save = button(page, "Save");
  await save.scrollIntoViewIfNeeded();
  const b = (await save.boundingBox())!;
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await expect(button(page, "Saving…")).toBeVisible();
  await touch(page, button(page, "Saving…"));
  answerNow();
  await expect(page.getByRole("link", { name: "Done" })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("a save that failed waits on the phone, and Try again is in view, also after a reload", async ({ page }) => {
  await seedLive(page, { min: 41, live: over() });
  const sent = await takeSaves(page, { fails: 1 });
  await open(page, "/session");
  await touch(page, button(page, "Save"));
  await expect(page.getByText(/Couldn't save it/)).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Try again")).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(page.getByText(/Couldn't save it/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await touch(page, button(page, "Try again"));
  await expect(page.getByRole("link", { name: "Done" })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test("the keyboard alone: the focus is never lost from a run to its summary", async ({ page }) => {
  await seedLive(page, { target: INTERVALS, min: 20, live: { index: 4, stepStartedAt: NOW - 30_000 } });
  await takeSaves(page);
  await open(page, "/session");
  const press = async (name: string | RegExp, then: string | RegExp) => {
    await button(page, name).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page), String(name)).toMatch(then);
  };
  await press("+30 s", /\+30 s/);
  await press("Start rep 3 now", "Rep done"); // +30 s has nothing to add to now, and stays where it is
  await expect(button(page, "+30 s")).toHaveAttribute("aria-disabled", "true");
  await press("Pause", "Carry on");
  await press("Carry on", "Pause");
  await press("End", "How hard was it?");
  await press("Add distance", /^$/);
  await expect(page.getByLabel("Distance (km)")).toBeFocused();
  await page.keyboard.type("4,2");
  await press("Save", /done/);
  // Tab stays on the summary: nothing behind it, and never under the button at the bottom.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const el = document.activeElement!;
      const bar = document.querySelector('a[href="/"].w-full')!.parentElement!;
      return { inside: el === document.body || !!el.closest("[data-moment-full]"), hidden: !bar.contains(el) && el.closest("[data-moment-full]") && el.getBoundingClientRect().bottom > bar.getBoundingClientRect().top + 1, name: el.textContent };
    });
    expect(at.inside, String(at.name)).toBe(true);
    expect(at.hidden, String(at.name)).toBeFalsy();
  }
});

/** Numbers that a passer-by could read: marked neither themselves nor by what is around them. */
const readable = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const walker = document.createTreeWalker(document.querySelector("[data-moment-full], main")!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (!/\d/.test(n.textContent!) || el.closest("[data-sensitive], .sr-only, [data-discreet-hide]") || !el.checkVisibility()) continue;
      out.push(n.textContent!.trim());
    }
    for (const el of document.querySelectorAll<HTMLInputElement>("[data-moment-full] input:not([type=range]), main input:not([type=range]):not([type=date])")) if (/\d/.test(el.value) && !el.closest("[data-sensitive]")) out.push(el.value);
    const show = document.querySelector("[data-moment-full] [data-knob], main [data-knob]");
    if (show && show.checkVisibility({ visibilityProperty: true })) out.push("the knob");
    return out;
  });

test("the eye hides every number, from the run to the summary and in Log", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("treningsagent.discreet", "on"));
  await seedLive(page, { min: 41 });
  await takeSaves(page);
  await open(page, "/session");
  await expect(page.getByText("minutes so far")).toBeVisible();
  expect(await readable(page)).toEqual([]);
  // The largest text is blurred by its own size, or it would still be read.
  const blur = await page.locator("[data-big-number=full] [data-large]").first().evaluate((el) => parseFloat(getComputedStyle(el).filter.match(/blur\((.+)px\)/)?.[1] ?? "0"));
  expect(blur).toBeGreaterThan(60);
  await button(page, "Finish").click();
  await expect(page.getByRole("heading", { name: "How hard was it?" })).toBeVisible();
  expect(await readable(page)).toEqual([]);
  await expect(page.locator("[data-level]")).toHaveCSS("visibility", "hidden"); // its height is the answer
  // One tap shows the number, the next ones work as usual.
  await touch(page, page.locator("[data-big-number=full]"));
  await expect(page.locator("[data-big-number=full] > span").first()).toHaveCSS("filter", "none");
  await button(page, "Save").click();
  await expect(page.getByText(/km this week/)).toBeVisible();
  expect(await readable(page)).toEqual([]);

  await open(page, "/log");
  await page.getByRole("radio", { name: "Run", exact: true }).click();
  await page.getByLabel("Distance (km)").fill("8");
  await page.getByLabel("Time (min)").fill("46");
  expect((await readable(page)).filter((t) => t !== "8" && t !== "46")).toEqual([]);
  await expect(page.getByLabel("Distance (km)")).toHaveCSS("filter", /blur/);
});

test("text at 200 % and a narrow phone: nothing is cut, lies over its neighbour or stays out of reach", async ({ page }) => {
  test.slow();
  for (const [path, states] of [["/session", SESSION_STATES], ["/log", LOG_STATES]] as const) {
    for (const s of states) {
      const context = await page.context().browser()!.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url() === "about:blank" ? "http://localhost" : page.url()).origin });
      const p = await context.newPage();
      const base = test.info().project.use.baseURL!;
      const { name, value } = sessionCookie();
      await context.addCookies([{ name, value, url: base }]);
      await mockApi(p);
      await s.before?.(p);
      await open(p, base + path);
      await s.reach(p);
      for (const [width, text] of [[320, "100%"], [375, "200%"], [320, "200%"]] as const) {
        await p.setViewportSize({ width, height: 667 });
        await p.evaluate((t) => { document.documentElement.style.fontSize = t; }, text);
        await p.waitForTimeout(700);
        const wrong = await p.evaluate(() => {
          const box = document.querySelector<HTMLElement>("[data-workout-scroll], [data-moment-scroll]") ?? document.querySelector<HTMLElement>("main")!;
          const out: string[] = [];
          if (box.scrollWidth > box.clientWidth) out.push(`sideways: ${box.scrollWidth} in ${box.clientWidth}`);
          const seen = [...box.querySelectorAll<HTMLElement>("*")].filter((e) => !e.closest(".sr-only, [aria-hidden=true] .invisible, .sticky, .overflow-x-auto") && e.checkVisibility({ visibilityProperty: true }) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
          // Line by line, and only what its box shows.
          const boxes = seen.flatMap((e) => {
            const range = document.createRange();
            range.selectNodeContents(e);
            const line = parseFloat(getComputedStyle(e).lineHeight);
            const clip = [e, e.parentElement!].filter((x) => getComputedStyle(x).overflowY !== "visible").map((x) => x.getBoundingClientRect());
            return [...range.getClientRects()].map((r) => {
              // A big number's line is lower than its font.
              const trim = line ? Math.max(0, r.height - line) / 2 : 0;
              return { text: e.textContent!.trim().slice(0, 30), e, l: Math.max(r.left, ...clip.map((c) => c.left)), r: Math.min(r.right, ...clip.map((c) => c.right)), t: Math.max(r.top + trim, ...clip.map((c) => c.top)), b: Math.min(r.bottom - trim, ...clip.map((c) => c.bottom)) };
            }).filter((x) => x.r - x.l > 1 && x.b - x.t > 1);
          });
          for (const b of boxes) if (b.r > innerWidth + 1 && !b.e.closest(".truncate")) out.push(`cut: ${b.text}`);
          for (const a of boxes) for (const b of boxes) {
            if (a === b || a.e.contains(b.e) || b.e.contains(a.e)) continue;
            if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3 && a.text < b.text) out.push(`${a.text} | ${b.text}`);
          }
          return out;
        });
        expect.soft(wrong, `${path}, ${s.name}, ${width} px, ${text}`).toEqual([]);
      }
      await context.close();
    }
  }
});

test("the level: text on it is 4.5:1 at every height, in all eight palettes", async ({ page }) => {
  test.slow();
  await seedLive(page, { min: 10 });
  await open(page, "/session");
  for (const id of PALETTE_IDS) {
    await page.evaluate((p) => document.documentElement.setAttribute("data-palette", p), id);
    for (const share of [10, 35, 60, 85, 100]) {
      await page.locator("[data-level]").evaluate((el, s) => { (el as HTMLElement).style.setProperty("height", `${s}%`, "important"); }, share);
      expect.soft((await faults(page)).filter((f) => f.startsWith("contrast")), `${id}, ${share} %`).toEqual([]);
    }
  }
});

test("the three screens are as dark in light mode as in dark mode", async ({ page }) => {
  await seedLive(page, { min: 41 });
  await open(page, "/session");
  const ground = () => page.locator("[data-moment-full]").evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await ground();
  await page.emulateMedia({ colorScheme: "light" });
  expect(await ground()).toEqual(dark);
});

test("Log, a run by finger and by keys: the first touch counts, and the focus stays", async ({ page }) => {
  const sent = await takeSaves(page);
  await open(page, "/log");
  const run = page.getByRole("radio", { name: "Run", exact: true });
  await touch(page, run);
  await expect(run).toHaveAttribute("aria-checked", "true");
  await expect(run).toBeFocused(); // the large tile became the small one
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Run, today");
  const km = page.getByLabel("Distance (km)");
  await km.fill("8,2");
  await touch(page, button(page, "More distance"));
  await expect(km).toHaveValue("8.7");
  await km.press("ArrowDown");
  await expect(km).toHaveValue("8.2");
  const time = page.getByLabel("Time (min)");
  await time.fill("46");
  await touch(page, button(page, "More time"));
  await expect(time).toHaveValue("47");
  await expect(page.getByText("5:44 per km")).toBeVisible();
  await page.getByRole("slider", { name: "How hard was it?" }).press("ArrowLeft");
  await touch(page, button(page, "Save the run"));
  await expect(page.getByRole("heading", { name: "Run, done" })).toBeFocused();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ sport: "running", duration_min: 47, effort: 4, distance_km: 8.2 });
  // Behind the summary there is nothing to Tab to.
  await expect(page.getByTestId("log-form")).toBeHidden();
  await touch(page, button(page, "Log another"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Log a session");
  await expect.poll(() => focused(page)).not.toBe("the body");
});

for (const [width, height, zoom] of [[375, 667, 1], [320, 568, 1], [320, 300, 2]])
  test(`Log at ${width}x${height}, text at ${zoom * 100} %: Save never covers what has the focus`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, "/log");
    await page.addStyleTag({ content: `html { font-size: ${zoom * 100}% !important }` });
    await page.getByRole("radio", { name: "Run", exact: true }).click();
    await expect(page.getByLabel("Time (min)", { exact: true })).toBeAttached();
    const covered: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const bar = document.querySelector('[data-testid="form-submit"]')!;
        if (bar.contains(el)) return "end";
        const [a, b] = [el.getBoundingClientRect(), bar.getBoundingClientRect()];
        const name = el.getAttribute("aria-label") ?? el.id ?? el.textContent;
        return el.closest("main") && getComputedStyle(bar).position === "sticky" && a.bottom > b.top + 1 && a.top < b.bottom ? `${name} (${Math.round(a.top)} to ${Math.round(a.bottom)}, bar at ${Math.round(b.top)})` : "";
      });
      if (at === "end") break;
      if (at) covered.push(at);
    }
    expect(covered).toEqual([]);
  });

test("the workout: 44 px for the set's type, nothing behind it takes the focus, and it comes back to its button", async ({ page }) => {
  await open(page, "/log");
  await page.getByRole("radio", { name: "Strength" }).click();
  const workout = page.getByTestId("workout-screen");
  const type = (await workout.getByRole("combobox", { name: "Set 1 type" }).first().boundingBox())!;
  expect(type.width).toBeGreaterThanOrEqual(44);
  expect(type.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !document.activeElement!.closest("main, [data-tab-bar]"))).toBe(true);
  await workout.getByRole("button", { name: "Hide workout" }).click();
  await expect(button(page, "Resume")).toBeFocused();
});
