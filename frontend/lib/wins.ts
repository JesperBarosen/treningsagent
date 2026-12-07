// The wins on the summary after a session (redesign 2026-11-30,
// Summary.dc.html): what this session did better than the ones before it,
// and what it did for the plan. Only ever good news, never what fell short
// (Q7), and only real comparisons: a first session has nothing to beat, so it
// gets no wins rather than made-up ones.

import type { Climb, Plan, Session, Sport } from "./api";
import { formatPace } from "./format";
import { climbRank } from "./grades";
import { planStreak } from "./streak";
import { weekCount } from "./plans";

/** How far back the comparisons look: the Log page loads 8 weeks. */
export const WINDOW_WEEKS = 8;

const SPORT_NOUN: Record<Sport, string> = {
  running: "run",
  climbing: "climbing session",
  strength: "strength session",
  other: "session",
};

const pace = (s: Session) => (s.distance_km ? s.duration_min / s.distance_km : null);

function day(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The plan's part: the week complete, or counting for the streak. */
function planWin(session: Session, plan: Plan | null, today: string): string | null {
  const linked = session.plan_link?.linked;
  if (!plan || !linked?.week || linked.plan_id !== plan.id) return null;
  const { done, of } = weekCount(plan.sessions, linked.week);
  if (of === 0) return null;
  const streak = planStreak(plan, today);
  const thisWeek = streak.perWeek.find((w) => w.index === linked.week);
  if (done === of) {
    const run = streak.weeks >= 2 ? `, ${streak.weeks} weeks on plan` : "";
    return `Week ${linked.week} complete: ${done} of ${of} sessions${run}`;
  }
  if (thisWeek?.result === "counts" && done === Math.ceil(of * 0.8 - 1e-9)) {
    return `Week ${linked.week} now counts for your streak: ${done} of ${of}`;
  }
  return null;
}

function runWins(session: Session, before: Session[]): string[] {
  const out: string[] = [];
  const runs = before.filter((s) => s.sport === "running" && s.distance_km);
  const km = session.distance_km;
  const mine = pace(session);
  if (!km || !mine || runs.length === 0) return out;

  if (km > Math.max(...runs.map((r) => r.distance_km!))) out.push(`Longest run in ${WINDOW_WEEKS} weeks`);

  // Fastest over at least most of this distance, among enough runs to mean something.
  const comparable = runs.filter((r) => r.distance_km! >= km * 0.8);
  if (km >= 3 && comparable.length >= 2 && comparable.every((r) => pace(r)! > mine)) {
    out.push(`Fastest pace over ${Math.floor(km)} km in ${WINDOW_WEEKS} weeks`);
  }

  // The same pace for less effort: the most recent run within 10 s/km that felt harder.
  const similar = runs
    .filter((r) => Math.abs(pace(r)! - mine) <= 10 / 60 && r.effort > session.effort)
    .sort((a, b) => b.date.localeCompare(a.date));
  if (similar.length > 0) {
    const was = similar[0];
    const lower = was.effort - session.effort;
    out.push(`Effort ${session.effort} at ${formatPace(mine)} /km, ${lower} lower than on ${day(was.date)}`);
  }
  return out;
}

/** The hardest send, compared only within the same gym or grade system. */
function hardest(climbs: Climb[] = []): Climb | null {
  const sent = climbs.filter((c) => c.sent);
  return sent.length ? sent.reduce((a, b) => (climbRank(b) > climbRank(a) ? b : a)) : null;
}

const sameScale = (a: Climb, b: Climb) =>
  (a.grade_system ?? "gym") === (b.grade_system ?? "gym") && (a.gym_id ?? null) === (b.gym_id ?? null);

function climbWins(session: Session, before: Session[]): string[] {
  const top = hardest(session.climbs);
  if (!top) return [];
  const earlier = before
    .filter((s) => s.sport === "climbing")
    .flatMap((s) => (s.climbs ?? []).filter((c) => c.sent && sameScale(c, top)));
  if (earlier.length === 0 || !earlier.every((c) => climbRank(c) < climbRank(top))) return [];
  return [`Hardest send in ${WINDOW_WEEKS} weeks: ${top.grade}`];
}

function durationWin(session: Session, before: Session[]): string | null {
  const same = before.filter((s) => s.sport === session.sport);
  if (same.length < 2 || !same.every((s) => s.duration_min < session.duration_min)) return null;
  return `Longest ${SPORT_NOUN[session.sport]} in ${WINDOW_WEEKS} weeks`;
}

/** Up to three wins, the plan's first. `history` may include the session itself. */
export function winsFor(session: Session, history: Session[], plan: Plan | null, today: string): string[] {
  const before = history.filter((s) => s.id !== session.id && s.date <= session.date);
  const wins = [planWin(session, plan, today)];
  if (session.sport === "running") wins.push(...runWins(session, before));
  if (session.sport === "climbing") wins.push(...climbWins(session, before));
  // A long run already says so; other sports get their longest session.
  if (session.sport !== "running") wins.push(durationWin(session, before));
  return wins.filter((w): w is string => Boolean(w)).slice(0, 3);
}
