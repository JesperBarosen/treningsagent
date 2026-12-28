// You and its pages, and the intro, in the Mist design (docs/sessions/okt-8.md,
// feat/design-rest): what leads each page, that nothing a page could do is gone,
// and that the intro shows once and only to someone who has logged nothing.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, Goal, Gym, RuleSources, Session, Template } from "@/lib/api";

const api = vi.hoisted(() => ({
  getSessions: vi.fn(), getPlans: vi.fn(), getProgression: vi.fn(), getTrainingLoad: vi.fn(), getGoals: vi.fn(), getPause: vi.fn(),
  getProfile: vi.fn(), getGyms: vi.fn(), updateGym: vi.fn(), getTemplates: vi.fn(), addStarters: vi.fn(), getExercises: vi.fn(), updateExercise: vi.fn(),
  getResearchRules: vi.fn(), getRuleProposals: vi.fn(), deleteConversations: vi.fn(), getNotes: vi.fn(),
}));
const auth = vi.hoisted(() => ({ signOut: vi.fn(), user: { email: "kari.nordmann@example.com", user_metadata: { first_name: "Kari" } } as object | null }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/you", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { signOut: auth.signOut, updateUser: vi.fn(), getSession: async () => ({ data: { session: auth.user ? { user: auth.user } : null } }) },
    from: () => ({ insert: async () => ({ error: null }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
  accessToken: async () => "tok",
  currentUserId: async () => "user-1",
}));

const { TodayView } = await import("@/app/today/today-view");
const { YouView } = await import("@/app/you/you-view");
const { default: AccountPage } = await import("@/app/account/page");
const { ColoursView } = await import("@/app/you/colours/colours-view");
const { RulesView } = await import("@/app/you/rules/rules-view");
const { GymsView } = await import("@/app/gyms/gyms-view");
const { TemplatesView } = await import("@/app/templates/templates-view");
const { ExercisesView } = await import("@/app/exercises/exercises-view");
const { APP_PALETTE_KEY, PALETTE_SCRIPT } = await import("@/lib/palettes");

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

const LONG = "Fontainebleau Boulders Centre and the old climbing hall east"; // 60 characters
const RUN = { id: 1, date: "2026-05-02", sport: "running", duration_min: 46, effort: 3, load: 138, distance_km: 8 } as Session;
const gym = (id: number, name: string, over: Partial<Gym> = {}): Gym => ({
  id, name, range_system: "font", archived: false,
  colours: [
    { id: 11, name: "green", colour: "#3fae5f", range: ["4", "5"], range_text: "4 to 5", archived: false },
    { id: 12, name: "blue", colour: "#2f6fd6", range: ["5+", "6A"], range_text: "5+ to 6A", archived: false },
    { id: 13, name: "old pink", colour: "#c0302f", range: null, range_text: null, archived: true },
  ],
  ...over,
});
const goal = (over: Partial<Goal> = {}) =>
  ({ id: 1, kind: "run_pace", band: "7_to_15km", target_pace: 5, status: "active", target_date: "2027-01-31", achieved_on: null, created_on: "2026-10-01", overdue: false,
     start_pace: 6, progress: { start_pace: 6, now_pace: 5.8, target_pace: 5, fraction: 0.2, reached_on: null }, ...over }) as Goal;
const RULES: RuleSources = {
  L1a: { text: "no planned run more than 10% longer than the longest run in the 30 days before it", sources: ["frandsen-2025:c1"] },
  L2: { text: "every 4th week is a lighter week, with less planned load than the week before", sources: ["bell-2023:c1", "bell-2023:c2"] },
  L3: { text: "a taper lasts at most 2 weeks in a row; taper weeks average at most 60% of the last full week's running", sources: ["bosquet-2007:c1"] },
};
const TEMPLATE: Template = { id: 5, name: "Board session", sport: "climbing", core_fields: [], fields: [], position: 0, archived: false };
const EXERCISE: Exercise = { id: 7, value: "ex_7", name: LONG, archived: false, template_ids: [5] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 24, 9));
  vi.clearAllMocks();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  document.documentElement.removeAttribute("data-palette");
  auth.user = { email: "kari.nordmann@example.com", user_metadata: { first_name: "Kari" } };
  api.getSessions.mockResolvedValue([]);
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getProgression.mockRejectedValue(new Error("offline"));
  api.getTrainingLoad.mockResolvedValue({ daily: [], weekly: [], acute_7d_avg: 0, chronic_28d_avg: 0, acute_chronic_ratio: null, ratio_status: "building", history_days: 0, pause: null });
  api.getGoals.mockResolvedValue([]);
  api.getPause.mockResolvedValue({ active: null, recent: null });
  api.getProfile.mockResolvedValue({ onboarding: "done", injuries: [], preferred_days: [] });
  api.getGyms.mockResolvedValue({ gyms: [gym(1, "Old hall"), gym(2, LONG)], last_gym_id: 2 });
  api.getTemplates.mockResolvedValue({ templates: [TEMPLATE], starters: [{ name: "Fingerboard", sport: "strength" }, { name: "Board session", sport: "climbing" }] });
  api.getExercises.mockResolvedValue({ exercises: [EXERCISE] });
  api.getResearchRules.mockResolvedValue({ rules: RULES });
  api.getRuleProposals.mockResolvedValue({ pending: [], approved: [], decided: [] });
  api.getNotes.mockResolvedValue([]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const click = (el: HTMLElement) => userEvent.click(el);
const intro = () => screen.queryByRole("dialog", { name: "How the app works" });
/** Today has loaded: its header is there and no skeleton is. */
const todayReady = () => waitFor(() => expect(screen.getByText(/Thursday 24 December/)).toBeInTheDocument());

describe("R1: the intro", () => {
  it("shows on Today to an account with no sessions, and Skip ends it for good", async () => {
    const { unmount } = render(<TodayView />);
    const dialog = await screen.findByRole("dialog", { name: "How the app works" });
    expect(within(dialog).getByText("1 of 3")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Skip" }));
    expect(intro()).toBeNull();
    unmount(); // a reload
    render(<TodayView />);
    await todayReady();
    expect(intro()).toBeNull();
  });

  it("has three steps, and the last one ends it for good", async () => {
    const { unmount } = render(<TodayView />);
    const dialog = await screen.findByRole("dialog", { name: "How the app works" });
    const first = within(dialog).getByRole("heading").textContent;
    await click(within(dialog).getByRole("button", { name: "Continue" }));
    expect(within(dialog).getByRole("heading").textContent).not.toBe(first);
    expect(within(dialog).getByRole("heading")).toHaveFocus();
    await click(within(dialog).getByRole("button", { name: "Continue" }));
    expect(within(dialog).getByText("3 of 3")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Get started" }));
    expect(intro()).toBeNull();
    unmount();
    render(<TodayView />);
    await todayReady();
    expect(intro()).toBeNull();
  });

  it("asks for a whole year before it calls an account new, and never shows with an old session", async () => {
    api.getSessions.mockImplementation(async (days = 56) => (days > 300 ? [RUN] : []));
    render(<TodayView />);
    await todayReady();
    expect(api.getSessions).toHaveBeenCalledWith(366, expect.anything());
    expect(intro()).toBeNull();
  });

  it("never covers an error, and never shows when it can't know", async () => {
    api.getSessions.mockImplementation(async (days = 56) => {
      if (days > 300) throw new Error("offline");
      return [];
    });
    const { unmount } = render(<TodayView />);
    await todayReady();
    expect(intro()).toBeNull();
    unmount();
    api.getSessions.mockResolvedValue([]);
    api.getPlans.mockRejectedValue(new Error("offline"));
    render(<TodayView />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(intro()).toBeNull();
  });

  it("does not show in the demo, or when the device can't remember that it was shown", async () => {
    window.history.replaceState(null, "", "/demo");
    const { unmount } = render(<TodayView />);
    await todayReady();
    expect(intro()).toBeNull();
    unmount();
    window.history.replaceState(null, "", "/");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    render(<TodayView />);
    await todayReady();
    expect(intro()).toBeNull();
  });
});

describe("R3: the palette picker", () => {
  it("shows 8 tiles, with the chosen palette's picture on top", async () => {
    render(<ColoursView />);
    const group = screen.getByRole("radiogroup", { name: "Colour palette" });
    expect(within(group).getAllByRole("radio")).toHaveLength(8);
    expect(document.querySelector("[data-palette-preview]")).toHaveAttribute("data-palette-swatch", "mist");
    await click(within(group).getByRole("radio", { name: "Gran" }));
    expect(document.querySelector("[data-palette-preview]")).toHaveAttribute("data-palette-swatch", "gran");
    expect(localStorage.getItem(APP_PALETTE_KEY)).toBe("gran");
  });

  it("sets the stored choice before the first paint", () => {
    localStorage.setItem(APP_PALETTE_KEY, "gran");
    new Function(PALETTE_SCRIPT)();
    expect(document.documentElement).toHaveAttribute("data-palette", "gran");
  });

  it("holds the choice of light or dark, with Auto for the phone's own", async () => {
    render(<ColoursView />);
    const group = screen.getByRole("radiogroup", { name: "Light or dark" });
    expect(within(group).getByRole("radio", { name: "Auto" })).toBeChecked();
    await click(within(group).getByRole("radio", { name: "Dark" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    await click(within(group).getByRole("radio", { name: "Auto" }));
    expect(document.documentElement).not.toHaveAttribute("data-theme");
  });
});

describe("R4: every feature has a place", () => {
  it("You leads to every page of settings, with what each holds", async () => {
    api.getGoals.mockResolvedValue([goal()]);
    render(<YouView />);
    const hrefs = () => screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    for (const href of ["/dashboard", "/review", "/you/profile", "/you/rules", "/you/notes", "/gyms", "/exercises", "/templates", "/you/colours", "/account", "/you/break", "/you/feedback"]) {
      expect(hrefs(), href).toContain(href);
    }
    await waitFor(() => expect(document.querySelector("[data-big-number=page]")).toHaveTextContent("38"));
    expect(screen.getByRole("link", { name: /^Gyms/ })).toHaveTextContent("2");
    expect(screen.getByRole("link", { name: /^Colours/ })).toHaveTextContent("Mist");
    expect(await screen.findByRole("heading", { level: 1, name: "You, Kari" })).toBeInTheDocument();
  });

  it("You says it in words when no goal has a date, and when the goals could not be read", async () => {
    const { unmount } = render(<YouView />);
    expect(await screen.findByText("No goal with a date yet")).toBeInTheDocument();
    unmount();
    api.getGoals.mockRejectedValueOnce(new Error("offline"));
    render(<YouView />);
    await click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No goal with a date yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a break that is on is said on its row", async () => {
    api.getPause.mockResolvedValue({ active: { id: 1, start_date: "2026-12-20", planned_end: null, reason: "travel" }, recent: null });
    render(<YouView />);
    await waitFor(() => expect(screen.getByRole("link", { name: /^Your break/ })).toHaveTextContent("On now"));
  });

  it("Account has the email, auto-save, the chart settings, the password, all chats and sign out", async () => {
    render(<AccountPage />);
    expect(await screen.findByText(/kari\.nordmann@/)).toBeInTheDocument();
    const auto = screen.getByRole("switch", { name: "Save chat sessions without asking" });
    expect(auto).not.toBeChecked();
    await click(auto);
    expect(auto).toBeChecked();
    expect(screen.getByRole("radio", { name: /Colour-blind friendly/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Everything open/ })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: /^Set password/ }));
    expect(screen.getByLabelText("New password")).toHaveFocus();
    await click(screen.getByRole("button", { name: "Sign out" }));
    expect(auth.signOut).toHaveBeenCalled();
  });

  it("Account asks before it deletes all chats, says when it failed, and gives the focus back", async () => {
    render(<AccountPage />);
    const row = screen.getByRole("button", { name: /^Delete all chats/ });
    await click(row);
    const ask = screen.getByRole("alertdialog", { name: "Delete all chats" });
    expect(within(ask).getByRole("button", { name: "Keep" })).toHaveFocus();
    api.deleteConversations.mockRejectedValueOnce(new Error("offline"));
    await click(within(ask).getByRole("button", { name: "Delete" }));
    expect(await within(ask).findByRole("alert")).toHaveTextContent("The chats were not deleted. Try again.");
    api.deleteConversations.mockResolvedValue(undefined);
    await click(within(ask).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("All chats are deleted.")).toBeInTheDocument();
    expect(row).toHaveFocus();
  });
});

describe("Plan rules", () => {
  it("each rule is led by its own number from the server, and no code is shown", async () => {
    render(<RulesView />);
    const rule = async (name: string) => (await screen.findByRole("heading", { level: 3, name })).closest("li")!;
    expect((await rule("Longest run")).querySelector("[data-big-number]")).toHaveTextContent("10%");
    expect((await rule("Lighter weeks")).querySelector("[data-big-number]")).toHaveTextContent("4th");
    expect((await rule("Taper")).querySelector("[data-big-number]")).toHaveTextContent("2 weeks");
    expect(await rule("Longest run")).toHaveTextContent("Frandsen 2025");
    expect(document.body.textContent).not.toMatch(/\bL\d[abc]?\b/);
  });

  it("follows a number that the user changed, and leaves out one it can't read", async () => {
    api.getResearchRules.mockResolvedValue({ rules: { L3: { ...RULES.L3, text: "a taper lasts at most 1 week; taper weeks average at most 60%" }, L1a: { ...RULES.L1a, text: "runs grow slowly" } } });
    render(<RulesView />);
    const taper = (await screen.findByRole("heading", { level: 3, name: "Taper" })).closest("li")!;
    expect(taper.querySelector("[data-big-number]")).toHaveTextContent("1 week");
    expect(screen.getByRole("heading", { level: 3, name: "Longest run" }).closest("li")!.querySelector("[data-big-number]")).toBeNull();
  });

  it("shows an approved half per cent, never another number of the same sentence", async () => {
    // The text of backend/plans.py when the user approved 12.5 %.
    const text = "weekly running distance at most 12.5% above the last full (not lighter) week. Up to 30%, over one week or over two, only if you ask to build faster, and never with pain or a recent injury (at most 10% with pain or a recent injury).";
    api.getResearchRules.mockResolvedValue({ rules: { L1b: { ...RULES.L1a, text } } });
    render(<RulesView />);
    expect((await screen.findByRole("heading", { level: 3, name: "Weekly running" })).closest("li")!.querySelector("[data-big-number]")).toHaveTextContent("12.5%");
  });
});

describe("Gyms", () => {
  it("the gym used last leads, with its colours as bands, and a tap changes a grade", async () => {
    render(<GymsView />);
    const bands = await screen.findByRole("list", { name: `Colours at ${LONG}` });
    expect(within(bands).getAllByRole("button").map((b) => b.textContent)).toEqual(["green4 to 5", "blue5+ to 6A"]);
    await click(within(bands).getByRole("button", { name: /^blue/ }));
    const sheet = screen.getByRole("dialog", { name: "Blue" });
    await userEvent.selectOptions(within(sheet).getByLabelText("Hardest grade for blue"), "6B");
    api.updateGym.mockRejectedValueOnce(new Error("offline"));
    await click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await within(sheet).findByRole("alert")).toBeInTheDocument();
    api.updateGym.mockResolvedValue(gym(2, LONG));
    await click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Blue" })).toBeNull());
    const [id, body] = api.updateGym.mock.lastCall!;
    expect(id).toBe(2);
    // The whole list goes, the archived colour too, as the editor sends it.
    expect(body.colours.map((c: { id: number; range: unknown }) => [c.id, c.range])).toEqual([[11, ["4", "5"]], [12, ["5+", "6B"]], [13, null]]);
  });

  it("the pencil edits the gym that leads, and the others are rows", async () => {
    render(<GymsView />);
    expect(await screen.findByRole("button", { name: /^Old hall/ })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: `Edit ${LONG}` }));
    expect(screen.getByRole("heading", { name: "Edit gym" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue(LONG);
  });
});

describe("Log forms and Exercises", () => {
  it("offers only the ready forms you don't have, next to your own", async () => {
    render(<TemplatesView />);
    const ready = await screen.findByRole("region", { name: "Ready to add" });
    expect(within(ready).getAllByRole("button", { pressed: false }).map((b) => b.textContent)).toEqual(["Fingerboard"]);
    expect(screen.getByRole("button", { name: /^Board session/ })).toBeInTheDocument();
  });

  it("an exercise shows its name and forms, and a restore that fails says so", async () => {
    api.getExercises.mockResolvedValue({ exercises: [EXERCISE, { ...EXERCISE, id: 8, value: "ex_8", name: "Old pull", archived: true }] });
    api.updateExercise.mockRejectedValue(new Error("offline"));
    render(<ExercisesView />);
    expect(await screen.findByRole("button", { name: new RegExp(`^${LONG}`) })).toHaveTextContent("Board session");
    await click(screen.getByText("Archived (1)"));
    await click(screen.getByRole("button", { name: /Restore/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Old pull was not restored. Try again.");
  });

  it("goes on from the archived ones when a row is archived", async () => {
    api.updateExercise.mockResolvedValue({ ...EXERCISE, archived: true });
    render(<ExercisesView />);
    await click(await screen.findByRole("button", { name: new RegExp(`^${LONG}`) }));
    await click(screen.getByRole("button", { name: "Archive exercise" }));
    expect(await screen.findByRole("button", { name: "Archived (1)" })).toHaveFocus();
  });

  it("shows no weight when one form counts in kg and another in lb", async () => {
    const form = (id: number, load_unit: "kg" | "lb") => ({ ...TEMPLATE, id, sport: "strength", fields: [{ key: "sets", label: "Exercises", type: "exercises", load_unit, options: [{ value: "ex_7", label: LONG }] }] }) as unknown as Template;
    const session = { id: 1, date: "2026-12-18", sport: "strength", duration_min: 40, effort: 6, fields: [{ key: "sets", type: "exercises", value: [{ exercise: "ex_7", sets: [{ reps: 5, load: 70 }] }] }] } as unknown as Session;
    api.getSessions.mockResolvedValue([session]);
    api.getTemplates.mockResolvedValue({ templates: [form(5, "kg")] });
    const { unmount } = render(<ExercisesView />);
    expect(await screen.findByText("70")).toBeInTheDocument();
    unmount();
    api.getTemplates.mockResolvedValue({ templates: [form(5, "kg"), form(6, "lb")] });
    render(<ExercisesView />);
    await screen.findByRole("button", { name: new RegExp(`^${LONG}`) });
    expect(screen.queryByText("70")).toBeNull();
  });
});
