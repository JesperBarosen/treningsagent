// The last answer of the main reads, kept on this device per user, so a screen can show it
// before the network answers. This file is the only one that reads or writes the copies:
// another app gives its own storage and user with setDevice.
//
// The rules (docs/architecture.md, "What the device keeps"):
// - A write drops every copy, and the reads are fetched again at once. An answer that was
//   asked for before the write ended is never kept.
// - A write with no answer may have happened: the copies stay, in doubt, and the page says so.
// - The end of a visit removes everything, for any user.

import { isDemo } from "./demo/mode";
import { localStore } from "./demo/storage";
import { sessionUserId } from "./supabase/session-cookie";

export type Device = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  userId(): string | null;
  /** Tells of a key that another tab changed. An app with one window has none. */
  watch?(onChange: (key: string | null) => void): () => void;
};

const browser: Device = {
  get: (key) => localStore().getItem(key),
  set: (key, value) => localStore().setItem(key, value),
  remove: (key) => localStore().removeItem(key),
  keys: () => Array.from({ length: localStore().length }, (_, i) => localStore().key(i)).filter((k) => k !== null),
  userId: () => (isDemo() ? null : sessionUserId()),
  watch: (onChange) => {
    const heard = (e: StorageEvent) => onChange(e.key);
    window.addEventListener("storage", heard);
    return () => window.removeEventListener("storage", heard);
  },
};

let device = browser;

/** For an app with a storage of its own. */
export function setDevice(own: Device | null): void {
  device = own ?? browser;
  forgetMemory();
}

/** What is kept, in the order it is fetched again after a write. */
export const READS = {
  plans: "/plans",
  goals: "/goals",
  recentSessions: "/sessions?days=49",
  weekLoad: "/training-load?weeks=2",
  allSessions: "/sessions?days=366",
  loadBySport: "/training-load?weeks=8&by_sport=true",
  progression: "/progression?weeks=8",
  pause: "/pause",
  gyms: "/gyms",
  exercises: "/exercises",
  templates: "/templates",
  rules: "/research/rules",
} as const;
const KEPT: readonly string[] = Object.values(READS);

/** Raise it when an answer gets a new shape that a screen needs. */
const VERSION = "v1";
const PREFIX = "treningsagent.saved.";
/** How many writes there were, also in another tab. A copy keeps the number it was asked under. */
const WRITES = `${PREFIX}writes`;
/** There while a write is on its way: an app that was closed then can't know how it ended. */
const WRITING = `${PREFIX}writing`;
/** The number of the last write with no answer: a copy with a lower one may lack it. */
const DOUBT = `${PREFIX}doubt`;
const NOTES = [WRITES, WRITING, DOUBT];

const MAX_AGE_MS = 14 * 86_400_000;
/** A request older than this can hang (the phone was asleep), so nobody joins it. */
const JOIN_MS = 8000;
const AT_ONCE = 3;

const keyOf = (user: string, path: string) => `${PREFIX}${VERSION}.${user}.${path}`;

export type Copy = { at: number; body: unknown; /** A write since then may be missing. */ doubt: boolean };

// Blocked or full storage: the app works on without copies.
const get = (key: string) => {
  try {
    return device.get(key);
  } catch {
    return null;
  }
};
const remove = (key: string) => {
  try {
    device.remove(key);
  } catch {}
};
const set = (key: string, value: string) => {
  try {
    device.set(key, value);
  } catch {
    remove(key); // never leave the older one
  }
};
const savedKeys = () => {
  try {
    return device.keys().filter((k) => k.startsWith(PREFIX));
  } catch {
    return [];
  }
};

type Kept = { at: number; writes: number; body: unknown };
const count = (key: string) => Number(get(key) ?? 0);

let memory = new Map<string, Kept | null>();
let memoryOf: { user: string | null; writes: string } = { user: null, writes: "" };
let started = false;
let ownWrites = 0;
let version = 0;
const inFlight = new Map<string, { since: number; mark: string; answer: Promise<unknown> }>();

function forgetMemory(): void {
  memory = new Map();
  inFlight.clear();
  started = false;
}

/** The user, with the memory in step: a copy is never read for somebody else. */
function owner(): string | null {
  const user = device.userId();
  if (!user) return null;
  if (!started) {
    started = true;
    if (get(WRITING)) {
      remove(WRITING);
      countWrite(false);
    }
    // Another user's, or from an older version of the app.
    savedKeys().forEach((k) => {
      if (!NOTES.includes(k) && !k.startsWith(keyOf(user, ""))) remove(k);
    });
  }
  const writes = get(WRITES) ?? "";
  if (memoryOf.user !== user || memoryOf.writes !== writes) {
    memory = new Map();
    memoryOf = { user, writes };
  }
  return user;
}

function countWrite(sure: boolean): void {
  const next = String(count(WRITES) + 1);
  if (!sure) set(DOUBT, next); // before the count, which other tabs listen for
  set(WRITES, next);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const rowsIn = (...keys: string[]) => (b: unknown) => isObject(b) && keys.every((k) => Array.isArray(b[k]));
const rows = (b: unknown) => Array.isArray(b) && b.every(isObject);

/** What a screen reads without a check. Anything else is no copy. */
const SHAPE: Record<string, (body: unknown) => boolean> = {
  [READS.plans]: (b) => isObject(b) && (b.current === null || rowsIn("sessions", "weekly", "week_meta")(b.current)),
  [READS.goals]: rows,
  [READS.recentSessions]: rows,
  [READS.allSessions]: rows,
  [READS.weekLoad]: rowsIn("weekly", "daily"),
  [READS.loadBySport]: (b) => rowsIn("weekly", "daily")(b) && isObject((b as Record<string, unknown>).by_sport),
  [READS.progression]: (b) =>
    isObject(b) && [b.running, b.climbing].every((s) => rowsIn("weekly")(s) && isObject((s as Record<string, unknown>).trends)),
  [READS.pause]: (b) => isObject(b) && "active" in b,
  [READS.gyms]: rowsIn("gyms"),
  [READS.exercises]: rowsIn("exercises"),
  [READS.templates]: rowsIn("templates"),
  [READS.rules]: (b) => isObject(b) && isObject(b.rules),
};

function parse(path: string, raw: string | null): Kept | null {
  try {
    const copy = JSON.parse(raw ?? "null");
    const age = Date.now() - copy?.at;
    return age >= 0 && age < MAX_AGE_MS && typeof copy.writes === "number" && SHAPE[path](copy.body) ? { at: copy.at, writes: copy.writes, body: copy.body } : null;
  } catch {
    return null;
  }
}

/** The saved answer, or null. */
export function savedCopy(path: string): Copy | null {
  const user = KEPT.includes(path) ? owner() : null;
  if (!user) return null;
  if (!memory.has(path)) memory.set(path, parse(path, get(keyOf(user, path))));
  const copy = memory.get(path);
  return copy ? { at: copy.at, body: copy.body, doubt: copy.writes < count(DOUBT) } : null;
}

/** Whose data this device may show now. */
export const savedUser = (): string | null => device.userId();

/** Changes with every write and every user. An answer is only good for the mark it was asked under. */
export const writeMark = (): string => {
  const user = savedUser();
  return `${user}.${ownWrites}.${user ? count(WRITES) : ""}`;
};

type Change = "copy" | "write" | "doubt" | "end";
const listeners = new Set<(change: Change) => void>();
function tell(change: Change): void {
  version++;
  [...listeners].forEach((l) => l(change));
}
let unwatch: (() => void) | undefined;
export function onSavedChange(listener: (change: Change) => void): () => void {
  listeners.add(listener);
  unwatch ??= device.watch?.((key) => {
    // Another tab wrote, or ended the visit (then the count is gone; null: all storage was cleared).
    if (key !== WRITES && key !== null) return;
    if (!owner() || get(WRITES) === null) return tell("end");
    tell(count(DOUBT) === count(WRITES) ? "doubt" : "write");
  });
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    unwatch?.();
    unwatch = undefined;
  };
}
export const savedVersion = (): number => version;

function keep(path: string, body: unknown, user: string, mark: string, at: number): void {
  if (owner() !== user || writeMark() !== mark || !SHAPE[path](body)) return;
  const copy: Kept = { at, writes: count(WRITES), body };
  memory.set(path, copy);
  set(keyOf(user, path), JSON.stringify(copy));
  tell("copy");
}

function orAborted<T>(answer: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return answer;
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** A read of the API, kept when it is one of READS. Two screens that ask for the same share
 *  one request, and it goes on when one of them is left: the answer is kept for the next. */
export function readAndKeep<T>(path: string, signal: AbortSignal | null | undefined, ask: (signal?: AbortSignal) => Promise<T>): Promise<T> {
  const user = KEPT.includes(path) ? owner() : null;
  if (!user) return ask(signal ?? undefined);
  const mark = writeMark();
  const now = Date.now();
  const going = inFlight.get(path);
  if (going && going.mark === mark && now - going.since < JOIN_MS) return orAborted(going.answer as Promise<T>, signal);
  const answer = ask();
  const entry = { since: now, mark, answer };
  inFlight.set(path, entry);
  answer
    .then((body) => keep(path, body, user, mark, now), () => {})
    .finally(() => {
      if (inFlight.get(path) === entry) inFlight.delete(path);
    });
  return orAborted(answer, signal);
}

let writing = 0;
const again = new Set<string>();

/** The server refused it, so the copies are still right. */
const REFUSED = [400, 401, 403, 422, 429];

/** A write to the API. `changed` says from the answer whether it changed anything. */
export async function writeAndDrop<T>(
  run: () => Promise<T>,
  refetch: (path: string) => Promise<unknown>,
  changed: (answer: T) => boolean = () => true,
): Promise<T> {
  const user = owner();
  if (!user) return run();
  writing++;
  set(WRITING, "1");
  let outcome: "changed" | "same" | "unknown" = "unknown";
  try {
    const answer = await run();
    outcome = changed(answer) ? "changed" : "same";
    return answer;
  } catch (e) {
    const status = (e as { status?: number | null }).status;
    if (typeof status === "number") outcome = REFUSED.includes(status) ? "same" : "changed";
    throw e;
  } finally {
    writing--;
    if (!writing) remove(WRITING);
    if (outcome !== "same" && owner() === user) afterWrite(user, outcome === "changed");
    fetchDropped(refetch);
  }
}

/** Something was written by a call whose answer never came, and it was found later. */
export function dropAfterFoundWrite(refetch: (path: string) => Promise<unknown>): void {
  const user = owner();
  if (!user) return;
  afterWrite(user, true);
  fetchDropped(refetch);
}

function fetchDropped(refetch: (path: string) => Promise<unknown>): void {
  if (writing || !again.size) return;
  const paths = KEPT.filter((p) => again.has(p));
  again.clear();
  void fetchAgain(paths, refetch);
}

function afterWrite(user: string, sure: boolean): void {
  KEPT.filter((p) => get(keyOf(user, p)) !== null).forEach((p) => {
    again.add(p);
    if (sure) remove(keyOf(user, p));
  });
  ownWrites++;
  countWrite(sure);
  owner(); // the memory follows
  tell(sure ? "write" : "doubt");
}

/** In the background, a few at a time, the plan first. It stops when another write or the
 *  end of the visit makes it pointless. */
async function fetchAgain(paths: string[], refetch: (path: string) => Promise<unknown>): Promise<void> {
  const mark = writeMark();
  const queue = [...paths];
  const work = async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if (writeMark() !== mark) return queue.forEach((p) => again.add(p));
      const copy = savedCopy(path);
      if (copy && !copy.doubt) continue; // the open screen was first
      await refetch(path).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
}

/** Removes every copy, for any user, and refuses the answers that are on their way. */
export function clearSavedReads(): void {
  savedKeys().forEach(remove);
  ownWrites++;
  again.clear();
  forgetMemory();
  tell("end");
}
