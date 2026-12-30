import { expect, test, type Page } from "@playwright/test";
import { sessionCookie } from "../layout/mock-auth";
import { API } from "../mock-api";

// "Import my plan" from the paste to Accept and back, with the real API and a local database.
// Claude is the script of backend/tests/qa_server.py, which says how to start the API. Then, from
// frontend/:  QA_DIR=e2e/kept QA_REAL_API=1 npx playwright test -c playwright.qa.config.ts import-plan --project=375

test.skip(!process.env.QA_REAL_API, "needs the real API: see the top of this file");

const TEXT = "My autumn plan\nWeek 1\nTue: easy run 5 km\nThu: gym 45 min\nThe long one is on Sunday, 14 km\nWeek 2\nTue: easy run 6 km\nSleep well";

/** The Monday of next week, so no session is before today. */
const monday = new Date();
monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
const iso = (plus: number) => {
  const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const auth = { Authorization: `Bearer ${JSON.parse(Buffer.from(sessionCookie().value.replace(/^base64-/, ""), "base64").toString()).access_token}` };

async function toCheck(page: Page, text = TEXT) {
  await page.getByLabel("Your plan").fill(text);
  await page.getByRole("button", { name: /^Read/ }).tap();
  await expect(page.getByText(/Your text does not say when/)).toBeVisible();
  await page.getByLabel("Week 1 starts").fill(iso(0));
  await page.getByRole("button", { name: /^Start on Monday/ }).tap();
  await expect(page.getByRole("heading", { name: "Is this your plan?" })).toBeVisible();
}
const row = (page: Page, words: string) => page.getByRole("listitem").filter({ hasText: words });
const accept = (page: Page) => page.getByRole("button", { name: /^Accept/ });

test.beforeEach(async ({ page, context, baseURL, request, viewport }) => {
  test.skip(viewport!.width !== 375, "a phone's page");
  expect((await request.post(`${API}/qa/reset`)).ok()).toBe(true);
  const { name, value } = sessionCookie();
  await context.addCookies([{ name, value, url: baseURL! }]);
  await page.addInitScript(() => localStorage.setItem("treningsagent.intro", "done"));
});

test("a first plan: paste, start, correct, accept, undo", async ({ page, request }) => {
  await page.goto("/plan");
  await page.getByRole("link", { name: "Import my plan" }).tap();
  await toCheck(page);

  // The session that the reading missed stands beside its words, and is put in with two taps.
  const missed = row(page, "The long one is on Sunday");
  await expect(missed).toContainText("not in the plan");
  await missed.getByRole("button").tap();
  await expect(page.getByLabel("Day")).toHaveValue(iso(6));
  await expect(page.getByLabel("Kilometres")).toHaveValue("14");
  await page.getByRole("button", { name: "Add it to the plan" }).tap();
  await expect(missed).not.toContainText("not in the plan");

  // One is changed, one is deleted, and both stay after a reload.
  await row(page, "Tue: easy run 5 km").getByRole("button").tap();
  await page.getByLabel("Kilometres").fill("7");
  await page.getByRole("button", { name: "Save the change" }).tap();
  await row(page, "Thu: gym").getByRole("button").tap();
  await page.getByRole("button", { name: "Delete this session" }).tap();
  await page.reload();
  await expect(row(page, "Tue: easy run 5 km")).toContainText("7 km");
  await expect(row(page, "Thu: gym")).toContainText("Deleted by you");
  await expect(row(page, "Sleep well").or(page.getByText("Sleep well")).first()).toBeVisible();

  const saved = async () => (await (await request.get(`${API}/plans`, { headers: auth })).json()) as { current: { sessions: { date: string; target: { distance_km?: number } }[] } | null };
  expect((await saved()).current).toBeNull();
  await expect(accept(page)).toHaveText("Accept 2 weeks, 3 sessions");
  await accept(page).tap();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.getByText(/^Your plan is saved. You can undo it here until/)).toBeInViewport();
  await expect(page.getByRole("button", { name: "Undo the import" })).toBeInViewport();
  expect((await saved()).current!.sessions.map((s) => [s.date, s.target.distance_km])).toEqual([[iso(1), 7], [iso(6), 14], [iso(8), 6]]);

  await page.getByRole("button", { name: "Undo the import" }).tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "Undo the import" }).tap();
  await expect(page.getByText("The import is undone.")).toBeVisible();
  expect((await saved()).current).toBeNull();
});

test("a second import ends the first, and its undo brings that back", async ({ page }) => {
  await page.goto("/plan/import");
  await toCheck(page, "Week 1\nTue: easy run 5 km");
  await accept(page).tap();
  await expect(page.getByText(/^Your plan is saved/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/You imported this plan/)).toBeVisible();
  await page.goto("/plan/import");
  await expect(page.getByLabel("Your plan")).toHaveValue("");
  await toCheck(page, "Week 1\nFri: easy run 9 km");
  await expect(page.getByText(/ends when you accept this one/)).toBeVisible();
  await accept(page).tap();
  await expect(page.getByText("9 km").first()).toBeVisible();
  await page.getByRole("button", { name: "Undo the import" }).tap();
  await expect(page.getByRole("alertdialog")).toContainText("is your plan again");
  await page.getByRole("alertdialog").getByRole("button", { name: "Undo the import" }).tap();
  await expect(page.getByText("5 km").first()).toBeVisible();
  await expect(page.getByText("9 km")).toHaveCount(0);
});

test("feedback from the page has nothing of the plan, and the way back keeps the corrections", async ({ page }) => {
  await page.goto("/plan/import");
  await toCheck(page);
  await row(page, "Thu: gym").getByRole("button").tap();
  await page.getByRole("button", { name: "Delete this session" }).tap();
  await page.getByRole("link", { name: "Send feedback" }).last().tap();
  await expect(page.getByText(/Your plan is not sent with your message/)).toBeVisible();
  await expect(page.getByLabel("Your message")).toHaveValue("");
  await page.getByText("Something is wrong").tap();
  await page.getByLabel("Your message").fill("Week 1 has one run too few.");
  const sent = page.waitForRequest((r) => r.url().endsWith("/feedback") && r.method() === "POST");
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  expect((await sent).postDataJSON()).toEqual({ kind: "wrong", text: "Week 1 has one run too few." });
  await page.getByRole("link", { name: "Back" }).tap();
  await expect(row(page, "Thu: gym")).toContainText("Deleted by you");
});

test("a reading that fails keeps the text", async ({ page }) => {
  await page.goto("/plan/import");
  await page.getByLabel("Your plan").fill("Week 1\nTue: error 5 km");
  await page.getByRole("button", { name: "Read my plan" }).tap();
  await expect(page.getByRole("alert").filter({ hasText: "could not read your plan" })).toBeVisible();
  await expect(page.getByLabel("Your plan")).toHaveValue("Week 1\nTue: error 5 km");
});
