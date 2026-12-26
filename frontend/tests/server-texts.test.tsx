// What the app makes of the texts that the server writes. The file is the one that
// backend/tests/test_server_texts.py checks against the real functions.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainLine } from "@/lib/rule-words";
import { PlanChangeCard } from "@/components/plan-change-card";
import type { PlanChangeProposal } from "@/lib/api";

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: {} }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({ sendChat: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  sendChat: api.sendChat,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
}));
const { Chat } = await import("@/app/chat");

type Changes = PlanChangeProposal["changes"];
const SERVER = JSON.parse(readFileSync(join(__dirname, "../../backend/tests/fixtures/server_texts.json"), "utf8")) as {
  limits: Record<
    | "day" | "days" | "weeks" | "none" | "week"
    | "own" | "own_minutes" | "own_and_another" | "own_and_week" | "own_hurts" | "own_sign" | "own_empty_log",
    { reply: string; line: string }
  >;
  proposals: Record<string, { changes: Omit<Changes[number], "index">[]; warnings: string[] }>;
};

// Dates are worded by how far they are from today.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26, 10) });
  vi.clearAllMocks();
  localStorage.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

async function answer(reply: string) {
  api.sendChat.mockResolvedValue({ reply, history: [], conversation_id: "c1", logged_sessions: [] });
  const user = userEvent.setup();
  render(<Chat />);
  await user.type(await screen.findByLabelText("Message"), "Can I run?{Enter}");
  await screen.findByText("Coach:", { exact: false });
  return document.querySelector<HTMLElement>("[data-answer-text]")!;
}
const large = (el: HTMLElement) => [...el.querySelectorAll("[data-large]")].map((e) => e.textContent);

afterEach(() => void vi.useRealTimers());

describe("an answer over the limit for running", () => {
  it.each([
    ["day", ["At most 7.4 km on Monday"]],
    ["days", ["At most 7.4 km on Monday"]],
    ["weeks", ["At most 7.4 km on Monday"]],
    ["none", ["No run on Sunday"]],
    ["week", ["At most 15.4 km in all next week"]],
    // A run of the user's own plan.
    ["own", ["At most 7.7 km on Saturday"]],
    ["own_minutes", ["At most 46 min on Saturday"]],
    ["own_and_another", ["No run on Sunday"]],
    ["own_and_week", ["At most 46 min on Saturday"]],
    ["own_hurts", ["At most 7.7 km on Saturday"]],
    ["own_sign", ["No run on Saturday"]],
    ["own_empty_log", ["Not the 14 km in your plan on Saturday"]],
  ] as const)("shows only the limit large, before the advice: %s", async (form, limits) => {
    const { reply, line } = SERVER.limits[form];
    const el = await answer(`${reply}\n\n${line}`);
    expect(large(el)).toEqual(limits);
    expect(screen.queryByTestId("answer-lead")).toBeNull();
    // The advice is all there, after the limit, and the server's own line is not said twice.
    expect(el.textContent!.indexOf(limits[0])).toBeLessThan(el.textContent!.indexOf(reply));
    expect(el.textContent).toContain(reply);
    expect(el.textContent).not.toContain("(From the app");
  });

  // The server counts a later limit as if the user had run the 20 km before it.
  it("gives no number for a later day, and says that it is over the limit too", async () => {
    const days = await answer(`${SERVER.limits.days.reply}\n\n${SERVER.limits.days.line}`);
    expect(days).toHaveTextContent("The answer is over the limit on Thursday too. Ask the coach for a new number before you run then.");
    expect(days).not.toHaveTextContent(/no run/i);
  });

  it("tells two weeks apart, without the number that builds on the first run", async () => {
    const weeks = await answer(`${SERVER.limits.weeks.reply}\n\n${SERVER.limits.weeks.line}`);
    expect(weeks).toHaveTextContent("over the limit on Monday a week later too");
    expect(weeks).not.toHaveTextContent("22 km");
  });

  it("says the date of a run that is more than a week ahead", async () => {
    const el = await answer("Your plan has 12 km.\n\n(From the app: going by your log, this is more running than the app's limits allow. What fits with the other runs above: Saturday 9 January: at most 8.4 km (your plan has 12 km).)");
    expect(large(el)).toEqual(["At most 8.4 km on Saturday 9 January"]);
  });

  it("is what the reader lands on when the answer is longer than the screen", async () => {
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { top: this.matches("[data-testid=app-limit]") ? -300 : 0 } as DOMRect;
    });
    const { reply, line } = SERVER.limits.day;
    await answer(`${reply}\n\n${line}`);
    const calls = vi.mocked(window.HTMLElement.prototype.scrollIntoView).mock;
    expect(calls.contexts.at(-1)).toBe(screen.getByTestId("app-limit"));
    expect(calls.lastCall).toEqual([{ block: "start" }]);
    rect.mockRestore();
  });

  it("keeps the words of a line it cannot read, and shows nothing of the answer large", async () => {
    const el = await answer("Run 20 km on Monday, easy.\n\n(From the app: going by your log, keep it short this week.)");
    expect(large(el)).toEqual(["Keep it short this week."]);
  });

  it("leaves a normal answer as it was: it starts large", async () => {
    const el = await answer("Run 6 km on Sunday, easy.");
    expect(large(el)).toEqual(["Run 6 km on Sunday, easy."]);
    expect(screen.queryByTestId("app-limit")).toBeNull();
  });
});

describe("the lines of a plan change card", () => {
  function card({ changes, warnings }: { changes: Omit<Changes[number], "index">[]; warnings: string[] }) {
    render(
      <PlanChangeCard
        proposal={{
          change_proposal: true, stored: false, version: "v", reason: "you are away until Friday 2026-12-04.",
          plan: { id: 1, name: "P", start_date: "2026-11-23", weeks: 4, end_date: "2026-12-20" },
          changes: changes.map((c, index) => ({ ...c, index })), warnings, accept: { version: "v", changes: [], context: {} },
        }}
        status="open"
        onAccept={async () => {}}
        onDismiss={() => {}}
      />,
    );
    const lines = (name: string) => {
      const list = screen.queryByRole("list", { name });
      return list ? within(list).getAllByRole("listitem").map((l) => l.textContent!.replaceAll("\xa0", " ")) : [];
    };
    return { changes: lines("Changes"), notes: lines("Notes"), all: [...lines("Changes"), ...lines("Notes"), screen.getByText(/you are away/i).textContent!] };
  }

  it("has every type of change to look at", () => {
    expect(new Set(Object.values(SERVER.proposals).flatMap((p) => p.changes.map((c) => c.type)))).toEqual(
      new Set(["move", "remove", "add", "edit", "lighter", "shift"]),
    );
  });

  it.each(Object.keys(SERVER.proposals))("reads as people write: %s", (name) => {
    const { all } = card(SERVER.proposals[name]);
    expect(all.length).toBeGreaterThan(1);
    for (const line of all) {
      expect(line).toMatch(/^\p{Lu}/u);
      expect(line).not.toMatch(/\b(\p{L}+)\s*\1\b/iu); // "SkipSkip", "Skip Skip"
      expect(line).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(line).not.toMatch(/\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/);
      expect(line.split(/\W+/).slice(0, 2).join(" ")).not.toMatch(/^(?:Edit Change|Edit Rename|Shift Move|Lighter Make)/);
    }
  });

  it("says each change in one sentence", () => {
    const added = card(SERVER.proposals.add).changes;
    expect(added).toEqual(["Skip the Easy run on Tuesday 1 December", "Add Easy climbing on Sunday 6 December (60 min, effort 4)"]);
  });

  it("says a warning as a sentence", () => {
    const { notes } = card(SERVER.proposals.after_a_break);
    expect(notes).toEqual([
      "The 6.5 km run on Saturday 28 November is too long after 15 days without a run: the limit is 4.5 km (75% of the 6 km longest run from before the break; an app default, not proven by research).",
    ]);
  });
});

describe("a line in plain words", () => {
  it.each([
    ["knee, surgery 12 Mar 2025", "Knee, surgery 12 March 2025"],
    ["knee, surgery 2025-03-12", "Knee, surgery 12 March 2025"],
    ["rest until Sunday, 2027-01-03", "Rest until Sunday 3 January"],
    ["rest until Sunday (2027-01-03)", "Rest until Sunday 3 January"],
    ["the Easy run on Tuesday 1 Dec effort 6 → 4", "The Easy run on Tuesday 1 December, effort 6 → 4"],
    ["the Easy run on Tuesday 1 Dec 7.5 → 5 km", "The Easy run on Tuesday 1 December, 7.5 → 5 km"],
  ])("%s", (text, words) => expect(plainLine(text).replaceAll("\xa0", " ")).toBe(words));
});
