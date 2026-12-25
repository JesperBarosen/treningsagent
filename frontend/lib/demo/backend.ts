// The demo's backend: answers lib/api.ts from memory, with the made-up athlete
// in data/ (made by backend/demo_fixture.py and demo_record.py). Loaded only in
// the demo, through a dynamic import. Every change is gone on reload.
//
// Charts, load and trends do not change with a write (decided for the demo).

import {
  ApiError,
  type ChatResponse,
  type Climb,
  type Goal,
  type GoalInput,
  type Gym,
  type Plan,
  type PlanInput,
  type PlannedSession,
  type Session,
  type SessionInput,
  type TrainingLoad,
  V_GRADES,
} from "../api";
import { todayIso } from "../format";
import { demoNotes, showSteps, type DemoStep } from "./chat-store";

const DAYS = [
  () => import("./data/day-0.json"),
  () => import("./data/day-1.json"),
  () => import("./data/day-2.json"),
  () => import("./data/day-3.json"),
  () => import("./data/day-4.json"),
  () => import("./data/day-5.json"),
  () => import("./data/day-6.json"),
];
const loadAnswers = async () => (await import("./data/answers.json")).default;

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// Calendar days as UTC, so a clock change never moves a date.
const time = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const addDays = (iso: string, days: number) => new Date(time(iso) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY_MS);
/** Monday = 0. */
const weekdayOf = (iso: string) => (new Date(time(iso)).getUTCDay() + 6) % 7;
const mondayOf = (iso: string) => addDays(iso, -weekdayOf(iso));

/** How far the recorded dates move to reach the current week: always whole weeks. */
export const shiftDays = (madeOn: string, today: string) => daysBetween(mondayOf(madeOn), mondayOf(today));

/** A copy of `value` with every string passed through `change`, told its key. */
function mapStrings(value: unknown, change: (s: string, key: string) => string, key = ""): unknown {
  if (typeof value === "string") return change(value, key);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change, k)]));
  }
  return value;
}

// The day files' responses, as far as the demo changes them; the rest is passed on.
type Data = {
  sessions: Session[];
  training_load: TrainingLoad & { by_sport: Record<string, TrainingLoad> };
  progression: unknown;
  plans: { current: Plan | null; plans: Record<string, unknown>[] };
  pause: unknown;
  goals: Goal[];
  profile: unknown;
  gyms: { gyms: Gym[]; last_gym_id: number | null };
  templates: { templates: { id: number; name: string }[] };
  exercises: unknown;
  rule_proposals: unknown;
  research_rules: unknown;
};

async function loadDay(today: string): Promise<Data> {
  const day = (await DAYS[weekdayOf(today)]()).default;
  const shift = shiftDays(day.made_on, today);
  const dateKeys = new Set<string>(day.date_keys);
  return mapStrings(day.responses, (s, key) =>
    dateKeys.has(key) ? s.replace(/^\d{4}-\d{2}-\d{2}/, (d) => addDays(d, shift)) : s,
  ) as Data;
}

/** A copy without these fields. */
function without<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const out = { ...value };
  keys.forEach((k) => delete out[k]);
  return out;
}

const unsupported = () => new ApiError("The demo does not do this.", 403);
const missing = () => new ApiError("That is not in the demo any more.", 404);

const TOOL_STEPS: Record<string, string> = {
  get_training_load: "Read the training load",
  get_goals: "Read the goals",
  get_plan: "Looked for a current plan",
  get_history: "Read the session history",
  propose_program: "Drafted a plan",
  search_research: "Searched the research library",
  calculate_progression: "Calculated the trends",
};

type Block = { type?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean };

/** The tool calls of a recorded answer, in order. A refused one says so. */
function stepsOf(history: unknown[]): DemoStep[] {
  const blocks = history.flatMap((m) => {
    const content = (m as { content?: unknown }).content;
    return Array.isArray(content) ? (content as Block[]) : [];
  });
  const failed = new Set(blocks.filter((b) => b.type === "tool_result" && b.is_error).map((b) => b.tool_use_id));
  return blocks
    .filter((b) => b.type === "tool_use")
    .map((b) => {
      const refused = failed.has(b.id);
      const label = TOOL_STEPS[b.name!] ?? b.name!.replaceAll("_", " ");
      return { label: refused ? `${label}: refused by the plan rules` : label, refused };
    });
}

export const NOT_LIVE =
  "This is the demo, so the live coach is not connected: using it needs an invite. The four recorded questions still work.";

/** Short chip labels; the chat shows the whole question once it is asked. */
const CHIPS: Record<string, string> = {
  plan: "Plan my half marathon",
  research: "How long should I taper?",
  improving: "Am I improving?",
  pain: "My knee hurts",
};

export async function demoSuggestions(): Promise<{ label: string; send: string }[]> {
  return (await loadAnswers()).answers.map((a) => ({ label: CHIPS[a.id] ?? a.question, send: a.question }));
}

/** `delay`: the pause before each step of a recorded answer, in ms. */
export function createDemoBackend(today: string, { delay = 0 }: { delay?: number } = {}) {
  let loading: Promise<Data> | undefined;
  const load = () =>
    (loading ??= loadDay(today).catch((e) => {
      loading = undefined; // a failed chunk load: the retry button tries again
      throw e;
    }));
  // Past any id in the data.
  let ids = 100_000;
  const pause = () => (delay ? new Promise<void>((done) => setTimeout(done, delay)) : undefined);

  const stateOf = (p: PlannedSession) =>
    p.session_id !== null
      ? "done"
      : p.status === "skipped"
        ? "skipped"
        : p.date === today
          ? "today"
          : p.date > today
            ? "upcoming"
            : "not_done";

  const doneBy = (s: Session) => ({
    id: s.id,
    date: s.date,
    duration_min: s.duration_min,
    effort: s.effort,
    distance_km: s.distance_km ?? null,
  });

  function planned(data: Data, id: number): PlannedSession {
    const found = data.plans.current?.sessions.find((p) => p.id === id);
    if (!found) throw missing();
    return found;
  }

  function link(p: PlannedSession, s: Session | null) {
    p.session_id = s?.id ?? null;
    p.done = s ? doneBy(s) : null;
    p.state = stateOf(p);
  }

  /** A logged session as the API would return it, from what the form sends. */
  function session(data: Data, id: number, input: SessionInput, old?: Session): Session {
    const { climbs, values, ...rest } = without(input, "planned_id");
    const out: Session = { ...old, ...rest, id, load: input.duration_min * input.effort };
    out.pace_min_per_km = input.distance_km ? Math.round((input.duration_min / input.distance_km) * 100) / 100 : undefined;
    if (input.template_id != null) {
      out.template = data.templates.templates.find((t) => t.id === input.template_id)?.name;
      out.custom_values = values;
      // The described values are the backend's work: keep them while the values stay.
      if (JSON.stringify(values) !== JSON.stringify(old?.custom_values)) out.fields = undefined;
    } else {
      out.template = out.custom_values = out.fields = undefined;
    }
    if (climbs) {
      const rows: Climb[] = climbs.map((c) => {
        const gym = data.gyms.gyms.find((g) => g.id === (c.gym_id ?? data.gyms.last_gym_id)) ?? data.gyms.gyms[0];
        const at = gym?.colours.findIndex((col) => col.name === c.grade) ?? -1;
        if ((c.grade_system && c.grade_system !== "gym") || at < 0) return { ...c };
        const colour = gym.colours[at];
        return { ...c, grade_system: "gym", gym_id: gym.id, gym_grade_id: colour.id, gym: gym.name, colour: colour.colour, grade_ordinal: at + 1 };
      });
      const sent = rows.filter((c) => c.sent);
      out.climbs = rows;
      out.climbs_sent = sent.length;
      out.hardest_sent_grade = [...sent].sort((a, b) => (b.grade_ordinal ?? 0) - (a.grade_ordinal ?? 0))[0]?.grade;
    }
    return out;
  }

  function insert(data: Data, s: Session) {
    data.sessions = [...data.sessions.filter((x) => x.id !== s.id), s].sort(
      (a, b) => a.date.localeCompare(b.date) || a.id - b.id,
    );
  }

  /** Accept on a proposed plan: it replaces the sample plan. */
  function createPlan(data: Data, input: PlanInput): Plan {
    const id = ++ids;
    const sessions = input.sessions.map((s, i): PlannedSession & { weekday: string } => {
      const load = s.target.duration_min && s.target.effort ? s.target.duration_min * s.target.effort : null;
      const out = {
        ...s,
        id: ++ids,
        plan_id: id,
        slot: input.sessions.slice(0, i).filter((x) => x.date === s.date).length,
        status: "planned" as const,
        skip_reason: null,
        session_id: null,
        weekday: WEEKDAYS[weekdayOf(s.date)],
        week: Math.floor(daysBetween(input.start_date, s.date) / 7) + 1,
        planned_load: load,
        done: null,
      };
      return { ...out, state: stateOf(out) };
    });
    const end = addDays(input.start_date, input.weeks * 7 - 1);
    const plan: Plan = {
      ...without(input, "context"),
      id,
      status: "active",
      ended_on: null,
      end_date: end,
      sessions,
      weekly: input.week_meta.map((w) => {
        const inWeek = sessions.filter((s) => s.week === w.index);
        return {
          index: w.index,
          kind: w.kind,
          week_start: addDays(input.start_date, (w.index - 1) * 7),
          sessions: inWeek.length,
          planned_load: inWeek.reduce((sum, s) => sum + (s.planned_load ?? 0), 0),
        };
      }),
      today,
      current_week: today >= input.start_date && today <= end ? Math.floor(daysBetween(input.start_date, today) / 7) + 1 : null,
    };
    if (data.plans.current) endPlan(data, "finished");
    data.plans.current = plan;
    data.plans.plans = [summary(plan), ...data.plans.plans];
    return plan;
  }

  const summary = (plan: Plan): Record<string, unknown> => without(plan, "sessions", "weekly");

  function endPlan(data: Data, status: "finished" | "left") {
    const current = data.plans.current!;
    data.plans.plans = data.plans.plans.map((p) => (p.id === current.id ? { ...p, status, ended_on: today } : p));
    data.plans.current = null;
    return { ...current, status, ended_on: today };
  }

  // A new goal's progress from the log, roughly as backend/goals.py counts it.
  // Like the charts, it does not move with later writes.
  function newGoal(data: Data, input: GoalInput): Goal {
    const date = input.target_date ?? null;
    if (date && date < today) throw new ApiError("target_date can't be in the past", 400);
    const base = { id: ++ids, target_date: date, status: "active" as const, achieved_on: null, created_on: today, overdue: false };
    if (input.kind === "run_pace") {
      if (!(input.target_pace >= 2 && input.target_pace <= 15)) {
        throw new ApiError("target_pace must be between 2:00 and 15:00 min/km", 400);
      }
      const runs = data.sessions.filter((s) => {
        const km = s.distance_km ?? 0;
        const band = km < 7 ? "under_7km" : km <= 15 ? "7_to_15km" : "over_15km";
        return s.sport === "running" && km > 0 && band === input.band && s.date > addDays(today, -28) && s.date <= today;
      });
      const total = (of: (s: Session) => number) => runs.reduce((sum, s) => sum + of(s), 0);
      const now = runs.length
        ? Math.round((total((s) => s.duration_min) / total((s) => s.distance_km!)) * 100) / 100
        : null;
      return {
        ...base,
        kind: "run_pace",
        band: input.band,
        target_pace: input.target_pace,
        start_pace: now,
        progress: {
          start_pace: now,
          now_pace: now,
          target_pace: input.target_pace,
          fraction: now !== null && now > input.target_pace ? 0 : null,
          reached_on: null,
        },
      };
    }
    const system = input.grade_system ?? "gym";
    const gym =
      data.gyms.gyms.find((g) => g.id === (input.gym_id ?? data.gyms.last_gym_id)) ?? data.gyms.gyms[0];
    const colours = gym.colours.filter((c) => !c.archived);
    const scale = system === "gym" ? colours.map((c) => c.name) : [...V_GRADES];
    const of = scale.indexOf(input.grade) + 1;
    if (!of) throw new ApiError("That grade is not in the demo's gym.", 400);
    // On the V-scale a colour counts as the lowest grade it covers.
    const level = (c: Climb) =>
      1 + scale.indexOf(system === "gym" ? c.grade : (colours.find((x) => x.name === c.grade)?.range?.[0] ?? c.grade));
    const recent = data.sessions
      .filter((s) => s.date >= addDays(today, -56))
      .flatMap((s) =>
        (s.climbs ?? [])
          .filter((c) => c.sent && (input.climb_mode === "send" || c.attempts === 1))
          .map((c) => ({ date: s.date, level: level(c) })),
      );
    const best = Math.max(0, ...recent.map((c) => c.level));
    return {
      ...base,
      kind: "climb_grade",
      grade: input.grade,
      climb_mode: input.climb_mode,
      grade_system: system,
      gym_id: system === "gym" ? gym.id : null,
      progress: {
        steps: Math.min(best, of),
        of,
        best_grade: best ? scale[best - 1] : null,
        best_count_28d: recent.filter((c) => c.level === best && c.date > addDays(today, -28)).length,
        reached_on: null,
      },
    };
  }

  async function chat(message: string, history: unknown[]): Promise<ChatResponse> {
    const file = await loadAnswers();
    const answer = file.answers.find((a) => a.question === message.trim());
    const base = { conversation_id: "demo", stored: false, saved: true, reload: false, seq: null, updated_at: null };
    if (!answer) {
      await pause();
      demoNotes.set(NOT_LIVE, { kind: "demo" });
      return { ...base, reply: NOT_LIVE, history, logged_sessions: [] };
    }
    const shift = shiftDays(file.made_on, today);
    const recorded = mapStrings(answer.responses[0], (s) =>
      s.replace(/\d{4}-\d{2}-\d{2}/g, (d) => addDays(d, shift)),
    ) as ChatResponse;
    const steps = stepsOf(recorded.history);
    await pause();
    for (let i = 1; i <= steps.length; i++) {
      showSteps(steps.slice(0, i));
      await pause();
    }
    showSteps([]);
    demoNotes.set(recorded.reply, { kind: "recorded", recordedOn: answer.recorded_on, movedDates: Boolean(recorded.proposals?.length), steps,
      // Recorded on the log as it was that day; the Dashboard has the week's later sessions.
      logUpTo: answer.id === "improving" ? WEEKDAYS[weekdayOf(file.made_on)] : undefined,
    });
    return { ...recorded, ...base, history: [...history, ...recorded.history] };
  }

  function loadFor(load: TrainingLoad & { by_sport?: unknown }, weeks: number): TrainingLoad {
    const all = without(load, "by_sport");
    const weekly = all.weekly.slice(-weeks);
    return { ...all, weekly, daily: all.daily.filter((d) => d.date >= weekly[0].week_start) };
  }

  async function answer(method: string, url: URL, body: unknown): Promise<unknown> {
    const [root, id, sub] = url.pathname.split("/").slice(1).map(decodeURIComponent);
    const query = url.searchParams;
    const route = `${method} /${root}${id ? (/^\d+$/.test(id) ? "/:id" : `/${id}`) : ""}${sub ? `/${sub}` : ""}`;

    if (method === "GET" && root === "research" && id === "claims") {
      const claims = (await import("./data/research.json")).default as Record<string, unknown>;
      if (!claims[sub]) throw missing();
      return claims[sub];
    }
    if (route === "POST /chat") {
      const { message, history } = body as { message: string; history?: unknown[] };
      return chat(message, history ?? []);
    }
    if (route === "GET /conversations/latest") return null;
    if (route === "GET /conversations") return []; // the demo saves no chat
    if (route === "DELETE /conversations/demo") return undefined;

    const data = await load();
    switch (route) {
      case "GET /sessions": {
        const from = addDays(today, 1 - Number(query.get("days") ?? 56));
        return data.sessions.filter((s) => s.date >= from);
      }
      case "GET /training-load": {
        const weeks = Number(query.get("weeks") ?? 8);
        const sport = query.get("sport");
        if (sport) return loadFor(data.training_load.by_sport[sport], weeks);
        const all = loadFor(data.training_load, weeks);
        if (query.get("by_sport") !== "true") return all;
        const sports = Object.entries(data.training_load.by_sport).map(([k, v]) => [k, loadFor(v, weeks)]);
        return { ...all, by_sport: Object.fromEntries(sports) };
      }
      case "GET /progression":
      case "GET /plans":
      case "GET /pause":
      case "GET /goals":
      case "GET /profile":
      case "GET /gyms":
      case "GET /templates":
      case "GET /exercises":
        return data[root as keyof Data];
      case "GET /notes":
        return []; // the recorded athlete has none; writes are unsupported
      case "GET /rule-proposals":
        return data.rule_proposals;
      case "GET /research/rules":
        return data.research_rules;

      case "POST /goals": {
        const goal = newGoal(data, body as GoalInput);
        data.goals = [...data.goals, goal];
        return goal;
      }
      case "PATCH /goals/:id": {
        const goal = data.goals.find((g) => g.id === Number(id));
        if (!goal) throw missing();
        const date = (body as { target_date?: string | null }).target_date;
        if (date && date < today) throw new ApiError("target_date can't be in the past", 400);
        Object.assign(goal, body);
        goal.overdue = goal.status === "active" && goal.target_date !== null && goal.target_date < today;
        return goal;
      }
      case "DELETE /goals/:id":
        data.goals = data.goals.filter((g) => g.id !== Number(id));
        return undefined;

      case "POST /sessions": {
        const input = body as SessionInput;
        const target = input.planned_id != null ? planned(data, input.planned_id) : null;
        const saved = session(data, ++ids, input);
        insert(data, saved);
        if (!target) return saved;
        link(target, saved);
        return { ...saved, plan_link: { linked: target } };
      }
      case "PATCH /sessions/:id": {
        const old = data.sessions.find((s) => s.id === Number(id));
        if (!old) throw missing();
        const saved = session(data, old.id, body as SessionInput, old);
        insert(data, saved);
        data.plans.current?.sessions.filter((p) => p.session_id === saved.id).forEach((p) => link(p, saved));
        return saved;
      }
      case "DELETE /sessions/:id": {
        data.sessions = data.sessions.filter((s) => s.id !== Number(id));
        data.plans.current?.sessions.filter((p) => p.session_id === Number(id)).forEach((p) => link(p, null));
        return undefined;
      }
      case "POST /planned-sessions/:id/link": {
        const target = planned(data, Number(id));
        const done = data.sessions.find((s) => s.id === (body as { session_id: number }).session_id);
        if (!done) throw missing();
        link(target, done);
        return target;
      }
      case "DELETE /planned-sessions/:id/link": {
        const target = planned(data, Number(id));
        link(target, null);
        return target;
      }
      case "POST /plans":
        return createPlan(data, body as PlanInput);
      case "PATCH /plans/:id": {
        const current = data.plans.current;
        if (current?.id !== Number(id)) throw missing();
        const change = body as { status?: "active" | "paused" | "finished"; name?: string };
        if (change.status === "finished") return endPlan(data, "finished");
        data.plans.current = { ...current, ...change };
        data.plans.plans = data.plans.plans.map((p) => (p.id === current.id ? { ...p, ...change } : p));
        return data.plans.current;
      }
      case "POST /plans/:id/leave":
        if (data.plans.current?.id !== Number(id)) throw missing();
        return endPlan(data, "left");
      default:
        throw unsupported();
    }
  }

  return {
    async request(path: string, init?: RequestInit): Promise<unknown> {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const result = await answer(init?.method ?? "GET", new URL(path, "http://demo"), body);
      // A copy, as over a network: what a screen holds never changes under it.
      return result === undefined ? undefined : structuredClone(result);
    },
  };
}

let backend: { day: string; api: ReturnType<typeof createDemoBackend> } | undefined;

/** What lib/api.ts calls in the demo. One athlete per day: a tab left open past
 *  midnight loads the new day, so the data and the screens agree on "today"
 *  (what was changed before midnight is gone, as after a reload). */
export async function demoRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const day = todayIso();
  if (backend?.day !== day) backend = { day, api: createDemoBackend(day, { delay: reduced ? 0 : 400 }) };
  return (await backend.api.request(path, init)) as T;
}
