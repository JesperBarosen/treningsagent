// The states of Today, Plan, the proposal and Take a break that the plain mocked
// API does not show. sweep.layout.ts and every-day.layout.ts open them.
import { expect, type Page } from "@playwright/test";
import { API, LOAD_PROPOSAL, PLAN } from "../mock-api";
import { IMPORT_STATES } from "./import-states";

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

/** Answers one route itself. Call it after mockApi: the newest route wins. */
export async function answer(page: Page, route: string, json: unknown, status = 200) {
  await page.route(`${API}${route}`, (r) =>
    r.request().method() === "OPTIONS" ? r.fulfill({ status: 204, headers: cors }) : r.fulfill({ status, headers: cors, json }),
  );
}

/** The mocked plan's own day: two sessions, one of them in kilometres. */
export const onPlanDay = (page: Page) => page.clock.setFixedTime(new Date("2026-11-25T09:00:00"));

/** 60 characters, with one word that is wider than a phone's column. */
export const LONG_NAME = "Donaudampfschifffahrtsgesellschaft tempo with long strides !";

const long = { ...PLAN, name: LONG_NAME, sessions: PLAN.sessions.map((s) => ({ ...s, title: LONG_NAME })) };
export const BREAK = {
  id: 1, start_date: "2026-11-22", planned_end: "2026-12-06", ended_on: null, reason: "injury",
  body_part: "Left knee", pain: 4, note: "Sore after the long run", resume_choice: null,
};

/** The server marks the sessions that a break covers. */
export const ON_BREAK = {
  current: { ...PLAN, sessions: PLAN.sessions.map((s) => (s.date >= "2026-11-25" ? { ...s, state: "paused" } : s)) },
  plans: [],
};

/** The chat's hand-over of a plan to /plan/proposal (lib/plan-preview.ts). */
export const handProposal = (page: Page) =>
  page.addInitScript((value) => sessionStorage.setItem("treningsagent.previewProposal", value), JSON.stringify({
    ref: { conversationId: "00000000-0000-0000-0000-000000000001", turn: 0, index: 0 },
    proposal: LOAD_PROPOSAL,
  }));

export type PageState = {
  name: string;
  /** Before the page opens: its data and its day. */
  before?: (page: Page) => Promise<unknown>;
  /** Covers the menu and dims the page, so the sweep would measure what no finger or eye meets. */
  overlay?: true;
  /** After: the way to the state, and proof that it is there. */
  reach: (page: Page) => Promise<unknown>;
};

const failing = (route: string): PageState => ({
  name: "an error",
  before: (page) => answer(page, route, { detail: "Down" }, 500),
  reach: (page) => expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible(),
});

export const EVERY_DAY_STATES: Record<string, PageState[]> = {
  "/plan/import": IMPORT_STATES,
  "/": [
    { name: "a day with sessions", before: onPlanDay, reach: (p) => expect(p.getByRole("button", { name: "Start session" }).first()).toBeVisible() },
    {
      name: "long names",
      before: async (p) => { await onPlanDay(p); await answer(p, "/plans*", { current: long, plans: [] }); },
      reach: (p) => expect(p.getByRole("heading", { level: 1 })).toContainText("Donaudampf"),
    },
    {
      name: "a break",
      before: async (p) => { await onPlanDay(p); await answer(p, "/plans*", ON_BREAK); },
      reach: (p) => expect(p.getByText("You are on a break")).toBeVisible(),
    },
    { name: "a log that did not load", before: async (p) => { await onPlanDay(p); await answer(p, "/sessions*", { detail: "Down" }, 500); }, reach: (p) => expect(p.getByText("Couldn't load your sessions.")).toBeVisible() },
    { name: "no plan", before: (p) => answer(p, "/plans*", { current: null, plans: [] }), reach: (p) => expect(p.getByText("No plan for today").first()).toBeVisible() },
    failing("/plans*"),
  ],
  "/plan": [
    {
      name: "a session's sheet",
      overlay: true,
      before: onPlanDay,
      reach: async (p) => {
        await p.getByRole("button", { name: /Strides/ }).click();
        await expect(p.getByRole("dialog", { name: "Strides" })).toBeVisible();
      },
    },
    {
      name: "long names",
      before: async (p) => { await onPlanDay(p); await answer(p, "/plans*", { current: long, plans: [] }); },
      reach: (p) => expect(p.getByRole("heading", { name: LONG_NAME })).toBeVisible(),
    },
    { name: "the leave question", before: onPlanDay, reach: (p) => p.getByRole("button", { name: "Leave plan" }).click() },
    { name: "no plan", before: (p) => answer(p, "/plans*", { current: null, plans: [] }), reach: (p) => expect(p.getByRole("link", { name: /coach/i }).last()).toBeVisible() },
    failing("/plans*"),
  ],
  "/plan/proposal": [
    { name: "a proposal", before: handProposal, reach: (p) => expect(p.getByRole("button", { name: "Accept" })).toBeVisible() },
  ],
  "/you/break": [
    {
      name: "an injury",
      reach: async (p) => {
        await p.getByRole("radio", { name: "Injury" }).click();
        await p.getByRole("slider").focus();
        await p.keyboard.press("ArrowRight");
        await expect(p.getByRole("button", { name: "Clear the pain value" })).toBeVisible();
      },
    },
    { name: "a break that is on", before: (p) => answer(p, "/pause", { active: BREAK, recent: null }), reach: (p) => expect(p.getByRole("button", { name: /End break/ })).toBeVisible() },
    failing("/pause"),
  ],
};
