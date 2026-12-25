"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BigNumber, BigTitle } from "@/components/big-number";
import { ConfirmDelete } from "@/components/confirm-delete";
import { FIELD, LABEL, TEXTAREA } from "@/components/field";
import { FormError } from "@/components/form-error";
import { PlusIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { RowMenu } from "@/components/row-menu";
import { Button, ErrorState, Skeleton } from "@/components/states";
import { ApiError, confirmNote, createNote, deleteNote, getNotes, SPORTS, updateNote, type Note, type NoteKind, type Sport } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { fullDate } from "@/lib/format";
import { KIND_LABELS, NOTE_MAX, SPORT_NAMES } from "@/lib/notes";

type Values = { text: string; kind: NoteKind; sport: Sport | null };

/** `research` notes come from the coach with a claim: the user picks it only
 *  for a note that already is one. */
const KINDS: NoteKind[] = ["preference", "reaction", "circumstance"];

const failed = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
/** Deleted elsewhere meanwhile. */
const gone = (e: unknown) => e instanceof ApiError && e.status === 404;

const GONE = "That note was already deleted. The list is up to date.";

/** You → What the coach remembers (docs/coach-memory.md): every note, to read,
 *  confirm, change and delete, and a form to add one. */
export function NotesView() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const addRef = useRef<HTMLButtonElement>(null);
  /** Put focus on "Add a note" once it is drawn: what had it is gone. */
  const focusAdd = useRef(false);

  const load = useCallback((signal?: AbortSignal) => {
    getNotes(signal)
      .then((n) => {
        setNotes(n);
        setError(null);
      })
      .catch((e) => {
        if (signal?.aborted) return;
        const offline = e instanceof ApiError && e.status === null;
        setError({ offline, message: failed(e, "Couldn't load the notes.") });
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  useEffect(() => {
    if (!focusAdd.current || !addRef.current) return;
    addRef.current.focus();
    focusAdd.current = false;
  });

  function closeForm() {
    focusAdd.current = true;
    setAdding(false);
  }

  const replace = (note: Note) => setNotes((all) => all && all.map((n) => (n.id === note.id ? note : n)));

  function removed(id: number, why: string) {
    focusAdd.current = true;
    setNotes((all) => all && all.filter((n) => n.id !== id));
    setNotice(why);
  }

  return (
    <div className="mx-auto flex max-w-content flex-col gap-6 pb-12">
      <div>
        <PageHeader title="What the coach remembers" back="/you" />
        {notes && (
          <div className="mt-3">
            {notes.length > 0 ? (
              <div className="-ml-1">
                <BigNumber value={String(notes.length)} sensitive={false} caption={<span className="pl-1">{notes.length === 1 ? "note" : "notes"} that you approved</span>} />
              </div>
            ) : (
              <>
                <BigTitle as="p">No notes yet</BigTitle>
                <p className="mt-2 text-lg text-ink-muted">The coach asks before it saves one.</p>
              </>
            )}
          </div>
        )}
      </div>
      {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
      {!notes && !error && (
        <div aria-label="Loading the notes">
          <Skeleton className="mb-6 h-36 w-1/2" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2 border-t border-line py-4">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ))}
        </div>
      )}
      {/* Always there, so a screen reader hears the line that appears in it. */}
      <div aria-live="polite">{notice && <p>{notice}</p>}</div>

      {notes && (
        <>
          {adding ? (
            <NoteForm
              label="New note"
              start={{ text: "", kind: "preference", sport: null }}
              onCancel={closeForm}
              onSave={async (values) => {
                const note = await createNote(values);
                // The same words again give the note that is there already.
                setNotes((all) => [note, ...(all ?? []).filter((n) => n.id !== note.id)]);
                setNotice("Note saved.");
                closeForm();
              }}
            />
          ) : (
            <Button
              ref={addRef}
              variant="outline"
              className="w-full"
              onClick={() => {
                setNotice("");
                setAdding(true);
              }}
            >
              <PlusIcon size={18} /> Add a note
            </Button>
          )}
          {notes.length > 0 && (
            <ul className="divide-y divide-line border-t border-line-strong" aria-label="Notes">
              {notes.map((n) => (
                <NoteRow key={n.id} note={n} onChanged={replace} onRemoved={removed} onNotice={setNotice} />
              ))}
            </ul>
          )}
        </>
      )}
      <LineSection label="How notes work">
        <p>
          Notes are dated observations that you approved. Your log and what you say now win over them, and they never
          change the load rules.
        </p>
        <p className="mt-2">They can hold health details. No other user can read them. Claude gets them with your messages, and no other service does.</p>
      </LineSection>
    </div>
  );
}

function NoteRow({
  note,
  onChanged,
  onRemoved,
  onNotice,
}: {
  note: Note;
  onChanged: (n: Note) => void;
  onRemoved: (id: number, why: string) => void;
  onNotice: (text: string) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const refocus = useRef(false);

  // Back to the row's menu once it is drawn again.
  useEffect(() => {
    if (!refocus.current || mode !== "view") return;
    rowRef.current?.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")?.focus();
    refocus.current = false;
  });

  function close() {
    refocus.current = true;
    setMode("view");
    setError(null);
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const confirmed = await confirmNote(note.id);
      refocus.current = true;
      onChanged(confirmed);
      onNotice("Confirmed.");
    } catch (e) {
      if (gone(e)) return onRemoved(note.id, GONE);
      setError(failed(e, "Couldn't confirm the note. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await deleteNote(note.id);
      onRemoved(note.id, "Note deleted.");
    } catch (e) {
      if (gone(e)) return onRemoved(note.id, GONE);
      setError(failed(e, "The note was not deleted. Try again."));
      setBusy(false);
    }
  }

  async function save(values: Values) {
    // Only what changed: an unchanged text sent again would count as a confirmation.
    const changes = Object.fromEntries(
      (Object.keys(values) as (keyof Values)[]).filter((k) => values[k] !== note[k]).map((k) => [k, values[k]]),
    ) as Partial<Values>;
    if (Object.keys(changes).length === 0) return close();
    try {
      onChanged(await updateNote(note.id, changes));
    } catch (e) {
      if (gone(e)) return onRemoved(note.id, GONE);
      throw e;
    }
    onNotice("Note saved.");
    close();
  }

  return (
    <li ref={rowRef} className="py-4" data-testid="note-row">
      {mode === "edit" ? (
        <NoteForm
          label="Edit note"
          start={{ text: note.text, kind: note.kind, sport: note.sport }}
          sensitive
          onCancel={close}
          onSave={save}
        />
      ) : (
        <>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p {...SENSITIVE} className="text-lg break-words whitespace-pre-wrap">
                {note.text}
              </p>
              <p className="mt-1 text-meta text-ink-muted">
                {KIND_LABELS[note.kind]} · {note.sport ? SPORT_NAMES[note.sport] : "Any sport"}
              </p>
              <p className="text-meta text-ink-muted">Observed {fullDate(note.observed_on)}</p>
              <p className="text-meta text-ink-muted">Last confirmed {fullDate(note.confirmed_on)}</p>
            </div>
            <RowMenu
              label={`Actions for the note: ${note.text}`}
              items={[
                { label: "Edit", onSelect: () => setMode("edit"), disabled: busy },
                { label: "Delete", onSelect: () => setMode("delete"), disabled: busy },
              ]}
            />
          </div>
          {note.old && (
            <div className="mt-2">
              <p className="font-medium">Old note. The coach asks if it still holds before it uses it.</p>
              <Button variant="outline" onClick={confirm} disabled={busy} className="mt-2">
                {busy ? "Saving…" : "Still true"}
              </Button>
            </div>
          )}
          {mode === "view" && error && (
            <FormError className="mt-2">{error}</FormError>
          )}
          {mode === "delete" && (
            <div className="mt-3">
              <ConfirmDelete
                title="Delete note"
                question="Delete this note? The coach forgets it, and it is gone from your sessions' reasons too."
                busy={busy}
                error={error}
                onDelete={remove}
                onKeep={close}
              />
            </div>
          )}
        </>
      )}
    </li>
  );
}

function NoteForm({
  label,
  start,
  sensitive = false,
  onSave,
  onCancel,
}: {
  label: string;
  start: Values;
  /** An existing note's text blurs in discreet mode; what is being typed anew does not. */
  sensitive?: boolean;
  /** Throws to show an error and keep the form. */
  onSave: (values: Values) => Promise<void>;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kinds = start.kind === "research" ? [...KINDS, start.kind] : KINDS;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = values.text.trim();
    if (!text) return setError("Write the note first.");
    setBusy(true);
    setError(null);
    try {
      await onSave({ ...values, text });
    } catch (err) {
      setError(failed(err, "Couldn't save the note. Try again."));
    }
    setBusy(false);
  }

  return (
    <form aria-label={label} onSubmit={submit} className="space-y-4">
      <label className="block">
        <span className={LABEL}>Note</span>
        <textarea
          autoFocus
          rows={3}
          maxLength={NOTE_MAX}
          value={values.text}
          onChange={(e) => setValues({ ...values, text: e.target.value })}
          className={TEXTAREA}
          {...(sensitive ? SENSITIVE : {})}
        />
      </label>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        <label className="block min-w-0">
          <span className={LABEL}>Kind</span>
          <select value={values.kind} onChange={(e) => setValues({ ...values, kind: e.target.value as NoteKind })} className={FIELD}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block min-w-0">
          <span className={LABEL}>Sport</span>
          <select
            value={values.sport ?? ""}
            onChange={(e) => setValues({ ...values, sport: (e.target.value || null) as Sport | null })}
            className={FIELD}
          >
            <option value="">Any sport</option>
            {SPORTS.map((s) => (
              <option key={s} value={s}>
                {SPORT_NAMES[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <FormError>{error}</FormError>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onCancel} disabled={busy} className="flex-1">
          Cancel
        </Button>
        <Button type="submit" disabled={busy} className="flex-1">
          {busy ? "Saving…" : "Save note"}
        </Button>
      </div>
    </form>
  );
}
