import { readdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PALETTE_IDS } from "@/lib/palettes";
import { mockApi } from "../mock-api";
import { COACH_STATES } from "./coach-states";
import { EVERY_DAY_STATES, type PageState } from "./every-day-states";
import { sessionCookie } from "./mock-auth";
import { REST_STATES } from "./rest-states";
import { LOG_STATES, SESSION_STATES } from "./session-states";
import { ENTRY_STATES } from "./entry-states";
import { faults } from "./sweep";
import { YOU_STATES } from "./you-states";

// The sweep over the pages (e2e/layout/sweep.ts says what it finds). A new page
// goes in PAGES. A limit is never lowered.

const PAGES = ["/", "/sign-in", "/you", "/log", "/plan", "/plan/proposal", "/plan/import", "/you/break", "/coach", "/coach/chats", "/session", "/sessions", "/dashboard", "/review",
  "/you/profile", "/you/rules", "/you/notes", "/you/colours", "/you/feedback", "/account", "/gyms", "/templates", "/exercises", "/closed-beta", "/privacy"];

/** What a signed-out visitor gets at "/" (proxy.ts). It has a test of its own below, for each of its steps. */
const LANDING = "/welcome";

/** The demo shows the same screens on sample data (demo.layout.ts opens them all). */
const DEMO = ["", "/coach", "/coach/chats", "/dashboard", "/log", "/not-here", "/plan", "/plan/proposal", "/plan/import", "/review", "/session", "/sessions"].map((p) => `/demo${p}`);

const WIDTHS = [320, 375];
const THEMES = ["dark", "light"] as const;

// It sets its own widths, so one of the config's projects is enough.
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
});

/** What lies over a page is measured by the test that opens it (every-day.layout.ts, you.layout.ts). */
const inPage = (all: Record<string, PageState[]>) => Object.fromEntries(Object.entries(all).map(([path, states]) => [path, states.filter((s) => !s.overlay)]));
const STATES: Record<string, PageState[]> = {
  ...inPage(YOU_STATES),
  ...inPage(EVERY_DAY_STATES),
  "/": [...inPage(EVERY_DAY_STATES)["/"], ...YOU_STATES["/"]],
  ...COACH_STATES,
  "/log": LOG_STATES,
  "/session": SESSION_STATES,
  ...REST_STATES,
  ...ENTRY_STATES,
};

async function open(page: Page, path: string, baseURL: string, before?: PageState["before"]) {
  if (path !== "/sign-in") {
    const { name, value } = sessionCookie();
    await page.context().addCookies([{ name, value, url: baseURL }]);
  }
  await mockApi(page);
  await before?.(page);
  await page.goto(path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await page.waitForLoadState("networkidle");
}

for (const { path, state } of PAGES.flatMap((path) => [{ path, state: undefined }, ...(STATES[path] ?? []).map((state) => ({ path, state }))])) {
  const name = state ? `${path}, ${state.name}` : path;
  test(`${name}: contrast, targets, width and the menu`, async ({ page, baseURL }) => {
    await open(page, path, baseURL!, state?.before);
    await state?.reach(page);
    for (const width of WIDTHS) {
      for (const colorScheme of THEMES) {
        await page.setViewportSize({ width, height: 667 });
        await page.emulateMedia({ colorScheme });
        expect.soft(await faults(page), `${name} at ${width} px, ${colorScheme}`).toEqual([]);
      }
    }
  });
}

// The landing page moves with the scroll, so each of its three steps is a page to
// measure, and the phone's text in it. With reduced motion it is one plain page.
for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`the landing page, ${reducedMotion === "reduce" ? "reduced motion" : "its three steps"}: contrast, targets and width, in each palette`, async ({ page }) => {
    await mockApi(page);
    await page.emulateMedia({ reducedMotion });
    for (const [width, height] of [[320, 667], [375, 667], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("A coach that shows its reasons");
      await page.waitForLoadState("networkidle");
      // Each of the phone's four screens, flat and whole.
      if (reducedMotion === "reduce") await page.addStyleTag({ content: "[data-site] [data-layer] { display: block; height: 625px; }" });
      for (const colorScheme of THEMES) {
        await page.emulateMedia({ colorScheme });
        for (const step of reducedMotion === "reduce" ? [0] : [0, 1, 2]) {
          await page.evaluate((s) => window.scrollTo(0, s * 1.4 * window.innerHeight), step);
          await expect(page.locator(`[data-step="${step}"]`)).toHaveCSS("opacity", "1");
          await page.waitForTimeout(500); // the phone follows the scroll
          expect.soft(await faults(page), `step ${step + 1} at ${width} px, ${colorScheme}`).toEqual([]);
        }
      }
    }
    // The colours a visitor chose before signing out don't change it.
    if (reducedMotion === "reduce") await inEachPalette(page);
  });
}

async function inEachPalette(page: Page) {
  for (const id of PALETTE_IDS) {
    await page.evaluate((p) => document.documentElement.setAttribute("data-palette", p), id);
    for (const colorScheme of THEMES) {
      await page.emulateMedia({ colorScheme });
      expect.soft(await faults(page), `${id}, ${colorScheme}`).toEqual([]);
    }
  }
}

test("Today in all eight palettes, dark and light", async ({ page, baseURL }) => {
  await open(page, "/", baseURL!);
  await inEachPalette(page);
});

// Tiles in their own palette on a page in another, bands in the gym's colours, a
// switch and thin numbers: what the pages under You add.
for (const [path, name] of [["/you", "every value"], ["/you/colours", "Papir and dark"], ["/account", "auto-save on"], ["/gyms", "the bands"], ["/templates", "own forms, and two picked"], ["/", "the intro, step 1"], ["/", "the intro, step 3"]] as const) {
  test(`${path}, ${name}, in all eight palettes, dark and light`, async ({ page, baseURL }) => {
    const state = YOU_STATES[path].find((s) => s.name === name)!;
    await open(page, path, baseURL!, state.before);
    await state.reach(page);
    await inEachPalette(page);
  });
}

// The calendar has text on each sport's tint, also on the chosen day's lighter cell.
for (const [path, name] of [["/sessions", "a full month"], ["/sessions", "a climb, open"], ["/dashboard", "every number"]] as const) {
  test(`${path}, ${name}, in all eight palettes, dark and light`, async ({ page, baseURL }) => {
    const state = REST_STATES[path].find((s) => s.name === name)!;
    await open(page, path, baseURL!, state.before);
    await state.reach(page);
    await inEachPalette(page);
  });
}

test("every page is in the sweep", async () => {
  const routes = readdirSync("app", { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => /(^|\/)page\.tsx$/.test(file))
    .map((file) => `/${file.replace(/\/?page\.tsx$/, "")}`);
  // Each route once, and no name of a page that is gone.
  expect([...PAGES, LANDING, ...DEMO].sort()).toEqual(routes.sort());
});

// The sweep must see each kind of fault, or a green run says nothing.
test("finds a planted fault of each kind", async ({ page, baseURL }) => {
  await open(page, "/you", baseURL!);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ colorScheme: "dark" });
  const plant = async (html: string) => {
    await page.evaluate((h) => {
      document.querySelector("#planted")?.remove();
      const box = document.createElement("div");
      box.id = "planted";
      box.innerHTML = h;
      document.querySelector("main")!.append(box);
    }, html);
    return (await faults(page)).join("\n");
  };
  expect(await plant('<p style="padding:8px">Nothing wrong here</p>')).toBe("");
  expect(await plant('<p style="color:#555b66">Too faint</p>')).toMatch(/contrast: "Too faint" is [\d.]+:1/);
  // Fine on the page's colour, but it sits on a level that is as light as the text.
  expect(await plant('<div style="background:linear-gradient(#000,#9aa4b5);height:120px;position:relative"><p style="position:absolute;bottom:0;color:#cfd6e2">On a level</p></div>')).toMatch(/contrast: "On a level"/);
  // A line that its box cuts halfway: the half that shows still counts.
  expect(await plant('<div style="height:14px;overflow:hidden"><p style="margin:0;color:#555b66">Half a line</p></div>')).toMatch(/contrast: "Half a line"/);
  expect(await plant('<p style="opacity:.4">Seen through</p>')).toMatch(/contrast: "Seen through"/);
  expect(await plant('<input placeholder="Hint" style="height:48px;width:200px;background:#445"><style>#planted input::placeholder{color:#778}</style>')).toMatch(/contrast: "Hint"/);
  expect(await plant('<button style="width:44px;height:30px">Low</button>')).toMatch(/target: "Low" takes a tap on 4\dx30 px/);
  // A source chip: smaller only in the text of an answer, with a row for its paper, and never under 24 px.
  const chip = (h: number) => `<button data-source="p-2020:c1" style="width:60px;height:${h}px">Chip</button>`;
  const row = '<button data-source-row="p-2020" style="display:block;width:200px;height:48px">Row</button>';
  expect(await plant(`<div data-answer-text>${chip(26)}</div>${row}`)).toBe("");
  expect(await plant(`<div data-answer-text>${chip(18)}</div>${row}`)).toMatch(/target: "Chip" takes a tap on \d+x[12]\d px/);
  expect(await plant(`<div>${chip(26)}</div>${row}`)).toMatch(/target: "Chip" takes a tap on \d+x2[5-8] px/); // give or take a pixel on each side
  expect(await plant(`<div data-answer-text>${chip(26)}</div>`)).toMatch(/target: "Chip"/);
  // Not seen, but it takes the tap: still a target.
  expect(await plant('<button style="width:44px;height:30px;opacity:0">Unseen</button>')).toMatch(/target: "Unseen"/);
  // Big enough, but half of it is covered.
  expect(await plant('<div style="position:relative;height:60px"><button style="width:120px;height:48px">Covered</button><span style="position:absolute;left:0;top:26px;width:120px;height:30px"></span></div>')).toMatch(/target: "Covered"/);
  // The box in the label is only for screen readers: the label is what a finger hits.
  expect(await plant('<label style="display:flex;width:200px;height:30px"><input type="checkbox" class="sr-only">Tick</label>')).toMatch(/target: "Tick" takes a tap on \d+x30 px/);
  expect(await plant('<label style="display:flex;width:200px;height:48px"><input type="checkbox" class="sr-only">Tick</label>')).toBe("");
  // A control that paints nothing lies over the text, as over the labels of the bars.
  expect(await plant('<div style="position:relative;height:60px"><p style="color:#555b66">Under a slider</p><input type="range" style="position:absolute;inset:0;width:100%;height:60px;opacity:0"></div>')).toMatch(/contrast: "Under a slider"/);
  expect(await plant('<div style="width:420px;height:20px">Wide</div>')).toMatch(/sideways: .*"Wide"/);
  expect(await plant('<p style="position:relative;top:40px;margin:0">The last row</p>')).toMatch(/under the menu: "The last row"/);
  // In a modal dialog, also below its first screen, and with nothing wrong in it.
  const dialog = async (html: string) => {
    await plant("");
    await page.evaluate((h) => {
      const el = document.createElement("dialog");
      el.id = "planted-dialog";
      el.style.cssText = "width:100%;max-width:none;height:100%;max-height:none;margin:0;padding:0;border:0;overflow-y:auto;background:#111;color:#fff";
      el.innerHTML = h;
      document.body.append(el);
      el.showModal();
    }, html);
    const found = (await faults(page)).join("\n");
    await page.evaluate(() => document.querySelector("#planted-dialog")!.remove());
    return found;
  };
  expect(await dialog('<button style="width:88px;height:48px">Fine</button>')).toBe("");
  // Its page is behind it, a chart's text too. In the dialog that text counts.
  const chart = '<svg width="80" height="30"><text y="20" fill="#555b66">870</text></svg>';
  expect(await dialog(chart)).toMatch(/contrast: "870"/);
  // A question over a run: the question is on top, also what is below its first screen.
  await page.evaluate(() => {
    const run = document.createElement("div");
    run.id = "planted-run";
    run.setAttribute("data-moment-scroll", "");
    document.body.append(run);
  });
  expect(await dialog('<div style="height:900px"></div><p style="color:#555b66">Far down</p>')).toMatch(/contrast: "Far down"/);
  await page.evaluate(() => document.querySelector("#planted-run")!.remove());
  await page.evaluate((h) => { const b = document.createElement("div"); b.id = "behind"; b.style.cssText = "position:fixed;top:0;left:0"; b.innerHTML = h; document.querySelector("main")!.prepend(b); }, chart);
  expect(await dialog('<button style="width:88px;height:48px">Fine</button>')).toBe("");
  await page.evaluate(() => document.querySelector("#behind")!.remove());
  const low = await dialog('<div style="height:900px"></div><button style="width:88px;height:30px">Low</button><p style="color:#555b66">Too faint</p><div style="width:420px;height:20px">Wide</div>');
  expect(low).toMatch(/target: "Low" takes a tap on \d+x(29|3[01]) px/);
  expect(low).toMatch(/contrast: "Too faint"/);
  expect(low).toMatch(/sideways: .*"Wide"/);
});
