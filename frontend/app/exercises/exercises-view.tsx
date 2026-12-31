"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BottomSheet, sheetBehind } from "@/components/bottom-sheet";
import { FIELD, FIELD_LEAD, HELP, LABEL } from "@/components/field";
import { FormError } from "@/components/form-error";
import { CheckIcon, ChevronIcon, PlusIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { Button, EmptyState, ErrorState, Skeleton } from "@/components/states";
import {
  ApiError,
  createExercise,
  getExercises,
  getSessions,
  getTemplates,
  updateExercise,
  type Exercise,
  type Template,
} from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { shortDate } from "@/lib/format";
import { buildHistory, fold, type History } from "@/lib/sets";
import { SPORT_COLOUR } from "@/lib/today";

// The exercise library: make an exercise once, then pick the log forms it
// belongs in. A form lists it in its Exercises field (one is added if the form
// has none), and its history follows it from form to form.

/** The most days the API looks back. */
const YEAR = 366;

/** The best set of the last time an exercise was logged: "70 kg" or "6 reps", and the day. */
function lastTime(e: Exercise, history: History, templates: Template[]): { value: string; unit: string; date: string } | null {
  const last = history.get(e.value)?.[0];
  const sets = last?.sets.filter((s) => s.kind !== "warmup") ?? [];
  if (!last || !sets.length) return null;
  const load = Math.max(...sets.map((s) => s.load ?? 0));
  if (load <= 0) return { value: String(Math.max(...sets.map((s) => s.reps))), unit: "reps", date: last.date };
  // The unit is the log form's. Without a form, or with one in kg and one in lb, there is no telling.
  const fields = templates.flatMap((t) => t.fields).filter((f) => f.type === "exercises" && f.options?.some((o) => o.value === e.value));
  const units = [...new Set(fields.map((f) => f.load_unit))];
  return units.length === 1 && units[0] ? { value: String(load), unit: units[0], date: last.date } : null;
}

type Editing = { exercise: Exercise | null; name: string; templateIds: number[] };

export function ExercisesView() {
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  // An extra: without it the rows only leave out the last time.
  const [history, setHistory] = useState<History>(new Map());
  /** An exercise that could not be restored. */
  const [stuck, setStuck] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  /** An exercise changed list, and the row or the button that had the focus went with it. */
  const moved = useRef(false);
  const archivedRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const load = useCallback((signal?: AbortSignal) => {
    Promise.all([getExercises(signal), getTemplates(signal)])
      .then(([e, t]) => {
        setExercises(e.exercises);
        setTemplates(t.templates.filter((x) => !x.archived));
        setError(null);
      })
      .catch((e) => {
        if (!signal?.aborted) setError({ offline: e instanceof ApiError && e.status === null, message: e instanceof ApiError ? e.message : "Couldn't load your exercises." });
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    getSessions(YEAR, ctrl.signal)
      .then((s) => setHistory(buildHistory(s)))
      .catch(() => {});
    return () => ctrl.abort();
  }, [load]);

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const at = document.activeElement; // in the sheet that just closed, when there was no row to go back to
    if (at && at !== document.body && !at.closest('[role="dialog"]')) return;
    (archivedRef.current ?? listRef.current)?.focus();
  }, [exercises, editing]);

  const close = useCallback(() => setEditing(null), []);
  const add = () => setEditing({ exercise: null, name: query.trim(), templateIds: [] });
  async function restore(e: Exercise) {
    setStuck(null);
    try {
      saved(await updateExercise(e.id, { archived: false }));
    } catch {
      setStuck(e.name);
    }
  }

  const formName = (id: number) => templates.find((t) => t.id === id)?.name;
  const q = fold(query.trim());
  const live = (exercises ?? []).filter((e) => !e.archived && fold(e.name).includes(q));
  const archived = (exercises ?? []).filter((e) => e.archived);

  function saved(e: Exercise) {
    moved.current = true;
    setExercises((all) => {
      const rest = (all ?? []).filter((x) => x.id !== e.id);
      return [...rest, e].sort((a, b) => a.name.localeCompare(b.name));
    });
    setEditing(null);
    // Linking can add an Exercises field to a form; read the forms again.
    getTemplates()
      .then((t) => setTemplates(t.templates.filter((x) => !x.archived)))
      .catch(() => {});
  }

  return (
    <div>
      <div inert={editing !== null} className={`mx-auto flex max-w-content flex-col gap-6 pb-12 ${sheetBehind(editing !== null)}`}>
        <div>
          <PageHeader title="Exercises" back="/you" />
          {exercises && (
            <input type="search" aria-label="Search exercises" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${FIELD_LEAD} mt-3`} />
          )}
        </div>
        {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
        {!exercises && !error && (
          <div aria-label="Loading your exercises">
            <Skeleton className="mb-6 h-14" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2 border-b border-line py-4">
                <Skeleton className="h-5 w-1/2" />
                <Skeleton className="h-4 w-1/3" />
              </div>
            ))}
          </div>
        )}
        {exercises && (
          <>
            {live.length === 0 &&
              (query.trim() ? (
                <p className="text-lg text-ink-muted [overflow-wrap:anywhere]">No exercise called “{query.trim()}” yet.</p>
              ) : (
                <EmptyState title="No exercises yet">Make one once, and pick the log forms it belongs in.</EmptyState>
              ))}
            {live.length > 0 && (
              <ul ref={listRef} tabIndex={-1} aria-label="Exercises" className="-mt-6 divide-y divide-line border-b border-line outline-none">
                {live.map((e) => (
                  <Row key={e.id} exercise={e} forms={e.template_ids.map(formName).filter(Boolean).join(" · ")} last={lastTime(e, history, templates)} onOpen={() => setEditing({ exercise: e, name: e.name, templateIds: e.template_ids })} />
                ))}
              </ul>
            )}
            {query.trim() && !live.some((e) => fold(e.name) === q) && (
              <Button variant="outline" onClick={add} className="w-full [overflow-wrap:anywhere]!">
                <PlusIcon size={18} className="shrink-0" /> Make “{query.trim()}”
              </Button>
            )}
            {archived.length > 0 && (
              <section className="border-t border-line-strong pt-1">
                <button ref={archivedRef} type="button" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)} className="min-h-11 text-ink-muted">
                  Archived ({archived.length})
                </button>
                {stuck && <FormError className="mb-2">{stuck} was not restored. Try again.</FormError>}
                {showArchived && (
                  <ul className="divide-y divide-line">
                    {archived.map((e) => (
                      <li key={e.id} className="flex min-h-13.5 items-center gap-3">
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{e.name}</span>
                        <Button variant="text" onClick={() => restore(e)} aria-label={`Restore ${e.name}`} className="-mr-3">
                          Restore
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            <Button className="w-full" onClick={add}>
              Add an exercise
            </Button>
          </>
        )}
      </div>
      <ExerciseSheet editing={editing} templates={templates} onClose={close} onSaved={saved} />
    </div>
  );
}

/** An exercise: its name, its log forms, and the best set of the last time. */
function Row({ exercise, forms, last, onOpen }: { exercise: Exercise; forms: string; last: ReturnType<typeof lastTime>; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-19 w-full flex-wrap items-center gap-x-3 py-3 text-left">
        <span className="min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">
          <span className="line-clamp-3 text-lg">{exercise.name}</span>{" "}
          <span className="line-clamp-2 text-meta text-ink-muted">{forms || "Not in a log form yet"}</span>
        </span>
        {last && (
          <span className="text-right">
            <span {...SENSITIVE} className="block text-2xl font-light">
              {last.value}
              <span className="pl-1 text-meta font-normal text-ink-muted">{last.unit}</span>
            </span>
            <span className="block text-meta text-ink-muted">{shortDate(last.date)}</span>
          </span>
        )}
        <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
      </button>
    </li>
  );
}

function ExerciseSheet({
  editing,
  templates,
  onClose,
  onSaved,
}: {
  editing: Editing | null;
  templates: Template[];
  onClose: () => void;
  onSaved: (e: Exercise) => void;
}) {
  const [draft, setDraft] = useState<Editing | null>(editing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(editing);
  if (editing !== shown) {
    // A new exercise opened: start from it.
    setShown(editing);
    if (editing) {
      setDraft(editing);
      setError(null);
    }
  }

  function toggle(id: number) {
    setDraft((d) => d && { ...d, templateIds: d.templateIds.includes(id) ? d.templateIds.filter((x) => x !== id) : [...d.templateIds, id] });
  }

  async function save(change?: { archived: boolean }) {
    if (!draft) return;
    setBusy(true);
    setError(null);
    try {
      const out = change
        ? await updateExercise(draft.exercise!.id, change)
        : draft.exercise
          ? await updateExercise(draft.exercise.id, { name: draft.name.trim(), template_ids: draft.templateIds })
          : await createExercise({ name: draft.name.trim(), template_ids: draft.templateIds });
      onSaved(out);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the exercise. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const isNew = !draft?.exercise;
  return (
    <BottomSheet
      open={!!editing}
      onClose={onClose}
      title={isNew ? "New exercise" : "Edit exercise"}
      subtitle="Pick the log forms it belongs in."
    >
      {draft && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="block">
            <span className={LABEL}>Name</span>
            <input
              value={draft.name}
              maxLength={40}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="e.g. Hip thrust"
              className={FIELD}
            />
          </label>
          <fieldset>
            <legend className={LABEL}>Log forms</legend>
            {templates.length === 0 ? (
              <p className={HELP}>Make a log form first under You → Log forms.</p>
            ) : (
              <ul className="divide-y divide-line border-y border-line">
                {templates.map((t) => {
                  const on = draft.templateIds.includes(t.id);
                  return (
                    <li key={t.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                        <span aria-hidden="true" className="h-6 w-1 shrink-0 rounded-sm" style={{ backgroundColor: SPORT_COLOUR[t.sport] }} />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.name}</span>
                        <input type="checkbox" checked={on} onChange={() => toggle(t.id)} className="peer sr-only" />
                        <span
                          aria-hidden="true"
                          className={`grid size-6 shrink-0 place-items-center rounded-sm border peer-focus-visible:ring-2 peer-focus-visible:ring-focus peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-elevated ${on ? "border-accent bg-accent text-on-accent" : "border-control"}`}
                        >
                          {on && <CheckIcon size={14} />}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className={HELP}>A log form without an Exercises field gets one.</p>
          </fieldset>
          {error && (
            <FormError>{error}</FormError>
          )}
          <Button type="submit" disabled={busy || !draft.name.trim()}>
            {isNew ? "Make exercise" : "Save"}
          </Button>
          {!isNew && (
            <Button variant="text" disabled={busy} onClick={() => save({ archived: true })}>
              Archive exercise
            </Button>
          )}
        </form>
      )}
    </BottomSheet>
  );
}
