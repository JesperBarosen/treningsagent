// The states from Start to the summary, and of Log, that the plain mocked API
// does not show. sweep.layout.ts and session.layout.ts open them.
import { expect, type Page } from "@playwright/test";
import { stepsFor } from "@/lib/workout";
import { API, DATA, PLAN } from "../mock-api";
import { answer, LONG_NAME, type PageState } from "./every-day-states";

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
export const NOW = new Date("2026-11-25T09:00:00").getTime();
const MIN = 60_000;

export const EASY = { duration_min: 40, effort: 4, distance_km: 8, session_type: "easy" };
export const INTERVALS = { duration_min: 50, effort: 8, distance_km: 9, session_type: "intervals", workout: "6 x 800 m at 10 km pace, 90 s jog rest" };

type Over = { title?: string; target?: Record<string, unknown>; min?: number; live?: Record<string, unknown>; ticks?: boolean };

/** Puts a session on the phone that has run for `min` minutes, before the page opens. A reload keeps what the page made of it. */
export async function seedLive(page: Page, { title = "Easy run", target = EASY, min = 10, live = {}, ticks = false }: Over = {}) {
  const planned = { ...PLAN.sessions[0], id: 700, date: "2026-11-25", sport: "running", template_id: null, title, target, state: "today", status: "planned", session_id: null, done: null };
  // A clock that stands still, or one that runs from there.
  if (ticks) await page.clock.install({ time: new Date(NOW) });
  else await page.clock.setFixedTime(new Date(NOW));
  const startedAt = NOW - min * MIN;
  const state = { planned, steps: stepsFor(planned as never), index: 0, startedAt, stepStartedAt: startedAt, pausedAt: null, stepPausedMs: 0, pausedMs: 0, addedMs: 0, finishedAt: null, ...live };
  await page.addInitScript((s) => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("treningsagent.live", s);
  }, JSON.stringify(state));
  return planned;
}

export const over = (extra: Record<string, unknown> = {}) => ({ finishedAt: NOW, ...extra });

/** Answers POST /sessions with the session itself. The first `fails` tries get no answer; `wait` holds every answer. */
export async function takeSaves(page: Page, { fails = 0, link = {}, wait }: { fails?: number; link?: object; wait?: Promise<void> } = {}) {
  const sent: Record<string, unknown>[] = [];
  await page.route(`${API}/sessions*`, async (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    sent.push(r.request().postDataJSON());
    if (sent.length <= fails) return r.abort();
    await wait;
    return r.fulfill({ status: 201, headers: cors, json: { id: 990, ...sent.at(-1), plan_link: link } });
  });
  return sent;
}

const save = (page: Page) => page.getByRole("button", { name: "Save", exact: true }).click();
const done = (page: Page) => expect(page.getByRole("link", { name: "Done" })).toBeVisible();
const go = (text: string | RegExp) => (page: Page) => expect(page.getByText(text).first()).toBeVisible();

const ofLongName = { target: { ...EASY, workout: `${LONG_NAME}, ${LONG_NAME}` }, title: LONG_NAME };
/** The runs of the last weeks, slower and harder than the one that is saved here. */
const slower = DATA.sessions.map((s: object) => ({ ...s, sport: "running", distance_km: 6, duration_min: 48, effort: 8 }));

export const SESSION_STATES: PageState[] = [
  { name: "a run that goes", before: (p) => seedLive(p), reach: go("minutes so far") },
  { name: "a paused run", before: (p) => seedLive(p, { live: { pausedAt: NOW } }), reach: go("minutes, paused") },
  { name: "no planned time", before: (p) => seedLive(p, { target: { distance_km: 8 } }), reach: go("minutes so far") },
  { name: "past the planned time", before: (p) => seedLive(p, { min: 47 }), reach: go("min over") },
  { name: "a rep", before: (p) => seedLive(p, { target: INTERVALS, min: 20, live: { index: 3, stepStartedAt: NOW - 95_000 } }), reach: go("Rep 2 of 6") },
  { name: "a rest", before: (p) => seedLive(p, { target: INTERVALS, min: 21, live: { index: 4, stepStartedAt: NOW - 30_000 } }), reach: go("until rep 3") },
  { name: "a run with long names", before: (p) => seedLive(p, ofLongName), reach: go("minutes so far") },
  { name: "how hard was it", before: (p) => seedLive(p, { min: 41, live: over() }), reach: go("Add details") },
  { name: "how hard was it, long names, ended early", before: (p) => seedLive(p, { ...ofLongName, min: 20, live: over({ endedEarly: true }) }), reach: (p) => p.getByRole("button", { name: "Add distance" }).click() },
  { name: "how hard was it, with nothing planned", before: (p) => seedLive(p, { target: {}, live: over() }), reach: go(/Choose from 1/) },
  { name: "asked before a run is deleted", before: (p) => seedLive(p, { min: 41, live: over() }), reach: async (p) => { await p.getByRole("button", { name: "Don't log it" }).click(); await expect(p.getByRole("alertdialog")).toBeVisible(); await expect(p.locator("[data-settling]")).toHaveCount(0); } },
  {
    name: "a save that failed",
    before: async (p) => { await seedLive(p, { min: 41, live: over() }); await takeSaves(p, { fails: 9 }); },
    reach: async (p) => { await save(p); await expect(p.getByText(/Couldn't save it/)).toBeVisible(); },
  },
  {
    name: "the summary, with wins",
    before: async (p) => { await seedLive(p, { min: 41, live: over() }); await answer(p, "/sessions*", slower); await takeSaves(p, { link: { linked: { ...PLAN.sessions[0], title: LONG_NAME } } }); },
    reach: async (p) => { await save(p); await done(p); await expect(p.getByRole("region", { name: "Wins" })).toBeVisible(); },
  },
  {
    name: "the summary, without wins",
    before: async (p) => { await seedLive(p, { min: 41, live: over() }); await answer(p, "/sessions*", []); await takeSaves(p); },
    reach: async (p) => { await save(p); await done(p); await expect(p.getByText(/km this week/)).toBeVisible(); },
  },
  {
    name: "the summary, a week that did not load",
    before: async (p) => { await seedLive(p, { min: 41, live: over() }); await answer(p, "/plans*", { detail: "Down" }, 500); await takeSaves(p); },
    reach: async (p) => { await save(p); await done(p); await expect(p.getByText("Couldn't load your week.")).toBeVisible(); },
  },
];

const choose = (sport: string) => async (page: Page) => {
  await page.getByRole("radio", { name: sport, exact: true }).first().click();
  await expect(page.getByTestId("form-submit")).toBeAttached();
};

export const LOG_STATES: PageState[] = [
  { name: "Run", reach: choose("Run") },
  { name: "Climb", reach: async (p) => { await choose("Climb")(p); await p.getByRole("button", { name: /^Add / }).first().click(); } },
  { name: "a log form", reach: async (p) => { await choose("Fingerboard")(p); await p.getByRole("button", { name: "Add hangs" }).click(); } },
  { name: "Strength", reach: async (p) => { await p.getByRole("radio", { name: "Strength" }).click(); await expect(p.getByTestId("workout-screen")).toBeVisible(); } },
  {
    name: "Strength, a ticked set and the rest timer",
    reach: async (p) => {
      await p.getByRole("radio", { name: "Strength" }).click();
      const workout = p.getByTestId("workout-screen");
      await workout.getByRole("textbox", { name: "Set 1, kg" }).first().fill("102.5");
      await workout.getByRole("textbox", { name: "Set 1, reps" }).first().fill("5");
      await workout.getByRole("button", { name: "Tick set 1" }).first().click();
      await expect(workout.getByRole("timer", { name: "Rest" })).toBeVisible();
      await expect(workout.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: 8000 });
    },
  },
  {
    name: "a workout put aside",
    reach: async (p) => {
      await p.getByRole("radio", { name: "Strength" }).click();
      await p.getByTestId("workout-screen").getByRole("button", { name: "Save", exact: true }).click();
      await expect(p.getByRole("button", { name: "Discard" })).toBeVisible();
    },
  },
  {
    name: "a save that failed",
    before: (p) => takeSaves(p, { fails: 9 }),
    reach: async (p) => {
      await choose("Run")(p);
      await p.getByLabel("Distance (km)").fill("10,5");
      await p.getByLabel("Time (min)").fill("61");
      await p.getByRole("button", { name: "Save the run" }).click();
      await expect(p.getByRole("alert").filter({ hasText: /./ }).first()).toBeVisible();
    },
  },
];
