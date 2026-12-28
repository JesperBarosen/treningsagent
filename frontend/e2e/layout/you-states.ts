// The states of You and its pages, and of the intro, that the plain mocked API
// does not show. sweep.layout.ts and you.layout.ts open them.
import { expect, type Page } from "@playwright/test";
import { answer, LONG_NAME, type PageState } from "./every-day-states";
import { DAY3, loading, restData } from "./rest-states";
import { API, DATA, RULE_PROPOSAL } from "../mock-api";

export const PROFILE = {
  onboarding: "done", sessions_per_week: 5, preferred_days: ["monday", "tuesday", "wednesday", "thursday", "saturday", "sunday"], session_max_min: 120, longest_run_km: 18,
  weekly_run_km: 36, climbing_level: "V3", goals_note: "First half marathon, and a first red", other_sports: "Yoga on Fridays", limits_note: "Not before 9", equipment: "Hangboard, dumbbells",
  years_training: { running: 4, climbing: 2 }, injuries: [{ body_part: "Left knee", pain: 2, note: "Sore after the long run" }],
};
const NOTE = { sport: "running", kind: "circumstance", observed_on: "2026-12-01", confirmed_on: "2026-12-14", old: false, source: "coach", claim_id: null };
export const NOTES = [
  { ...NOTE, id: 1, text: "Prefers the long run on Sundays, with a friend." },
  { ...NOTE, id: 2, text: "Skin gets thin after two climbing days in a row.", sport: "climbing", kind: "reaction" },
  { ...NOTE, id: 3, text: LONG_NAME, sport: null, old: true, observed_on: "2026-08-01", confirmed_on: "2026-08-01" },
];

/** What the demo's athlete has set up, on the real pages. */
export async function youData(page: Page, over: Record<string, unknown> = {}) {
  await restData(page);
  const d: Record<string, unknown> = {
    "/profile": PROFILE, "/notes": NOTES, "/gyms": DAY3.gyms, "/templates": DAY3.templates, "/exercises": DAY3.exercises,
    "/rule-proposals": { pending: [], approved: [], decided: [] }, "/research/rules": DAY3.research_rules, "/pause": { active: null, recent: null }, ...over,
  };
  for (const [route, json] of Object.entries(d)) await answer(page, `${route}*`, json);
}

const down = (route: string) => async (page: Page) => {
  await youData(page);
  await answer(page, `${route}*`, { detail: "Down" }, 500);
};
/** Reads work and what is saved does not. */
const noSave = (route: string, over?: Record<string, unknown>) => async (page: Page) => {
  await youData(page, over);
  await page.route(`${API}${route}`, (r) =>
    /POST|PATCH|DELETE/.test(r.request().method()) ? r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { detail: "Down" } }) : r.fallback(),
  );
};
const again = (page: Page) => expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).first().click();
/** With the keyboard: the dev server's own badge lies over the end of a sheet. */
const inSheet = (page: Page, name: string) => page.getByRole("dialog").getByRole("button", { name, exact: true }).press("Enter");
const alert = (page: Page) => expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();

const longGym = { ...DAY3.gyms.gyms[0], id: 9, name: LONG_NAME, colours: DAY3.gyms.gyms[0].colours.map((c: object, i: number) => ({ ...c, id: 90 + i, name: i % 2 ? "Donaudampfschifffahrts gr" : "yellow", ...(i === 2 ? { range: null, range_text: null } : {}) })) };
const longGyms = { gyms: [longGym, { ...longGym, id: 10 }, { ...longGym, id: 11, archived: true }], last_gym_id: 9 };
const template = DAY3.templates.templates[0];
const longForms = {
  ...DAY3.templates,
  templates: [
    { ...template, name: "Donaudampfschifffahrtsge", fields: [...template.fields, ...DATA.templates.templates.flatMap((t: { fields: object[] }) => t.fields).filter((f: { type?: string }) => f.type !== "exercises")] },
    { ...template, id: 8, name: "Old one", archived: true },
  ],
};
const longExercises = { exercises: [{ ...DAY3.exercises.exercises[5], name: "Donaudampfschifffahrtsgesellschaft pulls" }, { ...DAY3.exercises.exercises[1], archived: true }] };
const none = { gyms: { gyms: [], last_gym_id: null }, templates: { ...DAY3.templates, templates: [] }, exercises: { exercises: [] } };

/** The first visit: nothing is logged. */
export async function firstVisit(page: Page) {
  await restData(page, { sessions: [], goals: [], plans: { current: null, plans: [] } });
  await answer(page, "/profile*", { onboarding: "done", injuries: [], preferred_days: [] });
}
export const intro = (page: Page) => page.getByRole("dialog", { name: "How the app works" });
const introStep = (n: number) => async (page: Page) => {
  await expect(intro(page)).toBeVisible();
  for (let i = 1; i < n; i++) await intro(page).getByRole("button", { name: "Continue" }).click();
  await expect(intro(page).getByText(`${n} of 3`)).toBeAttached();
};

export const YOU_STATES: Record<string, PageState[]> = {
  "/": [1, 2, 3].map((n) => ({ name: `the intro, step ${n}`, before: firstVisit, reach: introStep(n) })),
  "/you": [
    { name: "every value", before: youData, reach: (p) => expect(p.getByText("5:47 per km")).toBeVisible() },
    { name: "a long goal and a break that is on", before: async (p) => { await youData(p, { "/pause": { active: { id: 1, start_date: "2026-12-20", planned_end: null, reason: "travel" }, recent: null } }); await answer(p, "/goals*", [{ ...DAY3.goals[1], grade: LONG_NAME, target_date: "2027-12-01" }]); }, reach: (p) => expect(p.getByText("On now")).toBeVisible() },
    { name: "a goal whose date has passed", before: async (p) => { await youData(p); await answer(p, "/goals*", [{ ...DAY3.goals[0], target_date: "2026-12-01", overdue: true }]); }, reach: (p) => expect(p.getByText("The date of your goal has passed")).toBeVisible() },
    { name: "no goal", before: async (p) => { await youData(p); await answer(p, "/goals*", []); }, reach: (p) => expect(p.getByText("No goal with a date yet")).toBeVisible() },
    { name: "loading", before: youData, reach: loading("/goals*", "Loading your goal") },
    { name: "an error", before: down("/goals"), reach: again },
  ],
  "/account": [
    { name: "the password form", before: youData, reach: async (p) => { await button(p, "Set password"); await p.getByLabel("New password").fill("short"); await p.getByLabel("Repeat password").fill("other"); } },
    { name: "the question before all chats go", before: youData, reach: (p) => button(p, "Delete all chats") },
    { name: "chats that were not deleted", before: noSave("/conversations*"), reach: async (p) => { await button(p, "Delete all chats"); await p.getByRole("button", { name: "Delete", exact: true }).click(); await alert(p); } },
    { name: "auto-save on", before: youData, reach: (p) => p.getByRole("switch").check() },
  ],
  "/you/profile": [
    { name: "every field", before: youData, reach: (p) => expect(p.getByLabel("Climbing level")).toHaveValue("V3") },
    { name: "an injury, open, and wrong numbers", before: youData, reach: async (p) => { await button(p, "Edit Left knee"); await p.getByLabel(/^Most time/).fill("5"); await p.getByLabel("Climbing (years)").fill("99"); } },
    { name: "a long injury that was not saved", before: noSave("/profile*", { "/profile": { ...PROFILE, injuries: [{ body_part: LONG_NAME.slice(0, 40), pain: 10, note: LONG_NAME }] } }), reach: async (p) => { await button(p, "Friday"); await button(p, "Save"); await alert(p); } },
    { name: "loading", before: youData, reach: loading("/profile*", "Loading your profile") },
    { name: "an error", before: down("/profile"), reach: again },
  ],
  "/you/notes": [
    { name: "three notes, one old and long", before: youData, reach: (p) => expect(p.getByTestId("note-row")).toHaveCount(3) },
    { name: "a new note that was not saved", before: noSave("/notes*"), reach: async (p) => { await button(p, "Add a note"); await p.getByLabel("Note", { exact: true }).fill("Something"); await button(p, "Save note"); await alert(p); } },
    { name: "the delete question", before: youData, reach: async (p) => { await button(p, /^Actions for the note: Prefers/); await p.getByRole("menuitem", { name: "Delete" }).click(); } },
    { name: "a note's menu", before: youData, reach: (p) => button(p, /^Actions for the note: Prefers/) },
    { name: "no notes", before: (p) => youData(p, { "/notes": [] }), reach: (p) => expect(p.getByText("No notes yet")).toBeVisible() },
    { name: "loading", before: youData, reach: loading("/notes*", "Loading the notes") },
    { name: "an error", before: down("/notes"), reach: again },
  ],
  "/you/feedback": [
    { name: "a message that was not sent", before: noSave("/feedback*"), reach: async (p) => { await p.getByRole("radio", { name: "Something is wrong" }).click(); await p.getByLabel("Your message").fill(LONG_NAME); await button(p, "Send"); await alert(p); } },
    { name: "sent", before: async (p) => { await youData(p); await answer(p, "/feedback*", { id: "a" }, 201); }, reach: async (p) => { await p.getByRole("radio", { name: "I have an idea" }).click(); await p.getByLabel("Your message").fill("A darker chart"); await button(p, "Send"); await expect(p.getByText("Thank you, it is sent")).toBeVisible(); } },
  ],
  "/you/colours": [{ name: "Papir and dark", before: youData, reach: async (p) => { await p.getByRole("radio", { name: "Papir" }).click(); await p.getByRole("radio", { name: "Papir" }).focus(); } }],
  "/you/rules": [
    { name: "every rule", before: youData, reach: (p) => expect(p.getByRole("heading", { name: "Longest run" })).toBeVisible() },
    { name: "one that waits, one in use and earlier ones", before: (p) => youData(p, { "/rule-proposals": { pending: [RULE_PROPOSAL], approved: [{ ...RULE_PROPOSAL, id: 2, status: "approved", in_use: true }], decided: [{ ...RULE_PROPOSAL, id: 3, status: "rejected" }, { ...RULE_PROPOSAL, id: 4, status: "approved", in_use: false }] } }), reach: (p) => expect(p.getByRole("heading", { name: "Earlier" })).toBeVisible() },
    { name: "an answer that was not saved", before: async (p) => { await youData(p, { "/rule-proposals": { pending: [RULE_PROPOSAL], approved: [], decided: [] } }); await answer(p, "/rule-proposals/1/approve", { detail: "Down" }, 500); }, reach: async (p) => { await button(p, "Approve"); await alert(p); } },
    { name: "loading", before: youData, reach: loading("/research/rules*", "Loading your plan rules") },
    { name: "an error", before: down("/research/rules"), reach: again },
  ],
  "/gyms": [
    { name: "the bands", before: youData, reach: (p) => expect(p.getByText("Hardest in a year")).toBeVisible() },
    { name: "long names", before: (p) => youData(p, { "/gyms": longGyms }), reach: (p) => p.getByText("Archived (1)").click() },
    { name: "a colour's grade that was not saved", overlay: true, before: noSave("/gyms/*"), reach: async (p) => { await button(p, /^red/i); await inSheet(p, "Save"); await alert(p); } },
    { name: "the editor, not saved", before: noSave("/gyms/*", { "/gyms": longGyms }), reach: async (p) => { await button(p, /^Edit/); await button(p, /^Archive Donau/); await button(p, "Save gym"); await alert(p); } },
    { name: "a new gym", before: youData, reach: (p) => button(p, "Add a gym") },
    { name: "no gyms", before: (p) => youData(p, { "/gyms": none.gyms }), reach: (p) => expect(p.getByText("No gyms yet")).toBeVisible() },
    { name: "loading", before: youData, reach: loading("/gyms*", "Loading your gyms") },
    { name: "an error", before: down("/gyms"), reach: again },
  ],
  "/templates": [
    { name: "own forms, and two picked", before: youData, reach: async (p) => { await button(p, "Fingerboard"); await button(p, "Intervals"); await expect(p.getByRole("button", { name: "Add 2" })).toBeVisible(); } },
    { name: "a form that was not added", before: noSave("/templates/*"), reach: async (p) => { await button(p, "Fingerboard"); await button(p, "Add 1"); await alert(p); } },
    { name: "long names, and an old one", before: (p) => youData(p, { "/templates": longForms }), reach: (p) => p.getByText("Archived (1)").click() },
    { name: "the editor with every field open once", before: noSave("/templates/*", { "/templates": longForms }), reach: async (p) => { await button(p, /^Donau/); await button(p, /^Exercises/); await button(p, "Save form"); await alert(p); } },
    { name: "the editor, a running form with a new sets field", before: youData, reach: async (p) => { await button(p, "Make your own form"); await p.getByRole("radio", { name: "Run" }).click(); await button(p, "Add field"); await button(p, /^Sets/); await button(p, "Add column"); } },
    { name: "the editor, a new number field", before: youData, reach: async (p) => { await button(p, "Make your own form"); await button(p, "Add field"); await button(p, /^Number/); await button(p, "Reps"); } },
    { name: "the kinds of field", before: youData, reach: async (p) => { await button(p, "Make your own form"); await button(p, "Add field"); } },
    { name: "no forms", before: (p) => youData(p, { "/templates": none.templates }), reach: (p) => expect(p.getByRole("button", { name: "Mobility" })).toBeVisible() },
    { name: "loading", before: youData, reach: loading("/templates*", "Loading your log forms") },
    { name: "an error", before: down("/templates"), reach: again },
  ],
  "/exercises": [
    { name: "with the last time", before: youData, reach: (p) => expect(p.getByRole("button", { name: /^Squat/ })).toContainText("70") },
    { name: "a long name, and one that was not restored", before: noSave("/exercises/*", { "/exercises": longExercises }), reach: async (p) => { await button(p, "Archived (1)"); await button(p, /^Restore/); await alert(p); } },
    { name: "nothing found", before: youData, reach: (p) => p.getByRole("searchbox").fill("Donaudampfschifffahrtsgesellschaft") },
    { name: "the sheet, not saved", overlay: true, before: noSave("/exercises/*"), reach: async (p) => { await button(p, /^Squat/); await inSheet(p, "Save"); await alert(p); } },
    { name: "no exercises", before: (p) => youData(p, { "/exercises": none.exercises }), reach: (p) => expect(p.getByText(/^No exercises yet/)).toBeVisible() },
    { name: "loading", before: youData, reach: loading("/exercises*", "Loading your exercises") },
    { name: "an error", before: down("/exercises"), reach: again },
  ],
};
