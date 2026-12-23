// The demo's memory backend: dates move by whole weeks (D2), writes stay in
// memory, and what it does not do says so.
import { describe, expect, it } from "vitest";
import { createDemoBackend, shiftDays } from "@/lib/demo/backend";
import type { ChatResponse, Plan, Session, TrainingLoad } from "@/lib/api";
import answersFile from "@/lib/demo/data/answers.json";

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const get = async <T>(b: ReturnType<typeof createDemoBackend>, path: string) => (await b.request(path)) as T;
const send = async <T>(b: ReturnType<typeof createDemoBackend>, method: string, path: string, body?: unknown) =>
  (await b.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) })) as T;
const plans = (b: ReturnType<typeof createDemoBackend>) => get<{ current: Plan; plans: Plan[] }>(b, "/plans");

// Fourteen days in a row over a year change, and over both clock changes in Norway.
const RANGES = ["2026-12-26", "2027-03-22", "2027-10-25"].flatMap((from) =>
  Array.from({ length: 14 }, (_, i) => addDays(from, i)),
);

describe("dates (D2)", () => {
  it.each(RANGES)("opened on %s: today is right and no logged session is in the future", async (today) => {
    const b = createDemoBackend(today);
    const sessions = await get<Session[]>(b, "/sessions?days=366");
    expect(sessions.length).toBeGreaterThan(30);
    expect(sessions.every((s) => s.date <= today)).toBe(true);
    const { current } = await plans(b);
    expect(current.today).toBe(today);
    const todays = current.sessions.filter((s) => s.date === today);
    expect(todays).toHaveLength(1);
    expect((todays[0] as { weekday?: string }).weekday).toBe(WEEKDAYS[weekdayOf(today)]);
    expect(todays[0].state).toBe("today");
    expect(current.sessions.filter((s) => s.date > today).every((s) => !s.done)).toBe(true);
    const load = await get<TrainingLoad>(b, "/training-load?weeks=2&by_sport=true");
    expect(load.daily.at(-1)!.date).toBe(today);
    expect(load.weekly).toHaveLength(2);
    expect(load.weekly.at(-1)!.week_start).toBe(addDays(today, -weekdayOf(today)));
  });

  it("moves the dates in the recorded answers by the same whole weeks", async () => {
    const today = "2027-01-13";
    const b = createDemoBackend(today, { delay: 0 });
    const shift = shiftDays(answersFile.made_on, today);
    expect(shift % 7).toBe(0);
    const [plan] = answersFile.answers;
    const res = await send<ChatResponse>(b, "POST", "/chat", { message: plan.question });
    const recorded = plan.responses[0].proposals[0].accept.start_date;
    expect(res.proposals![0].accept.start_date).toBe(addDays(recorded, shift));
    // Also inside the tool results, which are JSON text: every date, one for one.
    const dates = (v: unknown) => JSON.stringify(v).match(/\d{4}-\d{2}-\d{2}/g)!;
    const was = dates(plan.responses[0].history);
    expect(was.length).toBeGreaterThan(20);
    expect(dates(res.history)).toEqual(was.map((d) => addDays(d, shift)));
  });
});

describe("writes stay in memory", () => {
  const today = "2026-12-23";

  it("adds a session, links the planned one, edits and deletes it", async () => {
    const b = createDemoBackend(today);
    const planned = (await plans(b)).current.sessions.find((s) => s.date === today)!;
    const saved = await send<Session>(b, "POST", "/sessions", {
      sport: "running",
      date: today,
      duration_min: 50,
      effort: 6,
      distance_km: 10,
      notes: null,
      planned_id: planned.id,
    });
    expect(saved.load).toBe(300);
    expect(saved.pace_min_per_km).toBe(5);
    let now = (await plans(b)).current.sessions.find((s) => s.id === planned.id)!;
    expect(now.state).toBe("done");
    expect(now.done?.id).toBe(saved.id);

    await send(b, "PATCH", `/sessions/${saved.id}`, { sport: "running", date: today, duration_min: 60, effort: 5, distance_km: 10, notes: null });
    expect((await get<Session[]>(b, "/sessions?days=1")).at(-1)!.load).toBe(300);
    expect((await get<Session[]>(b, "/sessions?days=1")).at(-1)!.duration_min).toBe(60);

    await send(b, "DELETE", `/sessions/${saved.id}`);
    expect((await get<Session[]>(b, "/sessions?days=1")).some((s) => s.id === saved.id)).toBe(false);
    now = (await plans(b)).current.sessions.find((s) => s.id === planned.id)!;
    expect(now.state).toBe("today");
    expect(now.done).toBeNull();
  });

  it("gives a logged climb its gym colour", async () => {
    const b = createDemoBackend(today);
    const saved = await send<Session>(b, "POST", "/sessions", {
      sport: "climbing",
      date: today,
      duration_min: 60,
      effort: 5,
      notes: null,
      climbs: [{ grade: "blue", style: "boulder", sent: true }],
    });
    expect(saved.climbs![0]).toMatchObject({ grade_ordinal: 3, gym: "My gym" });
    expect(saved.climbs_sent).toBe(1);
  });

  it("a deleted session is back in a new backend, as after a reload", async () => {
    const b = createDemoBackend(today);
    const [first] = await get<Session[]>(b, "/sessions?days=366");
    await send(b, "DELETE", `/sessions/${first.id}`);
    expect((await get<Session[]>(b, "/sessions?days=366")).some((s) => s.id === first.id)).toBe(false);
    expect((await get<Session[]>(createDemoBackend(today), "/sessions?days=366")).some((s) => s.id === first.id)).toBe(true);
  });

  it("accepting a proposed plan replaces the plan", async () => {
    const b = createDemoBackend(today, { delay: 0 });
    const res = await send<ChatResponse>(b, "POST", "/chat", { message: answersFile.answers[0].question });
    const made = await send<Plan>(b, "POST", "/plans", res.proposals![0].accept);
    const now = await plans(b);
    expect(now.current.id).toBe(made.id);
    expect(now.current.name).toBe(res.proposals![0].accept.name);
    expect(now.current.sessions).toHaveLength(res.proposals![0].accept.sessions.length);
    expect(now.current.sessions.every((s) => s.state === "upcoming" && s.id !== null && s.week !== null)).toBe(true);
    expect(now.current.current_week).toBeNull();
    expect(now.current.weekly).toHaveLength(made.weeks);
    expect(now.plans.filter((p) => p.status === "active")).toHaveLength(1);
  });

  it("answers a study by its id", async () => {
    const b = createDemoBackend(today);
    await expect(get(b, "/research/claims/bosquet-2007%3Ac1")).resolves.toMatchObject({ claim_id: "bosquet-2007:c1" });
  });

  it.each([
    ["PUT", "/goals/1", {}],
    ["POST", "/pause", { reason: "travel" }],
    ["PATCH", "/profile", {}],
    ["POST", "/templates", {}],
    ["DELETE", "/gyms/1", undefined],
  ])("says that it does not do %s %s", async (method, path, body) => {
    await expect(send(createDemoBackend(today), method as string, path as string, body)).rejects.toMatchObject({
      name: "Error",
      message: expect.stringMatching(/demo/i),
      status: 403,
    });
  });

  it("free text gets a fixed reply that says the live coach needs an invite", async () => {
    const b = createDemoBackend(today, { delay: 0 });
    const res = await send<ChatResponse>(b, "POST", "/chat", { message: "Log a run for me" });
    expect(res.reply).toMatch(/invite/);
    expect(res.logged_sessions).toEqual([]);
    expect(res.proposals ?? []).toEqual([]);
  });
});
