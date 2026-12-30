import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, LimitError, type PlanReading } from "@/lib/api";

// "Import my plan" (/plan/import): the steps of the page, the corrections, Accept, and what it
// keeps on the device. The server's answers here are the saved ones of made-up plans.

const nav = vi.hoisted(() => ({ path: "/plan/import", push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path, useRouter: () => ({ push: nav.push }) }));
const api = vi.hoisted(() => ({ readPlan: vi.fn(), createPlan: vi.fn(), getPlans: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { ImportView } = await import("@/app/plan/import/import-view");
const { readPasted } = await import("@/lib/plan-reading");
const { forgetVisit } = await import("@/lib/forget-visit");
const { parseDraft, peekDraft, saveDraft } = await import("@/lib/import-draft");

const signIn = (id: string) => {
  document.cookie = `sb-localhost-auth-token=${encodeURIComponent(JSON.stringify({ user: { id } }))}; path=/`;
};
const NOW = new Date(2027, 0, 1, 9);
const TEXT = "Starts Monday 4 January 2027\nWeek 1\nTue: easy run 5 km\nThu: gym 45 min\nSun: long run 14 km\nWeek 2\nTue: easy run 6 km";
const LINES = TEXT.split("\n");
const session = (p: number, at: number | null, more: object = {}) => ({ p: [p], about: [], at, day: "Tue", date: null, sport: "running" as const, kind: "easy" as const, name: "", km: 5, min: null, flags: [], ...more });
/** Sunday's long run is missed, so it must say so. */
const READ: PlanReading = {
  today: "2027-01-01",
  pieces: LINES.map((text, i) => ({ n: i + 1, line: i + 1, text, row: 0, col: 0 })),
  start: { date: "2027-01-04", p: [1] },
  count: "up",
  said: 0,
  weeks: [
    { place: 0, number: 1, head: [2], off: [], sessions: [session(3, 1), session(4, 3, { sport: "strength", kind: null, name: "gym", km: null, min: 45 })] },
    { place: 1, number: 2, head: [6], off: [], sessions: [session(7, 8, { km: 6 })] },
  ],
  unused: { 1: "start", 5: "missed" },
};
const NO_START: PlanReading = { ...READ, start: { date: null, p: [] } };
const OLD = { id: 7, name: "Autumn base", status: "active" };

const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your plan");
const readButton = () => screen.getByRole("button", { name: /^Read/ });
const accept = () => screen.queryByRole<HTMLButtonElement>("button", { name: /^Accept/ });
const row = (words: string) => screen.getByText(words, { selector: "li p" }).closest("li")!;
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

async function read(answer: PlanReading | Error = READ, text = TEXT) {
  if (answer instanceof Error) api.readPlan.mockRejectedValue(answer);
  else api.readPlan.mockResolvedValue(answer);
  const view = render(<ImportView />);
  const u = user();
  await u.click(box());
  await u.paste(text);
  await u.click(readButton());
  return { u, view };
}
async function check(answer: PlanReading = READ) {
  const r = await read(answer);
  await r.u.click(await screen.findByRole("button", { name: "Yes, that is right" }));
  return r;
}
const settle = () => act(() => vi.advanceTimersByTimeAsync(100));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  vi.resetAllMocks();
  api.getPlans.mockResolvedValue({ current: null, plans: [], can_import: true, undo: null });
  nav.path = "/plan/import";
  forgetVisit();
  localStorage.clear();
  sessionStorage.clear();
  signIn("alice");
  return () => vi.useRealTimers();
});

describe("the text", () => {
  it("says where it goes before it is sent, and sends nothing by itself", () => {
    render(<ImportView />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Paste your plan");
    expect(screen.getByText(/Your text goes to Claude, an AI made by Anthropic/)).toBeInTheDocument();
    expect(readButton()).toBeDisabled();
    expect(api.readPlan).not.toHaveBeenCalled();
  });

  it("is kept while it is read, on this device and for this user only", async () => {
    let answer!: (r: PlanReading) => void;
    api.readPlan.mockReturnValue(new Promise((ok) => (answer = ok)));
    const view = render(<ImportView />);
    const u = user();
    await u.click(box());
    await u.paste(TEXT);
    await u.click(readButton());
    expect(screen.getByRole("status", { name: "Reading your plan" })).toHaveTextContent("up to a minute");
    expect(api.readPlan).toHaveBeenCalledTimes(1);
    view.unmount(); // the reading goes on
    await act(async () => answer(READ));
    render(<ImportView />).unmount();
    expect(parseDraft(peekDraft("alice"))).toMatchObject({ text: TEXT, read: { text: TEXT } });
    signIn("bob");
    render(<ImportView />);
    expect(box()).toHaveValue("");
    forgetVisit();
    expect(peekDraft("alice")).toBeNull();
  });

  it("a late answer never replaces a newer one, and none comes back after sign-out", async () => {
    const answers: ((r: PlanReading) => void)[] = [];
    api.readPlan.mockImplementation(() => new Promise((ok) => answers.push(ok)));
    saveDraft("alice", { text: "old" });
    const first = readPasted("alice");
    saveDraft("alice", { ...parseDraft(peekDraft("alice")), text: "new" });
    const second = readPasted("alice");
    answers[1](READ);
    answers[0](NO_START);
    await Promise.all([first, second]);
    expect(parseDraft(peekDraft("alice")).read).toMatchObject({ text: "new", answer: { start: { date: "2027-01-04" } } });
    const third = readPasted("alice");
    forgetVisit();
    answers[2](READ);
    await third;
    expect(peekDraft("alice")).toBeNull();
  });
});

describe("a reading that fails keeps the text and says what to do", () => {
  it.each([
    [new ApiError("The app could not read your plan this time. Nothing is saved, and your text is still here. Try again.", 502), "could not read your plan"],
    [new ApiError("The app is already reading a plan for you. Wait until it is done, and try again.", 409), "already reading"],
    [new ApiError("Your plan is too long to read in one go.", 422), "too long"],
    [new ApiError("Request failed (500).", 500), "could not read your plan"],
    [new ApiError("Can't reach the backend.", null), "Check your connection"],
    [new LimitError({ limit: "plan_readings", retry_after_minutes: 300 }, 429), "That's today's readings used"],
    [new LimitError({ limit: "daily", retry_after_minutes: 120 }, 429), "about 2 hours"],
    [new LimitError({ limit: "global_month" }, 429), "until the 1st"],
  ])("%s", async (error, words) => {
    await read(error);
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/message|500|backend/);
    expect(box()).toHaveValue(TEXT);
    expect(readButton()).toBeEnabled();
    expect(accept()).toBeNull();
  });

  it("no answer at all", async () => {
    api.readPlan.mockImplementation((_: string, signal: AbortSignal) => new Promise((_ok, no) => signal.addEventListener("abort", () => no(new ApiError("x", null)))));
    saveDraft("alice", { text: TEXT });
    render(<ImportView />);
    await act(async () => readButton().click());
    await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
    expect(screen.getByRole("alert")).toHaveTextContent("No answer came");
    expect(box()).toHaveValue(TEXT);
  });

  it("a text with no training in it", async () => {
    await read({ ...READ, weeks: [], start: { date: null, p: [] } });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("No sessions found");
    expect(accept()).toBeNull();
    expect(screen.getByRole("button", { name: "Change the text" })).toBeEnabled();
  });
});

describe("the start", () => {
  it("is asked before any week shows, with the words of the text", async () => {
    await read();
    expect(screen.getByText(/starts Monday 4 January 2027. Right\?/)).toBeInTheDocument();
    expect(screen.getByText("Your text says: “Starts Monday 4 January 2027”")).toBeInTheDocument();
    expect(screen.queryByText("Tue: easy run 5 km")).toBeNull();
  });

  it("is never guessed: with none in the text, the user sets it", async () => {
    const { u } = await read(NO_START);
    expect(screen.getByText(/Your text does not say when/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set the date first" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Week 1 starts"), { target: { value: "2027-01-13" } }); // a Wednesday
    expect(screen.getByText("A week starts on a Monday here: Monday 11 January 2027.")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Start on Monday 11 January 2027" }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 12 Jan");
  });

  it("can be changed later, and moves every session", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: "Change the start" }));
    fireEvent.change(screen.getByLabelText("Week 1 starts"), { target: { value: "2027-01-11" } });
    await u.click(screen.getByRole("button", { name: "Start on Monday 11 January 2027" }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 12 Jan");
    expect(row("Tue: easy run 6 km")).toHaveTextContent("Tue 19 Jan");
  });
});

describe("the plan beside the text", () => {
  it("shows each line with what the app made of it, and a missed session says so", async () => {
    await check();
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 5 JanEasy run, 5 km");
    expect(row("Thu: gym 45 min")).toHaveTextContent("Gym, 45 min");
    expect(row("Sun: long run 14 km")).toHaveTextContent("Not used");
    expect(row("Sun: long run 14 km")).toHaveTextContent("Look: This looks like a session, and it is not in the plan.");
    expect(within(screen.getByRole("region", { name: "Week 1" })).getByTestId("week-sum")).toHaveTextContent("2 sessions5 km of running");
    expect(screen.getByText(/One line has the word/)).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Ill or in pain?");
  });

  it("a plan of 14 weeks shows all its weeks and every line", async () => {
    const big = JSON.parse(readFileSync(join(__dirname, "../../backend/tests/fixtures/plans_shown/long.json"), "utf-8")) as PlanReading;
    await check(big);
    expect(document.querySelectorAll("[data-week]").length).toBe(big.weeks.length);
    const shown = document.body.textContent!.replace(/[*_#|·\s]+/g, "");
    expect(big.pieces.filter((p) => !shown.includes(p.text.replace(/[*_#|·\s]+/g, ""))).map((p) => p.text)).toEqual([]);
  });
});

describe("a correction", () => {
  it("changes one session, and the focus goes back to it", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    const sheet = within(screen.getByRole("dialog", { name: "Change the session" }));
    expect(sheet.getByText("Your words: Tue: easy run 5 km")).toBeInTheDocument();
    fireEvent.change(sheet.getByLabelText("Day"), { target: { value: "2027-01-06" } });
    await u.clear(sheet.getByLabelText("Kilometres"));
    await u.type(sheet.getByLabelText("Kilometres"), "7,5");
    await u.selectOptions(sheet.getByLabelText("Kind of run"), "tempo");
    expect(sheet.getByLabelText("Name")).toHaveValue("Tempo run");
    await u.click(sheet.getByRole("button", { name: "Save the change" }));
    await settle();
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Wed 6 JanTempo run, 7.5 kmChanged by you");
    expect(screen.getByRole("button", { name: /^Change: ?Wed 6 Jan/ })).toHaveFocus();
  });

  it("does not take a number or a day that can't be", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    const sheet = within(screen.getByRole("dialog"));
    const save = sheet.getByRole("button", { name: "Save the change" });
    await u.clear(sheet.getByLabelText("Kilometres"));
    await u.type(sheet.getByLabelText("Kilometres"), "five");
    await u.click(save);
    expect(sheet.getByRole("alert")).toHaveTextContent("Write the distance as a number");
    await u.clear(sheet.getByLabelText("Kilometres"));
    fireEvent.change(sheet.getByLabelText("Day"), { target: { value: "2072-01-05" } });
    await u.click(save);
    expect(sheet.getByRole("alert")).toHaveTextContent("too far from the plan");
  });

  it("puts a missed line in the plan with what it says, and takes it out again", async () => {
    const { u } = await check();
    await u.click(within(row("Sun: long run 14 km")).getByRole("button"));
    const sheet = within(screen.getByRole("dialog", { name: "Add a session" }));
    expect(sheet.getByLabelText("Day")).toHaveValue("2027-01-10");
    expect(sheet.getByLabelText("Kilometres")).toHaveValue("14");
    await u.click(sheet.getByRole("button", { name: "Add it to the plan" }));
    await settle();
    expect(row("Sun: long run 14 km")).toHaveTextContent("Sun 10 Jan");
    expect(screen.queryByText(/the word/)).toBeNull();
    expect(accept()).toHaveTextContent("Accept 2 weeks, 4 sessions");
    await u.click(screen.getByRole("button", { name: /^Change: ?Sun 10 Jan/ }));
    await u.click(screen.getByRole("button", { name: "Delete this session" }));
    await settle();
    expect(row("Sun: long run 14 km")).toHaveTextContent("Not used");
    expect(within(row("Sun: long run 14 km")).getByRole("button")).toHaveFocus();
  });

  it("deletes a session, keeps its words on the page, and puts it back", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    await u.click(screen.getByRole("button", { name: "Delete this session" }));
    await settle();
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Deleted by you");
    expect(accept()).toHaveTextContent("2 sessions");
    await u.click(screen.getByRole("button", { name: /Put it back/ }));
    await settle();
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 5 Jan");
  });

  it("comes back with the session that was deleted and put back", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    await u.clear(screen.getByLabelText("Kilometres"));
    await u.type(screen.getByLabelText("Kilometres"), "7");
    await u.click(screen.getByRole("button", { name: "Save the change" }));
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    await u.click(screen.getByRole("button", { name: "Delete this session" }));
    await u.click(screen.getByRole("button", { name: /Put it back/ }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Easy run, 7 kmChanged by you");
  });

  it("that is not saved is gone when the form opens again", async () => {
    const { u } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    await u.type(screen.getByLabelText("Kilometres"), "99");
    await u.click(screen.getByRole("button", { name: "Close" }));
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    expect(screen.getByLabelText("Kilometres")).toHaveValue("5");
  });

  it("stays when the page is left and opened again, and goes with a new reading", async () => {
    const { u, view } = await check();
    await u.click(screen.getByRole("button", { name: /^Change: ?Tue 5 Jan/ }));
    await u.click(screen.getByRole("button", { name: "Delete this session" }));
    view.unmount();
    render(<ImportView />);
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Deleted by you");
    await u.click(screen.getByRole("button", { name: "Change the text" }));
    expect(screen.getByText(/The corrections you made are gone then/)).toBeInTheDocument();
    await u.type(box(), " x");
    await u.click(screen.getByRole("button", { name: "Keep the last reading" }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Deleted by you");
    await u.click(screen.getByRole("button", { name: "Change the text" }));
    await u.click(screen.getByRole("button", { name: "Read it again" }));
    await u.click(await screen.findByRole("button", { name: "Yes, that is right" }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 5 Jan");
  });
});

describe("a second reading", () => {
  const readB = async (outcome: "fails" | "hangs") => {
    const r = await check();
    if (outcome === "fails") api.readPlan.mockRejectedValue(new ApiError("Your plan is too long to read in one go.", 422));
    else api.readPlan.mockReturnValue(new Promise(() => {}));
    await r.u.click(screen.getByRole("button", { name: "Change the text" }));
    await r.u.clear(box());
    await r.u.paste("Week 1\nFri: 9 km");
    await r.u.click(screen.getByRole("button", { name: "Read it again" }));
    return r;
  };

  it("that fails shows why, keeps the new text, and never offers the old plan as the new one", async () => {
    const { u } = await readB("fails");
    expect(screen.getByRole("alert")).toHaveTextContent("too long to read");
    expect(box()).toHaveValue("Week 1\nFri: 9 km");
    expect(accept()).toBeNull();
    await u.click(screen.getByRole("button", { name: "Keep the last reading" }));
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 5 Jan");
    await u.click(screen.getByRole("button", { name: "Change the text" }));
    expect(box()).toHaveValue(TEXT);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("that a reload cuts off leaves the new text in the box", async () => {
    const { view } = await readB("hangs");
    const kept = localStorage.getItem("treningsagent.import.v2.alice")!;
    forgetVisit(); // the page is gone, and the reading with it
    localStorage.setItem("treningsagent.import.v2.alice", JSON.stringify({ ...JSON.parse(kept), asked: "gone" }));
    view.unmount();
    render(<ImportView />);
    expect(box()).toHaveValue("Week 1\nFri: 9 km");
    expect(screen.getByText(/A reading was started, and its answer has not come/)).toBeInTheDocument();
    expect(accept()).toBeNull();
  });
});

describe("two tabs", () => {
  it("a second question while the first is read does not throw the first answer away", async () => {
    localStorage.setItem("treningsagent.import.v2.alice", JSON.stringify({ text: TEXT, asked: "tab-1", open: true }));
    api.readPlan.mockRejectedValue(new ApiError("The app is already reading a plan for you. Wait until it is done, and try again.", 409));
    const u = userEvent.setup();
    render(<ImportView />);
    await u.click(screen.getByRole("button", { name: "Read my plan" }));
    expect(await screen.findByText(/already reading a plan/)).toBeInTheDocument();
    // The first tab gets its answer, and keeps it only when its question is still the newest one.
    expect(JSON.parse(localStorage.getItem("treningsagent.import.v2.alice")!)).toMatchObject({ asked: "tab-1", open: true, text: TEXT });
    // It comes, and this tab shows it too.
    act(() => {
      localStorage.setItem("treningsagent.import.v2.alice", JSON.stringify({ text: TEXT, asked: "tab-1", read: { text: TEXT, answer: READ } }));
      window.dispatchEvent(new StorageEvent("storage"));
    });
    expect(screen.queryByText(/already reading a plan/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Read my plan" })).toBeNull();
  });
});

describe("what the page says is saved", () => {
  const withText = (about: string): PlanReading => ({ ...READ, pieces: [...READ.pieces, { n: 8, line: 9, text: about, row: 0, col: 0 }], weeks: [{ ...READ.weeks[0], sessions: [session(4, 3, { sport: "strength", kind: null, name: "gym", km: null, min: 45, about: [8] })] }], unused: {} });

  it("follows a changed description", async () => {
    const { u } = await check(withText("Squat, bench, row"));
    expect(row("Thu: gym 45 min")).toHaveTextContent("Saved with it: Squat, bench, row");
    await u.click(screen.getByRole("button", { name: /^Change: ?Thu/ }));
    fireEvent.change(screen.getByLabelText("What to do"), { target: { value: "Only squat" } });
    await u.click(screen.getByRole("button", { name: "Save the change" }));
    expect(row("Thu: gym 45 min")).toHaveTextContent("In your text: Squat, bench, row");
    expect(row("Thu: gym 45 min")).toHaveTextContent("Saved with it: Only squat");
  });

  it("says when a description is too long, and shows where it ends", async () => {
    await check(withText(`${"Squat 3 x 5. ".repeat(260)}The last one.`));
    expect(row("Thu: gym 45 min")).toHaveTextContent("Look: The words for this are longer than the app can save. The end is left out.");
    expect(within(row("Thu: gym 45 min")).getByText(/^Saved with it/).closest("p")).not.toHaveTextContent("The last one.");
  });

  it("a session with no words of the text is no session that the user added", async () => {
    await check({ ...READ, weeks: [{ ...READ.weeks[0], sessions: [session(3, 1), session(3, 4, { p: [] })] }] });
    const made = screen.getByText("No words in your text").closest("li")!;
    expect(made).toHaveTextContent("Look: The app found no words for this in your text.");
    expect(screen.queryByText("Added by you")).toBeNull();
  });

  it.each(["2027-01-20", "2026-12-31"])("a week that the reading lost can be put back: %s", async (day) => {
    vi.setSystemTime(new Date(2026, 11, 28, 9));
    const { u } = await check({ ...READ, today: "2026-12-28" });
    await u.click(within(row("Sun: long run 14 km")).getByRole("button"));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: day } });
    await u.click(screen.getByRole("button", { name: "Add it to the plan" }));
    expect(document.querySelectorAll("[data-week]")).toHaveLength(3);
    expect(accept()).toHaveTextContent("Accept 3 weeks, 4 sessions");
    api.createPlan.mockResolvedValue({});
    await u.click(accept()!);
    expect(api.createPlan.mock.calls[0][0].sessions.map((s: { date: string }) => s.date)).toContain(day);
  });
});

describe("new and being tested", () => {
  const LINE = "New and being tested. Check each week against your own plan before you accept.";
  it("says so on the page and above Accept, with a way to tell, and without the plan", async () => {
    await check();
    expect(screen.getAllByText(LINE)).toHaveLength(2);
    expect(screen.getAllByText(LINE)[1].compareDocumentPosition(accept()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const link of screen.getAllByRole("link", { name: "Send feedback" })) expect(link).toHaveAttribute("href", "/you/feedback?from=import");
    expect(screen.getByText(/You can undo it on Plan for 7 days/)).toBeInTheDocument();
  });
  it("names the weeks that the text has and the reading does not", async () => {
    await check({ ...READ, said: 4 });
    expect(screen.getByText(/found nothing in your text for Week/)).toHaveTextContent("The app found nothing in your text for Week 3 and Week 4. Check those weeks in your own plan.");
  });
  it("says nothing about weeks when all are there", async () => {
    await check();
    expect(screen.queryByText(/found nothing in your text for/)).toBeNull();
  });
});

describe("Accept", () => {
  it("saves what the page shows, once, and forgets the text", async () => {
    api.createPlan.mockResolvedValue({});
    const { u } = await check();
    expect(accept()).toHaveTextContent("Accept 2 weeks, 3 sessions");
    await u.click(accept()!);
    expect(api.createPlan).toHaveBeenCalledTimes(1);
    expect(api.createPlan.mock.calls[0][0]).toMatchObject({
      start_date: "2027-01-04", weeks: 2, source: "user",
      sessions: [
        { date: "2027-01-05", sport: "running", title: "Easy run", target: { distance_km: 5 } },
        { date: "2027-01-07", sport: "strength", title: "Gym", target: { duration_min: 45 } },
        { date: "2027-01-12", sport: "running", target: { distance_km: 6 } },
      ],
    });
    expect(api.createPlan.mock.calls[0][0]).not.toHaveProperty("replaces");
    expect(nav.push).toHaveBeenCalledWith("/plan");
    expect(peekDraft("alice")).toBeNull();
  });

  it("names the plan that ends, and asks again when that plan is another one now", async () => {
    api.getPlans.mockResolvedValueOnce({ current: OLD, plans: [], can_import: true }).mockResolvedValue({ current: { ...OLD, id: 8, name: "New base" }, plans: [], can_import: true });
    const { u } = await check();
    expect(screen.getByText(/ends when you accept this one/)).toHaveTextContent("Your plan “Autumn base” ends when you accept this one. You can undo it on Plan for 7 days.");
    await u.click(accept()!);
    expect(screen.getByRole("alert")).toHaveTextContent("Your plan now is “New base”");
    expect(api.createPlan).not.toHaveBeenCalled();
    await u.click(accept()!);
    expect(api.createPlan.mock.calls[0][0]).toMatchObject({ replaces: 8 });
  });

  it.each([
    [new ApiError("the plan that this one replaces has ended already", 409), "changed on another device"],
    [new ApiError("x", null), "Look at Plan to see if it was saved"],
  ])("a save that fails keeps everything: %s", async (error, words) => {
    api.createPlan.mockRejectedValue(error);
    const { u } = await check();
    await u.click(accept()!);
    expect(screen.getByRole("alert")).toHaveTextContent(words);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/coach/i);
    expect(row("Tue: easy run 5 km")).toHaveTextContent("Tue 5 Jan");
    expect(accept()).toBeEnabled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("waits for a day on every session", async () => {
    const { u } = await check({ ...READ, weeks: [{ ...READ.weeks[0], sessions: [session(3, null)] }] });
    expect(accept()).toBeDisabled();
    expect(screen.getByText("1 session has no day. Tap it and choose a day, or delete it.")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: /^Change: ?No day/ }));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2027-01-08" } });
    await u.click(screen.getByRole("button", { name: "Save the change" }));
    await waitFor(() => expect(accept()).toBeEnabled());
  });
});

describe("who may read a plan", () => {
  it("the demo sends nothing and keeps nothing", () => {
    nav.path = "/demo/plan/import";
    render(<ImportView />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("The demo does not read plans");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(api.getPlans).not.toHaveBeenCalled();
  });

  it("a user who is not on the list reads that it is not open yet", async () => {
    api.getPlans.mockResolvedValue({ current: null, plans: [], can_import: false });
    render(<ImportView />);
    expect(await screen.findByRole("heading", { name: "Not open for you yet" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
