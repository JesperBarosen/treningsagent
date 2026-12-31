import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedSession } from "@/lib/api";

// The screen during a session (Active.dc.html): the workout as steps, the
// clock that survives a locked phone, and the screen itself.

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/session", useRouter: () => router }));

const { stepsFor, clock } = await import("@/lib/workout");
const live = await import("@/lib/live-session");
const { LiveView } = await import("@/app/session/live-view");
const { parseHandedPlanned, peekPlannedForForm } = await import("@/lib/log-planned");

const planned = (target: PlannedSession["target"], over: Partial<PlannedSession> = {}): PlannedSession => ({
  id: 7,
  plan_id: 1,
  date: "2026-12-04",
  slot: 0,
  sport: "running",
  template_id: null,
  title: "Intervals",
  target,
  status: "planned",
  skip_reason: null,
  session_id: null,
  week: 2,
  planned_load: null,
  state: "today",
  ...over,
});

const labels = (p: PlannedSession) => stepsFor(p).map((s) => `${s.label}|${s.detail}|${s.seconds}`);

describe("a workout as steps", () => {
  it("reads reps by distance with a timed rest, inside a warm-up and a cool-down", () => {
    const steps = stepsFor(planned({ session_type: "intervals", workout: "6 x 800 m at 10 km pace, 90 s jog rest" }));
    expect(steps).toHaveLength(1 + 6 + 5 + 1);
    expect(steps[0]).toMatchObject({ kind: "warmup", seconds: 600 });
    expect(steps[1]).toMatchObject({ label: "Rep 1 of 6", detail: "800 m at 10 km pace", seconds: null, rep: { n: 1, of: 6 } });
    expect(steps[2]).toMatchObject({ kind: "rest", detail: "Jog easy", seconds: 90 });
    expect(steps.at(-1)).toMatchObject({ kind: "cooldown", seconds: 600 });
  });

  it("reads tempo between easy running, both ways the coach writes it", () => {
    expect(labels(planned({ workout: "20 min at tempo effort between 10 min easy" }))).toEqual([
      "Warm-up|10 min easy|600",
      "Tempo effort|20 min at tempo effort|1200",
      "Cool-down|10 min easy|600",
    ]);
    expect(labels(planned({ workout: "10 min easy, 20 min at tempo effort, 10 min easy" }))).toEqual([
      "Warm-up|10 min easy|600",
      "Tempo effort|20 min at tempo effort|1200",
      "Cool-down|10 min easy|600",
    ]);
  });

  it("puts strides at the end of an easy run, with an open walk back between", () => {
    const steps = stepsFor(planned({ duration_min: 35, workout: "easy run with 6 x 20 s strides, walk back between" }));
    expect(steps[0]).toMatchObject({ label: "Easy run", seconds: 31 * 60 }); // 35 min less 6 × 20 s and 5 open rests
    expect(steps[1]).toMatchObject({ label: "Stride 1 of 6", detail: "20 s", seconds: 20 });
    expect(steps[2]).toMatchObject({ kind: "rest", detail: "Walk back", seconds: null });
    expect(steps).toHaveLength(1 + 6 + 5);
  });

  it("falls back to one step: a countdown with a duration, a stopwatch without", () => {
    expect(labels(planned({ duration_min: 36 }, { title: "Easy run" }))).toEqual(["Easy run|36 min|2160"]);
    expect(labels(planned({ workout: "4 x 4 on the blues" }, { sport: "climbing", title: "Boulders" }))).toEqual([
      "Boulders|4 x 4 on the blues|null",
    ]);
  });

  it("shows a clock with hours only when needed", () => {
    expect([clock(0), clock(65_000), clock(3_725_000), clock(-5)]).toEqual(["0:00", "1:05", "1:02:05", "0:00"]);
  });
});

describe("the clock", () => {
  const T0 = 1_000_000;
  const tempo = planned({ workout: "20 min at tempo effort between 10 min easy" });

  it("passes steps that ran out while the phone was locked, each ending on time", () => {
    const l = live.startLive(tempo, T0);
    const after = live.tick(l, T0 + 25 * 60_000); // 10 min warm-up, then 15 of 20 min tempo
    expect(after.index).toBe(1);
    expect(live.stepRemaining(after, T0 + 25 * 60_000)).toBe(5 * 60_000);
    expect(live.tick(l, T0 + 41 * 60_000).finishedAt).toBe(T0 + 40 * 60_000);
  });

  it("leaves pauses out of the step and the total, and adds 30 s", () => {
    let l = live.startLive(tempo, T0);
    l = live.pause(l, T0 + 60_000);
    expect(live.tick(l, T0 + 30 * 60_000).index).toBe(0); // paused: nothing runs out
    l = live.resume(l, T0 + 5 * 60_000);
    expect(live.stepRemaining(l, T0 + 5 * 60_000)).toBe(9 * 60_000);
    expect(live.totalElapsed(l, T0 + 5 * 60_000)).toBe(60_000);
    l = live.addTime(l);
    expect(live.stepRemaining(l, T0 + 5 * 60_000)).toBe(9.5 * 60_000);
  });

  it("moves on with Next, finishes after the last step, and End stops early", () => {
    let l = live.startLive(tempo, T0);
    l = live.next(live.next(live.next(l, T0 + 1000), T0 + 2000), T0 + 3000);
    expect(l.finishedAt).toBe(T0 + 3000);
    expect(live.next(l, T0 + 9000)).toBe(l);
    const ended = live.end(live.startLive(tempo, T0), T0 + 90_000);
    expect(ended).toMatchObject({ finishedAt: T0 + 90_000, endedEarly: true, index: 0 });
    expect(live.loggedMinutes(ended, T0 + 999_999)).toBe(2);
  });

  it("never replaces a session that is running or on pause, and carries on with the one on pause", () => {
    localStorage.clear();
    live.beginLive(tempo, T0);
    live.beginLive(tempo, T0 + 60_000);
    expect(live.loadLive()?.startedAt).toBe(T0);
    live.beginLive({ ...tempo, id: 8 }, T0 + 60_000);
    expect(live.loadLive()?.planned.id).toBe(7);
    live.saveLive(live.pause(live.loadLive()!, T0 + 60_000));
    live.beginLive({ ...tempo, id: 8 }, T0 + 200_000);
    expect(live.loadLive()).toMatchObject({ planned: { id: 7 }, pausedAt: null, pausedMs: 140_000 });
    expect(live.parseLive("{oops")).toBeNull();
  });

  it("a session with no owner does not replace the user's own one on pause", () => {
    localStorage.clear();
    live.ownLive("anna");
    live.beginLive(tempo, T0);
    live.saveLive(live.pause(live.loadLive()!, T0 + 1000));
    live.forgetLiveOwner();
    live.beginLive({ ...tempo, id: 8 }, T0 + 2000);
    live.ownLive("anna");
    expect(live.loadLive()).toMatchObject({ planned: { id: 7 }, pausedAt: T0 + 1000 });
    localStorage.clear();
  });
});

describe("the screen during a session", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(2026, 11, 4, 7, 0));
    localStorage.clear();
    sessionStorage.clear();
    router.push.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

  it("says nothing is running when nothing is", async () => {
    render(<LiveView />);
    expect(await screen.findByRole("heading", { name: "No session running" })).toBeInTheDocument();
  });

  it("counts down a rest, shows the reps, and starts the next rep with one tap", async () => {
    const intervals = planned({ session_type: "intervals", workout: "3 x 400 m at 5 km pace, 60 s jog rest" });
    live.beginLive(intervals);
    const u = user();
    render(<LiveView />);
    expect(screen.getByRole("heading", { name: "Intervals" })).toBeInTheDocument();
    expect(screen.getByTestId("step-label")).toHaveTextContent("Warm-up");
    expect(screen.getByTestId("clock")).toHaveTextContent("10:00");
    await act(async () => vi.advanceTimersByTime(61_000));
    expect(screen.getByTestId("clock")).toHaveTextContent("8:59");

    await u.click(screen.getByRole("button", { name: "Start rep 1 now" }));
    expect(screen.getByTestId("step-label")).toHaveTextContent("Rep 1 of 3");
    // A rep by distance runs as a stopwatch until Rep done.
    await act(async () => vi.advanceTimersByTime(95_000));
    expect(screen.getByTestId("clock")).toHaveTextContent("1:35");
    expect(within(screen.getByRole("list", { name: "Reps" })).getAllByRole("listitem")).toHaveLength(3);
    await u.click(screen.getByRole("button", { name: "Rep done" }));
    expect(screen.getByTestId("step-label")).toHaveTextContent("Rest · Jog easy");
    expect(screen.getByText("until rep 2")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "+30 s" }));
    expect(screen.getByTestId("clock")).toHaveTextContent("1:30");
    // Not at once after Rep done: that is a double tap (DESIGN.md).
    await act(async () => vi.advanceTimersByTime(1_000));
    await u.click(screen.getByRole("button", { name: "Start rep 2 now" }));
    expect(screen.getByTestId("step-label")).toHaveTextContent("Rep 2 of 3");
  });

  it("pauses the clock, and moves on by itself when a timed step runs out", async () => {
    live.beginLive(planned({ workout: "20 min at tempo effort between 10 min easy" }));
    const u = user();
    render(<LiveView />);
    await u.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByTestId("step-label")).toHaveTextContent("Paused");
    await act(async () => vi.advanceTimersByTime(5 * 60_000));
    expect(screen.getByTestId("clock")).toHaveTextContent("10:00");
    await u.click(screen.getByRole("button", { name: "Carry on" }));
    await act(async () => vi.advanceTimersByTime(10 * 60_000 + 500));
    expect(screen.getByTestId("step-label")).toHaveTextContent("Tempo effort");
    expect(screen.getByText("total").parentElement).toHaveTextContent("10:00");
  });

  it("ends early and hands the real time to the Log form, for the details", async () => {
    live.beginLive(planned({ duration_min: 36, effort: 4 }, { title: "Easy run" }));
    const u = user();
    render(<LiveView />);
    await act(async () => vi.advanceTimersByTime(29 * 60_000 + 40_000));
    await u.click(screen.getByRole("button", { name: "Finish" }));
    expect(screen.getByRole("heading", { name: "How hard was it?" })).toHaveFocus();
    expect(screen.getByTestId("run-facts")).toHaveTextContent("30 min");
    await u.click(screen.getByRole("button", { name: "Add details" }));
    const handed = parseHandedPlanned(peekPlannedForForm());
    expect(handed).toMatchObject({ id: 7, target: { duration_min: 30, effort: 4 } });
    expect(live.loadLive()).toBeNull();
    expect(router.push).toHaveBeenCalledWith("/log");
  });

  it("can be left without logging", async () => {
    live.beginLive(planned({ duration_min: 1 }, { title: "Easy run" }));
    const u = user();
    render(<LiveView />);
    await u.click(screen.getByRole("button", { name: "Finish" }));
    await u.click(screen.getByRole("button", { name: "Don't log it" }));
    await u.click(screen.getByRole("button", { name: "Delete" }));
    expect(live.loadLive()).toBeNull();
    expect(router.push).toHaveBeenCalledWith("/");
  });
});
