import { expect, test, type Locator, type Page } from "@playwright/test";
import { API, LOAD_PROPOSAL, mockApi, PAST_CHATS } from "../mock-api";
import { answer, onPlanDay } from "./every-day-states";
import { COACH_STATES, latest, LONG_ANSWER, LONG_CHANGE } from "./coach-states";
import { sessionCookie } from "./mock-auth";

// Coach and Past chats in a real browser, under a real finger
// (docs/sessions/okt-8.md, C2, C7, C8).

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own sizes");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
  await onPlanDay(page);
});

const hideBadge = (page: Page) => page.addStyleTag({ content: "nextjs-portal { display: none }" }); // the dev server's own

/** A finger that goes through these points, slowly enough not to fling. */
async function finger(page: Page, points: [number, number][], { letGo = true, wait = 16 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: [number, number]) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
  await send("touchStart", points[0]);
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    for (let s = 1; s <= 8; s++) {
      await send("touchMove", [a[0] + ((b[0] - a[0]) * s) / 8, a[1] + ((b[1] - a[1]) * s) / 8]);
      await page.waitForTimeout(wait);
    }
  }
  if (letGo) await send("touchEnd");
  return () => send("touchEnd");
}

const messages = (page: Page) => page.getByTestId("messages");
const hint = (page: Page) => page.getByTestId("pull-hint");
const isNew = (page: Page) => expect(page.getByRole("button", { name: /Am I improving/ }).and(page.locator(".bg-surface"))).toBeVisible();

async function openChat(page: Page) {
  await latest(page, LONG_ANSWER);
  await page.goto("/coach");
  await hideBadge(page);
  await expect(page.getByRole("region", { name: "Where it comes from" })).toBeVisible();
  await messages(page).evaluate((el) => (el.scrollTop = el.scrollHeight)); // it is taller than the room, so it opens where it starts
  await expect(hint(page)).toBeInViewport();
  await page.waitForTimeout(300); // the list lies still
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`C2: a pull up says what it does, and starts a new chat on the release (motion: ${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await openChat(page);
    const rest = (await messages(page).boundingBox())!.y;
    await expect(hint(page)).toHaveText("Pull up for a new chat");
    const letGo = await finger(page, [[190, 440], [190, 250]], { letGo: false });
    await expect(hint(page)).toHaveText("Let go for a new chat");
    await expect(hint(page)).toBeInViewport({ ratio: 1 });
    const lifted = rest - (await messages(page).boundingBox())!.y;
    if (reducedMotion === "reduce") expect(lifted).toBe(0);
    else expect(lifted).toBeCloseTo(104, 0);
    await expect(page.getByTestId("pull-ring")).toBeVisible({ visible: reducedMotion !== "reduce" });
    await expect(page.getByRole("region", { name: "Where it comes from" })).toBeVisible(); // still here
    await letGo();
    await isNew(page);
    await expect.poll(async () => (await messages(page).boundingBox())!.y).toBeLessThanOrEqual(rest + 1);
  });
}

test("C2: no new chat short of the end of the pull, after a pull back, or from a scroll", async ({ page }) => {
  await openChat(page);
  const stays = () => expect(page.getByRole("region", { name: "Where it comes from" })).toBeAttached();
  await finger(page, [[190, 440], [190, 330]]);
  await stays();
  await finger(page, [[190, 440], [190, 240], [190, 400]]);
  await stays();
  await finger(page, [[60, 440], [300, 420]]); // sideways
  await stays();
  // A long drag that begins above the end scrolls to the end, and stops there.
  await messages(page).evaluate((el) => (el.scrollTop = 0));
  await page.waitForTimeout(300);
  await finger(page, [[190, 480], [190, 100]]);
  await stays();
  // Flings to the end, each on the heels of the one before: the list still rolls.
  await messages(page).evaluate((el) => (el.scrollTop = 0));
  for (let i = 0; i < 4; i++) await finger(page, [[190, 480], [190, 200]], { wait: 2 });
  await page.waitForTimeout(400);
  await expect(messages(page)).toBeVisible();
  await isOld(page);
});

/** Not a new chat: the messages are there. */
const isOld = (page: Page) => expect(page.getByText("Can you help me with this week?")).toBeAttached();

test("C2: no pull while the field has focus or text, or while an answer comes", async ({ page }) => {
  await openChat(page);
  const field = page.getByLabel("Message");
  await field.focus();
  await page.waitForTimeout(300);
  await finger(page, [[190, 440], [190, 240]]);
  await isOld(page);
  await field.fill("Half a mess");
  await field.blur();
  await page.waitForTimeout(300);
  await expect(hint(page)).toHaveCount(0);
  await finger(page, [[190, 400], [190, 200]]);
  await isOld(page);
  await page.route(`${API}/chat`, () => {}); // the answer never comes
  await field.press("Enter");
  await field.blur();
  await page.waitForTimeout(400);
  await finger(page, [[190, 440], [190, 240]]);
  await isOld(page);
});

test("C6: a pull asks first when messages are not saved", async ({ page }) => {
  await answer(page, "/chat", {
    reply: "Not stored.", history: [{ role: "user", content: "Hi" }, { role: "assistant", content: [{ type: "text", text: "Not stored." }] }],
    conversation_id: "x", logged_sessions: [], saved: false, stored: false,
  });
  await page.goto("/coach");
  await page.getByRole("button", { name: /Am I improving/ }).tap();
  await expect(page.getByText("Not stored.")).toBeVisible();
  await page.waitForTimeout(300);
  await finger(page, [[190, 400], [190, 200]]);
  await expect(page.getByRole("alertdialog", { name: "New chat" })).toBeVisible();
  await expect(page.getByText("Not stored.")).toBeVisible();
});

test("C7: a finger opens an old chat, and a message sent in it goes to that chat", async ({ page }) => {
  await latest(page, LONG_ANSWER);
  await page.goto("/coach");
  await page.getByRole("link", { name: "Past chats" }).tap();
  await expect(page).toHaveURL(/\/coach\/chats$/);
  const old = PAST_CHATS.at(-1)!;
  await page.getByRole("link", { name: new RegExp(old.title.slice(0, 20)) }).tap();
  await expect(page).toHaveURL(/\/coach$/);
  await expect(page.getByText(`Sample answer to: ${old.title}`)).toBeVisible();
  await expect(page.getByRole("region", { name: "Where it comes from" })).toHaveCount(0);
  const sent = page.waitForRequest((r) => r.url() === `${API}/chat`);
  await page.getByLabel("Message").tap();
  await page.getByLabel("Message").fill("One more thing");
  await page.getByRole("button", { name: "Send" }).tap();
  expect((await sent).postDataJSON()).toMatchObject({ message: "One more thing", conversation_id: old.conversation_id });
});

test("N1: a Ctrl click on a past chat opens that chat in the new tab, and leaves nothing behind here", async ({ page, context }) => {
  await latest(page, LONG_ANSWER);
  await page.goto("/coach/chats");
  const old = PAST_CHATS[3];
  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: new RegExp(old.title.replace("?", "\\?")) }).click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  // The mock of the API is a page's own: load the address of the tab with it.
  const address = tab.url();
  await tab.close();
  expect(address).toContain(`/coach?chat=${old.conversation_id}`);
  expect(await page.evaluate(() => sessionStorage.getItem("treningsagent.openChat"))).toBeNull();
  await page.goto(address);
  await expect(page.getByText(`Sample answer to: ${old.title}`)).toBeVisible();
  await expect(page).toHaveURL(/\/coach$/);
});

test("the pencil on Past chats starts a new chat", async ({ page }) => {
  await latest(page, LONG_ANSWER);
  await page.goto("/coach/chats");
  await page.getByRole("link", { name: "New chat" }).tap();
  await expect(page).toHaveURL(/\/coach$/);
  await isNew(page);
  await expect(page.getByRole("region", { name: "Where it comes from" })).toHaveCount(0);
});

/** A finger at the middle and near each edge hits the control, not something over it. */
const uncovered = (target: Locator) =>
  target.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return [0.5, 0.05, 0.95].every((f) => {
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height * f);
      return hit !== null && (hit === el || el.contains(hit));
    });
  });

for (const [name, reply, region] of [
  ["a plan", { reply: "Here is a plan.", proposals: [LOAD_PROPOSAL] }, /^Proposed plan/],
  ["a change", { reply: "Here is a change.", change_proposals: [LONG_CHANGE] }, /^Proposed change/],
] as const) {
  test(`C8: Accept is in view at 375x667 wherever the card of ${name} is in view`, async ({ page }) => {
    await latest(page, reply);
    await page.goto("/coach");
    await hideBadge(page);
    const card = page.getByRole("region", { name: region });
    const accept = card.getByRole("button", { name: "Accept" });
    await expect(accept).toBeVisible();
    // Every step of the way from the card's own top to the end of the messages.
    const steps = await messages(page).evaluate((el) => {
      const top = el.querySelector("section")!.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      const last = el.scrollHeight - el.clientHeight;
      return Array.from({ length: 9 }, (_, i) => Math.min(top, last) + ((last - Math.min(top, last)) * i) / 8);
    });
    for (const top of steps) {
      await messages(page).evaluate((el, y) => (el.scrollTop = y), top);
      const inView = await card.evaluate((el) => {
        const box = el.closest('[data-testid="messages"]')!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
      });
      if (inView < 100) continue; // only its edge
      await expect(accept, `scrolled to ${Math.round(top)}`).toBeInViewport({ ratio: 1 });
      expect(await uncovered(accept), `scrolled to ${Math.round(top)}`).toBe(true);
    }
    // The last control above the bar can come clear of it by keyboard.
    const more = card.getByRole("button", { name: "Ask for something else" });
    await messages(page).evaluate((el) => (el.scrollTop = 0));
    await more.focus();
    await expect.poll(() => uncovered(more)).toBe(true);
    await more.tap();
    await expect(page.getByLabel("Message")).toBeFocused();
  });
}

for (const state of COACH_STATES["/coach"]) {
  test(`${state.name}: nothing is wider than the screen, and the field stays above the menu and the keyboard, at 320 px and with text at 200 %`, async ({ page }) => {
    await state.before?.(page);
    await page.goto("/coach");
    await hideBadge(page);
    await state.reach(page);
    // The text about data has no message box: its button is what stays above the menu. With large
    // text on a phone the whole step scrolls to it.
    const step = (await page.getByTestId("data-step-words").count()) > 0;
    const words = step ? page.getByTestId("data-step-words") : messages(page);
    for (const [width, height, text] of [[320, 568, "100%"], [375, 667, "200%"], [320, 568, "200%"], [1280, 800, "200%"]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
      await page.waitForTimeout(150);
      const at = `${width} px, text ${text}`;
      const wide = await words.evaluate((box) => {
        const edge = document.documentElement.clientWidth + 1;
        const over = Math.max(document.documentElement.scrollWidth - edge + 1, box.scrollWidth - box.clientWidth);
        if (over <= 0) return [];
        const out = [...box.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > edge && !e.closest(".sr-only"));
        return [`${over} px`, ...out.slice(0, 4).map((e) => `${e.tagName} "${e.textContent?.slice(0, 40)}"`)];
      });
      expect.soft(wide, at).toEqual([]);
      const field = step ? page.getByRole("button", { name: "I understand" }) : page.getByLabel("Message");
      if (step && text === "200%" && width < 1024) await field.scrollIntoViewIfNeeded();
      await expect.soft(field, at).toBeInViewport({ ratio: 1 });
      const menu = await page.evaluate(() => {
        const m = document.querySelector("[data-tab-bar]")!;
        return getComputedStyle(m).display === "none" || innerWidth >= 768 ? innerHeight : m.getBoundingClientRect().top;
      });
      const b = (await field.boundingBox())!;
      expect.soft(b.y + b.height, at).toBeLessThanOrEqual(menu + 0.5);
      // Room is left to read in, unless a question asks for an answer first.
      if (!(await page.getByRole("alertdialog").count())) expect.soft((await words.boundingBox())!.height, at).toBeGreaterThanOrEqual(80);
    }
  });
}

test("the last message and the field stay above the phone's keyboard, at 320 px and with text at 200 %", async ({ page }) => {
  await openChat(page);
  // A phone's keyboard makes the visible part of the window smaller, not the window.
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { configurable: true, get: () => window.innerHeight - 260 });
  });
  for (const [width, text] of [[375, "100%"], [320, "100%"], [320, "200%"]] as const) {
    await page.setViewportSize({ width, height: 667 });
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
    await page.getByLabel("Message").focus();
    await page.evaluate(() => window.visualViewport!.dispatchEvent(new Event("resize")));
    await page.waitForTimeout(200);
    const visible = 667 - 260;
    const field = (await page.getByLabel("Message").boundingBox())!;
    expect.soft(field.y, `${width}, ${text}`).toBeGreaterThanOrEqual(0);
    expect.soft(field.y + field.height, `${width}, ${text}`).toBeLessThanOrEqual(visible);
    expect.soft((await messages(page).boundingBox())!.height, `${width}, ${text}: room for the last message`).toBeGreaterThanOrEqual(80);
    // The words themselves, and not only the list: the end of the last message fills it.
    const seen = await messages(page).evaluate((el) => {
      const [box, last] = [el, el.querySelector("ol > li:last-child")!].map((x) => x.getBoundingClientRect());
      return { words: Math.min(box.bottom, last.bottom) - Math.max(box.top, last.top), below: box.bottom - last.bottom };
    });
    expect.soft(seen.words, `${width}, ${text}: the last message is in view`).toBeGreaterThanOrEqual(64);
    expect.soft(seen.below, `${width}, ${text}: nothing but the list's own space under it`).toBeLessThanOrEqual(25); // 0.75rem, at 200 %
    const end = await messages(page).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    expect.soft(end, `${width}, ${text}: at the end`).toBeLessThanOrEqual(1);
    await page.getByLabel("Message").blur();
    await page.waitForTimeout(200);
  }
});
