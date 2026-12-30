// The states of /plan/import: a plan beside its text with every kind of row and names that are
// wider than a phone, the form for one session, the question about the start, a reading under way,
// one that failed and a usage limit. Made-up plans only.
import { expect, type Page } from "@playwright/test";
import { API } from "../mock-api";
import type { PageState } from "./every-day-states";

/** 60 characters, with one word that is wider than a column (as in every-day-states.ts). */
const LONG_NAME = "Donaudampfschifffahrtsgesellschaft tempo with long strides !";

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const answer = (page: Page, json: unknown, status = 200) =>
  page.route(`${API}/plans/read`, (r) =>
    r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: cors }) : r.fulfill({ status, headers: cors, json }),
  );

const LINES = [
  "Starts Monday 4 January 2027, 3 weeks", "Week 1", "Mon: rest", "Tue: easy run 5 km", `Thu: ${LONG_NAME} 12-14 km`, "Sat: climbing 90 min", "Sun: long run 14 km", "One more gym session, 45 min",
  "Week 2", "Tue: easy run 6 km", "Wed: rest", "Total: 30 km", "Sleep well.", "Drink water.", "Eat enough.", "Warm up first.", "Stretch after.", "Have fun.",
];
const TEXT = LINES.join("\n");
const session = (p: number, at: number | null, more: object = {}) => ({ p: [p], about: [], at, day: "Tue", date: null, sport: "running", kind: "easy", name: "", km: 5, min: null, flags: [], ...more });

export const reading = (start: string | null = "2027-01-04") => ({
  today: "2027-01-01",
  pieces: LINES.map((text, i) => ({ n: i + 1, line: i + 1, text, row: 0, col: 0 })),
  start: { date: start, p: start ? [1] : [] },
  count: "up",
  said: 3,
  weeks: [
    {
      place: 0, number: 1, head: [2], off: [],
      sessions: [
        session(4, 1), session(5, 3, { kind: "tempo", km: 14, flags: ["range"] }),
        session(6, 5, { sport: "climbing", kind: null, name: LONG_NAME, km: null, min: 90, about: [13, 14] }),
        session(8, null, { sport: "strength", kind: null, name: "gym session", km: null, min: 45 }),
      ],
    },
    { place: 1, number: 2, head: [9], off: [], sessions: [session(10, 8, { km: 6 })] },
  ],
  unused: { 1: "start", 3: "rest", 7: "missed", 11: "rest", 12: "total", 15: "note", 16: "note", 17: "note", 18: "note" },
});

/** On a day before the plan, so its sessions are ahead. */
async function on(page: Page, json: unknown, status = 200) {
  await page.clock.setFixedTime(new Date("2027-01-01T09:00:00"));
  await answer(page, json, status);
}

async function read(page: Page) {
  await page.getByLabel("Your plan").fill(TEXT);
  await page.getByRole("button", { name: "Read my plan" }).click();
}

export async function toCheck(page: Page) {
  await read(page);
  await page.getByRole("button", { name: "Yes, that is right" }).click();
  await expect(page.getByRole("heading", { name: "Is this your plan?" })).toBeVisible();
}

export const IMPORT_STATES: PageState[] = [
  { name: "the plan beside the text", before: (p) => on(p, reading()), reach: toCheck },
  {
    name: "the form for one session",
    overlay: true,
    before: (p) => on(p, reading()),
    reach: async (p) => {
      await toCheck(p);
      await p.getByRole("button", { name: /^Change: Tue 5 Jan/ }).click();
      await expect(p.getByRole("dialog", { name: "Change the session" })).toBeVisible();
    },
  },
  {
    name: "the question about the start",
    before: (p) => on(p, reading()),
    reach: async (p) => { await read(p); await expect(p.getByText("starts Monday 4 January 2027. Right?")).toBeVisible(); },
  },
  {
    name: "a text that does not say when it starts",
    before: (p) => on(p, reading(null)),
    reach: async (p) => { await read(p); await expect(p.getByText("Your text does not say when")).toBeVisible(); },
  },
  {
    name: "a reading under way",
    before: (p) => p.route(`${API}/plans/read`, () => {}),
    reach: async (p) => { await read(p); await expect(p.getByRole("status", { name: "Reading your plan" })).toBeVisible(); },
  },
  {
    name: "a failed reading",
    before: (p) => on(p, { detail: "The app could not read your plan this time. Nothing is saved, and your text is still here. Try again." }, 502),
    reach: async (p) => { await read(p); await expect(p.getByRole("alert").filter({ hasText: "could not read" })).toBeVisible(); },
  },
  {
    name: "a usage limit",
    before: (p) => on(p, { limit: "plan_readings", retry_after_minutes: 300 }, 429),
    reach: async (p) => { await read(p); await expect(p.getByText("That's today's readings used")).toBeVisible(); },
  },
];
