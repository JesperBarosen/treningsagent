// The clock behind the screen during a session. Pure functions of the state
// and "now", so a phone that locks or a tab that sleeps loses nothing: on the
// next tick the timer works out where it should be, and steps that ran out
// while the screen was off are passed in order. The state is kept in
// localStorage, so a reload or a closed tab picks the session up again.

import { useMemo, useSyncExternalStore } from "react";
import { isDemo } from "./demo/mode";
import { localStore } from "./demo/storage";
import type { PlannedSession, Session, SessionInput } from "./api";
import { currentUserId } from "./supabase/client";
import { sessionUserId } from "./supabase/session-cookie";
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
  /** A step that is part of the distance was left before its time was up. */
  cutShort?: boolean;
  /** What the user said after it ended, kept until it is saved. */
  after?: After;
};

/** A session as it was sent. One from an older version knows only its day and minutes. */
export type Sent = Partial<SessionInput> & Pick<SessionInput, "date" | "duration_min">;

/** A session on the server, as much of it as it takes to say which one it is. */
export type Stored = Pick<Session, "id" | "date" | "duration_min" | "effort" | "distance_km">;

export type After = {
  effort?: number;
  /** The distance as it was typed; unset while the user has not touched it. */
  km?: string;
  /** Everything that was sent, so the server may have one of them although no
   *  answer came. `true` in a run that was kept by an older version. */
  sent?: Sent[] | true;
  /** Why the last save failed. */
  error?: string;
  /** One that may be this run: the app asks before it stores a second one. */
  twin?: Stored;
  /** The ones the user has said are not this run. */
  notSame?: number[];
};

/** One steady step: the clock counts up, and only the user ends it. */
export const isSingle = (l: Live) => l.steps.length === 1 && l.steps[0].kind === "steady";

/** What the plan says it takes: its own time, else the steps' when all have one. */
export function plannedMs(l: Live): number | null {
  const min = l.planned.target?.duration_min;
  if (min) return min * 60_000;
  if (l.steps.some((s) => s.seconds === null)) return null;
  return l.steps.reduce((sum, s) => sum + s.seconds! * 1000, 0);
}

/** How much of the planned time has passed, 0 to 1. Null when no time is planned. */
export function share(l: Live, now: number): number | null {
  const planned = plannedMs(l);
  return planned ? Math.min(1, totalElapsed(l, now) / planned) : null;
}

/** It stopped before the plan was done, so its planned distance was not run. */
export const isEarly = (l: Live) => Boolean(l.endedEarly || l.cutShort);

/** It was done as planned, so the plan's distance and workout are true for it: it
 *  took the planned time, or every step was done. One steady run with no planned
 *  time could have stopped anywhere. */
export const isWhole = (l: Live) => !isEarly(l) && (!isSingle(l) || plannedMs(l) !== null);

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
 *  when it ran out, so the next one's clock is right even after a long sleep.
 *  A single run counts on past its planned time, so the time is the real one. */
export function tick(l: Live, now: number): Live {
  if (isSingle(l)) return l;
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
  if (isSingle(l)) {
    // In whole minutes, as it is saved: 39:50 of 40 is a whole run.
    const planned = plannedMs(l);
    return planned && loggedMinutes(resumed, now) * 60_000 < planned ? end(resumed, now) : advance(resumed, now);
  }
  // Of the step's own time: what +30 s added was never planned.
  const left = (stepRemaining(resumed, now) ?? 0) - l.addedMs;
  const short = l.steps[l.index].kind !== "rest" && left > CUT_SHORT_MS;
  return advance(short ? { ...resumed, cutShort: true } : resumed, now);
}

/** Leaving a step with less than this left still counts as doing it. */
const CUT_SHORT_MS = 30_000;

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
// Per user, like the chat (lib/chat-storage.ts), but a sign-out does not clear
// it: a run that is not saved waits for the one who ran it. Asking who is
// signed in takes a moment, and can fail with no network, so the last answer is
// kept too, until a sign-out or the sign-in page.

const KEY = "treningsagent.live";
const OWNER_KEY = "treningsagent.liveOwner";
const CHANGE_EVENT = "treningsagent:live";
/** Somebody was asked who is signed in, on this page. */
let asked = false;

const read = (key: string): string | null => {
  try {
    return localStore().getItem(key);
  } catch {
    return null;
  }
};
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStore().removeItem(key);
    else localStore().setItem(key, value);
  } catch {}
}
const changed = () => window.dispatchEvent(new Event(CHANGE_EVENT));

/** Whose runs these are; null while nobody knows. */
export const liveOwner = () => read(OWNER_KEY);
/** Without an owner: a run from before they had one, or one started before the answer came. */
const keyOf = (owner: string | null) => (owner ? `${KEY}.${owner}` : KEY);

/** This user is signed in. A run that has no owner becomes theirs, unless they have one that
 *  is kept: as in `beginLive`, that one is never replaced, and the other goes. */
export function ownLive(userId: string): void {
  write(OWNER_KEY, userId);
  const loose = read(KEY);
  if (loose !== null) {
    const mine = parseLive(read(keyOf(userId)));
    if (!mine) write(keyOf(userId), loose);
    write(KEY, null);
  }
  changed();
}

/** Asks who is signed in. With no answer the last one stands. */
export async function askLiveOwner(): Promise<void> {
  let id: string | null = null;
  try {
    id = await currentUserId();
  } catch {}
  asked = true;
  if (id) ownLive(id);
  else changed();
}

/** Signed out, or about to sign in: the next one may be somebody else. */
export function forgetLiveOwner(): void {
  asked = false;
  write(OWNER_KEY, null);
  changed();
}

export function saveLive(l: Live | null, owner = liveOwner()): void {
  // A save that began before anyone knew the owner ends with the one it got since.
  write(keyOf(owner ?? liveOwner()), l && JSON.stringify(l));
  changed();
}

/** For useSyncExternalStore: the raw saved state, a stable string. Undefined
 *  while there is none and nobody knows whose to look for. */
export function peekLive(): string | null | undefined {
  const owner = liveOwner();
  return read(keyOf(owner)) ?? (owner || asked ? null : undefined);
}

export function subscribeLive(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function parseLive(raw: string | null | undefined): Live | null {
  if (!raw) return null;
  try {
    const l = JSON.parse(raw) as Live;
    return Array.isArray(l?.steps) && l.steps.length > 0 && typeof l.startedAt === "number" && l.planned ? l : null;
  } catch {
    return null;
  }
}

export const loadLive = () => parseLive(peekLive());

/** Start the session for a planned session, or carry on with the one that is under
 *  way. That one is never replaced, whichever session it is for: Today and the plan say
 *  which one it is (`useUnderWay`), and only its own screen can end it. One that is over
 *  but not saved stays too: the screen asks about it first. */
export function beginLive(planned: PlannedSession, now = Date.now()): void {
  if (!liveOwner() && !isDemo()) {
    // Before the answer came: the cookie says whose session to look for.
    const id = sessionUserId();
    if (id) ownLive(id);
  }
  const kept = loadLive();
  if (!kept) return saveLive(startLive(planned, now));
  if (kept.pausedAt !== null) saveLive(resume(kept, now));
}

/** The kept state while a session is running or on pause, not when it is over. */
function peekUnderWay(): string | null {
  const raw = peekLive();
  const live = parseLive(raw);
  return live && tick(live, Date.now()).finishedAt === null ? raw! : null;
}

/** The session that has been started and is not over, or null. */
export function useUnderWay(): Live | null {
  const raw = useSyncExternalStore(subscribeLive, peekUnderWay, () => null);
  return useMemo(() => parseLive(raw), [raw]);
}

/** "Tempo run is on pause." */
export const underWayText = (l: Live) => `${l.planned.title} is ${l.pausedAt === null ? "under way" : "on pause"}.`;
