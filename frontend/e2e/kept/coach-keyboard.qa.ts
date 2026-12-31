import type { Page } from "@playwright/test";
import { answer, onPlanDay } from "../layout/every-day-states";
import { latest, LONG_ANSWER } from "../layout/coach-states";
import { expect, test } from "../qa/harness";

// Coach with the phone's keyboard open (lib/chat-scroll.ts): a long answer opens where it starts, a tap in
// the field keeps the reader's place, and only someone who was at the end follows the end. Only a browser
// has a real room to scroll in. Playwright has no on-screen keyboard, so the visible height is made smaller,
// as iOS does. The API is a mock, so leave QA_REAL_API out:
//   QA_DIR=e2e/kept npx playwright test -c playwright.qa.config.ts coach-keyboard

const KEYBOARD = 260;
const area = (page: Page) => page.getByTestId("messages");
const field = (page: Page) => page.getByLabel("Message");

/** Where the last message starts and ends, from the top of the messages area, and how tall that is. */
const place = (page: Page) =>
  area(page).evaluate((el) => {
    const [box, last] = [el, el.querySelector("ol > li:last-child")!].map((e) => e.getBoundingClientRect());
    return { start: Math.round(last.top - box.top), end: Math.round(last.bottom - box.top), room: Math.round(box.height), scroll: Math.round(el.scrollTop) };
  });

async function keyboard(page: Page, open: boolean) {
  if (open) await field(page).tap();
  else await field(page).blur();
  await page.evaluate((px) => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => window.innerHeight - px });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, open ? KEYBOARD : 0);
  await page.waitForTimeout(400);
}

test("Coach keeps the reader's place when the keyboard opens", async ({ page }, info) => {
  test.skip(info.project.name !== "375", "a phone's keyboard");
  await onPlanDay(page);
  await latest(page, LONG_ANSWER);
  await page.goto("/coach");
  const sources = page.getByRole("region", { name: "Where it comes from" });
  await expect(sources).toBeVisible();
  const replies = page.getByRole("group", { name: "Quick replies" });

  await test.step("an answer taller than the room opens where it starts", async () => {
    const { start, end, room } = await place(page);
    expect(end - start).toBeGreaterThan(room);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThan(40);
    await expect(replies).toBeVisible();
  });

  await test.step("a tap in the field keeps the place, and the quick replies make room", async () => {
    await area(page).evaluate((el) => (el.scrollTop += 150));
    await page.waitForTimeout(100);
    const before = await place(page);
    await keyboard(page, true);
    expect((await place(page)).start).toBe(before.start);
    await expect(replies).toBeHidden();
    const box = (await field(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(667 - KEYBOARD);
    await keyboard(page, false);
    expect((await place(page)).start).toBe(before.start);
    await expect(replies).toBeVisible();
  });

  await test.step("one who has read to the end stays at the end", async () => {
    await area(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
    await page.waitForTimeout(100);
    await keyboard(page, true);
    const { end, room } = await place(page);
    expect(room - end).toBeGreaterThanOrEqual(0);
    expect(room - end).toBeLessThan(60);
  });

  await test.step("a short answer stands right above the field, with the keyboard open", async () => {
    await answer(page, "/chat", { reply: "Yes, keep it easy.", history: [{ role: "user", content: "Easy?" }, { role: "assistant", content: [{ type: "text", text: "Yes, keep it easy." }] }], conversation_id: "00000000-0000-0000-0000-0000000000c1", logged_sessions: [] });
    await field(page).fill("Easy?");
    await field(page).press("Enter");
    await expect(page.getByText("Yes, keep it easy.")).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(200);
    const { end, room } = await place(page);
    expect(room - end).toBeGreaterThanOrEqual(0);
    expect(room - end).toBeLessThan(60);
    await keyboard(page, false);
  });

  await test.step("also after a tap on Send, which closes the keyboard", async () => {
    await field(page).fill("And tomorrow?");
    await page.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(page.getByText("Yes, keep it easy.")).toHaveCount(2);
    await expect(page.getByTestId("pull-hint")).toBeInViewport({ ratio: 1 }); // the menu is back, and the line under the answer
    const { end, room } = await place(page);
    expect(room - end).toBeGreaterThanOrEqual(0);
    expect(room - end).toBeLessThan(80);
  });

  await test.step("back from another page, Coach is not at the top of the chat", async () => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plan" }).tap();
    await expect(page).toHaveURL(/\/plan$/);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coach" }).tap();
    await expect(page.getByTestId("messages").locator("ol > li").last()).toBeInViewport();
  });
});
