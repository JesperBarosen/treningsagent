// The mocked API for the pages: the layout check (#110) and the qa agent's flows
// answer every call from e2e/fixtures/app-data.json. Nothing listens on API.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";

/** Nothing listens here, unless QA_REAL_API is set. MOCK_API_PORT moves it. */
export const API = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 8099}`;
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

const LOAD_SESSIONS = [0, 2, 5].map((day) => ({
  date: `2026-11-${24 + day}`, sport: "running", title: "Easy run", template_id: null,
  target: { duration_min: 48, effort: 4, distance_km: 8 },
}));

/** A plan that builds faster than the default (fix/load-advice), with the server's longest text. */
export const LOAD_PROPOSAL = {
  proposal: true, stored: false, goal: null, rules_applied: [],
  plan: {
    id: null, status: "proposed", name: "Four weeks towards a first half marathon", goal_id: null,
    start_date: "2026-11-23", end_date: "2026-12-20", weeks: 4, source: "coach",
    rationale: "You asked to build faster, so weeks 1 and 3 go up more than usual and week 4 is lighter.",
    week_meta: [1, 2, 3, 4].map((index) => ({ index, kind: index === 4 ? "deload" : "build", note: null })),
    sessions: LOAD_SESSIONS.map((s, i) => ({ ...s, id: null, plan_id: null, slot: 0, status: "planned",
      skip_reason: null, session_id: null, week: 1 + i, planned_load: 192 })),
    weekly: [576, 576, 660, 320].map((planned_load, i) => ({
      index: i + 1, kind: i === 3 ? "deload" : "build", week_start: "2026-11-23", sessions: 3, planned_load })),
    weekly_running_km: [24, 24, 29, 18],
  },
  accept: {
    name: "Four weeks towards a first half marathon", start_date: "2026-11-23", weeks: 4, goal_id: null,
    rationale: null, source: "coach", week_meta: [], sessions: LOAD_SESSIONS,
    context: { injury_or_pain: "none", checked_on: "2026-11-18", faster_than_default: true },
  },
  load_advice: {
    weeks: [{ week: 1, from_km: 20, km: 24, pct: 20, cautious_km: 22 }],
    default_pct: 10, limit_pct: 30, max_pct: 20,
    text: "This plan builds faster than the cautious default of at most 10% more running a week: week 1 goes up 20% (from 20 to 24 km) and week 3 goes up 20.8% (from 24 to 29 km). In one study of 261 runners (Damsted 2019), increases of 20 to 60% went with more injuries in the first three weeks than increases under 20%. The estimate was uncertain (a wide interval), and there was no significant difference at 8 and 14 weeks. 30% is the app's own maximum, not a proven limit: the one study behind it, of new runners, was not statistically certain.",
  },
};

/** The chat answer when the message names a "faster plan": one plan above the default. */
export const LOAD_CHAT = {
  reply: "This is faster than usual, because you asked. Nothing is saved until you accept it.",
  history: [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "text", text: "…" }] }],
  conversation_id: "00000000-0000-0000-0000-000000000003",
  logged_sessions: [],
  proposals: [LOAD_PROPOSAL],
};

/** Where the backend would mark the number: offsets into the quote. */
function markAt(quote: string, text: string) {
  const start = quote.indexOf(text);
  return { start, end: start + text.length };
}
const L1B_QUOTE =
  "Novice runners who progressed their weekly running distance by 5% a week over a 2-week period were less vulnerable to distance-related injuries than runners who increased by more than 30% in the same time.";
const L3_QUOTE = "A taper that cuts training volume by 50% over the last one to two weeks gave the best results.";

/** A source for a plan rule the coach proposed (feat/rule-proposals): a long title and quote. */
export const RULE_PROPOSAL = {
  id: 1, rule: "max_weekly_run_increase", code: "L1b", value: 0.05, status: "pending",
  text: "weekly running distance at most 5% above the last full (not lighter) week. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit",
  default_value: 0.1, default_text: "weekly running distance at most 10% above the last full (not lighter) week, a cautious default: the 10% rule itself isn't evidence-based. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit",
  pmid: "90000002", cite: "Nielsen 2014", journal: "Journal of Orthopaedic and Sports Physical Therapy", year: 2014,
  title: "Excessive progression in weekly running distance and risk of running-related injuries: an association which varies according to type of injury",
  grade: "single trial", link: "https://pubmed.ncbi.nlm.nih.gov/90000002/",
  quote: L1B_QUOTE, quote_match: markAt(L1B_QUOTE, "5%"), quote_value: "5% increase",
  reason: "You had a calf strain this autumn, so a smaller weekly step may suit you better than the default.",
  created_at: "2026-12-07T10:00:00Z", decided_at: null, in_use: false,
};

/** A source the user approved: another rule, so it sits next to the pending one. */
export const RULE_APPROVED = {
  ...RULE_PROPOSAL, id: 2, status: "approved", rule: "taper_factor", code: "L3", value: 0.5,
  text: "the last week before a race at about half of the usual volume",
  default_value: 0.6, default_text: "the last week before a race at about 60% of the usual volume",
  pmid: "90000003", cite: "Mujika 2003", journal: "Medicine and Science in Sports and Exercise", year: 2003,
  title: "Scientific bases for precompetition tapering strategies",
  grade: "review", link: "https://pubmed.ncbi.nlm.nih.gov/90000003/",
  quote: L3_QUOTE, quote_match: markAt(L3_QUOTE, "50%"), quote_value: "50% cut",
  reason: "Your race is in six weeks, and this review gives a clear range for the last week.",
  decided_at: "2026-12-07T10:05:00Z", in_use: true,
};

/** Plan rules with the approved source (L3), for You → Plan rules and the Why sheet. */
export const RULE_SOURCES = {
  L1a: { text: "no planned run more than 10% longer than the longest run in the 30 days before it", sources: ["frandsen-2025:c1"] },
  L1b: { text: "weekly running distance at most 10% above the last full (not lighter) week, a cautious default: the 10% rule itself isn't evidence-based. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury. 30% is the app's own maximum, not a proven limit", sources: ["damsted-2018:c1", "damsted-2019:c1"] },
  L3: {
    text: RULE_APPROVED.text, sources: ["pmid:90000003"],
    live: [{ id: "pmid:90000003", cite: "Mujika 2003", title: RULE_APPROVED.title, journal: RULE_APPROVED.journal,
      year: 2003, grade: "review", link: RULE_APPROVED.link, quote: RULE_APPROVED.quote, approved: true }],
  },
};

/** The chat answer when the message names a "plan rule": one pending proposal. */
export const RULE_CHAT = {
  reply: "I found a trial that gives a smaller weekly step. It waits for you under Plan rules.",
  history: [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "text", text: "…" }] }],
  conversation_id: "00000000-0000-0000-0000-000000000002",
  logged_sessions: [],
  rule_proposals: [RULE_PROPOSAL],
};

/** A stored chat of one message and one answer, as GET /conversations/{id} returns it. */
export const pastChat = (id: string, said: string, updated_at: string, reply: { reply: string } & Record<string, unknown>) => ({
  conversation_id: id, updated_at,
  history: [{ role: "user", content: said }, { role: "assistant", content: [{ type: "text", text: reply.reply }] }],
  items: [
    { seq: 0, kind: "user", text: said },
    { seq: 1, kind: "agent", citations: [], logged_sessions: [], drafts: [], proposals: [], change_proposals: [], profile_updates: [],
      rule_proposals: [], note_proposals: [], cards: [], ...reply },
  ],
});

/** The list of past chats, newest first, as GET /conversations returns it. */
export const PAST_CHATS = [
  ["Am I improving?", 0], ["Sunday off?", 1], ["Bouldering, 95 minutes, effort 7", 1], ["How long should I taper?", 3],
  ["Can I climb the day before a run?", 9], ["Why was that week lighter?", 14], ["Strength, 45 minutes", 24], ["A plan for a half marathon", 40],
].map(([title, daysAgo], i) => ({
  conversation_id: `00000000-0000-0000-0000-0000000001${String(i).padStart(2, "0")}`,
  title: String(title),
  updated_at: new Date(Date.parse("2026-11-25T08:00:00Z") - Number(daysAgo) * 86_400_000).toISOString().replace("Z", "000+00:00"),
}));

/** Answer every API call from the fixture (made by the backend's own tools). */
export async function mockApi(page: Page) {
  // The two test users have read the text about data (lib/data-step.ts); coach-states.ts takes it away.
  await page.addInitScript(() => {
    for (const n of ["01", "02"]) localStorage.setItem(`treningsagent.dataSeen.00000000-0000-4000-8000-0000000e2e${n}`, "1");
  });
  await page.route(`${API}/**`, async (route) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const url = new URL(req.url());
    const sport = url.searchParams.get("sport");
    // Mock switch for qa: a chat message that says "plan rule" gets one pending rule proposal.
    // And one that says "faster plan" gets a plan that builds faster than the default.
    const said = url.pathname === "/chat" ? (req.postData() ?? "") : "";
    const chatBody = /plan rule/i.test(said) ? RULE_CHAT : /faster plan/i.test(said) ? LOAD_CHAT : CHANGES;
    const decision = /^\/rule-proposals\/(\d+)\/(approve|reject|stop)$/.exec(url.pathname);
    if (decision) {
      const status = { approve: "approved", reject: "rejected", stop: "rejected" }[decision[2]];
      return route.fulfill({ headers: cors, json: { ...RULE_PROPOSAL, id: Number(decision[1]), status } });
    }
    // Stored chats (#220): none on the server, so a page shows its own cache.
    if (url.pathname === "/conversations/latest") return route.fulfill({ headers: cors, json: null });
    if (url.pathname.startsWith("/conversations")) {
      if (req.method() === "DELETE") return route.fulfill({ status: 204, headers: cors });
      if (req.method() === "POST") return route.fulfill({ status: 201, headers: cors, json: { seq: 1 } });
      if (url.pathname === "/conversations") return route.fulfill({ headers: cors, json: PAST_CHATS });
      const past = PAST_CHATS.find((c) => url.pathname === `/conversations/${c.conversation_id}`);
      if (past) return route.fulfill({ headers: cors, json: pastChat(past.conversation_id, past.title, past.updated_at, { reply: `Sample answer to: ${past.title}` }) });
      return route.fulfill({ status: 404, headers: cors, json: { detail: "Chat not found." } });
    }
    const body: Record<string, unknown> = {
      "/sessions": DATA.sessions,
      "/training-load": sport ? DATA.training_load.by_sport[sport] : DATA.training_load,
      "/progression": DATA.progression,
      "/goals": DATA.goals,
      "/pause": { active: null, recent: null },
      "/gyms": DATA.gyms,
      "/templates": DATA.templates,
      "/exercises": DATA.exercises,
      // Nothing filled in, as the server says it.
      "/profile": { onboarding: "done", preferred_days: [], injuries: [] },
      "/notes": [],
      "/plans": { current: PLAN, plans: [], can_import: true },
      "/chat": chatBody,
      "/rule-proposals": { pending: [RULE_PROPOSAL], approved: [RULE_APPROVED], decided: [] },
      "/research/rules": { rules: RULE_SOURCES },
    };
    return route.fulfill({ headers: cors, json: body[url.pathname] ?? {} });
  });
}
