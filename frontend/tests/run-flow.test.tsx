// From Start to the summary (docs/sessions/okt-8.md, S1 to S4): the level, what
// "How hard was it?" saves, and that nothing of a run is lost.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedSession, Session } from "@/lib/api";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/session", useRouter: () => router }));
vi.mock("@/lib/supabase/client", () => ({ accessToken: async () => "tok", currentUserId: async () => "user-1" }));
const api = vi.hoisted(() => ({ createSession: vi.fn(), getPlans: vi.fn(), getSessions: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), ...api }));

const { ApiError } = await import("@/lib/api");
const live = await import("@/lib/live-session");
const { LiveView } = await import("@/app/session/live-view");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");

const planned = (target: PlannedSession["target"], over: Partial<PlannedSession> = {}): PlannedSession => ({
  id: 7, plan_id: 1, date: "2026-12-04", slot: 0, sport: "running", template_id: null, title: "Easy run", target,
  status: "planned", skip_reason: null, session_id: null, week: 2, planned_load: null, state: "today", ...over,
});
const EASY = planned({ duration_min: 40, effort: 4, distance_km: 8, session_type: "easy" });
const SAVED: Session = { id: 90, sport: "running", date: "2026-12-04", duration_min: 41, effort: 6, distance_km: 8 };

const pass = (min: number) => act(async () => void vi.advanceTimersByTime(min * 60_000));
const level = () => document.querySelector<HTMLElement>("[data-level]")?.style.height;
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const effort = (n: number) => fireEvent.change(screen.getByRole("slider", { name: /How hard was it/ }), { target: { value: String(n) } });
const sent = () => api.createSession.mock.calls.map((c) => c[0]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(2026, 11, 4, 7, 0));
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  api.createSession.mockResolvedValue(SAVED);
  api.getPlans.mockResolvedValue({ current: null, plans: [] });
  api.getSessions.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

/** An easy run of 40 planned minutes, finished after `min`. */
async function finished(min: number, p: PlannedSession = EASY) {
  live.beginLive(p);
  const view = render(<LiveView />);
  await pass(min);
  tap("Finish");
  expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
  return view;
}

describe("S1: the level", () => {
  it("is the time that passed over the planned time, and stops at the top", async () => {
    live.beginLive(EASY);
    render(<LiveView />);
    expect(level()).toBe("0%");
    await pass(10);
    expect(level()).toBe("25%");
    await pass(30);
    expect(level()).toBe("100%");
    await pass(5);
    expect(level()).toBe("100%");
    // A single run counts on: the time is the real one.
    expect(screen.getByTestId("clock")).toHaveTextContent(/^45 ?:00/);
    expect(screen.getByText("min over").parentElement).toHaveTextContent("5");
  });

  it("stands still in a pause", async () => {
    live.beginLive(EASY);
    render(<LiveView />);
    await pass(10);
    tap("Pause");
    await pass(15);
    expect(level()).toBe("25%");
    expect(screen.getByText("minutes, paused")).toBeInTheDocument();
    tap("Carry on");
    await pass(10);
    expect(level()).toBe("50%");
  });

  it("covers a whole session of steps, by the plan's time or else the steps' own", async () => {
    live.beginLive(planned({ workout: "20 min at tempo effort between 10 min easy" }));
    render(<LiveView />);
    await pass(20);
    expect(level()).toBe("50%");
  });

  it("is not there when no time is planned", async () => {
    live.beginLive(planned({ distance_km: 8 }));
    render(<LiveView />);
    await pass(10);
    expect(screen.getByTestId("clock")).toHaveTextContent(/^10 ?:00/);
    expect(level()).toBeUndefined();
    expect(screen.queryByText(/min left/)).toBeNull();
  });
});

describe("S2: saving", () => {
  it("sends one session with the real minutes, the chosen effort and the plan link, also on a double tap", async () => {
    await finished(41);
    expect(level()).toBe("40%"); // the plan's effort, until the user says something else
    effort(6);
    expect(level()).toBe("60%");
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(await screen.findByRole("heading", { name: /Easy run, done|Run, done/ })).toBeInTheDocument();
    expect(sent()).toEqual([{ sport: "running", date: "2026-12-04", duration_min: 41, effort: 6, notes: null, distance_km: 8, planned_id: 7 }]);
    expect(live.loadLive()).toBeNull();
    expect(level()).toBe("100%");
  });

  it("keeps everything when it fails, also after a reload, and Try again sends it once", async () => {
    api.createSession.mockRejectedValue(new ApiError("Can't reach the backend.", null));
    const first = await finished(41);
    effort(7);
    tap("Save");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn't save/);
    first.unmount();
    api.createSession.mockResolvedValue(SAVED);
    await pass(60); // the clock of a finished run stands still
    render(<LiveView />);
    expect(screen.getByRole("alert")).toHaveTextContent(/Couldn't save/);
    expect(screen.getByRole("slider")).toHaveValue("7");
    tap("Try again");
    await waitFor(() => expect(live.loadLive()).toBeNull());
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(sent()[1]).toMatchObject({ duration_min: 41, effort: 7, planned_id: 7 });
  });

  it("does not send a second one from a page that was left and opened again while the first is on its way", async () => {
    let answer: (s: Session) => void = () => {};
    api.createSession.mockReturnValue(new Promise<Session>((r) => (answer = r)));
    const first = await finished(41);
    tap("Save");
    first.unmount();
    render(<LiveView />);
    tap(/Sav/);
    await act(async () => answer(SAVED));
    expect(await screen.findByRole("heading", { name: /done/ })).toBeInTheDocument();
    expect(sent()).toHaveLength(1);
    expect(live.loadLive()).toBeNull();
  });

  it("takes a run that the server already has as saved: the answer was lost, not the run", async () => {
    api.createSession.mockRejectedValueOnce(new ApiError("Can't reach the backend.", null));
    api.createSession.mockRejectedValue(new ApiError("Easy run on 2026-12-04 is already done by another session; unlink that one first", 422));
    api.getPlans.mockResolvedValue({ current: { sessions: [{ ...EASY, session_id: 90, state: "done", done: { id: 90, date: "2026-12-04", duration_min: 41, effort: 6, distance_km: 8 } }] }, plans: [] });
    api.getSessions.mockResolvedValue([SAVED]);
    await finished(41);
    effort(6);
    tap("Save");
    await screen.findByRole("alert");
    tap("Try again");
    await waitFor(() => expect(live.loadLive()).toBeNull());
    expect(await screen.findByRole("heading", { name: /done/ })).toBeInTheDocument();
  });

  it("is not lost to a new Start", async () => {
    api.createSession.mockRejectedValue(new ApiError("Down", 500));
    await finished(41);
    tap("Save");
    await screen.findByRole("alert");
    live.beginLive(EASY);
    live.beginLive({ ...EASY, id: 8 });
    expect(live.loadLive()).toMatchObject({ planned: { id: 7 }, finishedAt: expect.any(Number) });
  });

  it("asks for an effort when the plan has none, and opens the log form with everything that is known", async () => {
    await finished(41, planned({ duration_min: 40 }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    effort(3);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    tap("Add details");
    expect(parseHandedPlanned(peekPlannedForForm())).toMatchObject({ id: 7, target: { duration_min: 41, effort: 3 } });
    expect(router.push).toHaveBeenCalledWith("/log");
    expect(live.loadLive()).toBeNull();
  });

  it("sends a session with its own log form there, for the fields that only it has", async () => {
    await finished(41, planned({ duration_min: 40, effort: 5 }, { sport: "strength", template_id: 4, title: "Strength" }));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    tap("Fill in the rest");
    expect(parseHandedPlanned(peekPlannedForForm())).toMatchObject({ template_id: 4, target: { duration_min: 41, effort: 5 } });
    expect(api.createSession).not.toHaveBeenCalled();
  });
});

describe("S3: the distance (decision 9)", () => {
  const line = () => screen.getByTestId("run-facts");

  it("is the planned one after a whole run, and can be changed", async () => {
    await finished(41);
    expect(line()).toHaveTextContent("41 min, 8 km");
    tap("Change the distance");
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "8,4" } });
    tap("Save");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ distance_km: 8.4 });
  });

  it("is not sent, and not shown, when the run ended early", async () => {
    await finished(20);
    expect(line()).toHaveTextContent("20 min, no distance");
    tap("Save");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ duration_min: 20, planned_id: 7 });
    expect(sent()[0]).not.toHaveProperty("distance_km");
  });

  it("can be added after a run that ended early, and stays after a reload", async () => {
    const first = await finished(20);
    tap("Add distance");
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "4.5" } });
    first.unmount();
    render(<LiveView />);
    expect(line()).toHaveTextContent("20 min, 4.5 km");
    tap("Save");
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ distance_km: 4.5 });
  });

  it("does not send something that is no distance", async () => {
    await finished(41);
    tap("Change the distance");
    fireEvent.change(screen.getByLabelText("Distance (km)"), { target: { value: "eight" } });
    tap("Save");
    expect(await screen.findByText(/Type the distance as a number/)).toBeInTheDocument();
    expect(api.createSession).not.toHaveBeenCalled();
  });

  it("is not filled in when a step was cut short", async () => {
    live.beginLive(planned({ duration_min: 40, effort: 6, distance_km: 8, workout: "20 min at tempo effort between 10 min easy" }));
    render(<LiveView />);
    await pass(10); // the warm-up runs out by itself
    tap("Start cool-down now"); // 20 minutes of tempo left out
    await pass(11);
    expect(await screen.findByRole("heading", { name: "How hard was it?" })).toBeInTheDocument();
    expect(line()).toHaveTextContent("20 min, no distance");
  });
});

describe("S4: the steps of a workout", () => {
  it("come back where they were after a reload, with the reps, the rest and +30 s", async () => {
    live.beginLive(planned({ session_type: "intervals", workout: "3 x 400 m at 5 km pace, 60 s jog rest" }, { title: "Intervals" }));
    const first = render(<LiveView />);
    tap("Start rep 1 now");
    await pass(1.5);
    tap("Rep done");
    tap("+30 s");
    await pass(0.5);
    first.unmount();
    await pass(0.25); // the page is closed
    render(<LiveView />);
    expect(screen.getByTestId("step-label")).toHaveTextContent("Rest · Jog easy");
    expect(screen.getByTestId("clock")).toHaveTextContent("0:45");
    expect(within(screen.getByRole("list", { name: "Reps" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Rep 1 of 3, done", "Rep 2 of 3", "Rep 3 of 3"]);
    await pass(0.76);
    expect(screen.getByTestId("step-label")).toHaveTextContent("Rep 2 of 3"); // the rest ran out
    tap("Rep done");
    tap("Start rep 3 now");
    tap("Rep done");
    tap("Finish");
    expect(await screen.findByTestId("run-facts")).toHaveTextContent("3 of 3 reps");
  });

  it("End stops in the middle, and counts the reps that were done", async () => {
    live.beginLive(planned({ session_type: "intervals", workout: "3 x 400 m at 5 km pace, 60 s jog rest", distance_km: 6 }, { title: "Intervals" }));
    render(<LiveView />);
    tap("Start rep 1 now");
    tap("Rep done");
    tap("End");
    expect(await screen.findByTestId("run-facts")).toHaveTextContent("1 of 3 reps, no distance");
  });
});
