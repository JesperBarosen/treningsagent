// The states of Sessions, the Dashboard and Your week that the plain mocked API
// does not show. sweep.layout.ts and rest.layout.ts open them.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { API } from "../mock-api";
import { answer, BREAK, LONG_NAME, type PageState } from "./every-day-states";

/** The demo's athlete on 24 December: climbs, runs, strength, goals and a plan. */
export const DAY = "2026-12-24";
export const DAY3 = JSON.parse(readFileSync(path.join(__dirname, "../../lib/demo/data/day-3.json"), "utf8")).responses;

export async function restData(page: Page, over: Partial<Record<"sessions" | "plans" | "goals" | "training_load" | "progression", unknown>> = {}) {
  const d = { ...DAY3, ...over };
  await answer(page, "/sessions*", d.sessions);
  await answer(page, "/plans*", d.plans);
  await answer(page, "/goals*", d.goals);
  await answer(page, "/training-load*", d.training_load);
  await answer(page, "/progression*", d.progression);
  await page.clock.setFixedTime(new Date(`${DAY}T09:00:00`));
}

type Row = Record<string, unknown> & { id: number; date: string; sport: string; climbs?: Record<string, unknown>[] };
const sessions: Row[] = DAY3.sessions;
export const DAY_SESSIONS = sessions;
/** 23 December with a run after the climb, each with a name that is wider than its column. */
const twoLong = [
  ...sessions.map((s) => (s.date === "2026-12-23" ? { ...s, template: LONG_NAME, notes: LONG_NAME, tags: ["tired", "sore"], climbs: s.climbs?.map((c, i) => (i % 3 ? c : { ...c, gym: LONG_NAME, notes: "Left foot first, then the high hold" })) } : s)),
  { id: 990, sport: "running", date: "2026-12-23", duration_min: 111, effort: 7, distance_km: 21.1, pace_min_per_km: 5.26, elevation_m: 1240, load: 777, template: LONG_NAME },
];
const empty = {
  sessions: [],
  goals: [],
  training_load: { ...DAY3.training_load, history_days: 0, ratio_status: "not_enough_data", acute_chronic_ratio: null,
    weekly: DAY3.training_load.weekly.map((w: object) => ({ ...w, load: 0, sessions: 0, load_by_sport: {} })), by_sport: undefined },
  progression: { ...DAY3.progression, running: { ...DAY3.progression.running, sessions: 0, weekly: [] }, climbing: { ...DAY3.progression.climbing, sessions: 0, weekly: [] } },
};
/** Held once the page has opened: a request without an answer keeps it from going idle. */
export const loading = (route: string, label: string) => async (page: Page) => {
  await page.route(`${API}${route}`, () => {});
  // The first load may have saved an answer, and a screen with a saved copy shows no placeholders.
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("treningsagent.saved.")) localStorage.removeItem(key);
  });
  await page.reload();
  await expect(page.getByLabel(label)).toBeVisible();
};
const day = (page: Page, name: RegExp) => page.getByTestId("month-calendar").getByRole("button", { name }).click();
const openClimb = async (page: Page) => {
  await day(page, /^23 December/);
  await page.getByRole("button", { name: /Show details$/ }).first().click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Edit" })).toBeVisible();
};
const chip = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).click();
const again = (page: Page) => expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

export const REST_STATES: Record<string, PageState[]> = {
  "/sessions": [
    { name: "a full month", before: restData, reach: (p) => day(p, /^23 December/) },
    { name: "two sessions on one day, with long names", before: (p) => restData(p, { sessions: twoLong }), reach: (p) => day(p, /^23 December, 2 sessions/) },
    { name: "the list, with long names", before: (p) => restData(p, { sessions: twoLong }), reach: async (p) => { await chip(p, "List"); await expect(p.getByRole("region", { name: "This week" })).toBeVisible(); } },
    { name: "a filter with no result", before: restData, reach: async (p) => { await p.getByRole("button", { name: /^Previous month/ }).click(); await p.getByRole("button", { name: /^Previous month/ }).click(); await chip(p, "Strength"); await expect(p.getByRole("button", { name: "Clear filter" })).toBeVisible(); } },
    { name: "no sessions", before: (p) => restData(p, empty), reach: (p) => expect(p.getByText("sessions so far")).toBeVisible() },
    { name: "loading", before: restData, reach: loading("/sessions*", "Loading sessions") },
    { name: "an error", before: async (p) => { await restData(p); await answer(p, "/sessions*", { detail: "Down" }, 500); }, reach: again },
    { name: "a climb, open", before: (p) => restData(p, { sessions: twoLong }), reach: openClimb },
    { name: "a run, open", before: (p) => restData(p, { sessions: twoLong }), reach: async (p) => { await day(p, /^23 December/); await p.getByRole("button", { name: /Show details$/ }).last().click(); await expect(p.getByRole("dialog").getByText("per km", { exact: true })).toBeVisible(); } },
    { name: "the delete question", before: restData, reach: async (p) => { await openClimb(p); await p.getByRole("button", { name: "Delete session" }).click(); await expect(p.getByRole("alertdialog")).toBeVisible(); } },
    { name: "the edit sheet", before: restData, reach: async (p) => { await openClimb(p); await p.getByRole("button", { name: "Edit" }).click(); await expect(p.getByRole("button", { name: "Save changes" })).toBeVisible(); } },
  ],
  "/dashboard": [
    { name: "every number", before: restData, reach: (p) => expect(p.getByRole("slider")).toBeVisible() },
    { name: "running, this week, every card open", before: restData, reach: async (p) => { await chip(p, "Running"); await p.getByRole("slider").press("ArrowRight"); for (const c of ["Weekly running load", "Acute:chronic ratio", "Running pace"]) await p.getByRole("button", { name: c }).click(); await p.locator("summary").first().click(); } },
    { name: "climbing, every card open", before: restData, reach: async (p) => { await chip(p, "Climbing"); for (const c of ["Hardest grades", "Send rate per grade"]) await p.getByRole("button", { name: c }).click(); } },
    { name: "a break, and a goal whose date has passed", before: (p) => restData(p, { training_load: { ...DAY3.training_load, pause: BREAK, ratio_status: "paused", acute_chronic_ratio: null }, goals: DAY3.goals.map((g: object) => ({ ...g, overdue: true, target_date: "2026-12-01" })) }), reach: (p) => expect(p.getByRole("button", { name: "Let it go" }).first()).toBeVisible() },
    { name: "a new goal", before: restData, reach: (p) => p.getByRole("button", { name: "Add a goal" }).click() },
    { name: "a filter with no result", before: (p) => restData(p, empty), reach: async (p) => { await chip(p, "Strength"); await expect(p.getByText("No strength training yet")).toBeVisible(); } },
    { name: "no data", before: (p) => restData(p, empty), reach: (p) => expect(p.getByText("Nothing to chart yet")).toBeVisible() },
    { name: "loading", before: restData, reach: loading("/progression*", "Loading dashboard") },
    { name: "an error", before: async (p) => { await restData(p); await answer(p, "/progression*", { detail: "Down" }, 500); }, reach: again },
  ],
  "/review": [
    { name: "a full week", before: restData, reach: (p) => expect(p.getByRole("slider")).toBeVisible() },
    { name: "two sessions on a day, with long names", before: (p) => restData(p, { sessions: twoLong.map((s) => (s.date >= "2026-12-21" ? { ...s, date: "2026-12-16", effort: 10 } : s)) }), reach: (p) => expect(p.getByText(/Donaudampf/).first()).toBeVisible() },
    { name: "a week without training", before: (p) => restData(p, empty), reach: (p) => expect(p.getByLabel("Note for next week")).toBeVisible() },
    { name: "loading", before: restData, reach: loading("/progression*", "Loading your week") },
    { name: "an error", before: async (p) => { await restData(p); await answer(p, "/progression*", { detail: "Down" }, 500); }, reach: again },
    { name: "a note that was not saved", before: async (p) => { await restData(p); await p.route("**/rest/v1/week_reviews*", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { message: "Down" } }) : r.fallback())); }, reach: async (p) => { await p.getByRole("button", { name: "Done" }).click(); await expect(p.getByRole("alert").filter({ hasText: "save your review" })).toBeVisible(); } },
  ],
};
