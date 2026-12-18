// What a qa flow needs: a signed-in page on the mocked API, and screenshots with
// a predictable name. A spec in .qa/<branch>/ imports it as "../../e2e/qa/harness".
import path from "node:path";
import { expect, test as base, type Page } from "@playwright/test";
import { sessionCookie } from "../layout/mock-auth";
import { mockApi } from "../mock-api";

export { expect };
export * from "../mock-api";

export const test = base.extend({
  page: async ({ page, context, baseURL }, provide) => {
    const { name, value } = sessionCookie();
    await context.addCookies([{ name, value, url: baseURL! }]);
    await mockApi(page);
    await provide(page);
  },
});

/** Saves .qa/<branch>/shots/<name>-<width>.png and returns that path. */
export async function shot(page: Page, name: string): Promise<string> {
  const dir = process.env.QA_DIR ?? ".qa";
  const file = path.join(dir, "shots", `${name}-${page.viewportSize()!.width}.png`);
  await page.screenshot({ path: file });
  return file;
}
