// The mocked API for the pages: the layout check (#110) and the qa agent's flows
// answer every call from e2e/fixtures/app-data.json. Nothing listens on API.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

export const API = "http://127.0.0.1:8099";
export const DATA = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "app-data.json"), "utf8"));

/** A 12-week plan with long titles and targets (#118): the most chips and text the Plan view gets. */
export const PLAN = {
  id: 1, name: "Twelve weeks towards a first half marathon and a red", goal_id: null,
  start_date: "2026-11-23", end_date: "2027-02-14", weeks: 12, status: "active", ended_on: null,
  rationale: null, source: "coach", weekly: [], today: "2026-11-25", current_week: 1,
  week_meta: Array.from({ length: 12 }, (_, i) => ({ index: i + 1, kind: (i + 1) % 4 === 0 ? "deload" : "build", note: null })),
  sessions: [
    { date: "2026-11-23", sport: "climbing", title: "Limit bouldering on the steep wall", state: "done",
      target: { duration_min: 90, effort: 8, grades: [{ system: "gym", grade: "red", count: 3 }, { system: "v", grade: "V5", count: 2 }] },
      done: { id: 9, date: "2026-11-23", duration_min: 95, effort: 8, distance_km: null } },
    { date: "2026-11-24", sport: "running", title: "Easy run", state: "not_done", target: { duration_min: 36, effort: 4, distance_km: 6 } },
    { date: "2026-11-25", sport: "other", title: "Hangboard max hangs", state: "today",
      target: { duration_min: 30, effort: 7, values: { hangboard: { kg: 12.5, s: 10, rest: 3, sets: 6 } } } },
    { date: "2026-11-25", sport: "running", title: "Strides", state: "today", target: { duration_min: 20, effort: 5, distance_km: 3 } },
  ].map((s, i) => ({ id: i + 1, plan_id: 1, slot: 0, template_id: null, status: "planned", skip_reason: null,
    session_id: null, week: 1, planned_load: null, done: null, ...s })),
};

/** A change proposal (#131) with long lines, as the chat returns it. */
export const CHANGES = {
  reply: "Here's what I'd change. Nothing changes until you accept it.",
  history: [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "text", text: "…" }] }],
  conversation_id: "00000000-0000-0000-0000-000000000001",
  logged_sessions: [],
  change_proposals: [{
    change_proposal: true, stored: false, version: "v1",
    plan: { id: 1, name: PLAN.name, start_date: PLAN.start_date, weeks: 13, end_date: "2027-02-21" },
    reason: "I'd ease back in this week and push the rest of the plan back a week. If anything hurts, see a physiotherapist.",
    changes: [
      { index: 0, type: "shift", label: "Shift", description: "Move the remaining 31 sessions a week later (the plan now ends 21 Feb)" },
      { index: 1, type: "lighter", label: "Lighter", description: "Make week 2 lighter: skip the Hangboard max hangs on Thursday 3 Dec; the Limit bouldering on the steep wall on Saturday 5 Dec 90 → 60 min, effort 8 → 6" },
      { index: 2, type: "move", label: "Move", description: "Move the Strides on Wednesday 25 Nov to Friday" },
    ],
    warnings: ["How much lighter has no sourced number yet (L2b, needs source): this is fewer or shorter sessions at the same or lower effort."],
    accept: { version: "v1", changes: [], context: {} },
  }],
};

/** Answer every API call from the fixture (made by the backend's own tools). */
export async function mockApi(page: Page) {
  await page.route(`${API}/**`, async (route) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const sport = url.searchParams.get("sport");
    const body: Record<string, unknown> = {
      "/sessions": DATA.sessions,
      "/training-load": sport ? DATA.training_load.by_sport[sport] : DATA.training_load,
      "/progression": DATA.progression,
      "/goals": DATA.goals,
      "/pause": { active: null, recent: null },
      "/gyms": DATA.gyms,
      "/templates": DATA.templates,
      "/exercises": DATA.exercises,
      "/plans": { current: PLAN, plans: [] },
      "/chat": CHANGES,
    };
    return route.fulfill({ headers: cors, json: body[url.pathname] ?? {} });
  });
}
