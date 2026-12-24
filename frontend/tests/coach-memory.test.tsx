import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note, NoteProposal, PlanChangeProposal, PlannedSession, PlanProposal } from "@/lib/api";

// What the coach remembers (docs/coach-memory.md): the chat's note card, the
// page under You, "Why this session?" and the change card's reason.

vi.mock("next/navigation", () => ({
  usePathname: () => "/you/notes",
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { signOut: vi.fn() } }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));
const api = vi.hoisted(() => ({
  sendChat: vi.fn(),
  getNotes: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  confirmNote: vi.fn(),
  deleteNote: vi.fn(),
  applyPlanChange: vi.fn(),
  createPlan: vi.fn(),
  getResearchRules: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
  getTrainingLoad: () => Promise.reject(new Error("not under test")),
  getPause: async () => ({ active: null, recent: null }),
  getProfile: async () => ({ onboarding: "done", injuries: [], preferred_days: [] }),
}));

const { Chat } = await import("@/app/chat");
const { NotesView } = await import("@/app/you/notes/notes-view");
const { YouView } = await import("@/app/you/you-view");
const { WhySessionSheet, resetRulesCache } = await import("@/components/why-session-sheet");
const { ApiError } = await import("@/lib/api");
const { agentItem, merge, repeatsNote, EMPTY } = await import("@/lib/chat-model");
const { patternLine } = await import("@/lib/notes");

const TEXT = "Sleeps badly before night shifts";
const PROPOSAL: NoteProposal = {
  note_proposal: true,
  stored: false,
  note: { text: TEXT, sport: null, kind: "circumstance", observed_on: "2026-12-20", claim_id: null },
  for_coach: "Not remembered yet: only the user's Save stores this note.",
};
const NOTE: Note = {
  id: 12, text: TEXT, sport: "running", kind: "circumstance", observed_on: "2026-08-01",
  confirmed_on: "2026-08-01", old: true, source: "coach", claim_id: null,
};
const CLAIM = { claim_id: "damsted-2019:c1", cite: "Damsted 2019", paper_key: "damsted-2019", evidence: "moderate" as const };
const MIGRATION = "Notes are not set up yet. Run the migration.";

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetRulesCache();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.getNotes.mockResolvedValue([NOTE]);
  api.getResearchRules.mockResolvedValue({ rules: {} });
  api.createNote.mockResolvedValue({ ...NOTE, id: 31, old: false });
});

/** Fails after the button is disabled, where a browser drops its focus and jsdom does not. */
const failsUnfocused = (error: Error) => async () => {
  await waitFor(() => expect(document.activeElement).toBeDisabled());
  (document.activeElement as HTMLElement).blur();
  throw error;
};

const answer = (extra: object) => ({
  reply: "Noted. It waits for you.",
  history: [{ role: "user", content: "x" }, { role: "assistant", content: [{ type: "text", text: "…" }] }],
  conversation_id: "c1",
  logged_sessions: [],
  ...extra,
});

async function chat(extra: object) {
  api.sendChat.mockResolvedValue(answer(extra));
  const user = userEvent.setup();
  render(<Chat />);
  await user.type(await screen.findByLabelText("Message"), "Remember this{Enter}");
  return user;
}

/** The history that goes with the next message. */
async function historyAfter(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Message"), "and then{Enter}");
  await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(2));
  return JSON.stringify(api.sendChat.mock.calls[1][1]);
}

describe("the note card in the chat", () => {
  const card = () => screen.findByRole("region", { name: "Suggested note" });

  it("shows the text and the day, says nothing is stored, and never shows for_coach", async () => {
    await chat({ note_proposals: [PROPOSAL] });
    const c = await card();
    expect(within(c).getByText(TEXT)).toHaveAttribute("data-sensitive");
    expect(within(c).getByText("Suggested note · not saved yet")).toBeInTheDocument();
    expect(within(c).getByText(/^Observed Sunday,? 20 December 2026$/)).toBeInTheDocument();
    expect(screen.queryByText(/Not remembered yet/)).not.toBeInTheDocument();
    for (const name of ["Save", "Edit", "Dismiss"]) expect(within(c).getByRole("button", { name })).toHaveClass("min-h-11");
    expect(api.createNote).not.toHaveBeenCalled();
  });

  it("saves the edited text as the coach's note, and tells the coach without its words", async () => {
    const user = await chat({ note_proposals: [PROPOSAL] });
    const c = await card();
    await user.click(within(c).getByRole("button", { name: "Edit" }));
    const box = within(c).getByRole("textbox", { name: "Note text" });
    await user.clear(box);
    await user.type(box, "Sleeps little after night shifts");
    await user.click(within(c).getByRole("button", { name: "Save" }));
    expect(api.createNote).toHaveBeenCalledWith({ ...PROPOSAL.note, text: "Sleeps little after night shifts", source: "coach" });
    expect(await screen.findByText("Note saved")).toBeInTheDocument();
    const history = await historyAfter(user);
    expect(history).toContain("[User saved the note (id 31).]");
    expect(history).not.toMatch(/night shifts/);
  });

  it("Dismiss stores nothing and tells the coach", async () => {
    const user = await chat({ note_proposals: [PROPOSAL] });
    await user.click(within(await card()).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Suggested note" })).not.toBeInTheDocument();
    expect(api.createNote).not.toHaveBeenCalled();
    const history = await historyAfter(user);
    expect(history).toContain("[User dismissed the note. Nothing was stored.]");
    expect(history).not.toMatch(/night shifts/);
  });

  it("keeps the card open with the server's message when Save fails", async () => {
    api.createNote.mockImplementation(failsUnfocused(new ApiError(MIGRATION, 503)));
    const user = await chat({ note_proposals: [PROPOSAL] });
    const c = await card();
    within(c).getByRole("button", { name: "Save" }).focus();
    await user.keyboard("{Enter}");
    expect(await within(c).findByRole("alert")).toHaveTextContent(MIGRATION);
    expect(within(c).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(within(c).getByRole("alert")).toHaveFocus();
  });

  it("keeps its state with a stored chat", () => {
    const item = agentItem("c1:2", { reply: "r", logged_sessions: [], note_proposals: [PROPOSAL] }, [
      { type: "note_proposals", index: 0, status: "saved", data: null },
    ]);
    expect(item.notes?.[0].status).toBe("saved");
    const merged = merge(EMPTY, {
      conversation_id: "c1", updated_at: null, history: [],
      items: [{ seq: 2, kind: "agent", reply: "r", logged_sessions: [], note_proposals: [PROPOSAL], cards: [] }],
    });
    expect(merged.items[0]).toMatchObject({ notes: [{ status: "open" }] });
    // An old stored chat has no list.
    expect(agentItem("c1:2", { reply: "r", logged_sessions: [] }).notes).toEqual([]);
  });

  it("a note's id never counts as a session's", () => {
    const edited = "[User edited the session to: Run on 2026-12-01 (id 12).]";
    expect(repeatsNote([{ role: "user", content: edited }, { role: "user", content: "[User saved the note (id 12).]" }], edited)).toBe(true);
  });
});

describe("the page What the coach remembers", () => {
  const row = async () => within(await screen.findByTestId("note-row"));
  async function menu(user: ReturnType<typeof userEvent.setup>, item: string) {
    await user.click(await screen.findByRole("button", { name: `Actions for the note: ${TEXT}` }));
    await user.click(screen.getByRole("menuitem", { name: item }));
  }

  it("is a row under You", () => {
    render(<YouView />);
    expect(screen.getByRole("link", { name: "What the coach remembers" })).toHaveAttribute("href", "/you/notes");
  });

  it("lists a note with its kind, sport and dates, and hides its text in discreet mode", async () => {
    render(<NotesView />);
    expect(screen.getByLabelText("Loading the notes")).toBeInTheDocument();
    const r = await row();
    expect(r.getByText(TEXT)).toHaveAttribute("data-sensitive");
    expect(r.getByText(TEXT)).toHaveClass("break-words");
    expect(r.getByText("Circumstance · Running")).toBeInTheDocument();
    expect(r.getByText(/^Observed Saturday,? 1 August 2026$/)).toBeInTheDocument();
    expect(r.getByText(/^Last confirmed Saturday,? 1 August 2026$/)).toBeInTheDocument();
    expect(screen.getByText(/No other user can read them/)).toBeInTheDocument();
  });

  it("Still true confirms an old note and removes the mark", async () => {
    api.confirmNote.mockResolvedValue({ ...NOTE, old: false, confirmed_on: "2026-12-24" });
    const user = userEvent.setup();
    render(<NotesView />);
    const r = await row();
    expect(r.getByText(/^Old note/)).toBeInTheDocument();
    await user.click(r.getByRole("button", { name: "Still true" }));
    expect(api.confirmNote).toHaveBeenCalledWith(12);
    expect(r.queryByText(/^Old note/)).not.toBeInTheDocument();
    expect(r.queryByRole("button", { name: "Still true" })).not.toBeInTheDocument();
    expect(r.getByRole("button", { name: /^Actions for the note/ })).toHaveFocus();
  });

  it("asks before a delete, then removes the row", async () => {
    api.deleteNote.mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<NotesView />);
    await menu(user, "Delete");
    expect(api.deleteNote).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole("alertdialog", { name: "Delete note" })).getByRole("button", { name: "Delete" }));
    expect(api.deleteNote).toHaveBeenCalledWith(12);
    expect(screen.queryByTestId("note-row")).not.toBeInTheDocument();
    expect(screen.getByText(/No notes yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a note" })).toHaveFocus();
  });

  it("keeps the question and the focus when a delete fails", async () => {
    api.deleteNote.mockImplementation(failsUnfocused(new ApiError("The database failed", 500)));
    const user = userEvent.setup();
    render(<NotesView />);
    await menu(user, "Delete");
    const box = screen.getByRole("alertdialog", { name: "Delete note" });
    await user.click(within(box).getByRole("button", { name: "Delete" }));
    expect(await within(box).findByRole("alert")).toHaveFocus();
    expect(screen.getByTestId("note-row")).toHaveTextContent(TEXT);
  });

  it("edits, and sends only what changed so the note is not confirmed by accident", async () => {
    api.updateNote.mockResolvedValue({ ...NOTE, kind: "reaction", sport: null });
    const user = userEvent.setup();
    render(<NotesView />);
    await menu(user, "Edit");
    const form = within(screen.getByRole("form", { name: "Edit note" }));
    expect(form.getByRole("textbox", { name: "Note" })).toHaveAttribute("data-sensitive");
    await user.selectOptions(form.getByRole("combobox", { name: "Kind" }), "reaction");
    await user.selectOptions(form.getByRole("combobox", { name: "Sport" }), "");
    await user.click(form.getByRole("button", { name: "Save note" }));
    expect(api.updateNote).toHaveBeenCalledWith(12, { kind: "reaction", sport: null });
    expect(screen.getByText("Reaction · Any sport")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Actions for the note/ })).toHaveFocus();
  });

  it("adds a note, and keeps the form with the server's message when that fails", async () => {
    api.getNotes.mockResolvedValue([]);
    api.createNote.mockRejectedValueOnce(new ApiError(MIGRATION, 503));
    const user = userEvent.setup();
    render(<NotesView />);
    await user.click(await screen.findByRole("button", { name: "Add a note" }));
    const form = screen.getByRole("form", { name: "New note" });
    await user.type(within(form).getByRole("textbox", { name: "Note" }), "  Likes mornings  ");
    await user.click(within(form).getByRole("button", { name: "Save note" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(MIGRATION);
    api.createNote.mockResolvedValue({ ...NOTE, id: 40, text: "Likes mornings", old: false });
    await user.click(within(form).getByRole("button", { name: "Save note" }));
    expect(api.createNote).toHaveBeenLastCalledWith({ text: "Likes mornings", kind: "preference", sport: null });
    expect(await screen.findByText("Likes mornings")).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("shows a failed load with its message and a retry, and offline as offline", async () => {
    api.getNotes.mockRejectedValueOnce(new ApiError(MIGRATION, 503));
    const user = userEvent.setup();
    const first = render(<NotesView />);
    expect(await screen.findByRole("alert")).toHaveTextContent(MIGRATION);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    first.unmount();
    api.getNotes.mockRejectedValueOnce(new ApiError("x", null));
    render(<NotesView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the backend");
  });
});

const RUN: PlannedSession = {
  id: 2, plan_id: 1, date: "2026-12-26", slot: 0, sport: "running", template_id: null, title: "Easy run",
  target: { duration_min: 30, effort: 4 }, status: "planned", skip_reason: null, session_id: null, week: 1,
  planned_load: 120,
};

describe("Why this session?", () => {
  it("shows the notes with their dates and the research behind the session", async () => {
    const why = { notes: [{ id: 12, text: TEXT, observed_on: "2026-08-01" }], claims: [CLAIM] };
    render(<WhySessionSheet session={{ ...RUN, why }} kind={null} onClose={vi.fn()} />);
    const notes = within(screen.getByTestId("why-notes"));
    expect(notes.getByText(TEXT)).toHaveAttribute("data-sensitive");
    expect(notes.getByText(/^Observed Saturday,? 1 August 2026$/)).toBeInTheDocument();
    expect(within(screen.getByTestId("why-claims")).getByRole("button", { name: /Damsted 2019/ })).toBeInTheDocument();
  });

  it("looks as before without why", () => {
    render(<WhySessionSheet session={RUN} kind={null} onClose={vi.fn()} />);
    expect(screen.getByTestId("why-session")).toBeInTheDocument();
    expect(screen.queryByTestId("why-notes")).not.toBeInTheDocument();
    expect(screen.queryByTestId("why-claims")).not.toBeInTheDocument();
  });
});

describe("the change card's reason, and Accept", () => {
  const context = { available_days: ["friday"], injuries_seen: "abc", note_ids: [12], claim_ids: [CLAIM.claim_id] };
  const CHANGE: PlanChangeProposal = {
    change_proposal: true, stored: false,
    plan: { id: 7, name: "Base plan", start_date: "2026-12-21", weeks: 6, end_date: "2027-01-31" },
    version: "v1", reason: "A lighter week.",
    changes: [{ index: 0, type: "remove", label: "Skip", description: "Skip Saturday's run" }],
    warnings: [],
    accept: { version: "v1", changes: [{ type: "remove", planned_id: 3 }], context },
    because: "pattern", pattern: { signal: "harder_than_planned", sport: "running", count: 3 },
    note_ids: [12], claims: [CLAIM],
  };

  it("says what the app counted, cites the claim and names the note, and Accept sends the context whole", async () => {
    api.applyPlanChange.mockResolvedValue({ plan: { id: 7 }, applied: [] });
    const user = await chat({ change_proposals: [CHANGE] });
    const c = within(await screen.findByRole("region", { name: "Proposed change: Base plan" }));
    expect(c.getByText("Harder than planned in 3 running sessions in the last 28 days")).toBeInTheDocument();
    expect(within(c.getByTestId("change-pattern")).getByRole("button", { name: /Damsted 2019/ })).toBeInTheDocument();
    expect(c.getByTestId("change-note-based")).toHaveTextContent("Based on a note you saved");
    await user.click(c.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(api.applyPlanChange).toHaveBeenCalledWith(7, { ...CHANGE.accept }));
    expect(api.applyPlanChange.mock.calls[0][1].context).toEqual(context);
  });

  it("shows neither line on an old card", async () => {
    const old = { ...CHANGE, because: undefined, pattern: undefined, note_ids: undefined, claims: undefined };
    await chat({ change_proposals: [old] });
    await screen.findByRole("region", { name: "Proposed change: Base plan" });
    expect(screen.queryByTestId("change-pattern")).not.toBeInTheDocument();
    expect(screen.queryByTestId("change-note-based")).not.toBeInTheDocument();
  });

  it("Accept of a plan sends its context whole too", async () => {
    const accept = {
      name: "Base plan", start_date: "2026-12-28", weeks: 4, goal_id: null, week_meta: [], rationale: null,
      source: "coach" as const, sessions: [], context,
    };
    const plan: PlanProposal = {
      proposal: true, stored: false, goal: null, rules_applied: [], accept,
      plan: { ...accept, id: null, status: "proposed", end_date: "2027-01-24", weekly: [] },
    };
    api.createPlan.mockResolvedValue({ id: 9, name: "Base plan", weeks: 4, start_date: "2026-12-28" });
    const user = await chat({ proposals: [plan] });
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(api.createPlan).toHaveBeenCalledWith(accept));
  });

  it("words the other signals", () => {
    expect(patternLine({ signal: "easier_than_planned", sport: null, count: 4 })).toBe(
      "Easier than planned in 4 sessions in the last 28 days",
    );
    expect(patternLine({ signal: "slept_badly", sport: "climbing", count: 3 })).toBe(
      'Tagged "Slept badly" on 3 climbing sessions in the last 28 days',
    );
  });
});

describe("the demo", () => {
  it("has no notes and never calls the API", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const { demoRequest } = await import("@/lib/demo/backend");
    await expect(demoRequest("/notes")).resolves.toEqual([]);
    await expect(demoRequest("/notes", { method: "POST", body: "{}" })).rejects.toThrow("The demo does not do this.");
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
  });
});
