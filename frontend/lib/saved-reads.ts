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
};

const browser: Device = {
  get: (key) => localStore().getItem(key),
  set: (key, value) => localStore().setItem(key, value),
  remove: (key) => localStore().removeItem(key),
  keys: () => Array.from({ length: localStore().length }, (_, i) => localStore().key(i)).filter((k) => k !== null),
  userId: () => (isDemo() ? null : sessionUserId()),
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
/** Another number after every write, also one in another tab. */
const WRITES = `${PREFIX}writes`;
/** There while a write is on its way: an app that was closed then can't know how it ended. */
const WRITING = `${PREFIX}writing`;
/** Copies from before this time may lack a write. */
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

let memory = new Map<string, Omit<Copy, "doubt"> | null>();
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
      set(DOUBT, String(Date.now()));
      remove(WRITING);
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

function parse(path: string, raw: string | null): Omit<Copy, "doubt"> | null {
  try {
    const copy = JSON.parse(raw ?? "null");
    const age = Date.now() - copy?.at;
    return age >= 0 && age < MAX_AGE_MS && SHAPE[path](copy.body) ? { at: copy.at, body: copy.body } : null;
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
  return copy ? { ...copy, doubt: copy.at <= Number(get(DOUBT) ?? -1) } : null;
}

/** Changes with every write. An answer is only good for the mark it was asked under. */
export const writeMark = (): string => `${ownWrites}.${device.userId() ? (get(WRITES) ?? "") : ""}`;

type Change = "copy" | "write" | "doubt" | "end";
const listeners = new Set<(change: Change) => void>();
function tell(change: Change): void {
  version++;
  [...listeners].forEach((l) => l(change));
}
export function onSavedChange(listener: (change: Change) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const savedVersion = (): number => version;

function keep(path: string, body: unknown, user: string, mark: string, at: number): void {
  if (owner() !== user || writeMark() !== mark || !SHAPE[path](body)) return;
  memory.set(path, { at, body });
  set(keyOf(user, path), JSON.stringify({ at, body }));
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
    if (!writing && again.size) {
      const paths = KEPT.filter((p) => again.has(p));
      again.clear();
      void fetchAgain(paths, refetch);
    }
  }
}

function afterWrite(user: string, sure: boolean): void {
  KEPT.filter((p) => get(keyOf(user, p)) !== null).forEach((p) => {
    again.add(p);
    if (sure) remove(keyOf(user, p));
  });
  if (!sure) set(DOUBT, String(Date.now()));
  ownWrites++;
  set(WRITES, String(Number(get(WRITES) ?? 0) + 1));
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
