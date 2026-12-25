import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockApi } from "../mock-api";
import { answer, BREAK, EVERY_DAY_STATES, handProposal, ON_BREAK, onPlanDay } from "./every-day-states";
import { sessionCookie } from "./mock-auth";

// Today, Plan, the proposal and Take a break (docs/sessions/okt-8.md, E4 to E7).

async function signIn(page: Page, baseURL: string) {
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL }]);
  await mockApi(page);
}
test.beforeEach(({ page, baseURL }) => signIn(page, baseURL!));

const only375 = (info: { project: { name: string } }) => test.skip(info.project.name !== "phone-375x667", "sets its own sizes");

/** A finger at the middle and near each edge hits the control, not something over it. */
async function isUncovered(target: Locator) {
  return target.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return [0.5, 0.05, 0.95].every((f) => {
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height * f);
      return hit !== null && (hit === el || el.contains(hit));
    });
  });
}

test("E4: Accept is in view on a proposal without scrolling, at every phone size", async ({ page }, info) => {
  only375(info);
  await onPlanDay(page);
  await handProposal(page);
  for (const size of [{ width: 375, height: 667 }, { width: 375, height: 844 }, { width: 320, height: 568 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    await page.goto("/plan/proposal");
    await page.addStyleTag({ content: "nextjs-portal { display: none }" }); // the dev server's own badge
    const accept = page.getByRole("button", { name: "Accept" });
    await expect(accept).toBeInViewport({ ratio: 1 });
    expect(await isUncovered(accept), `${size.width}x${size.height}`).toBe(true);
    // And still there at the end of the plan, with the last day clear of it.
    await page.evaluate(() => {
      document.querySelector("main")!.scrollTo(0, 100_000);
      window.scrollTo(0, 100_000);
    });
    await expect(accept).toBeInViewport({ ratio: 1 });
    const lastDay = (await page.getByRole("list", { name: /^Week 1/ }).getByRole("listitem").last().boundingBox())!;
    const bar = (await page.getByTestId("proposal-actions").boundingBox())!;
    expect(lastDay.y + lastDay.height).toBeLessThanOrEqual(bar.y + 0.5);
  }
});

test("E5: two columns at 1280 px, one on a phone, and Start without scrolling", async ({ page }, info) => {
  only375(info);
  await onPlanDay(page);
  for (const [path, left, right] of [["/", "Start session", "This week"], ["/plan", null, "Week 1"]] as const) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(path);
    const lead = page.locator("[data-big-number]").first();
    const side = path === "/" ? page.getByRole("region", { name: right, exact: true }) : page.getByRole("list", { name: right, exact: true });
    await expect(side).toBeVisible();
    const [a, b] = [(await lead.boundingBox())!, (await side.boundingBox())!];
    expect(b.x, path).toBeGreaterThanOrEqual(a.x + a.width);
    // The page starts on the logo's own line.
    expect(Math.abs(a.x - (await page.locator("[data-tab-bar] > div > *").first().boundingBox())!.x)).toBeLessThanOrEqual(16);
    await page.setViewportSize({ width: 375, height: 667 });
    expect((await side.boundingBox())!.y, path).toBeGreaterThan((await lead.boundingBox())!.y);
    if (left) await expect(page.getByRole("button", { name: left }).first()).toBeInViewport({ ratio: 1 });
  }
});

/** The values that their own box cuts, or that stick out of the screen. */
const cutValues = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-big-number]")].flatMap((n) => {
      const text = n.querySelector<HTMLElement>("span span") ?? n;
      const [t, box] = [text.getBoundingClientRect(), n.getBoundingClientRect()];
      return t.width > box.width + 1 ? [`${text.textContent}: ${t.width} in ${box.width}`] : [];
    }),
  );

for (const [path, states] of Object.entries(EVERY_DAY_STATES)) {
  for (const state of states) {
    test(`E5: ${path}, ${state.name}: nothing is cut or wider than the screen at 320 px and with text at 200 %`, async ({ page }, info) => {
      only375(info);
      await page.setViewportSize({ width: 375, height: 667 });
      await state.before?.(page);
      await page.goto(path);
      await state.reach(page);
      for (const [width, text] of [[320, "100%"], [375, "200%"], [1280, "200%"]] as const) {
        await page.setViewportSize({ width, height: 667 });
        await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, text);
        await page.waitForTimeout(150);
        // What makes the page or <main> wider than itself, by name.
        const wide = await page.evaluate(() => {
          const main = document.querySelector("main")!;
          const over = Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, main.scrollWidth - main.clientWidth);
          if (over <= 0) return [];
          const edge = document.documentElement.clientWidth + 1;
          const out = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > edge && !e.closest(".sr-only"));
          return [`${over} px`, ...out.slice(0, 4).map((e) => `${e.tagName} "${e.textContent?.slice(0, 40)}"`)];
        });
        expect.soft(wide, `${width} px, text ${text}`).toEqual([]);
        expect.soft(await cutValues(page), `${width} px, text ${text}`).toEqual([]);
      }
    });
  }
}

for (const way of ["touch", "keyboard"] as const) {
  test(`E6: a break for an injury by ${way}, and the plan shows it`, async ({ page }, info) => {
    only375(info);
    await onPlanDay(page);
    let sent: Record<string, unknown> | null = null;
    await page.route("**/pause", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      sent = route.request().postDataJSON();
      await answer(page, "/plans*", ON_BREAK);
      await answer(page, "/pause", { active: { ...BREAK, pain: 4 }, recent: null });
      return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: BREAK });
    });
    await page.goto("/you");
    const take = page.getByRole("link", { name: "Take a break" });
    const injury = page.getByRole("radio", { name: "Injury" });
    const slider = page.getByRole("slider");
    const start = page.getByRole("button", { name: "Start the break" });
    if (way === "touch") {
      await take.click();
      await injury.click();
      const box = (await slider.boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height / 2);
      await expect(slider).toHaveValue("4");
      await page.getByLabel("Where does it hurt?").fill("Left knee");
      await start.click();
    } else {
      await take.focus();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/you\/break$/);
      await page.getByRole("radio").first().focus();
      await page.keyboard.press("Space");
      await expect(injury).toBeChecked();
      await slider.focus();
      for (let i = 0; i < 20 && (await slider.inputValue()) !== "4"; i++) await page.keyboard.press("ArrowRight");
      await expect(slider).toHaveValue("4");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      for (let i = 0; i < 3 && !(await page.getByLabel("Where does it hurt?").evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
      await page.getByLabel("Where does it hurt?").fill("Left knee");
      await start.focus();
      await page.keyboard.press("Enter");
    }
    await expect(page.getByRole("status")).toContainText("The break has started");
    expect(sent).toMatchObject({ reason: "injury", pain: 4, body_part: "Left knee" });
    await page.goto("/plan");
    await expect(page.locator("main")).toContainText("You are on a break, so your plan waits.");
  });
}

test("E7: the eye hides the big number and the bars' values, and one tap shows them", async ({ page }, info) => {
  only375(info);
  await onPlanDay(page);
  await page.setViewportSize({ width: 375, height: 667 });
  for (const path of ["/", "/plan"]) {
    await page.goto(path);
    const number = page.locator("[data-big-number] [data-sensitive]").first();
    await expect(number).toBeVisible();
    const filter = (l: Locator) => l.evaluate((el) => {
      for (let e: Element | null = el; e; e = e.parentElement) if (getComputedStyle(e).filter.includes("blur")) return "blur";
      return "none";
    });
    expect(await filter(number)).toBe("none");
    await page.getByRole("button", { name: /discreet mode/i }).click();
    await expect.poll(() => filter(number)).toBe("blur");
    const box = (await number.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height / 2);
    await expect.poll(() => filter(number)).toBe("none");
    await page.evaluate(() => localStorage.clear());
  }
});

test("the pain number stands right under its question, and the slider stays put when it is answered", async ({ page }, info) => {
  only375(info);
  await page.goto("/you/break");
  await page.getByRole("radio", { name: "Injury" }).click();
  const slider = page.getByRole("slider");
  const before = (await slider.boundingBox())!.y;
  await slider.fill("3");
  expect(Math.abs((await slider.boundingBox())!.y - before)).toBeLessThanOrEqual(2);
  const label = (await page.getByRole("heading", { name: "How much does it hurt right now?" }).boundingBox())!;
  const number = (await page.locator('[data-big-number="page"]').boundingBox())!;
  expect(number.y - (label.y + label.height)).toBeLessThanOrEqual(24);
});
