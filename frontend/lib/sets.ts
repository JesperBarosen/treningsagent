// The workout screen's state (an "exercises" field in a log form): the
// exercises in progress with a row per set, what was done last time, and the
// value the Log form saves. Pure functions, so tests need no screen.

import { localStore } from "./demo/storage";
import type { ExerciseEntry, Session, SetKind, TemplateField, WorkoutSet } from "./api";

/** A set row while the workout runs: the typed text, and whether it is ticked. */
export type DraftSet = { id: string; load: string; reps: string; rpe: string; kind: SetKind | null; done: boolean };
export type DraftExercise = { id: string; exercise: string; sets: DraftSet[] };
/** `startedAt` is null for a saved workout opened again (its time is already logged).
 *  `pausedAt` is set while the user has put the workout aside with Save. */
export type Workout = { startedAt: number | null; exercises: DraftExercise[]; pausedAt?: number | null };

/** Every earlier session of an exercise, by its key, newest first. */
export type History = Map<string, { date: string; sets: WorkoutSet[] }[]>;

let count = 0;
const uid = () => `w${Date.now().toString(36)}${(count++).toString(36)}`;

/** Sets a new exercise starts with when it has no history. */
export const DEFAULT_SETS = 3;
/** The rest timer's start length, until the user changes it. */
export const DEFAULT_REST_S = 90;
/** A workout left in the browser is offered again for this long. */
export const DRAFT_HOURS = 12;
/** A workout put aside with Save is kept this long. */
export const SAVED_DAYS = 7;

/** The history from GET /sessions (oldest first): every exercises value of every log form. */
export function buildHistory(sessions: Pick<Session, "date" | "fields">[]): History {
  const out: History = new Map();
  for (const s of sessions) {
    for (const v of s.fields ?? []) {
      if (v.type !== "exercises" || !Array.isArray(v.value)) continue;
      for (const e of v.value as ExerciseEntry[]) {
        if (!e || typeof e.exercise !== "string" || !Array.isArray(e.sets)) continue;
        const list = out.get(e.exercise) ?? [];
        list.push({ date: s.date, sets: e.sets });
        out.set(e.exercise, list);
      }
    }
  }
  for (const list of out.values()) list.reverse();
  return out;
}

const blank = (kind: SetKind | null = null): DraftSet => ({ id: uid(), load: "", reps: "", rpe: "", kind, done: false });

/** A new exercise's rows: as many as last time, with last time's warm-ups, or three. */
export function freshExercise(exercise: string, history: History): DraftExercise {
  const last = history.get(exercise)?.[0]?.sets;
  const sets = last?.length ? last.slice(0, 10).map((s) => blank(s.kind ?? null)) : Array.from({ length: DEFAULT_SETS }, () => blank());
  return { id: uid(), exercise, sets };
}

/** The workout a log form starts with: its exercises in order, archived ones left out. */
/** Above this many exercises a log form is a library to search, not a list to start with. */
export const START_WITH_ALL_UP_TO = 8;

/** The exercises of the last workout logged with this log form, in order. */
export function lastWorkout(sessions: Pick<Session, "template_id" | "fields">[], templateId: number | undefined): string[] {
  if (templateId == null) return [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const s = sessions[i];
    if (s.template_id !== templateId) continue;
    const v = (s.fields ?? []).find((x) => x.type === "exercises" && Array.isArray(x.value));
    if (v) return (v.value as ExerciseEntry[]).map((e) => e.exercise);
  }
  return [];
}

/** The workout a log form starts with: the exercises of the last workout with
 *  it, else all of the form's exercises, else (a long list) none, to search. */
export function startWorkout(field: Pick<TemplateField, "options">, history: History, now: number, last: string[] = []): Workout {
  const live = (field.options ?? []).filter((o) => !o.archived).map((o) => o.value);
  const again = last.filter((k) => live.includes(k));
  const keys = again.length ? again : live.length <= START_WITH_ALL_UP_TO ? live : [];
  return { startedAt: now, exercises: keys.map((k) => freshExercise(k, history)) };
}

const text = (n: number | undefined) => (n == null ? "" : String(n));

/** A saved workout opened again: every set ticked. */
export function fromValue(value: ExerciseEntry[]): Workout {
  return {
    startedAt: null,
    exercises: value.map((e) => ({
      id: uid(),
      exercise: e.exercise,
      sets: e.sets.map((s) => ({ id: uid(), load: text(s.load), reps: text(s.reps), rpe: text(s.rpe), kind: s.kind ?? null, done: true })),
    })),
  };
}

/** "102,5" -> 102.5, "" -> undefined, anything else -> NaN. */
export function parseNum(t: string): number | undefined {
  const s = t.trim().replace(",", ".");
  return s === "" ? undefined : Number(s);
}

/** The set at the same place last time. */
export function previousSet(history: History, exercise: string, index: number): WorkoutSet | undefined {
  return history.get(exercise)?.[0]?.sets[index];
}

/** What an empty box stands for: the row's own text, else last time's set,
 *  else the ticked row above it. Ticking a row saves these. */
export function suggested(ex: DraftExercise, index: number, history: History): { load: string; reps: string; rpe: string } {
  const row = ex.sets[index];
  const prev = previousSet(history, ex.exercise, index);
  const above = ex.sets.slice(0, index).reverse().find((s) => s.done && s.kind === row.kind) ?? ex.sets.slice(0, index).reverse().find((s) => s.done);
  const pick = (own: string, key: "load" | "reps" | "rpe") => own.trim() || text(prev?.[key]) || (above ? above[key] : "");
  return { load: pick(row.load, "load"), reps: pick(row.reps, "reps"), rpe: pick(row.rpe, "rpe") };
}

/** Why a row can't be ticked, or null. */
export function tickProblem(values: { load: string; reps: string; rpe: string }, field: Pick<TemplateField, "load_unit" | "rpe">): string | null {
  const reps = parseNum(values.reps);
  if (reps === undefined) return "Type the reps first";
  if (!Number.isInteger(reps) || reps < 1 || reps > 600) return "Reps are a whole number from 1 to 600";
  const load = parseNum(values.load);
  if (field.load_unit && load !== undefined && (!Number.isFinite(load) || Math.abs(load) > 1000)) return `Load is a number up to 1000 ${field.load_unit}`;
  const rpe = parseNum(values.rpe);
  if (field.rpe && rpe !== undefined && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10 || !Number.isInteger(rpe * 2))) return "RPE is 1 to 10, in steps of 0.5";
  return null;
}

/** The value the Log form saves: ticked sets only, exercises with none left out. */
export function toValue(w: Workout, field: Pick<TemplateField, "load_unit" | "rpe">): ExerciseEntry[] {
  const out: ExerciseEntry[] = [];
  for (const e of w.exercises) {
    const sets: WorkoutSet[] = [];
    for (const s of e.sets) {
      if (!s.done) continue;
      const set: WorkoutSet = { reps: parseNum(s.reps)! };
      const load = parseNum(s.load);
      const rpe = parseNum(s.rpe);
      if (field.load_unit && load !== undefined) set.load = Math.round(load * 100) / 100;
      if (field.rpe && rpe !== undefined) set.rpe = rpe;
      if (s.kind) set.kind = s.kind;
      sets.push(set);
    }
    if (sets.length) out.push({ exercise: e.exercise, sets });
  }
  return out;
}

export function setCounts(w: Workout): { done: number; total: number } {
  const all = w.exercises.flatMap((e) => e.sets);
  return { done: all.filter((s) => s.done).length, total: all.length };
}

/** "W", "D", "F" or the working set's number (warm-ups don't count). */
export function setLabel(sets: DraftSet[], index: number): string {
  const kind = sets[index].kind;
  if (kind === "warmup") return "W";
  if (kind === "drop") return "D";
  if (kind === "failure") return "F";
  return String(sets.slice(0, index + 1).filter((s) => s.kind !== "warmup").length);
}

/** Estimated one-rep max (Epley); only up to 12 reps, where it means something. */
const e1rm = (load: number, reps: number) => (reps <= 12 && load > 0 ? load * (1 + reps / 30) : 0);

/** A personal record: a working set heavier, by estimated max, than every
 *  earlier one of this exercise. Needs history, so a first time is no PR. */
export function isRecord(history: History, exercise: string, set: { load: string; reps: string; kind: SetKind | null }): boolean {
  if (set.kind === "warmup") return false;
  const load = parseNum(set.load);
  const reps = parseNum(set.reps);
  if (load === undefined || reps === undefined) return false;
  const past = history.get(exercise) ?? [];
  if (!past.length) return false;
  const best = Math.max(...past.flatMap((p) => p.sets.filter((s) => s.kind !== "warmup").map((s) => e1rm(s.load ?? 0, s.reps))));
  const now = e1rm(load, reps);
  return now > 0 && now > best + 1e-9;
}

/** "100 × 8" (or "100×8", `tight`, for the Previous column) or "8" for a set; "" for none. */
export function setText(s: WorkoutSet | undefined, tight = false): string {
  if (!s) return "";
  return s.load != null ? `${s.load}${tight ? "×" : " × "}${s.reps}` : String(s.reps);
}

/** 65 -> "1:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** The browser's copy of a running workout, per log form. */
export const draftKey = (templateId: number) => `workout-draft-${templateId}`;
export const REST_KEY = "workout-rest-s";

export function readDraft(templateId: number, now: number): Workout | null {
  try {
    const raw = localStore().getItem(draftKey(templateId));
    if (!raw) return null;
    const w = JSON.parse(raw) as Workout & { savedAt?: number };
    const keep = w.pausedAt ? SAVED_DAYS * 24 * 3600_000 : DRAFT_HOURS * 3600_000;
    if (!Array.isArray(w.exercises) || !w.savedAt || now - w.savedAt > keep) return null;
    return { startedAt: w.startedAt ?? null, exercises: w.exercises, pausedAt: w.pausedAt ?? null };
  } catch {
    return null;
  }
}

export function writeDraft(templateId: number, w: Workout | null, now: number) {
  try {
    if (w) localStore().setItem(draftKey(templateId), JSON.stringify({ ...w, savedAt: now }));
    else localStore().removeItem(draftKey(templateId));
  } catch {
    // Private mode or full storage: the workout just isn't kept across a reload.
  }
}

/** For search: no case, no accents ("Développé" finds "developpe"). */
export const fold = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Put a workout aside: the clock stops until `resumeWorkout`. */
export const pauseWorkout = (w: Workout, now: number): Workout => (w.pausedAt ? w : { ...w, pausedAt: now });

/** Back to a workout put aside: the time away doesn't count. */
export function resumeWorkout(w: Workout, now: number): Workout {
  if (!w.pausedAt) return w;
  return { ...w, startedAt: w.startedAt === null ? null : w.startedAt + Math.max(0, now - w.pausedAt), pausedAt: null };
}

/** Workouts put aside with Save in this browser, newest first. */
export function savedWorkouts(now: number): { templateId: number; done: number; total: number; pausedAt: number }[] {
  const out: { templateId: number; done: number; total: number; pausedAt: number }[] = [];
  try {
    for (let i = 0; i < localStore().length; i++) {
      const key = localStore().key(i) ?? "";
      const m = /^workout-draft-(\d+)$/.exec(key);
      if (!m) continue;
      const w = readDraft(Number(m[1]), now);
      if (w?.pausedAt) out.push({ templateId: Number(m[1]), ...setCounts(w), pausedAt: w.pausedAt });
    }
  } catch {
    // No storage: nothing saved.
  }
  return out.sort((a, b) => b.pausedAt - a.pausedAt);
}
