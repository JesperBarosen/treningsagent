// A run that is over, until it is saved: once, with the last answer, and only
// for the one who ran it. The server here is a small real one, so a lost answer
// is a stored session that the phone never heard of.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedSession, Session, SessionInput } from "@/lib/api";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/session", useRouter: () => router, useSearchParams: () => new URLSearchParams() }));
const who = vi.hoisted(() => ({ id: "anna" as string | null }));
vi.mock("@/lib/supabase/client", () => ({
  accessToken: async () => "tok",
  currentUserId: async () => who.id,
  supabaseBrowser: () => ({ auth: { signOut: async () => ({}) } }),
}));
const api = vi.hoisted(() => ({ createSession: vi.fn(), updateSession: vi.fn(), deleteSession: vi.fn(), getPlans: vi.fn(), getSessions: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { ApiError } = await import("@/lib/api");
const live = await import("@/lib/live-session");
const { LiveView } = await import("@/app/session/live-view");
const { useSignOut } = await import("@/components/nav");
const { SignInForm } = await import("@/app/sign-in/sign-in-form");
const { stepped } = await import("@/components/number-field");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");

const planned = (target: PlannedSession["target"], over: Partial<PlannedSession> = {}): PlannedSession => ({
  id: 7, plan_id: 1, date: "2026-12-04", slot: 0, sport: "running", template_id: null, title: "Easy run", target,
  status: "planned", skip_reason: null, session_id: null, week: 2, planned_load: null, state: "today", ...over,
});
const EASY = planned({ duration_min: 40, effort: 4, distance_km: 8, session_type: "easy" });
const TEMPO = { duration_min: 40, effort: 6, distance_km: 8, workout: "20 min at tempo effort between 10 min easy" };

/** What the server has, and how its next answers go: "lost" does the work and
 *  says nothing, "down" does nothing. Then they are fine. */
let stored: Session[] = [];
let linked: number | null = null;
let answers: ("lost" | "down")[] = [];
const offline = () => new ApiError("Can't reach the backend.", null);

function work<T>(f: () => T): T {
  const how = answers.shift();
  if (how === "down") throw offline();
  const out = f();
  if (how === "lost") throw offline();
  return out;
}

const pass = (min: number) => act(async () => void vi.advanceTimersByTime(min * 60_000));
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const effort = (n: number) => fireEvent.change(screen.getByRole("slider", { name: /How hard was it/ }), { target: { value: String(n) } });
const distance = (km: string) => {
  if (!screen.queryByLabelText("Distance (km)")) tap(/Change the distance|Add distance/);
  fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: km } });
};
const summary = () => screen.findByRole("heading", { name: /done/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(2026, 11, 4, 7, 0));
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  who.id = "anna";
  [stored, linked, answers] = [[], null, []];
  api.createSession.mockImplementation(async (s: SessionInput) =>
    work(() => {
      if (s.planned_id != null && linked !== null) throw new ApiError("Easy run is already done by another session; unlink that one first", 422);
      const { planned_id, ...rest } = s;
      const saved = { id: 90 + stored.length, ...rest } as Session;
      stored = [...stored, saved];
      if (planned_id != null) linked = saved.id;
      return { ...saved, plan_link: planned_id != null ? { linked: { ...EASY, state: "done" }, auto: false } : {} };
    }),
  );
  // PATCH: what is not sent stays as it was.
  api.updateSession.mockImplementation(async (id: number, s: SessionInput) =>
    work(() => {
      stored = stored.map((x) => (x.id === id ? ({ ...x, ...JSON.parse(JSON.stringify(s)) } as Session) : x));
      return stored.find((x) => x.id === id);
    }),
  );
  api.deleteSession.mockImplementation(async (id: number) =>
    work(() => {
      stored = stored.filter((x) => x.id !== id);
      if (linked === id) linked = null;
    }),
  );
  api.getSessions.mockImplementation(async () => stored);
  api.getPlans.mockImplementation(async () => {
    const s = stored.find((x) => x.id === linked);
    return { current: { id: 1, sessions: [{ ...EASY, session_id: linked, state: s ? "done" : "today", done: s ? { id: s.id, date: s.date, duration_min: s.duration_min, effort: s.effort, distance_km: s.distance_km ?? null } : null }] }, plans: [] };
  });
});
afterEach(() => vi.useRealTimers());

async function finished(min: number, p: PlannedSession = EASY) {
  live.beginLive(p);
  const view = render(<LiveView />);
  await pass(min);
  tap("Finish");
  expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
  return view;
}

describe("R1: a changed answer after a lost one", () => {
  const lostThen = async (change: () => void) => {
    await finished(41);
    answers = ["lost"];
    tap("Save");
    await screen.findByRole("alert");
    expect(stored).toHaveLength(1);
    change();
    tap("Try again");
  };

  it("changes the effort of the session that is there, and makes no second one", async () => {
    await lostThen(() => effort(6));
    await summary();
    expect(stored).toEqual([expect.objectContaining({ duration_min: 41, effort: 6, distance_km: 8 })]);
    expect(linked).toBe(stored[0].id);
  });

  it("changes the distance too", async () => {
    await lostThen(() => distance("8,4"));
    await summary();
    expect(stored).toEqual([expect.objectContaining({ effort: 4, distance_km: 8.4 })]);
  });

  it("takes a distance away, which the server does not do in a change", async () => {
    await lostThen(() => distance(""));
    await summary();
    expect(stored).toHaveLength(1);
    expect(stored[0].distance_km ?? null).toBeNull();
    expect(linked).toBe(stored[0].id);
  });

  it.each(["lost", "down"] as const)("ends with one session and the last answer when the change itself fails (%s)", async (how) => {
    await lostThen(() => {
      effort(6);
      answers = [how];
    });
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    effort(7);
    distance("8.4");
    tap("Try again");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ effort: 7, distance_km: 8.4 })]);
    expect(live.loadLive()).toBeNull();
  });

  it("makes no second one when another session has the plan's place and that answer is lost too", async () => {
    await finished(41);
    answers = ["down"];
    tap("Save");
    await screen.findByRole("alert");
    // Logged by hand on another device in the meantime.
    stored = [{ id: 50, sport: "running", date: "2026-12-04", duration_min: 30, effort: 2, distance_km: 5 }];
    linked = 50;
    answers = ["lost"];
    tap("Try again");
    await screen.findByRole("heading", { name: "Is this the same run?" });
    expect(stored).toHaveLength(1);
    tap("No, store this one too");
    await waitFor(() => expect(stored).toHaveLength(2));
    await screen.findByRole("alert");
    effort(5);
    tap("Try again");
    await summary();
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ duration_min: 41, effort: 5 });
  });

  it("opens a run that was sent before the phone kept what it sent, and saves it once", async () => {
    await finished(41);
    const l = live.loadLive()!;
    await act(async () => live.saveLive({ ...l, after: { effort: 6, sent: true, error: "Couldn't save it." } as never }));
    stored = [{ id: 90, sport: "running", date: "2026-12-04", duration_min: 41, effort: 4, distance_km: 8 }];
    linked = 90;
    tap("Try again");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ id: 90, effort: 6 })]);
  });

  it("N1: says what it counted as, with Undo, when it is found on the server", async () => {
    await lostThen(() => {});
    await summary();
    expect(await screen.findByText(/Counted as/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Undo/ })).toBeInTheDocument();
  });
});

describe("R4: a run that was changed in Sessions after a lost answer", () => {
  const lostThenEdited = async (edited: Partial<Session>) => {
    await finished(41);
    answers = ["lost"];
    tap("Save");
    await screen.findByRole("alert");
    stored = [{ ...stored[0], ...edited }];
  };

  it.each([{ effort: 6 }, { distance_km: 9 }])("is taken as it is, and stored once (%o)", async (edited) => {
    await lostThenEdited(edited);
    tap("Try again");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ effort: 4, distance_km: 8, ...edited })]);
    expect(live.loadLive()).toBeNull();
  });

  it("N6: gets only what changed on the phone, so a note that was added stays", async () => {
    await lostThenEdited({ notes: "Calves a bit stiff", distance_km: 9 });
    effort(6);
    tap("Try again");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ effort: 6, distance_km: 9, notes: "Calves a bit stiff" })]);
  });

  it("N6: keeps the note, the tags and the elevation when the distance goes", async () => {
    await lostThenEdited({ notes: "Calves a bit stiff", tags: ["hot"] as unknown as Session["tags"], elevation_m: 120, effort: 6 });
    distance("");
    tap("Try again");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ effort: 6, notes: "Calves a bit stiff", tags: ["hot"], elevation_m: 120 })]);
    expect(stored[0].distance_km ?? null).toBeNull();
    expect(linked).toBe(stored[0].id);
  });
});

describe("F4: a lost answer, then a change in Sessions, then Try again", () => {
  const question = () => screen.findByRole("heading", { name: "Is this the same run?" });
  const lostThenChanged = async (edited: Partial<Session>, p: PlannedSession = EASY) => {
    const view = await finished(41, p);
    answers = ["lost"];
    tap("Save");
    await screen.findByRole("alert");
    stored = [{ ...stored[0], ...edited }];
    return view;
  };

  it.each([{ duration_min: 45 }, { date: "2026-12-03" }])("asks before it stores a second one (%o)", async (edited) => {
    await lostThenChanged(edited);
    tap("Try again");
    await question();
    expect(stored).toHaveLength(1);
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Yes, keep that one" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "No, store this one too" })).toBeInTheDocument();
    // Nothing that would save it without an answer.
    expect(screen.queryByRole("button", { name: /^(Save|Try again)$|^Add details$/ })).toBeNull();
  });

  it("says which one is there", async () => {
    await lostThenChanged({ duration_min: 45, effort: 6 });
    tap("Try again");
    await question();
    expect(screen.getByTestId("same-run")).toHaveTextContent("Friday 4 December, 45 min, 8 km, effort 6");
  });

  it("yes keeps the one that is there, as it is", async () => {
    await lostThenChanged({ duration_min: 45 });
    effort(8);
    tap("Try again");
    await question();
    tap("Yes, keep that one");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ duration_min: 45, effort: 4 })]);
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.updateSession).not.toHaveBeenCalled();
    expect(live.loadLive()).toBeNull();
  });

  it("no stores this one too, with what the user says now", async () => {
    await lostThenChanged({ duration_min: 45 });
    effort(6);
    tap("Try again");
    await question();
    tap("No, store this one too");
    await summary();
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ duration_min: 41, effort: 6, distance_km: 8 });
  });

  it("keeps the question and the answers when the page is closed", async () => {
    const view = await lostThenChanged({ duration_min: 45 });
    effort(7);
    distance("8,4");
    tap("Try again");
    await question();
    view.unmount();
    render(<LiveView />);
    await question();
    expect(screen.getByRole("slider")).toHaveValue("7");
    expect(screen.getByTestId("run-facts")).toHaveTextContent("8.4 km");
    tap("No, store this one too");
    await summary();
    expect(stored[1]).toMatchObject({ effort: 7, distance_km: 8.4 });
  });

  it("a No to one asks about the next one that may be it", async () => {
    await lostThenChanged({ duration_min: 45 });
    stored = [{ ...stored[0], id: 80, duration_min: 30 }, stored[0]];
    tap("Try again");
    await question();
    tap("No, store this one too");
    await waitFor(() => expect(screen.getByTestId("same-run")).toHaveTextContent("30 min"));
    expect(stored).toHaveLength(2);
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it("hides Add details after a lost answer", async () => {
    await finished(41);
    answers = ["lost"];
    tap("Save");
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Add details" })).toBeNull();
  });

  it("R1: the server says no: the run can still go to the Log form", async () => {
    await finished(41);
    vi.mocked(api.createSession).mockRejectedValueOnce(new ApiError("Not allowed.", 422));
    tap("Save");
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Add details" })).toBeInTheDocument();
    tap("Try again");
    await summary();
    expect(stored).toHaveLength(1);
  });

  it("R1: the planned session is gone: the run is stored without it", async () => {
    await finished(41);
    vi.mocked(api.createSession).mockRejectedValueOnce(new ApiError("Not found.", 404));
    tap("Save");
    await summary();
    expect(stored).toHaveLength(1);
    expect(vi.mocked(api.createSession).mock.lastCall![0].planned_id).toBeUndefined();
  });

  it("stores it once when the answer to No is lost too", async () => {
    await lostThenChanged({ duration_min: 45 });
    tap("Try again");
    await question();
    answers = ["lost"];
    tap("No, store this one too");
    await screen.findByRole("alert");
    tap("Try again");
    await summary();
    expect(stored).toHaveLength(2);
  });

  it("asks again when the one that was added is changed too", async () => {
    await lostThenChanged({ duration_min: 45 });
    tap("Try again");
    await question();
    answers = ["lost"];
    tap("No, store this one too");
    await screen.findByRole("alert");
    stored = [stored[0], { ...stored[1], duration_min: 50 }];
    tap("Try again");
    await question();
    expect(stored).toHaveLength(2);
  });

  it("asks about a session that has no planned one, by its day", async () => {
    await lostThenChanged({ effort: 6 }, planned({ duration_min: 40, effort: 4, distance_km: 8 }, { id: null as unknown as number }));
    tap("Try again");
    await question();
    expect(stored).toHaveLength(1);
  });

  it("stores this one when the one it asked about is gone meanwhile", async () => {
    await lostThenChanged({ duration_min: 45 });
    tap("Try again");
    await question();
    stored = [];
    linked = null;
    tap("Yes, keep that one");
    await summary();
    expect(stored).toEqual([expect.objectContaining({ duration_min: 41 })]);
  });

  it("keeps the question when the answer can't be sent", async () => {
    await lostThenChanged({ duration_min: 45 });
    tap("Try again");
    await question();
    api.getSessions.mockRejectedValueOnce(offline());
    tap("Yes, keep that one");
    await screen.findByRole("alert");
    await question();
    expect(stored).toHaveLength(1);
  });

  it("calls a session that is no run a session", async () => {
    await lostThenChanged({ duration_min: 45 }, planned({ duration_min: 40, effort: 4 }, { sport: "strength", title: "Strength" }));
    tap("Try again");
    expect(await screen.findByRole("heading", { name: "Is this the same session?" })).toBeInTheDocument();
  });

  it("asks nothing when there was no earlier try", async () => {
    stored = [{ id: 50, sport: "running", date: "2026-12-04", duration_min: 30, effort: 2, distance_km: 5 }];
    await finished(41);
    tap("Save");
    await summary();
    expect(stored).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: /Is this the same/ })).toBeNull();
  });
});

describe("a double tap", () => {
  it("N9: on Rep done does not end the session, a later tap does, and a key always counts", async () => {
    vi.useRealTimers();
    live.beginLive(planned({ distance_km: 1, effort: 7, workout: "2 x 400 m at 5 km pace, 60 s jog rest" }));
    render(<LiveView />);
    await act(async () => {});
    const at = () => live.loadLive()!.index;
    const main = () => [...screen.getByTestId("live").querySelectorAll("button")].at(-1)!;
    const start = at();
    fireEvent.click(main(), { detail: 1 });
    fireEvent.click(main(), { detail: 2 });
    expect(at()).toBe(start + 1);
    fireEvent.click(main(), { detail: 0 });
    expect(at()).toBe(start + 2);
    await act(async () => void (await new Promise((r) => setTimeout(r, 550))));
    fireEvent.click(main(), { detail: 1 });
    expect(live.loadLive()!.finishedAt !== null || at() === start + 3).toBe(true);
  });
});

describe("R2: Don't log it", () => {
  it("asks first; Keep keeps the run and gives the focus back", async () => {
    await finished(41);
    tap("Don't log it");
    expect(live.loadLive()).not.toBeNull();
    expect(screen.getByRole("alertdialog", { name: "Don't log it" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();
    tap("Keep");
    expect(screen.getByRole("button", { name: "Don't log it" })).toHaveFocus();
    tap("Don't log it");
    tap("Delete");
    expect(live.loadLive()).toBeNull();
    expect(router.push).toHaveBeenCalledWith("/");
  });
});

describe("R3: a run belongs to the one who ran it", () => {
  function SignOut() {
    const { signOut } = useSignOut();
    return <button onClick={() => void signOut()}>Sign out</button>;
  }
  /** Another person signs in on the same phone. */
  async function signInAs(id: string) {
    const out = render(<SignOut />);
    tap("Sign out");
    await act(async () => {});
    out.unmount();
    render(<SignInForm />).unmount();
    who.id = id;
  }

  it("is not shown to the next user, does not stop their Start, and waits for its owner", async () => {
    const first = await finished(41);
    effort(7);
    first.unmount();

    await signInAs("ben");
    const bens = render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "No session running" })).toBeInTheDocument();
    bens.unmount();
    live.beginLive({ ...EASY, id: 8, title: "Ben's run" });
    const again = render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "Ben's run" })).toBeInTheDocument();
    again.unmount();

    await signInAs("anna");
    render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
    expect(screen.getByRole("slider")).toHaveValue("7");
  });

  it("is kept for its owner when the save says that the session has ended (401)", async () => {
    const first = await finished(41);
    api.createSession.mockRejectedValueOnce(new ApiError("Your session has ended. Sign in again.", 401));
    tap("Save");
    await screen.findByRole("alert");
    first.unmount();
    render(<SignInForm />).unmount(); // where a 401 sends the user
    who.id = "ben";
    const bens = render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "No session running" })).toBeInTheDocument();
    bens.unmount();
    render(<SignInForm />).unmount();
    who.id = "anna";
    render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
  });

  it("from before runs had an owner goes to the one who is signed in, and stays theirs", async () => {
    localStorage.setItem("treningsagent.live", JSON.stringify({ ...live.startLive(EASY, Date.now()), finishedAt: Date.now() + 41 * 60_000 }));
    const first = render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
    await act(async () => {});
    expect(localStorage.getItem("treningsagent.live")).toBeNull();
    first.unmount();
    await signInAs("ben");
    render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "No session running" })).toBeInTheDocument();
  });

  it("is still there with no network, when nobody can say who is signed in", async () => {
    const first = await finished(41);
    await act(async () => {});
    first.unmount();
    who.id = null;
    render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
  });
});

describe("the smaller ones", () => {
  it("N2: nothing changes while the save is on its way", async () => {
    let answer: () => void = () => {};
    await finished(41);
    tap("Change the distance");
    const kept = JSON.stringify(live.loadLive()!.after ?? {});
    api.createSession.mockReturnValue(new Promise((r) => (answer = () => r({ id: 90, sport: "running", date: "2026-12-04", duration_min: 41, effort: 4, distance_km: 8 }))));
    tap("Save");
    effort(8);
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "12" } });
    expect(screen.getByRole("slider")).toHaveValue("4");
    expect(screen.getByLabelText("Distance (km)")).toHaveValue("8");
    expect({ ...live.loadLive()!.after, sent: undefined, error: undefined }).toEqual({ ...JSON.parse(kept), sent: undefined, error: undefined });
    await act(async () => answer());
    await summary();
  });

  it("N3: a whole step with +30 s on it is not cut short, and one that stops before its own time is", () => {
    const T0 = Date.now();
    const start = live.startLive(planned(TEMPO), T0);
    const more = live.addTime(live.addTime(start)); // a 10-minute warm-up, now 11
    expect(live.isEarly(live.next(more, T0 + 10 * 60_000 + 5_000))).toBe(false);
    expect(live.isEarly(live.next(more, T0 + 9 * 60_000))).toBe(true);
  });

  it("N4: with no planned time, the distance and the workout are the user's to say", async () => {
    await finished(5, planned({ distance_km: 8, effort: 4, workout: "Easy with 4 strides" }));
    expect(screen.getByTestId("run-facts")).toHaveTextContent("5 min, no distance");
    expect(screen.getByRole("button", { name: "Add distance" })).toBeInTheDocument();
    tap("Save");
    await summary();
    expect(stored[0]).toMatchObject({ duration_min: 5, notes: null });
    expect(stored[0]).not.toHaveProperty("distance_km");
  });

  it("N4: Add details does not claim them either", async () => {
    await finished(5, planned({ distance_km: 8, effort: 4, workout: "Easy with 4 strides" }));
    tap("Add details");
    const { target } = parseHandedPlanned(peekPlannedForForm())!;
    expect(target).toMatchObject({ duration_min: 5, effort: 4 });
    expect(target?.distance_km).toBeUndefined();
    expect(target?.workout).toBeUndefined();
  });

  it("N7: with every step done, the plan's distance and workout are true without a planned time", () => {
    const T0 = Date.now();
    let l = live.startLive(planned({ distance_km: 6, effort: 7, workout: "3 x 400 m at 5 km pace, 60 s jog rest" }), T0);
    expect(l.steps.length).toBeGreaterThan(3);
    for (let i = 1; l.finishedAt === null && i < 30; i++) l = live.next(l, T0 + i * 1_200_000);
    expect(live.isWhole(l)).toBe(true);
    expect(live.isWhole({ ...l, endedEarly: true })).toBe(false);
  });

  it("N5: Less never raises a number, and More never lowers it", () => {
    expect(stepped("3", -5)).toBe("3");
    expect(stepped("0,3", -0.5)).toBe("0.3");
    expect(stepped("", -5)).toBe("");
    expect(stepped("7", -5)).toBe("5");
    expect(stepped("46", -1)).toBe("45");
    expect(stepped("", 5)).toBe("5");
    expect(stepped("3", 5)).toBe("8");
    for (const n of ["0.2", "0.499", "1", "4.996", "8.337", "300"])
      for (const by of [0.5, 1, 5]) {
        expect(Number(stepped(n, -by)), `${n} - ${by}`).toBeLessThanOrEqual(Number(n));
        expect(Number(stepped(n, by)), `${n} + ${by}`).toBeGreaterThanOrEqual(Number(n));
      }
  });
});
