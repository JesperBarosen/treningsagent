"use client";

import { localStore } from "@/lib/demo/storage";
import Link from "@/components/app-link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getExercises, getSessions, type ExerciseEntry, type SetKind, type TemplateField, type TemplateValue } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import {
  buildHistory,
  lastWorkout,
  clock,
  DEFAULT_REST_S,
  fold,
  freshExercise,
  fromValue,
  isRecord,
  pauseWorkout,
  resumeWorkout,
  SAVED_DAYS,
  previousSet,
  readDraft,
  REST_KEY,
  setCounts,
  setLabel,
  setText,
  startWorkout,
  suggested,
  tickProblem,
  toValue,
  writeDraft,
  type DraftExercise,
  type DraftSet,
  type History,
  type Workout,
} from "@/lib/sets";
import { usePrefersReducedMotion } from "@/lib/motion";
import { usePresence } from "@/lib/presence";
import { BottomSheet } from "./bottom-sheet";
import { FIELD, LABEL } from "./field";
import { FormError } from "./form-error";
import { Button } from "./states";
import { ArrowDownIcon, CheckIcon, CloseIcon, HistoryIcon, MinusIcon, PlusIcon } from "./icons";

// The workout screen (an "exercises" field in a log form). Picking such a log
// form in Log opens it over the whole app: the form's exercises, a row per set
// with last time's numbers, a tick that logs the set and starts the rest
// timer, and Undo. Finish hands the ticked sets back to the Log form.

const KIND_NAME: Record<SetKind | "working", string> = { working: "Working set", warmup: "Warm-up", drop: "Drop set", failure: "To failure" };
const HISTORY_DAYS = 180;
/** The clock, read in event handlers and effects only. */
const now = () => Date.now();
const UNDO_MS = 5000;
/** For search: lower case, without accents ("Benkpress" finds "benkpress", "é" finds "e"). */

function readRest(): number {
  try {
    const n = Number(localStore().getItem(REST_KEY));
    return Number.isInteger(n) && n >= 15 && n <= 600 ? n : DEFAULT_REST_S;
  } catch {
    return DEFAULT_REST_S;
  }
}

function saveRest(seconds: number) {
  try {
    localStore().setItem(REST_KEY, String(seconds));
  } catch {
    // Not kept; the next workout starts at the default.
  }
}

/** The exercises field in the Log form: a summary, and the button that opens
 *  the workout screen. With `autoStart` (the Log page) and nothing logged yet,
 *  the screen opens as soon as the log form is picked. */
export function ExercisesField({
  f,
  value,
  onChange,
  templateId,
  templateName,
  autoStart = false,
  onFinish,
  onCreate,
}: {
  f: TemplateField;
  value: TemplateValue | null;
  onChange: (v: TemplateValue | null) => void;
  templateId?: number;
  templateName?: string;
  autoStart?: boolean;
  onFinish?: (minutes: number) => void;
  /** Saves a new exercise to the log form; resolves to its key. */
  onCreate?: (name: string) => Promise<string>;
}) {
  const entries = (Array.isArray(value) ? value : []) as ExerciseEntry[];
  const [history, setHistory] = useState<History | null>(null);
  // A workout left in this browser (a reload, or Safari dropping the page)
  // comes back. The field only renders after a log form is picked, in the browser.
  const [workout, setWorkout] = useState<Workout | null>(() => {
    const kept = templateId == null || (Array.isArray(value) && value.length) ? null : readDraft(templateId, now());
    // Picking the log form again goes straight back into a workout put aside.
    return kept && autoStart ? resumeWorkout(kept, now()) : kept;
  });
  const [library, setLibrary] = useState<{ value: string; label: string }[] | undefined>(undefined);
  const [restored, setRestored] = useState(workout !== null);
  const [open, setOpen] = useState(autoStart && workout !== null);
  const names = new Map((f.options ?? []).map((o) => [o.value, o.label]));

  // Picking the log form on the Log page starts the workout once last time's
  // sets are in (they decide how many rows each exercise gets).
  const lastKeys = useRef<string[]>([]);
  const startNow = useRef(autoStart && workout === null && !(Array.isArray(value) && value.length));
  useEffect(() => {
    const ctrl = new AbortController();
    const arrived = (h: History, last: string[]) => {
      setHistory(h);
      lastKeys.current = last;
      if (startNow.current) {
        startNow.current = false;
        setWorkout(startWorkout(f, h, now(), last));
        setOpen(true);
      }
    };
    getExercises(ctrl.signal)
      .then((r) => setLibrary(r.exercises.filter((e) => !e.archived).map((e) => ({ value: e.value, label: e.name }))))
      .catch(() => {}); // the search shows the log form's own exercises
    getSessions(HISTORY_DAYS, ctrl.signal)
      .then((s) => arrived(buildHistory(s), lastWorkout(s, templateId)))
      .catch(() => {
        if (!ctrl.signal.aborted) arrived(new Map(), []); // no "Previous" numbers; the rest works
      });
    return () => ctrl.abort();
    // Once per field: the log form's exercises don't change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (templateId != null && workout && workout.startedAt !== null) writeDraft(templateId, workout, now());
  }, [templateId, workout]);

  function begin() {
    setWorkout(workout ? resumeWorkout(workout, now()) : entries.length ? fromValue(entries) : startWorkout(f, history ?? new Map(), now(), lastKeys.current));
    setOpen(true);
  }

  function save(w: Workout) {
    const paused = pauseWorkout(w, now());
    if (templateId != null) writeDraft(templateId, paused, now());
    setWorkout(paused);
    setOpen(false);
  }

  function finish(w: Workout) {
    const v = toValue(w, f);
    onChange(v.length ? v : null);
    if (w.startedAt !== null) onFinish?.(Math.max(1, Math.round((now() - w.startedAt) / 60000)));
    if (templateId != null) writeDraft(templateId, null, 0);
    setWorkout(null);
    setRestored(false);
    setOpen(false);
  }

  function discard() {
    if (templateId != null) writeDraft(templateId, null, 0);
    setWorkout(null);
    setRestored(false);
    setOpen(false);
  }

  const counts = workout ? setCounts(workout) : null;
  const inProgress = workout !== null && !open;
  const paused = Boolean(workout?.pausedAt);
  // The workout closed: the focus goes to the button that opens it again.
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) fieldset.current?.querySelector("button")?.focus();
    wasOpen.current = open;
  }, [open]);
  return (
    <fieldset ref={fieldset} className="min-w-0 border-t border-line-strong pt-3">
      <legend className={`${LABEL} float-left w-full`}>
        {f.label} {!f.required && <span className="font-normal text-ink-muted">(optional)</span>}
      </legend>
      {inProgress ? (
        <div className="clear-both">
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-40">
              <span className="font-semibold">{paused ? "Workout saved." : "Workout in progress."}</span>{" "}
              <span className="tabular-nums">
                {counts!.done} of {counts!.total} sets ticked
              </span>
            </p>
            <Button variant="outline" onClick={begin}>
              Resume
            </Button>
          </div>
          {paused && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3">
              <p className="min-w-0 flex-1 basis-40 text-meta text-ink-muted">The clock is stopped. It stays saved on this phone for {SAVED_DAYS} days.</p>
              <Button variant="danger" onClick={discard} className="-mr-3">
                Discard
              </Button>
            </div>
          )}
        </div>
      ) : entries.length ? (
        <div className="clear-both">
          <ul className="flex flex-col divide-y divide-line" {...SENSITIVE}>
            {entries.map((e) => (
              <li key={e.exercise} className="flex flex-wrap justify-between gap-x-3 py-2">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{names.get(e.exercise) ?? e.exercise}</span>
                <span className="text-ink-muted tabular-nums">
                  {e.sets.length} {e.sets.length === 1 ? "set" : "sets"}
                  {e.sets.some((s) => s.load != null) && ` · top ${Math.max(...e.sets.map((s) => s.load ?? -Infinity))} ${f.load_unit ?? ""}`}
                </span>
              </li>
            ))}
          </ul>
          <Button variant="text" onClick={begin} className="-ml-3 mt-1">
            Edit workout
          </Button>
        </div>
      ) : (
        <Button onClick={begin} className="w-full">
          Start workout
        </Button>
      )}
      {open &&
        workout &&
        createPortal(
          <WorkoutScreen
            f={f}
            title={templateName ?? f.label}
            start={workout}
            restored={restored}
            history={history ?? new Map()}
            onHide={(w) => {
              setWorkout(w);
              setOpen(false);
            }}
            onChange={setWorkout}
            onFinish={finish}
            onDiscard={discard}
            onSave={templateId != null ? save : undefined}
            onCreate={onCreate}
            library={library}
          />,
          document.body,
        )}
    </fieldset>
  );
}

/** `pending`: the set a swipe is still sliding away. Undo then cancels the
 *  removal instead of restoring a workout that never lost the set. */
type Undo = { text: string; before: Workout; pending?: string };

export function WorkoutScreen({
  f,
  title,
  start,
  restored = false,
  history,
  onHide,
  onChange,
  onFinish,
  onDiscard,
  onSave,
  onCreate,
  library,
}: {
  f: TemplateField;
  title: string;
  start: Workout;
  restored?: boolean;
  history: History;
  onHide: (w: Workout) => void;
  onChange?: (w: Workout) => void;
  onFinish: (w: Workout) => void;
  onDiscard: () => void;
  /** Save: put the workout aside for later; the clock stops. */
  onSave?: (w: Workout) => void;
  onCreate?: (name: string) => Promise<string>;
  /** The exercise library, for the search: { value, label } each. */
  library?: { value: string; label: string }[];
}) {
  const [w, setW] = useState<Workout>(start);
  const [tickAt, setTickAt] = useState(now);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [problem, setProblem] = useState<{ row: string; text: string } | null>(null);
  const [rest, setRest] = useState<{ end: number; total: number } | null>(null);
  const [restLength, setRestLength] = useState(readRest);
  // An empty workout (a long exercise list) starts in the search.
  const [adding, setAdding] = useState(start.exercises.length === 0);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!adding) return;
    const t = setTimeout(() => searchRef.current?.focus(), 50); // after the sheet's own focus
    return () => clearTimeout(t);
  }, [adding]);
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState(restored);
  const names = new Map((f.options ?? []).map((o) => [o.value, o.label]));
  const name = (key: string) => names.get(key) ?? key;
  const titleRef = useRef<HTMLHeadingElement>(null);

  // It covers the app: Tab must not reach what is behind it.
  useEffect(() => {
    const behind = [...document.querySelectorAll<HTMLElement>("#main, [data-tab-bar]")].filter((el) => !el.inert);
    behind.forEach((el) => (el.inert = true));
    return () => behind.forEach((el) => (el.inert = false));
  }, []);

  useEffect(() => {
    titleRef.current?.focus();
    const t = setInterval(() => setTickAt(now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  // The rest is over: one buzz where the phone allows it, then the bar goes.
  const restLeft = rest ? Math.ceil((rest.end - tickAt) / 1000) : null;
  // Undo and the rest timer stay on screen a moment after they go, to slide out.
  const undoShown = usePresence(undo, FLOAT_OUT_MS);
  const restShown = usePresence(rest, FLOAT_OUT_MS);
  const shownLeft = restShown.shown ? Math.ceil((restShown.shown.end - tickAt) / 1000) : null;
  useEffect(() => {
    if (rest && restLeft !== null && restLeft <= 0) {
      navigator.vibrate?.(300);
      const t = setTimeout(() => setRest(null), 2500);
      return () => clearTimeout(t);
    }
  }, [rest, restLeft]);

  function update(next: Workout, undoText?: string) {
    if (undoText) setUndo({ text: undoText, before: w });
    setW(next);
    onChange?.(next);
    setConfirm(false);
  }

  const patchSet = (exId: string, setId: string, patch: Partial<DraftSet>) =>
    update({
      ...w,
      exercises: w.exercises.map((e) => (e.id === exId ? { ...e, sets: e.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)) } : e)),
    });

  function tick(ex: DraftExercise, index: number) {
    const row = ex.sets[index];
    if (row.done) {
      patchSet(ex.id, row.id, { done: false });
      return;
    }
    const values = suggested(ex, index, history);
    const bad = tickProblem(values, f);
    if (bad) {
      setProblem({ row: row.id, text: bad });
      return;
    }
    setProblem(null);
    const next = {
      ...w,
      exercises: w.exercises.map((e) =>
        e.id === ex.id ? { ...e, sets: e.sets.map((s) => (s.id === row.id ? { ...s, ...values, done: true } : s)) } : e,
      ),
    };
    update(next, `${name(ex.exercise)}, set ${setLabel(ex.sets, index)} logged`);
    setRest({ end: now() + restLength * 1000, total: restLength });
    setTickAt(now());
  }

  function changeRest(by: number) {
    const length = Math.min(600, Math.max(15, restLength + by));
    setRestLength(length);
    saveRest(length);
    if (rest) setRest({ end: Math.max(now(), rest.end + by * 1000), total: Math.max(15, rest.total + by) });
  }

  const removedText = (ex: DraftExercise, row: DraftSet) => `Set ${setLabel(ex.sets, ex.sets.indexOf(row))} of ${name(ex.exercise)} removed`;
  const withoutSet = (ex: DraftExercise, row: DraftSet): Workout => ({
    ...w,
    exercises: w.exercises.map((e) => (e.id === ex.id ? { ...e, sets: e.sets.filter((s) => s.id !== row.id) } : e)),
  });

  function removeSet(ex: DraftExercise, row: DraftSet) {
    if (problem?.row === row.id) setProblem(null);
    update(withoutSet(ex, row), removedText(ex, row));
  }

  // A swiped set: Undo shows the moment the finger lets go, while the row
  // slides away; the set itself goes when the row has (commitSwipe). Undo in
  // between cancels the removal and brings the row back (`revived`).
  const pendingSwipes = useRef(new Set<string>());
  const [revived, setRevived] = useState<Record<string, number>>({});

  function startSwipe(ex: DraftExercise, row: DraftSet) {
    pendingSwipes.current.add(row.id);
    setUndo({ text: removedText(ex, row), before: w, pending: row.id });
  }

  function commitSwipe(ex: DraftExercise, row: DraftSet) {
    if (!pendingSwipes.current.delete(row.id)) return; // undone meanwhile
    if (problem?.row === row.id) setProblem(null);
    update(withoutSet(ex, row)); // keeps the Undo bar startSwipe showed
  }

  function setKind(ex: DraftExercise, row: DraftSet, kind: string) {
    if (kind === "remove") {
      removeSet(ex, row);
      return;
    }
    patchSet(ex.id, row.id, { kind: kind === "working" ? null : (kind as SetKind) });
  }

  const addSet = (ex: DraftExercise) =>
    update({
      ...w,
      exercises: w.exercises.map((e) =>
        e.id === ex.id ? { ...e, sets: [...e.sets, { id: `${ex.id}-${now()}`, load: "", reps: "", rpe: "", kind: null, done: false }] } : e,
      ),
    });

  const removeExercise = (ex: DraftExercise) => update({ ...w, exercises: w.exercises.filter((e) => e.id !== ex.id) }, `${name(ex.exercise)} removed`);

  const counts = setCounts(w);
  const notTicked = counts.total - counts.done;
  const inWorkout = new Set(w.exercises.map((e) => e.exercise));
  const live = (f.options ?? []).filter((o) => !o.archived);
  const q = fold(query.trim());
  const found = q ? live.filter((o) => fold(o.label).includes(q)) : live;
  // The rest of the library: picking one links it to this log form.
  const inForm = new Set(live.map((o) => o.value));
  const more = (library ?? []).filter((e) => !inForm.has(e.value) && (!q || fold(e.label).includes(q)));
  // A new exercise only when nothing has that exact name, and the form has room.
  const canCreate =
    Boolean(onCreate) &&
    query.trim().length > 0 &&
    query.trim().length <= 40 &&
    ![...live, ...(library ?? [])].some((o) => fold(o.label) === q) &&
    live.length < 40;

  function addKey(key: string) {
    update({ ...w, exercises: [...w.exercises, freshExercise(key, history)] });
    setQuery("");
    searchRef.current?.focus();
  }

  async function create(named = query.trim()) {
    if (!onCreate || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      addKey(await onCreate(named));
    } catch {
      setCreateError("Couldn't save the exercise to the log form. Try again.");
    } finally {
      setCreating(false);
    }
  }

  function closeSearch() {
    setAdding(false);
    setQuery("");
    setCreateError(null);
  }
  const historyList = historyOf ? (history.get(historyOf) ?? []).slice(0, 6) : [];
  // On a narrow screen, or with large text, last time's numbers go on a line of their own under the set.
  const cols = f.rpe
    ? "grid-cols-[2.75rem_minmax(0,1fr)_4rem_3.25rem_3.25rem_2.75rem] @max-[20.5rem]:grid-cols-[44px_repeat(3,minmax(0,1fr))_44px]"
    : "grid-cols-[2.75rem_minmax(0,1fr)_4.75rem_4rem_2.75rem] @max-[20.5rem]:grid-cols-[44px_repeat(2,minmax(0,1fr))_44px]";
  const box =
    "h-11 w-full min-w-0 rounded-md border border-control bg-transparent text-center text-[length:min(1rem,6cqi)] font-medium text-ink tabular-nums placeholder:font-normal placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="workout-title"
      data-testid="workout-screen"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !adding && !historyOf) onHide(w);
      }}
      className="fixed inset-0 z-[35] flex flex-col bg-canvas text-ink"
    >
      <header className="border-b border-line-strong bg-canvas px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <div className="mx-auto flex max-w-content flex-wrap items-center gap-1">
        <button type="button" aria-label="Hide workout" onClick={() => onHide(w)} className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink">
          <ArrowDownIcon size={22} />
        </button>
        <div className="min-w-24 flex-1 basis-0">
          <h2 id="workout-title" ref={titleRef} tabIndex={-1} className="truncate text-[1.0625rem] font-medium focus:outline-none">
            {title}
          </h2>
          <p className="text-meta text-ink-muted tabular-nums">
            {w.startedAt !== null ? clock((tickAt - w.startedAt) / 1000) : "Logged workout"} · {counts.done}/{counts.total} sets
          </p>
        </div>
        {onSave && (
          <Button variant="text" onClick={() => onSave(w)} className="shrink-0 px-3">
            Save
          </Button>
        )}
        <Button onClick={() => (notTicked > 0 || counts.done === 0 ? setConfirm(true) : onFinish(w))} className="ml-auto shrink-0">
          Finish
        </Button>
        </div>
      </header>

      {confirm && (
        <div role="alert" className="flex flex-col gap-2 border-b border-line-strong bg-sunken px-4 py-3">
          <p>
            {counts.done === 0
              ? "No sets are ticked yet, so there is nothing to save."
              : `${notTicked} ${notTicked === 1 ? "set isn't" : "sets aren't"} ticked. ${notTicked === 1 ? "It" : "They"} won't be saved.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="text" onClick={() => setConfirm(false)} className="-ml-3">
              Keep going
            </Button>
            {counts.done > 0 ? (
              <Button onClick={() => onFinish(w)}>Finish anyway</Button>
            ) : (
              <Button variant="danger" onClick={onDiscard}>
                Discard workout
              </Button>
            )}
          </div>
        </div>
      )}

      <div data-workout-scroll="" className="flex-1 overflow-y-auto overscroll-contain px-4 pt-3 pb-44">
        <div className="mx-auto max-w-content">
        {note && (
          <p role="status" className="mb-3 flex items-center gap-2 border-b border-line text-ink-muted">
            <span className="min-w-0 flex-1">Picked up where you left off.</span>
            <button type="button" onClick={() => setNote(false)} aria-label="Close note" className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink">
              <CloseIcon size={14} />
            </button>
          </p>
        )}

        {w.exercises.length === 0 && <p className="py-6 text-ink-muted">No exercises yet. Search for one with Add exercise below.</p>}

        <div className="flex flex-col gap-8">
          {w.exercises.map((ex) => (
            <section key={ex.id} aria-label={name(ex.exercise)} className="@container border-t border-line-strong pt-1 first:border-t-0">
              <div className="mb-1 flex items-center gap-1">
                <h3 className="line-clamp-2 min-w-0 flex-1 text-lg leading-6 font-medium [overflow-wrap:anywhere]">{name(ex.exercise)}</h3>
                <button
                  type="button"
                  aria-label={`Earlier sets of ${name(ex.exercise)}`}
                  onClick={() => setHistoryOf(ex.exercise)}
                  className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink"
                >
                  <HistoryIcon size={18} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${name(ex.exercise)}`}
                  onClick={() => removeExercise(ex)}
                  className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink"
                >
                  <CloseIcon size={18} />
                </button>
              </div>

              <div className={`grid ${cols} items-center gap-x-1 px-1 pb-1 text-[length:min(var(--text-meta),5cqi)] text-ink-muted`} aria-hidden="true">
                <span className="text-center">Set</span>
                <span className="truncate @max-[20.5rem]:hidden">Previous</span>
                <span className="text-center">{f.load_unit ?? "Load"}</span>
                <span className="text-center">Reps</span>
                {f.rpe && <span className="text-center">RPE</span>}
                <span />
              </div>

              <div className="flex flex-col gap-1">
                {ex.sets.map((row, i) => {
                  const prev = previousSet(history, ex.exercise, i);
                  const hint = suggested({ ...ex, sets: ex.sets.map((s) => (s.id === row.id ? { ...s, load: "", reps: "", rpe: "" } : s)) }, i, history);
                  const label = setLabel(ex.sets, i);
                  const record = row.done && isRecord(history, ex.exercise, row);
                  return (
                    <div key={row.id}>
                      <SwipeToRemove key={revived[row.id] ?? 0} onRelease={() => startSwipe(ex, row)} onRemove={() => commitSwipe(ex, row)}>
                      <div
                        role="group"
                        aria-label={`${name(ex.exercise)}, set ${label}`}
                        data-done={row.done ? "" : undefined}
                        className={`grid ${cols} items-center gap-x-1 rounded-md px-1 py-1 transition-colors ${row.done ? "bg-accent-soft" : "bg-canvas"}`}
                      >
                        {/* The set's type: a native picker, so one thumb tap opens it. */}
                        <label className="relative grid h-11 place-items-center rounded-md border border-control text-meta font-semibold tabular-nums has-focus-visible:ring-2 has-focus-visible:ring-accent">
                          <span aria-hidden="true">
                            {label}
                          </span>
                          {record && (
                            <span className="absolute -top-1.5 -right-1.5 rounded-sm bg-accent px-1 py-1 text-meta leading-none font-semibold text-on-accent">
                              PR
                            </span>
                          )}
                          <select
                            aria-label={`Set ${label} type`}
                            value={row.kind ?? "working"}
                            onChange={(e) => setKind(ex, row, e.target.value)}
                            className="absolute -inset-px size-[calc(100%+2px)] cursor-pointer opacity-0"
                          >
                            {(Object.keys(KIND_NAME) as (keyof typeof KIND_NAME)[]).map((k) => (
                              <option key={k} value={k}>
                                {KIND_NAME[k]}
                              </option>
                            ))}
                            <option value="remove">Remove set</option>
                          </select>
                        </label>
                        <button
                          type="button"
                          disabled={!prev || row.done}
                          aria-label={prev ? `Use last time's ${setText(prev)}` : "Nothing last time"}
                          onClick={() => prev && patchSet(ex.id, row.id, { load: prev.load != null ? String(prev.load) : "", reps: String(prev.reps), rpe: prev.rpe != null ? String(prev.rpe) : "" })}
                          className="flex h-11 min-w-0 items-center gap-1 text-left text-[0.8125rem] text-ink-muted tabular-nums @max-[20.5rem]:order-last @max-[20.5rem]:col-span-full @max-[20.5rem]:pl-1 @max-[20.5rem]:text-meta"
                          {...SENSITIVE}
                        >
                          <span aria-hidden="true" className="hidden shrink-0 @max-[20.5rem]:inline">
                            Last time:
                          </span>
                          <span className="truncate">{prev ? setText(prev, true) : "–"}</span>
                        </button>
                        {f.load_unit !== null && f.load_unit !== undefined ? (
                          <input
                            aria-label={`Set ${label}, ${f.load_unit}`}
                            inputMode="decimal"
                            value={row.load}
                            placeholder={hint.load}
                            onChange={(e) => patchSet(ex.id, row.id, { load: e.target.value })}
                            className={box}
                            {...SENSITIVE}
                          />
                        ) : (
                          <span aria-hidden="true" />
                        )}
                        <input
                          aria-label={`Set ${label}, reps`}
                          inputMode="numeric"
                          value={row.reps}
                          placeholder={hint.reps}
                          onChange={(e) => patchSet(ex.id, row.id, { reps: e.target.value })}
                          className={box}
                          {...SENSITIVE}
                        />
                        {f.rpe && (
                          <input
                            aria-label={`Set ${label}, RPE`}
                            inputMode="decimal"
                            value={row.rpe}
                            placeholder={hint.rpe}
                            onChange={(e) => patchSet(ex.id, row.id, { rpe: e.target.value })}
                            className={box}
                            {...SENSITIVE}
                          />
                        )}
                        <button
                          type="button"
                          aria-label={row.done ? `Untick set ${label}` : `Tick set ${label}`}
                          aria-pressed={row.done}
                          onClick={() => tick(ex, i)}
                          className={`grid h-11 w-full place-items-center rounded-md border ${row.done ? "border-accent bg-accent text-on-accent" : "border-control text-ink"}`}
                        >
                          <CheckIcon size={18} />
                        </button>
                      </div>
                      </SwipeToRemove>
                      {problem?.row === row.id && (
                        <p role="alert" className="px-1 pt-1 text-meta text-danger">
                          {problem.text}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-2">
                {/* One tap takes back a set added by mistake; Undo brings it back. */}
                {ex.sets.length > 0 && (
                  <button
                    type="button"
                    aria-label={`Remove the last set of ${name(ex.exercise)}`}
                    onClick={() => removeSet(ex, ex.sets[ex.sets.length - 1])}
                    className="flex min-h-11 items-center justify-center gap-1 rounded-md border border-control px-4 text-meta font-medium text-ink"
                  >
                    <MinusIcon size={16} /> Set
                  </button>
                )}
                <button
                  type="button"
                  disabled={ex.sets.length >= 30}
                  onClick={() => addSet(ex)}
                  className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md border border-control text-meta font-medium text-ink disabled:border-line disabled:text-faint"
                >
                  <PlusIcon size={16} /> Add set
                </button>
              </div>
            </section>
          ))}
        </div>

        <Button variant="outline" onClick={() => setAdding(true)} className="mt-8 w-full">
          <PlusIcon size={16} /> Add exercise
        </Button>
        </div>
      </div>

      {/* Bottom: Undo, then the rest timer, above the home indicator. */}
      {/* No flex gap: the gap above the rest timer is inside its slot, so it closes with it. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {undoShown.shown && (
          <div
            role="status"
            data-leaving={undoShown.leaving ? "" : undefined}
            aria-hidden={undoShown.leaving || undefined}
            inert={undoShown.leaving}
            className={`pointer-events-auto mx-auto flex w-full max-w-content items-center gap-2 rounded-lg bg-ink py-1 pr-1 pl-4 text-sm text-canvas shadow-sheet ${FLOAT_MOTION} ${undoShown.leaving ? FLOAT_GONE : ""}`}
          >
            <span className="min-w-0 flex-1 truncate">{undoShown.shown.text}</span>
            <button
              type="button"
              onClick={() => {
                if (!undo) return;
                const pending = undo.pending;
                if (pending && pendingSwipes.current.delete(pending)) {
                  // Still sliding away: a fresh row takes its place, unswiped.
                  setRevived((r) => ({ ...r, [pending]: (r[pending] ?? 0) + 1 }));
                }
                setW(undo.before);
                onChange?.(undo.before);
                setUndo(null);
                setRest(null);
              }}
              className="min-h-11 shrink-0 rounded-md px-3 font-semibold text-accent-soft"
            >
              Undo
            </button>
          </div>
        )}
        {restShown.shown && shownLeft !== null && (
          <RestSlot leaving={restShown.leaving}>
            <div
              role="timer"
              aria-label="Rest"
              data-leaving={restShown.leaving ? "" : undefined}
              aria-hidden={restShown.leaving || undefined}
              inert={restShown.leaving}
              className={`pointer-events-auto mx-auto w-full max-w-content overflow-hidden rounded-lg border border-line bg-elevated shadow-sheet ${FLOAT_MOTION} ${restShown.leaving ? FLOAT_GONE : ""}`}
            >
              {/* Full width, shrunk with scaleX: a transform, so the second-by-second step needs no layout. */}
              <div
                data-testid="rest-bar"
                className="h-1 w-full origin-left bg-accent transition-transform duration-1000 ease-linear"
                style={{ transform: `scaleX(${Math.max(0, Math.min(1, shownLeft / restShown.shown.total))})` }}
              />
              <div className="flex flex-wrap items-center gap-1 px-2 py-2">
                <p className="min-w-0 flex-1 pl-2 text-sm">
                  {shownLeft > 0 ? (
                    <>
                      Rest <span className="text-lg font-semibold tabular-nums">{clock(shownLeft)}</span>
                    </>
                  ) : (
                    <span className="font-semibold">Rest is over. Next set.</span>
                  )}
                </p>
                <button type="button" onClick={() => changeRest(-15)} aria-label="15 seconds less rest" className="min-h-11 min-w-11 rounded-md px-2 text-meta font-semibold tabular-nums">
                  −15
                </button>
                <button type="button" onClick={() => changeRest(15)} aria-label="15 seconds more rest" className="min-h-11 min-w-11 rounded-md px-2 text-meta font-semibold tabular-nums">
                  +15
                </button>
                <button type="button" onClick={() => setRest(null)} className="min-h-11 rounded-md px-3 text-meta font-semibold text-ink">
                  Skip
                </button>
              </div>
            </div>
          </RestSlot>
        )}
      </div>

      <BottomSheet open={adding} onClose={closeSearch} title="Add exercises" subtitle="Tap to add. Type to search or make a new one.">
        <input
          ref={searchRef}
          type="search"
          aria-label="Search exercises"
          placeholder="Search, e.g. bench"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCreateError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (found.length && !inWorkout.has(found[0].value)) addKey(found[0].value);
              else if (more.length && onCreate) create(more[0].label);
              else if (canCreate) create();
            }
          }}
          className={FIELD}
        />
        <ul className="flex max-h-[45dvh] flex-col overflow-y-auto" aria-label="Exercises in this log form">
          {found.map((o) => {
            const added = inWorkout.has(o.value);
            return (
              <li key={o.value}>
                <button
                  type="button"
                  disabled={added}
                  onClick={() => addKey(o.value)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left font-medium hover:bg-sunken disabled:text-ink-muted disabled:hover:bg-transparent"
                >
                  {added ? <CheckIcon size={16} /> : <PlusIcon size={16} />}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {added && <span className="text-meta">In the workout</span>}
                </button>
              </li>
            );
          })}
          {!found.length && !more.length && !query.trim() && (
            <li className="px-2 py-3 text-sm text-ink-muted">No exercises in this log form yet. Type a name to make one.</li>
          )}
          {more.length > 0 && onCreate && (
            <li className="section-label px-2 pt-3 pb-1" aria-hidden="true">
              More from your exercises
            </li>
          )}
          {onCreate &&
            more.map((e) => (
              <li key={e.value}>
                <button
                  type="button"
                  disabled={creating}
                  aria-label={`${e.label}, add it to this log form`}
                  onClick={() => create(e.label)}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left font-medium hover:bg-sunken"
                >
                  <PlusIcon size={16} />
                  <span className="min-w-0 flex-1 truncate">{e.label}</span>
                </button>
              </li>
            ))}
        </ul>
        {canCreate && (
          <Button variant="outline" onClick={() => create()} disabled={creating} className="justify-start">
            <PlusIcon size={16} /> {creating ? "Saving…" : `Make “${query.trim()}”`}
          </Button>
        )}
        {query.trim() && !onCreate && !found.length && (
          <p className="text-sm text-ink-muted">
            Not in this log form. Add it under{" "}
            <Link href="/templates" className="font-medium text-accent underline">
              Log forms
            </Link>
            .
          </p>
        )}
        {createError && (
          <FormError key={createError}>{createError}</FormError>
        )}
        <Button onClick={closeSearch}>Done</Button>
      </BottomSheet>

      <BottomSheet open={historyOf !== null} onClose={() => setHistoryOf(null)} title={historyOf ? name(historyOf) : ""} subtitle={historyList.length ? "Your last sessions" : undefined}>
        {historyList.length ? (
          <ul className="flex flex-col divide-y divide-line" {...SENSITIVE}>
            {historyList.map((h, i) => (
              <li key={`${h.date}-${i}`} className="py-3">
                <p className="text-meta text-ink-muted">{new Date(`${h.date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</p>
                <p className="text-sm tabular-nums">
                  {h.sets.map((s) => `${s.kind === "warmup" ? "W " : ""}${setText(s)}${s.rpe != null ? ` @${s.rpe}` : ""}`).join(", ")}
                  {f.load_unit && h.sets.some((s) => s.load != null) ? ` ${f.load_unit}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">No earlier sets of this one yet. They show here after your first workout.</p>
        )}
      </BottomSheet>
    </div>
  );
}

/** The Undo bar and the rest timer float above the bottom edge. They rise
 *  8 px and fade in (@starting-style) and sink back out the same way, as
 *  transitions, so a second Undo right after the first retargets smoothly. */
const FLOAT_OUT_MS = 200;
const FLOAT_MOTION = "motion-fade transition-[opacity,translate] duration-200 ease-out-strong starting:translate-y-2 starting:opacity-0";
const FLOAT_GONE = "translate-y-2 opacity-0";

/** The rest timer's place in the bottom stack. Its height grows from 0 when
 *  the timer comes (@starting-style) and closes while it goes, gap included,
 *  so the Undo bar above it moves with it instead of jumping. It clips only
 *  while it moves, so the timer's shadow shows the rest of the time. */
function RestSlot({ leaving, children }: { leaving: boolean; children: React.ReactNode }) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSettled(true), FLOAT_OUT_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div
      data-testid="rest-slot"
      className={`grid transition-[grid-template-rows] duration-200 ease-out-strong ${
        leaving ? "grid-rows-[0fr]" : "grid-rows-[1fr] starting:grid-rows-[0fr]"
      }`}
    >
      <div className={`min-h-0 ${leaving || !settled ? "overflow-hidden" : ""}`}>
        <div className="pt-2">{children}</div>
      </div>
    </div>
  );
}

/** A removed row slides out for 200 ms (the class below); 120 ms in, while it
 *  is still going, its gap starts closing, which takes 160 ms. The set is
 *  removed at 280 ms, when both are done. */
const SWIPE_COLLAPSE_AT_MS = 120;
const SWIPE_COLLAPSE_MS = 160;
/** A flick faster than this (px per ms) removes the set however short it is. */
const FLICK = 0.11;
/** A flick still has to be a real swipe, not a twitch. */
const FLICK_MIN_PX = 24;

type SwipePhase = "idle" | "drag" | "out" | "collapse";

/** Swipe a set row left to remove it, as in most workout loggers. Past a third
 *  of the row, or with a quick flick, `onRelease` runs at once (Undo shows),
 *  the row slides out while its gap closes, and `onRemove` runs when both are
 *  done; a slower, shorter swipe springs back. The row follows the finger
 *  through a ref, so dragging doesn't re-render it. Vertical scrolling and
 *  taps on the boxes work as before. Without a swipe, the set's menu and the
 *  − Set button do the same. */
function SwipeToRemove({ onRelease, onRemove, children }: { onRelease: () => void; onRemove: () => void; children: React.ReactNode }) {
  const [phase, setPhase] = useState<SwipePhase>("idle");
  const [past, setPast] = useState(false);
  const reduced = usePrefersReducedMotion();
  const rowRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; id: number; width: number; t: number; swiping: boolean } | null>(null);
  const swiped = useRef(false);
  const onRemoveRef = useRef(onRemove);
  useEffect(() => {
    onRemoveRef.current = onRemove;
  }, [onRemove]);

  const farEnough = (x: number, width: number) => -x > Math.min(140, width / 3);

  // The row slides out, the gap starts closing partway through, then the set is removed.
  useEffect(() => {
    if (phase === "out") {
      const t = setTimeout(() => setPhase("collapse"), SWIPE_COLLAPSE_AT_MS);
      return () => clearTimeout(t);
    }
    if (phase === "collapse") {
      const t = setTimeout(() => onRemoveRef.current(), SWIPE_COLLAPSE_MS);
      return () => clearTimeout(t);
    }
  }, [phase]);

  const move = (x: number) => {
    if (rowRef.current) rowRef.current.style.transform = x ? `translateX(${x}px)` : "";
  };

  // React renders the new phase's transition class before the next frame, so
  // the transform set here animates from wherever the finger let go. With
  // reduced motion the row stays where the finger left it and fades instead.
  const release = (remove: boolean) => {
    start.current = null;
    if (remove) {
      onRelease();
      setPhase("out");
      if (rowRef.current && !reduced) rowRef.current.style.transform = "translateX(-100%)";
    } else {
      setPhase("idle");
      setPast(false);
      move(0);
    }
  };

  return (
    // Collapsing: the grid row goes from 1fr to 0fr, the measured-height
    // exception without measuring.
    <div
      data-swipe={phase}
      className={`grid transition-[grid-template-rows] duration-[160ms] ease-out-strong ${phase === "collapse" ? "grid-rows-[0fr]" : "grid-rows-[1fr]"}`}
    >
      <div className="relative min-h-0 overflow-hidden rounded-md">
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center justify-end rounded-md pr-4 text-sm font-semibold ${phase === "idle" ? "invisible" : "visible"} ${
            past || phase === "out" || phase === "collapse" ? "bg-danger text-on-accent" : "bg-danger-soft text-danger"
          }`}
        >
          Remove
        </div>
        <div
          ref={rowRef}
          style={{ touchAction: "pan-y" }}
          // No transition while the finger has it: the row tracks 1:1.
          // Reduced motion: it snaps back, and fades out when removed.
          className={
            phase === "drag"
              ? ""
              : `motion-fade transition-transform duration-[200ms] ease-out-strong ${phase === "out" || phase === "collapse" ? "motion-reduce:opacity-0" : ""}`
          }
          onPointerDown={(e) => {
            if (phase === "out" || phase === "collapse") return;
            if (e.pointerType === "mouse" && e.button !== 0) return;
            swiped.current = false;
            start.current = {
              x: e.clientX,
              y: e.clientY,
              id: e.pointerId,
              width: e.currentTarget.offsetWidth || 360,
              t: performance.now(),
              swiping: false,
            };
          }}
          onPointerMove={(e) => {
            const s = start.current;
            // One finger only: a second pointer can't take over the drag.
            if (!s || s.id !== e.pointerId) return;
            const x = e.clientX - s.x;
            const y = e.clientY - s.y;
            if (!s.swiping) {
              if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) {
                start.current = null; // a scroll
                return;
              }
              if (x > -12 || Math.abs(x) < Math.abs(y)) return;
              s.swiping = true;
              swiped.current = true;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setPhase("drag");
            }
            const dx = Math.min(0, x);
            move(dx);
            const isPast = farEnough(dx, s.width);
            if (isPast !== past) setPast(isPast);
          }}
          onPointerUp={(e) => {
            const s = start.current;
            if (!s || s.id !== e.pointerId) return;
            if (!s.swiping) {
              start.current = null;
              return;
            }
            const dx = Math.min(0, e.clientX - s.x);
            const elapsed = Math.max(1, performance.now() - s.t);
            const flick = -dx >= FLICK_MIN_PX && -dx / elapsed > FLICK;
            release(farEnough(dx, s.width) || flick);
          }}
          onPointerCancel={() => {
            if (start.current?.swiping) release(false);
            start.current = null;
          }}
          onClickCapture={(e) => {
            // A swipe that ends on a button is not a tap.
            if (swiped.current) {
              swiped.current = false;
              e.stopPropagation();
            }
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
