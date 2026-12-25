import { expect, test } from "@playwright/test";
import { createServer } from "vite";
import { PALETTE_IDS } from "@/lib/palettes";
import { mockApi } from "../mock-api";
import { sessionCookie } from "./mock-auth";
import { faults } from "./sweep";

// The shared parts of the design (parts.fixture.tsx), measured with the sweep:
// contrast, targets and width, at 320 px and with text at 200 %, and no number
// or name cut.

let markup = "";

test.beforeAll(async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: "custom",
    logLevel: "error",
    optimizeDeps: { noDiscovery: true },
    resolve: { alias: { "@": process.cwd() } },
    // A plain link: next/link does not load outside Next, and only its look matters here.
    plugins: [
      {
        name: "plain-link",
        enforce: "pre",
        resolveId: (id) => (id === "@/components/app-link" ? "\0plain-link" : undefined),
        load: (id) =>
          id === "\0plain-link" ? 'import { createElement } from "react"; export default (props) => createElement("a", props);' : undefined,
      },
    ],
  });
  try {
    markup = (await vite.ssrLoadModule("/e2e/layout/parts.fixture.tsx")).parts();
  } finally {
    await vite.close();
  }
});

test.beforeEach(async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "phone-375x667", "sets its own widths");
  const { name, value } = sessionCookie();
  await page.context().addCookies([{ name, value, url: baseURL! }]);
  await mockApi(page);
  await page.goto("/you");
  await page.waitForLoadState("networkidle");
  await page.evaluate((html) => {
    document.querySelector("main")!.innerHTML = `<div id="parts">${html}</div>`;
  }, markup);
});

/** Numbers and words that stick out of the box they sit in. */
const cut = `[...document.querySelectorAll("#parts [data-big-number], #parts li")].filter((el) =>
  [...el.querySelectorAll("span")].some((s) => !s.closest(".sr-only") && s.getBoundingClientRect().right > el.getBoundingClientRect().right + 1)
).map((el) => el.textContent)`;

for (const [width, text] of [[320, 100], [375, 100], [320, 200], [1280, 100]] as const) {
  test(`the shared parts at ${width} px, text at ${text} %`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate((t) => (document.documentElement.style.fontSize = `${t}%`), text);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect.soft(await faults(page), colorScheme).toEqual([]);
      expect.soft(await page.evaluate(cut), `${colorScheme}: cut`).toEqual([]);
      await page.setViewportSize({ width, height: 5200 });
      await page.screenshot({ path: `.qa/feat-design-base/shots/parts-${width}-${text}-${colorScheme}.png` });
      await page.setViewportSize({ width, height: 700 });
    }
  });
}

test("the shared parts in all eight palettes, dark and light", async ({ page }) => {
  for (const id of PALETTE_IDS) {
    await page.evaluate((p) => document.documentElement.setAttribute("data-palette", p), id);
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      expect.soft(await faults(page), `${id}, ${colorScheme}`).toEqual([]);
    }
  }
});
