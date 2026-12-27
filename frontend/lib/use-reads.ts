// What a screen shows from the API: the saved copy at once (lib/saved-reads.ts), and the
// new answer when it comes. The screen decides what it can do without.

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { ApiError } from "./api";
import { toIso } from "./format";
import { onDay } from "./saved-dates";
import { onSavedChange, savedCopy, savedUser, savedVersion, writeMark } from "./saved-reads";
import { useToday } from "./use-today";

/** One read: where its copy is, and how to ask for it. */
export type Read<T> = { path: string; get: (signal: AbortSignal) => Promise<T> };
type Reads<V> = { [K in keyof V]: Read<V[K]> };
type Failed<V> = Partial<Record<keyof V, ApiError>>;

/** How old what the screen shows is, when the user should know. */
export type Age = { kind: "updating" } | { kind: "old"; at: number };

type Options<V> = {
  /** Show each answer when it comes, not all of them together. */
  each?: boolean;
  /** With all the answers, before the screen shows them. */
  before?: (values: Partial<V>, failed: Failed<V>, signal: AbortSignal) => Promise<void>;
};

/** An answer, with whose it is and what it was asked under. `outdated`: the user changed
 *  something while this screen was open, and the new answer is on its way. */
type Answer = { user: string | null; mark: string; at: number; body: unknown; outdated: boolean };
type Got<V> = Partial<Record<keyof V, Answer>>;
type Run<V> = { busy: boolean; slow: boolean; failed: Failed<V> };
/** What a finished fetch gave. Null: it was dropped for a newer one. */
export type Outcome<V> = { values: Partial<V>; failed: Failed<V> } | null;

/** A copy with no answer after this time says how old it is. */
export const SLOW_MS = 4000;
/** With no connection it tries again, because a phone does not always tell when it is back. */
export const RETRY_MS = 20_000;
/** Back in view: a page that was just fetched is not fetched again. */
const FRESH_MS = 10_000;

const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(String(e), 0));
const dayOf = (at: number) => toIso(new Date(at));

/** `reads` and `options` must be constants outside the component. */
export function useReads<V extends object>(reads: Reads<V>, options: Options<V> = NONE) {
  const today = useToday();
  const version = useSyncExternalStore(onSavedChange, savedVersion, () => -1);
  const [got, setGot] = useState<Got<V>>({});
  const [run, setRun] = useState<Run<V>>({ busy: true, slow: false, failed: {} });
  const [looked, look] = useReducer((n: number) => n + 1, 0);
  const going = useRef<{ stop: AbortController; since: number; outcome: Promise<Outcome<V>> } | null>(null);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const start = useCallback((): Promise<Outcome<V>> => {
    const names = Object.keys(reads) as (keyof V)[];
    const { each = false, before } = options;
    going.current?.stop.abort();
    const stop = new AbortController();
    const { signal } = stop;

    async function fetchAll(): Promise<Outcome<V>> {
      const mark = writeMark();
      const user = savedUser();
      const at = Date.now();
      const usable = () => !signal.aborted && writeMark() === mark;
      const show = (values: Partial<V>) => {
        const answers = Object.entries(values).map(([name, body]) => [name, { user, mark, at, body, outdated: false }]);
        setGot((g) => ({ ...g, ...(Object.fromEntries(answers) as Got<V>) }));
      };
      const values: Partial<V> = {};
      const failed: Failed<V> = {};
      await Promise.all(
        names.map(async (name) => {
          try {
            values[name] = await reads[name].get(signal);
            if (each && usable()) show({ [name]: values[name] } as Partial<V>);
          } catch (e) {
            failed[name] = asApiError(e);
            if (each && usable()) setRun((r) => ({ ...r, failed: { ...r.failed, [name]: failed[name] } }));
          }
        }),
      );
      if (before && usable()) await before(values, failed, signal);
      if (signal.aborted) return null;
      if (!usable()) return fetchAll(); // a write or another user came in between, in another tab
      clearTimeout(slowTimer.current);
      if (Object.keys(values).length) show(values);
      setRun({ busy: false, slow: false, failed });
      return { values, failed };
    }

    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setRun((r) => (r.busy ? { ...r, slow: true } : r)), SLOW_MS);
    const outcome = fetchAll();
    going.current = { stop, since: Date.now(), outcome };
    return outcome;
  }, [reads, options]);

  /** Fetch again. What is shown stays until the answer. */
  const refetch = useCallback(() => {
    setRun((r) => ({ ...r, busy: true, slow: false }));
    return start();
  }, [start]);

  /** Try again after an error: the placeholders come back. */
  const retry = useCallback(() => {
    setRun({ busy: true, slow: false, failed: {} });
    return start();
  }, [start]);

  /** The user changed something here: what is shown is the version from before it. */
  const changed = useCallback(() => {
    setGot(outdate);
    return retry(); // an error from before the change says nothing about the new version
  }, [retry]);

  // A page that Next.js kept in the background comes back here too: its effects run again.
  useLayoutEffect(() => look(), []); // before the paint: a write may have come since
  useEffect(() => {
    void start();
    const off = onSavedChange((change) => {
      if (change === "copy") return;
      // The open page keeps its place while the new answer comes, and says so.
      if (change === "write") return void changed();
      setGot({});
      if (change === "doubt") void refetch();
      else going.current?.stop.abort();
    });
    const onVisible = () => {
      look(); // another user may be here now
      if (document.visibilityState === "visible" && Date.now() - (going.current?.since ?? 0) > FRESH_MS) void refetch();
    };
    const onOnline = () => void refetch();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      clearTimeout(slowTimer.current);
      going.current?.stop.abort();
      setGot((g) => Object.fromEntries(Object.entries<Answer | undefined>(g).filter(([, a]) => !a?.outdated)) as Got<V>);
      setRun((r) => ({ ...r, busy: true, slow: false }));
    };
  }, [start, refetch, changed]);

  const offline = Object.values<ApiError | undefined>(run.failed).some((e) => e?.status === null);
  useEffect(() => {
    if (!offline || run.busy) return;
    const timer = setTimeout(() => void refetch(), RETRY_MS);
    return () => clearTimeout(timer);
  }, [offline, run, refetch]);

  /** The fetch that is on its way, or a new one after a failure. */
  const settle = useCallback(async (): Promise<Outcome<V>> => {
    let outcome = going.current ? await going.current.outcome : null;
    if (!outcome || Object.keys(outcome.failed).length) outcome = await refetch();
    return outcome;
  }, [refetch]);

  const shown = useMemo(() => {
    void [version, looked]; // they say when the copies changed
    const values: Partial<V> = {};
    let age: Age | null = null;
    if (!today) return { values, age };
    const mark = writeMark();
    const user = savedUser();
    for (const name of Object.keys(reads) as (keyof V)[]) {
      const { path } = reads[name];
      const last = got[name];
      const mine = last && (last.mark === mark || (last.outdated && last.user === user)) ? last : null;
      const copy = savedCopy(path);
      const failed = run.failed[name];
      if (mine && !(copy && copy.at > mine.at)) {
        if (mine.outdated && failed) continue; // never the version from before the change
        values[name] = onDay(path, mine.body as V[keyof V], dayOf(mine.at), today);
        if (mine.outdated) age = { kind: "updating" };
        else if (failed || (run.slow && run.busy) || dayOf(mine.at) !== today) age = older(age, mine.at);
      } else if (copy) {
        values[name] = onDay(path, copy.body as V[keyof V], dayOf(copy.at), today);
        if (failed || run.slow || copy.doubt || dayOf(copy.at) !== today) age = older(age, copy.at);
      }
    }
    return { values, age };
  }, [reads, got, run, today, version, looked]);

  return {
    ...shown,
    today,
    busy: run.busy,
    failed: run.failed,
    /** The server gave everything that is shown. */
    confirmed: !run.busy && Object.keys(run.failed).length === 0,
    offline,
    refetch,
    changed,
    retry,
    settle,
  };
}

const NONE = {};

const outdate = <V,>(got: Got<V>) =>
  Object.fromEntries(Object.entries<Answer | undefined>(got).map(([name, a]) => [name, a && { ...a, outdated: true }])) as Got<V>;

/** The oldest part speaks for the page. */
function older(age: Age | null, at: number): Age {
  if (age?.kind === "updating") return age;
  return { kind: "old", at: age ? Math.min(age.at, at) : at };
}
