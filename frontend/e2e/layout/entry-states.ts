// The states of the pages for someone who is not in the app yet: sign-in and
// closed beta (sweep.layout.ts, entry.layout.ts).
import { expect, type Page } from "@playwright/test";
import type { PageState } from "./every-day-states";
import { AUTH_URL } from "./mock-auth";

const LONG_EMAIL = "someone.with.a.very.long.name.and.no.spaces.in.it@a-long-company-name.example.com";
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };

/** The dev server's own badge lies over the bottom left corner, where "Privacy" is. */
export const hideBadge = (page: Page) => page.addStyleTag({ content: "nextjs-portal { display: none }" });

/** What Supabase answers to a password or a request for a link. */
export const authAnswers = (page: Page, path: "token" | "otp", status: number, json: object = {}) =>
  page.route(`${AUTH_URL}/auth/v1/${path}**`, (r) => (r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: cors }) : r.fulfill({ status, headers: cors, json })));

export const WRONG = { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" };

export async function tryPassword(page: Page, email = "me@example.test") {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function askForLink(page: Page, email = "me@example.test") {
  await page.goto("/sign-in?link");
  await hideBadge(page);
  // The prerendered page shows the password form until the script has read the address.
  await expect(page.getByRole("heading", { name: "Sign in with a link" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
}

export const ENTRY_STATES: Record<string, PageState[]> = {
  "/sign-in": [
    { name: "a wrong password", before: (p) => authAnswers(p, "token", 400, WRONG), reach: async (p) => { await tryPassword(p, LONG_EMAIL); await expect(p.getByText(/^Wrong email or password/)).toBeVisible(); } },
    { name: "the link form", reach: async (p) => { await p.goto("/sign-in?link"); await hideBadge(p); await expect(p.getByRole("heading", { name: "Sign in with a link" })).toBeVisible(); await p.waitForLoadState("networkidle"); } },
    { name: "a link that failed", reach: async (p) => { await p.goto("/sign-in?error=link"); await expect(p.getByText(/^That sign-in link didn't work/)).toBeVisible(); await p.waitForLoadState("networkidle"); } },
    { name: "the email is sent, to a long address", before: (p) => authAnswers(p, "otp", 200), reach: async (p) => { await askForLink(p, LONG_EMAIL); await expect(p.getByRole("heading", { name: "Check your email" })).toBeVisible(); } },
  ],
};
