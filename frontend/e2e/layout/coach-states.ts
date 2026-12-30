// The states of Coach and Past chats. sweep.layout.ts and coach.layout.ts open them.
import { expect, type Page } from "@playwright/test";
import { API, CHANGES, DATA, LOAD_PROPOSAL, pastChat, PAST_CHATS, RULE_PROPOSAL } from "../mock-api";
import { answer, LONG_NAME, type PageState } from "./every-day-states";

const CHAT = "00000000-0000-0000-0000-0000000000c1";

type Reply = { reply: string } & Record<string, unknown>;

/** The server's newest chat: one message and one answer with these cards. */
export const chat = (reply: Reply, said = "Can you help me with this week?") => pastChat(CHAT, said, "2026-11-25T08:00:00.000000+00:00", reply);

export const LONG_ANSWER: Reply = {
  reply: [
    "2 weeks before the race. Cut your distance by about half, a little at a time. [[bosquet-2007:c1]] Keep as many runs, at the same pace. [[wang-2023:c1]]",
    "**What it means for you**\n- Week 11: 24 km, with one run at race pace\n- Week 12: 14 km, and rest on Friday\n- Strength: one short session, no new exercises",
    "A review I found just now, not yet checked by us, says the same for shorter races. [[pmid:90000004]]",
    "The studies measured time trials and not races, so use it as a guide. Tell me when your race is, and I can move the weeks around it.",
  ].join("\n\n"),
  citations: [
    { claim_id: "bosquet-2007:c1", cite: "Bosquet 2007", paper_key: "bosquet-2007", evidence: "strong" },
    { claim_id: "wang-2023:c1", cite: "Wang 2023", paper_key: "wang-2023", evidence: "moderate" },
    { claim_id: "pmid:90000004", cite: "Saunders 2019", paper_key: "pmid:90000004", evidence: null, live: true, title: "Tapering in runners: a systematic review", journal: "Sports Medicine", year: 2019, grade: "review" },
  ],
};

const [FASTER] = CHANGES.change_proposals;
/** A change with everything a card can hold. */
export const LONG_CHANGE = {
  ...FASTER,
  plan: { ...FASTER.plan, name: LONG_NAME },
  load_advice: LOAD_PROPOSAL.load_advice,
  warnings: [...FASTER.warnings, "Week 3 goes 12% above the last full week (L1b)."],
  rule_sources: { L1b: ["damsted-2018:c1", "damsted-2019:c1"] },
};

const CARDS: Record<string, { reply: Reply; shows: RegExp }> = {
  "a logged session": { reply: { reply: "Logged your session.", logged_sessions: [DATA.sessions[0]] }, shows: /^Logged/ },
  "a draft": {
    reply: { reply: "I read it like this. Is it right?", drafts: [{ sport: "climbing", date: "2026-11-24", duration_min: 95, effort: 7, notes: null, tags: ["sore", "slept_badly"], climbs: [{ system: "gym", grade: "red", style: "boulder", sent: true, attempts: 2 }] }] },
    shows: /^Draft/,
  },
  "a profile change": {
    reply: { reply: "Shall I change your profile?", profile_updates: [{ profile_update: true, stored: false, changes: { sessions_per_week: 4 }, before: { sessions_per_week: 3 } }] },
    shows: /^Profile change/,
  },
  "a note": {
    reply: { reply: "I can remember this.", note_proposals: [{ note_proposal: true, stored: false, note: { text: "The left calf gets tight after runs over 12 km, most of all on hard ground.", sport: "running", kind: "observation", observed_on: "2026-11-24", claim_id: null } }] },
    shows: /^Suggested note/,
  },
  "a rule": { reply: { reply: "I found a trial that gives a smaller weekly step.", rule_proposals: [RULE_PROPOSAL] }, shows: /proposed source/ },
  "a plan": { reply: { reply: "Here is a plan. Nothing is saved until you accept it.", proposals: [LOAD_PROPOSAL] }, shows: /^Proposed plan/ },
  "a plan change": { reply: { reply: "Here is what I would change.", change_proposals: [LONG_CHANGE] }, shows: /^Proposed change/ },
};

export const latest = (page: Page, reply: Reply) => answer(page, "/conversations/latest", chat(reply));

/** Writes and sends. While the latest chat loads, the app holds a message back on
 *  purpose, and Enter does nothing: wait for that. */
export async function say(page: Page, words: string) {
  await page.getByLabel("Message").fill(words);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  await page.getByLabel("Message").press("Enter");
}

/** Sends a message that the API refuses or never gets. */
async function failToSend(page: Page) {
  await say(page, "Ran 8 km easy, 47 min, effort 4");
  await expect(page.getByRole("button", { name: "Send again" })).toBeVisible();
  await page.getByLabel("Message").blur(); // the menu is back
}

export const COACH_STATES: Record<string, PageState[]> = {
  "/coach": [
    {
      name: "a long answer with sources",
      before: (p) => latest(p, LONG_ANSWER),
      reach: (p) => expect(p.getByRole("region", { name: "Where it comes from" })).toBeVisible(),
    },
    ...Object.entries(CARDS).map(([name, { reply, shows }]) => ({
      name,
      before: (p: Page) => latest(p, reply),
      reach: (p: Page) => expect(p.getByRole("region", { name: shows })).toBeVisible(),
    })),
    { name: "an error with Send again", before: (p) => answer(p, "/chat", { detail: "The coach is not available." }, 503), reach: failToSend },
    { name: "no connection, with Send again", before: (p) => p.route(`${API}/chat`, (r) => r.abort()), reach: failToSend },
    {
      name: "the usage limit",
      before: (p) => answer(p, "/chat", { detail: "limit", limit: "global_month", support_url: "https://example.test/support" }, 429),
      reach: async (p) => {
        await say(p, "Ran 8 km easy, 47 min, effort 4");
        await expect(p.getByRole("link", { name: "Support the app" })).toBeVisible();
        await p.getByLabel("Message").blur();
      },
    },
    {
      name: "the text about data before the first message",
      before: (p) => p.addInitScript(() => localStorage.removeItem("treningsagent.dataSeen.00000000-0000-4000-8000-0000000e2e01")),
      reach: (p) => expect(p.getByRole("button", { name: "I understand" })).toBeInViewport({ ratio: 1 }),
    },
    {
      name: "the question before a chat is deleted",
      before: (p) => latest(p, LONG_ANSWER),
      reach: async (p) => {
        await p.getByRole("button", { name: "Chat options" }).click();
        await p.getByRole("menuitem", { name: "Delete chat" }).click();
        await expect(p.getByRole("alertdialog")).toBeVisible();
      },
    },
    {
      name: "an old chat that is gone",
      before: (p) => p.addInitScript(() => sessionStorage.setItem("treningsagent.openChat", JSON.stringify({ id: "gone", newest: "" }))),
      reach: (p) => expect(p.getByRole("heading", { name: "This chat was deleted" })).toBeVisible(),
    },
  ],
  "/coach/chats": [
    { name: "none", before: (p) => answer(p, "/conversations", []), reach: (p) => expect(p.getByRole("heading", { name: "No chats yet" })).toBeVisible() },
    { name: "an error", before: (p) => answer(p, "/conversations", { detail: "Saved chats are not available." }, 503), reach: (p) => expect(p.getByRole("button", { name: "Try again" })).toBeVisible() },
    {
      name: "fifty long names",
      before: (p) => answer(p, "/conversations", Array.from({ length: 50 }, (_, i) => ({ ...PAST_CHATS[0], conversation_id: `c${i}`, title: `${LONG_NAME} And a second line that goes on` }))),
      reach: (p) => expect(p.getByText("Your 50 newest chats are here.")).toBeVisible(),
    },
    {
      name: "loading",
      reach: async (p) => {
        await p.route(`${API}/conversations`, () => {}); // never answered
        await p.reload({ waitUntil: "commit" });
        await expect(p.getByRole("status", { name: "Loading your chats" })).toBeVisible();
      },
    },
  ],
};
