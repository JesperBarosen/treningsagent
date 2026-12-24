"use client";

import { useCallback, useEffect, useState } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { FIELD, HELP, LABEL } from "@/components/field";
import { CheckIcon, ChevronIcon, PlusIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { Button, ErrorState, Skeleton } from "@/components/states";
import {
  ApiError,
  createExercise,
  getExercises,
  getTemplates,
  updateExercise,
  type Exercise,
  type Template,
} from "@/lib/api";
import { fold } from "@/lib/sets";
import { SPORT_COLOUR } from "@/lib/today";

// The exercise library: make an exercise once, then pick the log forms it
// belongs in. A form lists it in its Exercises field (one is added if the form
// has none), and its history follows it from form to form.

type Editing = { exercise: Exercise | null; name: string; templateIds: number[] };

export function ExercisesView() {
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback((signal?: AbortSignal) => {
    Promise.all([getExercises(signal), getTemplates(signal)])
      .then(([e, t]) => {
        setExercises(e.exercises);
        setTemplates(t.templates.filter((x) => !x.archived));
        setError(null);
      })
      .catch((e) => {
        if (!signal?.aborted) setError(e instanceof ApiError ? e.message : "Couldn't load your exercises.");
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const formName = (id: number) => templates.find((t) => t.id === id)?.name;
  const q = fold(query.trim());
  const live = (exercises ?? []).filter((e) => !e.archived && fold(e.name).includes(q));
  const archived = (exercises ?? []).filter((e) => e.archived);

  function saved(e: Exercise) {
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
    <div className="mx-auto max-w-content pb-12">
      <PageHeader
        title="Exercises"
        back="/you"
        actions={
          <button
            type="button"
            onClick={() => setEditing({ exercise: null, name: query.trim(), templateIds: [] })}
            className="inline-flex min-h-11 items-center gap-1 rounded-md bg-elevated px-3 text-sm font-semibold text-accent"
          >
            <PlusIcon size={18} /> New
          </button>
        }
      />
      <p className="mt-2 text-ink-muted">
        Make an exercise once and pick the log forms it belongs in. Its history follows it from form to form.
      </p>
      {error && <ErrorState offline={false} message={error} onRetry={() => load()} />}
      {!exercises && !error && (
        <div className="mt-4 space-y-3" aria-label="Loading your exercises">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      )}
      {exercises && (
        <>
          <input
            type="search"
            aria-label="Search exercises"
            placeholder="Search, e.g. squat"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={`${FIELD} mt-4`}
          />
          {live.length === 0 && (
            <p className="mt-4 text-ink-muted">
              {query.trim() ? `No exercise called “${query.trim()}” yet.` : "No exercises yet. Make your first one with New."}
            </p>
          )}
          <ul className="mt-2 divide-y divide-line border-b border-line">
            {live.map((e) => {
              const forms = e.template_ids.map(formName).filter(Boolean);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => setEditing({ exercise: e, name: e.name, templateIds: e.template_ids })}
                    className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{e.name}</span>
                      <span className="block truncate text-sm text-ink-muted">
                        {forms.length ? forms.join(" · ") : "Not in a log form yet"}
                      </span>
                    </span>
                    <ChevronIcon size={18} className="text-ink-muted" />
                  </button>
                </li>
              );
            })}
          </ul>
          {query.trim() && !live.some((e) => fold(e.name) === q) && (
            <button
              type="button"
              onClick={() => setEditing({ exercise: null, name: query.trim(), templateIds: [] })}
              className="mt-4 flex min-h-12 w-full items-center gap-2 rounded-md border border-dashed border-line px-3 font-medium text-accent"
            >
              <PlusIcon size={18} /> Make “{query.trim()}”
            </button>
          )}
          {archived.length > 0 && (
            <section className="mt-8">
              <button
                type="button"
                aria-expanded={showArchived}
                onClick={() => setShowArchived((v) => !v)}
                className="section-label min-h-11"
              >
                Archived ({archived.length})
              </button>
              {showArchived && (
                <ul className="divide-y divide-line border-b border-line">
                  {archived.map((e) => (
                    <li key={e.id} className="flex min-h-12 items-center gap-3">
                      <span className="flex-1 text-ink-muted">{e.name}</span>
                      <button
                        type="button"
                        onClick={() => updateExercise(e.id, { archived: false }).then(saved, () => {})}
                        className="min-h-11 px-2 text-sm font-semibold text-accent"
                      >
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      <ExerciseSheet editing={editing} templates={templates} onClose={() => setEditing(null)} onSaved={saved} />
    </div>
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
              className={`${FIELD} mt-1`}
            />
          </label>
          <fieldset>
            <legend className={LABEL}>Log forms</legend>
            {templates.length === 0 ? (
              <p className={`${HELP} mt-1`}>Make a log form first under You → Log forms.</p>
            ) : (
              <ul className="mt-1 divide-y divide-line rounded-md border border-line">
                {templates.map((t) => {
                  const on = draft.templateIds.includes(t.id);
                  return (
                    <li key={t.id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3">
                        <span aria-hidden="true" className="h-6 w-1 rounded-sm" style={{ backgroundColor: SPORT_COLOUR[t.sport] }} />
                        <span className="flex-1 font-medium">{t.name}</span>
                        <input type="checkbox" checked={on} onChange={() => toggle(t.id)} className="sr-only" />
                        <span
                          aria-hidden="true"
                          className={`grid size-6 place-items-center rounded-sm border ${on ? "border-accent bg-accent text-on-accent" : "border-line"}`}
                        >
                          {on && <CheckIcon size={14} />}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className={`${HELP} mt-1`}>A log form without an Exercises field gets one.</p>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" disabled={busy || !draft.name.trim()}>
            {isNew ? "Make exercise" : "Save"}
          </Button>
          {!isNew && (
            <button
              type="button"
              disabled={busy}
              onClick={() => save({ archived: true })}
              className="min-h-11 text-sm font-semibold text-ink-muted"
            >
              Archive exercise
            </button>
          )}
        </form>
      )}
    </BottomSheet>
  );
}
