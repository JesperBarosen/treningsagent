// F3 and F8: the page about data and the step in Coach (app/privacy/words.ts) say only what the code
// does. Each sentence is tied to a file and a text in it, so it fails when that code is gone. A sentence
// that no code can prove says why, and a new sentence needs a row here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CONTACT_ADDRESS, PLACEHOLDER } from "@/app/privacy/contact";
import { CLOSING, PARTS, STEP_SENTENCES } from "@/app/privacy/words";

vi.mock("next/navigation", () => ({ usePathname: () => "/privacy", useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
const { PrivacyView } = await import("@/app/privacy/privacy-view");
const { DataStep } = await import("@/components/data-step");

const repo = join(__dirname, "..", "..");
const file = (path: string) => readFileSync(join(repo, path), "utf8").replaceAll("\r\n", "\n");

type Proof = [file: string, has: string][] | string;
const migration = (name: string) => `supabase/migrations/${name}.sql`;
const CHAT = "backend/chat.py";
const NOT_A_DOCTOR: Proof = [[CHAT, "You are not a medical professional and give no medical advice"]];
const CONTEXT: [string, string][] = [
  [CHAT, "training_profile.coach_context(training_profile.read(store))"],
  [CHAT, "plans.coach_context(store, today)"],
  [CHAT, "log_facts.coach_context(store, today)"],
  [CHAT, "coach_notes.coach_context(store, today)"],
  [CHAT, "pauses.coach_context("],
  ["backend/tools.py", '"name": "get_history"'],
  ["backend/tools.py", '"name": "get_goals"'],
];

const PROOFS: Record<string, Proof> = {
  // The step in Coach.
  "Claude is an AI made by Anthropic.": [[CHAT, "client: anthropic.Anthropic"], [CHAT, 'MODEL = "claude-']],
  "It gets what you write here, with your training log, profile, plans, goals, breaks and notes.": [...CONTEXT, [CHAT, "client.beta.messages.create(**request"]],
  "All of it is stored in a database at Supabase.": [["backend/db.py", "insert into public.conversation_events"], ["frontend/lib/supabase/client.ts", "createBrowserClient"]],
  "To find research, the coach sends search words to Voyage AI and Europe PMC, and they can come from what you wrote.": [
    ["backend/research.py", 'embedder.embed([query], "query")'],
    ["backend/research.py", "found = searcher(query)"],
    ["backend/research_embed.py", "https://api.voyageai.com/"],
    ["backend/europepmc.py", "www.ebi.ac.uk/europepmc"],
    ["backend/tools.py", "The question in a few general words, with its key terms. It leaves the "],
  ],
  "When the app fails, Sentry gets what failed and where in the code, never your words.": [
    ["backend/alerts.py", '"exception": {"values": [{"type": failed["type"], "stacktrace": {"frames": failed["frames"]}}]}'],
    ["frontend/lib/report.ts", "report(typeOf(error), routeOf(window.location.pathname), frames)"],
  ],
  "The coach is not a doctor.": NOT_A_DOCTOR,
  "To delete everything, ask the person who invited you.": [["docs/setup.md", "The app has no button for this, so a friend asks you."]],

  // The page.
  "The person who built this app and invited you is responsible for your data.": "A fact about people, not about the code.",
  "Supabase handles the sign-in and keeps your email address and your password.": [
    ["frontend/app/sign-in/sign-in-form.tsx", "supabaseBrowser().auth.signInWithPassword("],
    ["frontend/lib/supabase/client.ts", "createBrowserClient(SUPABASE_URL"],
  ],
  "A database at Supabase holds your sessions, plans, goals, profile, breaks and notes.": [
    [migration("20261111120000_create_sessions"), "create table public.sessions"],
    [migration("20261118120000_create_training_plans"), "create table public.training_plans"],
    [migration("20261115130000_create_goals"), "create table public.goals"],
    [migration("20261119120000_create_training_profiles"), "create table public.training_profiles"],
    [migration("20261115120000_create_pauses"), "create table public.pauses"],
    [migration("20261224100000_coach_notes"), "create table public.coach_notes"],
  ],
  "It also holds your chats with the coach, the feedback you send, and your gyms, exercises and log forms.": [
    [migration("20261222100000_conversations"), "create table public.conversation_events"],
    [migration("20261228090000_feedback"), "create table public.feedback"],
    [migration("20261116120000_create_gyms"), "create table public.gyms"],
    [migration("20261205120000_create_exercises"), "create table public.exercises"],
    [migration("20261116130000_create_session_templates"), "create table public.session_templates"],
  ],
  "It keeps your week reviews, with the note for next week that you write.": [
    [migration("20261114130000_create_week_reviews"), "create table public.week_reviews"],
    ["frontend/lib/week-review.ts", 'from("week_reviews")'],
  ],
  "It counts how much you use the coach, and notes a few taps.": [
    [migration("20261111120100_create_model_calls"), "input_tokens"],
    [migration("20261111190000_auth_users_and_chat_limit"), "create table public.chat_requests"],
    ["frontend/lib/events.ts", 'from("ui_events").insert'],
    ["frontend/app/review/review-view.tsx", '"weekly_review_done"'],
  ],
  "The app runs on Vercel, so what you send passes through Vercel.": [["backend/vercel.json", "maxDuration"], ["docs/deploy.md", "two Vercel projects on the Hobby plan"]],
  "Your phone or computer keeps your sign-in, copies of your chat and pages, a run that is not saved yet, and your settings.": [
    ["frontend/lib/supabase/cookie-jar.ts", "document.cookie"],
    ["frontend/lib/chat-storage.ts", "localStore().setItem(chatKey(userId)"],
    ["frontend/lib/saved-reads.ts", "localStore().setItem(key, value)"],
    ["frontend/lib/live-session.ts", "localStore().setItem(key, value)"],
    ["frontend/lib/theme.ts", "localStorage.setItem(THEME_KEY"],
  ],
  "It also keeps the text of a plan that you paste to import, until you accept the plan or sign out.": [
    ["frontend/lib/import-draft.ts", "localStore().setItem(key(user), value)"],
    ["frontend/app/plan/import/import-view.tsx", "forgetDraft(user"],
    ["frontend/lib/forget-visit.ts", "forgetDrafts()"],
  ],
  "When you import a plan, Claude gets the text that you paste, and nothing else about you.": [
    ["backend/plan_reading.py", '"messages": [{"role": "user", "content": f"<plan>\\n{marked(text, split(text))}\\n</plan>'],
    ["backend/plan_import.py", "client.with_options(max_retries=0).beta.messages.create(**request"],
  ],
  "Sign out removes the chat and the copies, and a run that is not saved stays on the device for you.": [
    ["frontend/lib/end-session.ts", "forgetVisit();"],
    ["frontend/lib/forget-visit.ts", "clearSavedChats();"],
    ["frontend/lib/forget-visit.ts", "clearSavedReads();"],
    ["frontend/components/nav.tsx", "forgetLiveOwner(); // a run that is not saved stays"],
  ],
  "Claude, an AI made by Anthropic, gets what you write to the coach.": [[CHAT, "client: anthropic.Anthropic"], [CHAT, "client.beta.messages.create(**request"]],
  "With it go your training log, profile, plans, goals, breaks and notes, as the coach needs them.": CONTEXT,
  "Anthropic says that it deletes what it gets this way within 30 days, with exceptions for misuse and legal duties, and that it does not train its models on it by default.":
    "What Anthropic says in its own help pages. No code can show it.",
  "When the coach looks up research, Voyage AI gets the search words that it writes, and your weekly running distance and climbing grade if your profile has them.": [
    ["backend/research.py", 'embedder.embed([query], "query")'],
    ["backend/research.py", 'f"runs about {km:g} km a week"'],
    ["backend/research.py", 'f"climbs at level {level}"'],
  ],
  "When the app's own library has too little, Europe PMC gets search words too.": [
    ["backend/research.py", "found = searcher(query)"],
    ["backend/research.py", "if (weak or not claims)"],
  ],
  "The search words can come from what you wrote.": [["backend/tools.py", "The question in a few general words, with its key terms. It leaves the "]],
  "When the app fails, Sentry gets the kind of error, the place in the code, the page and the browser's name, never your words or your training.": [
    ["frontend/lib/report.ts", "browserOf("],
    ["frontend/lib/report.ts", "routeOf(window.location.pathname)"],
    ["backend/alerts.py", '"transaction": route'],
    ["frontend/lib/report.ts", "Never an error's text"],
  ],
  "An error in your browser is sent from your device, so Sentry also sees your browser, its system and language, and its IP address, which the app asks it not to keep.": [
    ["frontend/lib/report.ts", 'infer_ip: "never"'],
  ],
  "When you send feedback, Sentry also gets a note that it came in, without its words.": [
    ["backend/feedback.py", "alerts.new_feedback("],
    ["backend/alerts.py", 'f"New feedback {feedback_id}"'],
  ],
  "The person who runs the app can read what is in the database.": [[migration("20261228090000_feedback"), "the maintainer reads it in Supabase"]],
  "It is kept until you delete it or your account is deleted.": "That nothing deletes it on a timer is an absence, which a text in a file can't show.",
  "In the app you can delete a session, a note or your chats.": [
    ["backend/api.py", '@app.delete("/sessions/{session_id}"'],
    ["backend/api.py", '@app.delete("/notes/{note_id}"'],
    ["backend/api.py", '@app.delete("/conversations"'],
  ],
  "When your account is deleted, the rows that belong to it in the database go with it.": [
    [migration("20261111190000_auth_users_and_chat_limit"), "references auth.users (id) on delete cascade"],
  ],
  "Supabase may keep backups for some days after that.": "What Supabase does. It depends on the plan.",
  "Anthropic, Voyage AI, Europe PMC, Vercel and Sentry keep what they get by their own rules.": "Says only that nobody here controls it.",
  "Ask the person who invited you.": [["docs/setup.md", "so a friend asks you"]],
  "The app has no button for it.": [["docs/setup.md", "The app has no button for this"]],
  "They delete your account and take your email address off the list of invited people.": [
    ["docs/setup.md", "delete from public.beta_invites where email"],
    ["docs/setup.md", "**Delete user**"],
  ],
  "The coach is not a doctor, and what it says is not medical advice.": NOT_A_DOCTOR,
};

const sentences = () => [...STEP_SENTENCES, ...PARTS.flatMap((p) => p.sentences), CLOSING];

describe("F3: the sentences about data", () => {
  it("are the ones with a proof here, and no other", () => {
    expect([...new Set(sentences())].sort()).toEqual(Object.keys(PROOFS).sort());
  });

  it.each(Object.entries(PROOFS).filter(([, p]) => typeof p !== "string"))("%s", (_, proofs) => {
    for (const [path, has] of proofs as [string, string][]) expect(file(path), `${path} no longer has: ${has}`).toContain(has);
  });

  it("the ones that no code proves are these", () => {
    expect(Object.keys(PROOFS).filter((s) => typeof PROOFS[s] === "string")).toEqual([
      "The person who built this app and invited you is responsible for your data.",
      "Anthropic says that it deletes what it gets this way within 30 days, with exceptions for misuse and legal duties, and that it does not train its models on it by default.",
      "It is kept until you delete it or your account is deleted.",
      "Supabase may keep backups for some days after that.",
      "Anthropic, Voyage AI, Europe PMC, Vercel and Sentry keep what they get by their own rules.",
    ]);
  });

  it("every table with an owner is deleted with the account", () => {
    const sql = readdirSync(join(repo, "supabase/migrations")).map((f) => file(`supabase/migrations/${f}`)).join("\n");
    const tables = [...sql.matchAll(/create table public\.(\w+) \(([\s\S]*?)\n\);/g)];
    const owned = tables.filter(([, , body]) => /^\s*user_id\s/m.test(body));
    expect(owned.length).toBeGreaterThan(15);
    for (const [, name, body] of owned) {
      // In the table, by an alter later, or through the conversation that the row belongs to.
      const cascades =
        /user_id[^,]*?references auth\.users \(id\) on delete cascade/.test(body) ||
        /references public\.conversations \(id, user_id\) on delete cascade/.test(body) ||
        sql.includes(`alter table public.${name}\n    add constraint ${name}_user_id_fkey\n    foreign key (user_id) references auth.users (id) on delete cascade;`);
      expect(cascades, `${name} keeps its rows when the account is deleted`).toBe(true);
    }
  });

  it("the page and the step show every one of them, and the page the five parts", () => {
    const page = render(<PrivacyView />).container.textContent!;
    for (const s of [...PARTS.flatMap((p) => p.sentences), CLOSING]) expect(page).toContain(s);
    expect(PARTS.map((p) => p.label)).toEqual(["Who is responsible", "What is stored, and where", "Who receives it", "How long it is kept", "How to get it deleted"]);
    for (const p of PARTS) expect(page).toContain(p.label);
    const step = render(<DataStep onDone={() => {}} />).container.textContent!;
    for (const s of STEP_SENTENCES) expect(step).toContain(s);
  });
});

describe("F8: the contact address", () => {
  const sources = () => [...readdirSync(join(repo, "frontend/app/privacy")).map((f) => `frontend/app/privacy/${f}`), "frontend/components/data-step.tsx"];
  const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}/i;

  it("is a placeholder until the build gets an address, and shows on the page", async () => {
    expect(CONTACT_ADDRESS).toBe(PLACEHOLDER);
    expect(render(<PrivacyView />).container).toHaveTextContent(PLACEHOLDER);
    vi.stubEnv("NEXT_PUBLIC_CONTACT_ADDRESS", " hello@example.com ");
    vi.resetModules();
    expect((await import("@/app/privacy/contact")).CONTACT_ADDRESS).toBe("hello@example.com");
    vi.unstubAllEnvs();
  });

  it("the TestFlight build gets the address too", () => {
    expect(file(".github/workflows/testflight.yml")).toContain("NEXT_PUBLIC_CONTACT_ADDRESS: ${{ vars.NEXT_PUBLIC_CONTACT_ADDRESS }}");
  });

  it("no source of the page holds an email address", () => {
    expect(EMAIL.test("write to someone@example.com")).toBe(true);
    for (const path of sources()) expect(file(path), path).not.toMatch(EMAIL);
  });
});
