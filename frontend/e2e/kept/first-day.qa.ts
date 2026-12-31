import { expect, test, type Locator, type Page } from "@playwright/test";
import { API } from "../mock-api";
import { AUTH_URL, sessionCookie } from "../layout/mock-auth";

// A friend's first day on a phone, with the real API, a local database and an empty account.
// Supabase Auth is the mock (e2e/layout/mock-auth.ts) and Claude is a script, so nothing
// leaves the machine. Start the API first, from backend/, with a local database that has
// every migration, then run it from frontend/:
//   PYTHONPATH=. DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres \
//       python ../frontend/e2e/kept/first_day_api.py
//   QA_DIR=e2e/kept QA_REAL_API=1 npx playwright test -c playwright.qa.config.ts first-day --project=375

test.skip(!process.env.QA_REAL_API, "needs the real API: see the top of this file");

/** No screen may say that an email is coming: a friend never gets one. */
const NO_EMAIL = /on its way|check your email|email you|sign-in (link|email)|email link|link by email/i;
const saysNoEmail = async (page: Page) => expect(await page.locator("body").innerText()).not.toMatch(NO_EMAIL);

/** The next step is on the screen whole, without a scroll, and nothing is wider than the screen. */
async function inView(page: Page, next: Locator) {
  await expect(next).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

async function signIn(page: Page) {
  await page.getByLabel("Email").fill("friend@example.test");
  await page.getByLabel("Password").fill("the first password");
  await page.getByRole("button", { name: "Sign in" }).tap();
  await expect(page).not.toHaveURL(/sign-in/);
}

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).tap();
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

async function say(page: Page, text: string) {
  await box(page).fill(text);
  await page.getByRole("button", { name: "Send" }).tap();
}

test.beforeEach(({ viewport }) => test.skip(viewport!.width !== 375, "the day is a phone's"));

test("the first day: sign in, intro, a session, a question, a plan, pain, feedback, sign out, the next day", async ({ page, request }) => {
  test.setTimeout(150_000);
  expect((await request.post(`${API}/qa/reset`)).ok()).toBe(true);

  // Sign in.
  await page.goto("/");
  await page.goto("/sign-in");
  await inView(page, page.getByRole("button", { name: "Sign in" }));
  await saysNoEmail(page);
  await signIn(page);

  // Intro, then an empty Today.
  const intro = page.getByRole("dialog", { name: "How the app works" });
  await inView(page, intro.getByRole("button", { name: "Continue" }));
  await saysNoEmail(page);
  await intro.getByRole("button", { name: "Continue" }).tap();
  await intro.getByRole("button", { name: "Continue" }).tap();
  await intro.getByRole("button", { name: "Get started" }).tap();
  await expect(intro).toHaveCount(0);
  await saysNoEmail(page);

  // The text about data, once, before anything can be written.
  await tab(page, "Coach");
  await inView(page, page.getByRole("button", { name: "I understand" }));
  await expect(box(page)).toHaveCount(0);
  await saysNoEmail(page);
  await page.getByRole("button", { name: "I understand" }).tap();
  await inView(page, box(page));

  // The first session.
  await say(page, "Please draft my run: 10 km in 50 minutes");
  await page.getByRole("button", { name: "Save", exact: true }).tap();
  await expect(page.getByText(/^Logged · /)).toBeVisible();

  // A question, by a quick reply: the first tap with the text box in use sends it (F5).
  await page.reload();
  await box(page).tap();
  await expect(box(page)).toBeFocused();
  await page.getByRole("button", { name: "This week's load" }).tap();
  await expect(page.getByText(/^Reply \d+: How is my training load this week\?$/)).toBeVisible();

  // A plan.
  await say(page, "Make me a plan");
  await page.getByRole("button", { name: "Accept" }).tap();
  await expect(page.getByText("Plan saved")).toBeVisible();

  // Pain: here only that the coach answers.
  await say(page, "My knee hurts");
  await expect(page.getByText(/^Reply \d+: My knee hurts$/)).toBeVisible();
  await saysNoEmail(page);

  await tab(page, "Plan");
  await expect(page.getByText("4 weeks of bouldering").first()).toBeVisible();

  // Feedback.
  await tab(page, "You");
  await page.getByRole("link", { name: /Send feedback/ }).tap();
  await page.getByRole("radio", { name: "I have an idea" }).or(page.getByRole("button", { name: "I have an idea" })).tap();
  await page.getByRole("textbox", { name: "Your message" }).fill("The first day went well.");
  await page.getByRole("button", { name: "Send" }).tap();
  await expect(page.getByText("Thank you, it is sent")).toBeVisible();
  await saysNoEmail(page);

  // Sign out.
  await page.goto("/account");
  await saysNoEmail(page);
  await page.getByRole("button", { name: "Sign out" }).tap();
  await expect(page).toHaveURL(/\/sign-in$/);
  await saysNoEmail(page);

  // The next day, on the same phone: no intro and no data step again, and the plan is there.
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 5, 0, 0);
  await page.clock.setSystemTime(tomorrow);
  await signIn(page);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(intro).toHaveCount(0);
  await tab(page, "Coach");
  await expect(box(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "I understand" })).toHaveCount(0);
  await tab(page, "Plan");
  await expect(page.getByText("4 weeks of bouldering").first()).toBeVisible();
  await page.goto("/sessions");
  await page.getByRole("radio", { name: "List" }).tap(); // the calendar is empty when tomorrow is a new month
  await expect(page.getByText(/10 km/).first()).toBeVisible();
  await saysNoEmail(page);
});

test("sign-in's error states name no email, and /sign-in?link still sends the link", async ({ page }) => {
  let status = 400;
  const asked: string[] = [];
  await page.route(`${AUTH_URL}/auth/v1/**`, (route) => {
    const req = route.request();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    asked.push(new URL(req.url()).pathname);
    if (req.url().includes("/otp")) return route.fulfill({ headers, json: {} });
    return route.fulfill({ status, headers, json: { code: status, error_code: "invalid_credentials", msg: "x" } });
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill("friend@example.test");
  await page.getByLabel("Password").fill("wrong password");
  for (const [code, text] of [[400, "Ask the person who invited you"], [429, "Too many attempts"], [500, "Couldn't sign in"]] as const) {
    status = code;
    await page.getByLabel("Password").fill("wrong password"); // a failed try empties it
    await page.getByRole("button", { name: "Sign in" }).tap();
    await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible();
    await saysNoEmail(page);
  }
  await expect(page.getByRole("button", { name: /link|forgot/i })).toHaveCount(0);

  await page.getByRole("link", { name: "Privacy" }).tap();
  await expect(page.getByRole("heading", { name: "Privacy", level: 1 })).toBeVisible();

  await page.goto("/sign-in?link");
  await page.getByLabel("Email").fill("owner@example.test");
  await page.getByRole("button", { name: "Email me a sign-in link" }).tap();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  expect(asked).toContain("/auth/v1/otp");
});

test("Account's error states name no email", async ({ page, baseURL }) => {
  await page.context().addCookies([{ ...sessionCookie(), url: baseURL! }]);
  let error = "reauthentication_needed";
  await page.route(`${AUTH_URL}/auth/v1/user`, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const headers = { "access-control-allow-origin": "*" };
    return route.fulfill({ status: 400, headers, json: { code: 400, error_code: error, msg: "x" } });
  });
  await page.goto("/account");
  await saysNoEmail(page);
  await page.getByRole("button", { name: /Set password/ }).tap();
  await page.getByLabel("New password").fill("a long enough one");
  await page.getByLabel("Repeat password").fill("a long enough one");
  for (const [code, text] of [
    ["reauthentication_needed", "sign in again with your password"],
    ["weak_password", "too weak"],
    ["same_password", "already your password"],
    ["unexpected_failure", "Couldn't save the password"],
  ] as const) {
    error = code;
    await page.locator("form").getByRole("button", { name: "Set password" }).tap();
    await expect(page.getByRole("alert").filter({ hasText: text })).toBeVisible();
    await saysNoEmail(page);
  }
});

test("/privacy answers 200 without a sign-in (F8)", async ({ page }) => {
  const answer = await page.goto("/privacy");
  expect(answer!.status()).toBe(200);
  await expect(page).toHaveURL(/\/privacy$/);
  for (const part of ["Who is responsible", "What is stored, and where", "Who receives it", "How long it is kept", "How to get it deleted"]) {
    await expect(page.getByRole("heading", { name: part })).toBeVisible();
  }
});
