// The clock behind the screen during a session. Pure functions of the state
// and "now", so a phone that locks or a tab that sleeps loses nothing: on the
// next tick the timer works out where it should be, and steps that ran out
// while the screen was off are passed in order. The state is kept in
// localStorage, so a reload or a closed tab picks the session up again.

import { localStore } from "./demo/storage";
import type { PlannedSession } from "./api";
import { stepsFor, type Step } from "./workout";

export type Live = {
  planned: PlannedSession;
  steps: Step[];
  index: number;
  /** When the whole session and the current step started (ms). */
  startedAt: number;
  stepStartedAt: number;
  /** Paused since this time, or null while running. */
  pausedAt: number | null;
  /** Paused time in the current step and in the whole session. */
  stepPausedMs: number;
  pausedMs: number;
  /** Time added to the current step with +30 s. */
  addedMs: number;
  /** Set when the last step ends or End is tapped. */
  finishedAt: number | null;
  /** End was tapped before the last step was over. */
  endedEarly?: boolean;
};

export function startLive(planned: PlannedSession, now: number): Live {
  return {
    planned,
    steps: stepsFor(planned),
    index: 0,
    startedAt: now,
    stepStartedAt: now,
    pausedAt: null,
    stepPausedMs: 0,
    pausedMs: 0,
    addedMs: 0,
    finishedAt: null,
  };
}

const pausedNow = (l: Live, now: number) => (l.pausedAt === null ? 0 : now - l.pausedAt);

/** Time spent in the current step, pauses left out. */
export function stepElapsed(l: Live, now: number): number {
  return Math.max(0, (l.finishedAt ?? now) - l.stepStartedAt - l.stepPausedMs - pausedNow(l, now));
}

/** Time left in a timed step (null for a stopwatch step). */
export function stepRemaining(l: Live, now: number): number | null {
  const step = l.steps[l.index];
  if (step.seconds === null) return null;
  return Math.max(0, step.seconds * 1000 + l.addedMs - stepElapsed(l, now));
}

/** The whole session so far, pauses left out. */
export function totalElapsed(l: Live, now: number): number {
  return Math.max(0, (l.finishedAt ?? now) - l.startedAt - l.pausedMs - pausedNow(l, now));
}

/** How far through the current step, 0 to 1 (a stopwatch step stays at 0). */
export function stepProgress(l: Live, now: number): number {
  const step = l.steps[l.index];
  if (step.seconds === null) return 0;
  return Math.min(1, stepElapsed(l, now) / (step.seconds * 1000 + l.addedMs));
}

/** Moves to the next step (or finishes) at time `at`. */
function advance(l: Live, at: number): Live {
  if (l.index >= l.steps.length - 1) return { ...l, finishedAt: at, pausedAt: null };
  return { ...l, index: l.index + 1, stepStartedAt: at, stepPausedMs: 0, addedMs: 0 };
}

/** Passes every timed step that has run out by `now`, each ending exactly
 *  when it ran out, so the next one's clock is right even after a long sleep. */
export function tick(l: Live, now: number): Live {
  let out = l;
  while (out.finishedAt === null && out.pausedAt === null) {
    const step = out.steps[out.index];
    if (step.seconds === null) break;
    const end = out.stepStartedAt + out.stepPausedMs + step.seconds * 1000 + out.addedMs;
    if (end > now) break;
    out = advance(out, end);
  }
  return out;
}

/** Done with this step (a stopwatch step, or skipping ahead of a timed one). */
export function next(l: Live, now: number): Live {
  if (l.finishedAt !== null) return l;
  const resumed = l.pausedAt === null ? l : resume(l, now);
  return advance(resumed, now);
}

export function pause(l: Live, now: number): Live {
  return l.pausedAt !== null || l.finishedAt !== null ? l : { ...l, pausedAt: now };
}

export function resume(l: Live, now: number): Live {
  if (l.pausedAt === null) return l;
  const gap = now - l.pausedAt;
  return { ...l, pausedAt: null, stepPausedMs: l.stepPausedMs + gap, pausedMs: l.pausedMs + gap };
}

export function addTime(l: Live, ms = 30_000): Live {
  return l.steps[l.index].seconds === null || l.finishedAt !== null ? l : { ...l, addedMs: l.addedMs + ms };
}

export function end(l: Live, now: number): Live {
  const resumed = l.pausedAt === null ? l : resume(l, now);
  return resumed.finishedAt !== null ? resumed : { ...resumed, finishedAt: now, endedEarly: true };
}

/** Whole minutes for the log, at least 1. */
export function loggedMinutes(l: Live, now: number): number {
  return Math.max(1, Math.round(totalElapsed(l, now) / 60_000));
}

// --- Kept on the device --------------------------------------------------------------

const KEY = "treningsagent.live";
const CHANGE_EVENT = "treningsagent:live";

export function saveLive(l: Live | null): void {
  try {
    if (l) localStore().setItem(KEY, JSON.stringify(l));
    else localStore().removeItem(KEY);
  } catch {}
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: the raw saved state, a stable string. */
export function peekLive(): string | null {
  try {
    return localStore().getItem(KEY);
  } catch {
    return null;
  }
}

export function subscribeLive(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function parseLive(raw: string | null): Live | null {
  if (!raw) return null;
  try {
    const l = JSON.parse(raw) as Live;
    return Array.isArray(l?.steps) && l.steps.length > 0 && typeof l.startedAt === "number" && l.planned ? l : null;
  } catch {
    return null;
  }
}

export const loadLive = () => parseLive(peekLive());

/** Start (or pick up) the session for a planned session: one that is already
 *  running for it carries on; anything else is replaced. */
export function beginLive(planned: PlannedSession, now = Date.now()): void {
  const running = loadLive();
  if (running && running.planned.id === planned.id && running.finishedAt === null) return;
  saveLive(startLive(planned, now));
}
