import { expect, test, type Page } from "@playwright/test";
import { PALETTE_IDS } from "@/lib/palettes";
import { mockApi } from "../mock-api";
import { sessionCookie } from "./mock-auth";
import { faults } from "./sweep";

// The sweep over the pages (e2e/layout/sweep.ts says what it finds). A branch
// that restyles a page moves it from LATER to PAGES. A limit is never lowered.

const PAGES = ["/", "/sign-in", "/you", "/log"];

/** Not in the new design yet, with the branch that moves each one up. */
const LATER: Record<string, string> = {
  "/plan": "feat/design-every-day",
  "/plan/proposal": "feat/design-every-day",
  "/coach": "feat/design-coach",
  "/session": "feat/design-session",
  "/sessions": "feat/design-rest",
  "/dashboard": "feat/design-rest",
  "/review": "feat/design-rest",
  "/you/profile": "feat/design-rest",
  "/you/rules": "feat/design-rest",
  "/you/notes": "feat/design-rest",
  "/you/colours": "feat/design-rest",
  "/account": "feat/design-rest",
  "/gyms": "feat/design-rest",
  "/templates": "feat/design-rest",
  "/exercises": "feat/design-rest",
  "/closed-beta": "feat/landing-page",
};

const WIDTHS = [320, 375];
const THEMES = ["dark", "light"] as const;

// It sets its own widths, so one of the config's projects is enough.
test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
});

async function open(page: Page, path: string, baseURL: string) {
  if (path !== "/sign-in") {
    const { name, value } = sessionCookie();
    await page.context().addCookies([{ name, value, url: baseURL }]);
  }
  await mockApi(page);
  await page.goto(path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await page.waitForLoadState("networkidle");
}

for (const path of PAGES) {
  test(`${path}: contrast, targets, width and the menu`, async ({ page, baseURL }) => {
    await open(page, path, baseURL!);
    for (const width of WIDTHS) {
      for (const colorScheme of THEMES) {
        await page.setViewportSize({ width, height: 667 });
        await page.emulateMedia({ colorScheme });
        expect.soft(await faults(page), `${path} at ${width} px, ${colorScheme}`).toEqual([]);
      }
    }
  });
}

test("Today in all eight palettes, dark and light", async ({ page, baseURL }) => {
  await open(page, "/", baseURL!);
  for (const id of PALETTE_IDS) {
    await page.evaluate((p) => document.documentElement.setAttribute("data-palette", p), id);
    for (const colorScheme of THEMES) {
      await page.emulateMedia({ colorScheme });
      expect.soft(await faults(page), `${id}, ${colorScheme}`).toEqual([]);
    }
  }
});

test("every page is in the sweep or waits for a named branch", async () => {
  expect(Object.keys(LATER).filter((p) => PAGES.includes(p))).toEqual([]);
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
  expect(await plant('<p style="opacity:.4">Seen through</p>')).toMatch(/contrast: "Seen through"/);
  expect(await plant('<input placeholder="Hint" style="height:48px;width:200px;background:#445"><style>#planted input::placeholder{color:#778}</style>')).toMatch(/contrast: "Hint"/);
  expect(await plant('<button style="width:44px;height:30px">Low</button>')).toMatch(/target: "Low" takes a tap on 4\dx30 px/);
  // Big enough, but half of it is covered.
  expect(await plant('<div style="position:relative;height:60px"><button style="width:120px;height:48px">Covered</button><span style="position:absolute;left:0;top:26px;width:120px;height:30px"></span></div>')).toMatch(/target: "Covered"/);
  expect(await plant('<div style="width:420px;height:20px">Wide</div>')).toMatch(/sideways: .*"Wide"/);
  expect(await plant('<p style="position:relative;top:40px;margin:0">The last row</p>')).toMatch(/under the menu: "The last row"/);
});
