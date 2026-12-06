"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { FIELD, HELP, LABEL } from "@/components/field";
import { ArrowDownIcon, ArrowUpIcon, ChevronIcon, CloseIcon, PinIcon, PlusIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { RowMenu } from "@/components/row-menu";
import { Segmented } from "@/components/segmented";
import { Button, ErrorState, Skeleton } from "@/components/states";
import {
  addStarters,
  ApiError,
  createTemplate,
  SPORTS,
  updateTemplate,
  getTemplates,
  type FieldType,
  type Measure,
  PLAIN_MEASURE,
  type Sport,
  type Template,
  type TemplateField,
  type TemplateInput,
} from "@/lib/api";
import { sportName } from "@/lib/format";
import { SPORT_COLOUR } from "@/lib/today";

// Log forms (#101, docs/custom-log-forms.md 6.1-6.2, mockups 1 and 2): the
// built-in forms with the user's templates by sport (T1 variant A), starters
// on first use (Q3), and the editor with up and down buttons (T2 variant A).
// Keys, types and units are fixed once saved (the backend enforces it); used
// fields and templates are archived, never deleted.

/** Matches forms.TEMPLATE_NAME_MAX: one line in the Log form's picker. */
const TEMPLATE_NAME_MAX = 24;
const SPORT_LABEL: Record<Sport, string> = { running: "Running", climbing: "Climbing", strength: "Strength", other: "Other" };
/** The sport segments in the editor: short, so four fit at 375 px. */
const SEGMENT_LABEL: Record<Sport, string> = { running: "Run", climbing: "Climbing", strength: "Strength", other: "Other" };
const BUILT_IN: Record<Sport, string> = {
  running: "Distance · Elevation",
  climbing: "Climbs",
  strength: "Core fields only",
  other: "Core fields only",
};
const TYPE_INFO: Record<FieldType, { icon: string; name: string; about: string }> = {
  number: { icon: "12", name: "Number", about: "One value with a unit: kg, mm, s, km, %" },
  select: { icon: "☰", name: "Select", about: "Pick one or several from your options" },
  boolean: { icon: "✓", name: "Yes or no", about: "A switch, e.g. “Any finger pain?”" },
  text: { icon: "Aa", name: "Text", about: "A short note in its own field" },
  sets: { icon: "×", name: "Sets × reps × load", about: "Rows of sets, reps or seconds, load and up to 2 extra columns" },
  climbs: { icon: "▲", name: "Climbs", about: "Grade chips with your gyms. Climb templates only" },
  exercises: { icon: "≡", name: "Exercises", about: "Your exercise list. Logging opens a workout screen with a row per set" },
};

type FieldDraft = TemplateField & { uid: string; saved: boolean };
type Draft = { id: number | null; name: string; sport: Sport; core_fields: Template["core_fields"]; fields: FieldDraft[]; archived: boolean };

let uidCount = 0;
const uid = () => `f${++uidCount}`;

// The shared field look (components/field.ts): borderless, 48 px, on elevated.
const input = FIELD;
const small = LABEL;
const iconButton = "grid size-11 shrink-0 place-items-center rounded-md text-ink-muted disabled:text-faint";

function summary(fields: TemplateField[]): string {
  const live = fields.filter((f) => !f.archived);
  return live.length ? live.map((f) => f.label).join(" · ") : "Core fields only";
}

function toDraft(t: Template, copy = false): Draft {
  return {
    id: copy ? null : t.id,
    name: copy ? `${t.name} copy` : t.name,
    sport: t.sport,
    core_fields: t.core_fields,
    archived: copy ? false : t.archived,
    fields: t.fields.map((f) => ({ ...f, uid: uid(), saved: !copy, ...(copy ? { key: "" } : {}) })),
  };
}

function builtInDraft(sport: Sport): Draft {
  return {
    id: null,
    name: "",
    sport,
    core_fields: sport === "running" ? ["distance_km", "elevation_m"] : [],
    archived: false,
    fields: sport === "climbing" ? [{ uid: uid(), saved: false, key: "", label: "Climbs", type: "climbs", default_style: "boulder" }] : [],
  };
}

export function TemplatesView() {
  const [data, setData] = useState<{ templates: Template[]; starters: { name: string; sport: Sport }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);

  const load = useCallback((signal?: AbortSignal) => {
    getTemplates(signal)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => {
        if (!signal?.aborted) setError(e instanceof ApiError ? e.message : "Couldn't load your log forms.");
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  if (draft) {
    return (
      <TemplateEditor
        start={draft}
        onCancel={() => setDraft(null)}
        onSaved={() => {
          setDraft(null);
          load();
        }}
      />
    );
  }

  const live = data?.templates.filter((t) => !t.archived) ?? [];
  const archived = data?.templates.filter((t) => t.archived) ?? [];
  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader
        title="Log forms"
        back="/you"
        actions={
          <button
            type="button"
            aria-label="New template"
            onClick={() => setDraft(builtInDraft("other"))}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md bg-elevated px-3.5 text-sm font-bold text-accent"
          >
            <PlusIcon size={18} /> New
          </button>
        }
      />
      <p className="mt-2 text-ink-muted">
        Your own fields for a kind of session. Date, duration, effort, notes and tags are always there, so load stays
        minutes × effort.
      </p>
      {error && <ErrorState offline={false} message={error} onRetry={() => load()} />}
      {!data && !error && (
        <div className="mt-6 space-y-3" aria-label="Loading your log forms">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3 py-2">
              <Skeleton className="w-1 self-stretch" />
              <div className="flex-1 space-y-2 py-1">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      )}
      {data && live.length === 0 && archived.length === 0 && <Starters starters={data.starters} onAdded={() => load()} />}
      {data &&
        SPORTS.map((sport) => (
          <section key={sport} className="mt-6" aria-labelledby={`sport-${sport}`}>
            <h2 id={`sport-${sport}`} className="label-caps">
              {SPORT_LABEL[sport]}
            </h2>
            <ul className="mt-1 divide-y divide-line border-b border-line">
              <li className="flex min-h-16 items-center gap-3 py-2">
                <SportBar sport={sport} />
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">
                    {sportName({ sport })} <span className="ml-1 text-meta font-normal text-ink-muted">Built-in</span>
                  </span>
                  <span className="block truncate text-sm text-ink-muted">{BUILT_IN[sport]}</span>
                </span>
                <RowMenu
                  label={`More: ${sportName({ sport })}`}
                  items={[{ label: "Duplicate", onSelect: () => setDraft({ ...builtInDraft(sport), name: `${sportName({ sport })} copy` }) }]}
                />
              </li>
              {live
                .filter((t) => t.sport === sport)
                .map((t) => (
                  <li key={t.id} className="flex min-h-16 items-center gap-3">
                    <button type="button" onClick={() => setDraft(toDraft(t))} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 text-left">
                      <SportBar sport={sport} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold">{t.name}</span>
                        <span className="block truncate text-sm text-ink-muted">{summary(t.fields)}</span>
                      </span>
                    </button>
                    <RowMenu label={`More: ${t.name}`} items={[{ label: "Duplicate", onSelect: () => setDraft(toDraft(t, true)) }]} />
                  </li>
                ))}
            </ul>
          </section>
        ))}
      <ul className="mt-6 border-y border-line">
        <li>
          <Link href="/gyms" className="flex min-h-14 items-center gap-4">
            <PinIcon size={20} className="shrink-0 text-ink-muted" />
            <span className="flex-1 font-medium">Gyms</span>
            <ChevronIcon size={18} className="text-ink-muted" />
          </Link>
        </li>
      </ul>
      {archived.length > 0 && (
        <details className="mt-6">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-ink-muted">Archived ({archived.length})</summary>
          <ul className="divide-y divide-line border-y border-line">
            {archived.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setDraft(toDraft(t))} className="flex min-h-14 w-full items-center gap-3 text-left">
                  <SportBar sport={t.sport} />
                  <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                  <ChevronIcon size={18} className="text-ink-muted" />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The 4 px bar in the sport's colour at the start of a row, as on Sessions. */
function SportBar({ sport }: { sport: Sport }) {
  return <span aria-hidden="true" data-sport-bar="" className="w-1 self-stretch rounded-sm" style={{ backgroundColor: SPORT_COLOUR[sport] }} />;
}

/** First use (Q3): pick starters to add, each a template the user then owns. */
function Starters({ starters, onAdded }: { starters: { name: string; sport: Sport }[]; onAdded: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="mt-6 border-y border-line py-5" aria-labelledby="starters-title">
      <h2 id="starters-title" className="label-caps">
        Start from a template
      </h2>
      <p className="mt-2 text-sm text-ink-muted">Add any of these and change them as you like.</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Starters">
        {starters.map((s) => (
          <button
            key={s.name}
            type="button"
            aria-pressed={picked.includes(s.name)}
            onClick={() => setPicked((p) => (p.includes(s.name) ? p.filter((x) => x !== s.name) : [...p, s.name]))}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-elevated px-3.5 text-sm font-medium aria-pressed:bg-accent-soft aria-pressed:font-semibold"
          >
            {s.name}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <Button
        className="mt-3"
        disabled={!picked.length || busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await addStarters(picked);
            onAdded();
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "Couldn't add the templates.");
            setBusy(false);
          }
        }}
      >
        {busy ? "Adding" : picked.length ? `Add ${picked.length}` : "Add"}
      </Button>
    </section>
  );
}

function newField(type: FieldType): FieldDraft {
  const base = { uid: uid(), saved: false, key: "", label: "", type, required: false };
  switch (type) {
    case "number":
      return { ...base, unit: "", decimals: 1 };
    case "select":
      return { ...base, options: [{ value: "", label: "" }, { value: "", label: "" }], multiple: false };
    case "text":
      return { ...base, max_length: 200 };
    case "sets":
      return { ...base, reps_unit: "reps", load_unit: "kg", load_signed: false, extras: [] };
    case "climbs":
      return { ...base, label: "Climbs", default_style: "boulder" };
    case "exercises":
      return { ...base, label: "Exercises", options: [{ value: "", label: "" }], load_unit: "kg", rpe: false };
    default:
      return base;
  }
}

/** What the API gets: no ui ids, no empty optional properties. */
function toInput(d: Draft): TemplateInput {
  return {
    name: d.name.trim(),
    sport: d.sport,
    core_fields: d.sport === "running" ? d.core_fields : [],
    fields: d.fields
      .filter((f) => f.saved || !f.archived)
      .map((f) => {
        const out: Record<string, unknown> = { ...f, label: f.label.trim() };
        delete out.uid;
        delete out.saved;
        if (!f.key) delete out.key;
        if (f.unit === "") delete out.unit;
        // New measures get their key from their name on the server (#111).
        if (f.measures) out.measures = f.measures.map((m) => (m.key ? m : { label: m.label.trim(), decimals: m.decimals }));
        if (f.options) out.options = f.options.map((o) => (o.value ? o : { label: o.label, archived: o.archived }));
        // Exercises: a blank new row is just left out (the field may be empty).
        if (f.options && f.type === "exercises") out.options = f.options.filter((o) => o.value || o.label.trim()).map((o) => (o.value ? o : { label: o.label.trim() }));
        for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
        return out as TemplateInput["fields"][number];
      }),
  };
}

function TemplateEditor({ start, onCancel, onSaved }: { start: Draft; onCancel: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<Draft>(start);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const live = draft.fields.filter((f) => !f.archived);
  const valid = draft.name.trim() !== "" && live.every((f) => f.label.trim() !== "");

  const change = (u: string, patch: Partial<FieldDraft>) =>
    setDraft((d) => ({ ...d, fields: d.fields.map((f) => (f.uid === u ? { ...f, ...patch } : f)) }));
  const move = (u: string, by: number) =>
    setDraft((d) => {
      const fs = [...d.fields];
      const i = fs.findIndex((f) => f.uid === u);
      // Step over archived fields, which are hidden.
      let j = i + by;
      while (fs[j]?.archived) j += by;
      if (j < 0 || j >= fs.length) return d;
      [fs[i], fs[j]] = [fs[j], fs[i]];
      return { ...d, fields: fs };
    });
  // A saved field may hold logged values: archive it. A new one just goes.
  const remove = (f: FieldDraft) =>
    setDraft((d) => ({ ...d, fields: f.saved ? d.fields.map((x) => (x.uid === f.uid ? { ...x, archived: true } : x)) : d.fields.filter((x) => x.uid !== f.uid) }));

  async function save(extra?: { archived: boolean }) {
    setBusy(true);
    setError(null);
    try {
      if (draft.id === null) await createTemplate(toInput(draft));
      else await updateTemplate(draft.id, { ...toInput(draft), ...extra });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the template.");
      setBusy(false);
    }
  }

  const canClimbs = draft.sport === "climbing" && !live.some((f) => f.type === "climbs");
  // One workout per session: a template has one exercises field at most.
  const canExercises = !live.some((f) => f.type === "exercises");

  // The sticky header gets its hairline only once the page has scrolled.
  const sentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry?.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const left = TEMPLATE_NAME_MAX - draft.name.length;
  const title = draft.id === null ? "New template" : "Edit template";
  return (
    <form
      id="template-form"
      className="mx-auto flex max-w-content flex-col gap-5 pb-12"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save();
      }}
    >
      <div ref={sentinel} aria-hidden="true" className="h-px" />
      {/* Sticky, so Cancel, the title and Save stay readable while the page scrolls. */}
      <header
        data-testid="editor-header"
        data-scrolled={scrolled ? "" : undefined}
        className={`sticky top-0 z-20 -mx-4 -mt-5 flex items-center gap-2 border-b bg-canvas px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:-mx-6 sm:px-6 ${
          scrolled ? "border-line" : "border-transparent"
        }`}
      >
        <Button variant="ghost" onClick={onCancel} className="-ml-3 px-3">
          Cancel
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-center text-lg font-bold">{title}</h1>
        <Button type="submit" aria-label="Save template" disabled={!valid || busy} className="-mr-1 px-4">
          {busy ? "Saving" : "Save"}
        </Button>
      </header>

      <div>
        <label htmlFor="template-name" className={LABEL}>
          Name
        </label>
        <input
          id="template-name"
          value={draft.name}
          maxLength={TEMPLATE_NAME_MAX}
          aria-describedby={left <= 5 ? "template-name-count" : undefined}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          className={FIELD}
        />
        {/* Only near the limit. */}
        {left <= 5 && (
          <p id="template-name-count" className="mt-1.5 text-right text-meta text-ink-muted">
            <span className="tabular-nums">
              {draft.name.length}/{TEMPLATE_NAME_MAX}
            </span>
          </p>
        )}
      </div>

      <div>
        <span className={LABEL}>Sport</span>
        {/* A template's sport decides its Dashboard series; the backend keeps it once used. */}
        <Segmented
          label="Sport"
          value={draft.sport}
          onChange={(s) =>
            setDraft((d) => ({
              ...d,
              sport: s,
              fields: s === "climbing" ? d.fields : d.fields.filter((f) => f.type !== "climbs" || f.saved),
            }))
          }
          options={SPORTS.map((s) => ({ value: s, label: SEGMENT_LABEL[s], mark: SPORT_COLOUR[s] }))}
        />
        <p className={HELP}>Always included: date, duration, effort, notes and tags.</p>
      </div>

      {draft.sport === "running" && (
        <fieldset className="flex min-w-0 flex-col">
          <legend className={LABEL}>Running fields to show</legend>
          {(
            [
              ["distance_km", "Distance and pace"],
              ["elevation_m", "Elevation gain"],
            ] as const
          ).map(([k, text]) => (
            <label key={k} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={draft.core_fields.includes(k)}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, core_fields: e.target.checked ? [...d.core_fields, k] : d.core_fields.filter((x) => x !== k) }))
                }
                className="size-5 accent-accent"
              />
              {text}
            </label>
          ))}
        </fieldset>
      )}

      <section aria-labelledby="fields-title">
        <h2 id="fields-title" className="label-caps">
          Fields
        </h2>
        {live.length > 0 && (
          <ul className="mt-1 divide-y divide-line border-y border-line">
            {live.map((f, i) => (
              <FieldCard
                key={f.uid}
                field={f}
                open={open === f.uid}
                first={i === 0}
                last={i === live.length - 1}
                onToggle={() => setOpen((o) => (o === f.uid ? null : f.uid))}
                onChange={(patch) => change(f.uid, patch)}
                onMove={(by) => move(f.uid, by)}
                onRemove={() => remove(f)}
              />
            ))}
          </ul>
        )}
        <button
          type="button"
          onClick={() => sheet.current?.showModal()}
          disabled={live.length >= 20}
          className="mt-1 -ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-bold text-accent disabled:text-faint"
        >
          <PlusIcon size={16} /> Add field
        </button>
        {draft.fields.some((f) => f.archived && f.saved) && (
          <p className={HELP}>
            Archived fields keep the values you logged:{" "}
            {draft.fields
              .filter((f) => f.archived)
              .map((f) => f.label)
              .join(", ")}
            .
          </p>
        )}
      </section>

      <dialog
        ref={sheet}
        aria-labelledby="add-field-title"
        onClick={(e) => e.target === sheet.current && sheet.current?.close()}
        className="glass-sheet m-0 mt-auto w-full max-w-none rounded-t-xl px-4 pt-3 pb-6 text-ink shadow-sheet backdrop:bg-canvas/60 sm:m-auto sm:max-w-md sm:rounded-xl"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 id="add-field-title" className="text-lg font-bold">
            Add a field
          </h2>
          <button type="button" onClick={() => sheet.current?.close()} aria-label="Close" className={iconButton}>
            <CloseIcon size={16} />
          </button>
        </div>
        <ul className="divide-y divide-line">
          {(Object.keys(TYPE_INFO) as FieldType[]).map((t) => (
            <li key={t}>
              <button
                type="button"
                disabled={(t === "climbs" && !canClimbs) || (t === "exercises" && !canExercises)}
                onClick={() => {
                  const f = newField(t);
                  setDraft((d) => ({ ...d, fields: [...d.fields, f] }));
                  setOpen(f.uid);
                  sheet.current?.close();
                }}
                className="flex min-h-14 w-full flex-col justify-center text-left disabled:text-faint"
              >
                <span className="block text-sm font-bold">{TYPE_INFO[t].name}</span>
                <span className="block text-meta text-ink-muted">{TYPE_INFO[t].about}</span>
              </button>
            </li>
          ))}
        </ul>
      </dialog>

      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}
      {draft.id !== null && (
        <Button variant="ghost" disabled={busy} onClick={() => save({ archived: !start.archived })} className="self-start -ml-3">
          {start.archived ? "Restore template" : "Archive template"}
        </Button>
      )}
    </form>
  );
}

/** A field as a row: its name, its type in muted, and up and down (44 px) on
 *  the right. Up is left out on the first row and down on the last, not greyed. */
function FieldCard({
  field: f,
  open,
  first,
  last,
  onToggle,
  onChange,
  onMove,
  onRemove,
}: {
  field: FieldDraft;
  open: boolean;
  first: boolean;
  last: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<FieldDraft>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const info = TYPE_INFO[f.type];
  const name = f.label || info.name;
  return (
    <li>
      <div className="flex items-center gap-1">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-14 min-w-0 flex-1 flex-col justify-center text-left">
          <span className="block truncate font-bold">{name}</span>
          <span className="block truncate text-meta text-ink-muted">
            {info.name}
            {f.unit ? ` · ${f.unit}` : ""}
            {f.required ? " · required" : ""}
          </span>
        </button>
        {first ? (
          <span aria-hidden="true" className="size-11 shrink-0" />
        ) : (
          <button type="button" onClick={() => onMove(-1)} aria-label={`Move ${name} up`} className={iconButton}>
            <ArrowUpIcon size={18} />
          </button>
        )}
        {last ? (
          <span aria-hidden="true" className="size-11 shrink-0" />
        ) : (
          <button type="button" onClick={() => onMove(1)} aria-label={`Move ${name} down`} className={`${iconButton} -mr-2`}>
            <ArrowDownIcon size={18} />
          </button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-4 pb-4">
          <div>
            <label htmlFor={`label-${f.uid}`} className={LABEL}>
              Label
            </label>
            <input id={`label-${f.uid}`} value={f.label} maxLength={40} onChange={(e) => onChange({ label: e.target.value })} className={FIELD} />
          </div>
          <FieldSettings f={f} onChange={onChange} />
          {f.type !== "climbs" && (
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
              Required
              <input type="checkbox" checked={Boolean(f.required)} onChange={(e) => onChange({ required: e.target.checked })} className="size-5 accent-accent" />
            </label>
          )}
          <Button variant="ghost" onClick={onRemove} className="-ml-3 self-start text-danger">
            {f.saved ? "Archive field" : "Remove field"}
          </Button>
        </div>
      )}
    </li>
  );
}

/** Quick picks for a number field's measures (#111), and a custom one. */
const MEASURE_PICKS: { name: string; label: string; decimals: number }[] = [
  { name: "Weight (kg)", label: "kg", decimals: 1 },
  { name: "Reps", label: "reps", decimals: 0 },
  { name: "Seconds", label: "s", decimals: 0 },
  { name: "Sets", label: "sets", decimals: 0 },
];

type MeasureDraft = Measure & { uid: string; saved: boolean };

/** A number field's 1 to 4 measures (#111): name or unit and decimals each, added
 *  from quick picks, moved and removed. A field with one unit keeps its old shape
 *  (unit and decimals) until a second measure is added, so it looks and stores
 *  exactly as before; a saved one then keeps its unit as the PLAIN_MEASURE
 *  measure, where its old numbers belong. A saved measure's unit is fixed. */
function MeasuresSettings({ f, onChange }: { f: FieldDraft; onChange: (patch: Partial<FieldDraft>) => void }) {
  const [uids] = useState(() => new Map<string, string>());
  const uidFor = (key: string, i: number) => {
    const k = key || `new-${i}`;
    if (!uids.has(k)) uids.set(k, uid());
    return uids.get(k)!;
  };
  const list: MeasureDraft[] = f.measures
    ? f.measures.map((m, i) => ({ ...m, uid: uidFor(m.key, i), saved: f.saved && Boolean(m.key) }))
    : // A saved field without a unit may name its first measure; a saved unit is fixed.
      [{ key: f.saved ? PLAIN_MEASURE : "", label: f.unit ?? "", decimals: f.decimals ?? 0, uid: uidFor("", 0), saved: f.saved && Boolean(f.unit) }];

  function set(next: MeasureDraft[]) {
    if (!f.measures && next.length === 1) {
      onChange({ unit: next[0].label, decimals: next[0].decimals });
      return;
    }
    onChange({
      measures: next.map(({ key, label, decimals }) => ({ key, label, decimals })),
      unit: undefined,
      min: undefined,
      max: undefined,
      decimals: undefined,
    });
  }
  const edit = (i: number, patch: Partial<Measure>) => set(list.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const move = (i: number, by: number) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set(next);
  };
  const add = (label: string, decimals: number) =>
    set([...list, { key: "", label, decimals, uid: uidFor("", list.length + uids.size), saved: false }]);
  const taken = new Set(list.map((m) => m.label.trim().toLowerCase()));

  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className={small}>Measures (up to 4). Step 1 takes whole numbers, 0.1 and 0.01 take decimals.</legend>
      {list.map((m, i) => (
        <div key={m.uid} className="flex min-w-0 items-center gap-1">
          <input
            aria-label={`Measure ${i + 1} name or unit`}
            value={m.label}
            maxLength={12}
            placeholder="kg, reps, s…"
            disabled={m.saved}
            onChange={(e) => edit(i, { label: e.target.value })}
            className={`${input} flex-1`}
          />
          <select
            aria-label={`Measure ${i + 1} decimals`}
            value={m.decimals ?? 0}
            onChange={(e) => edit(i, { decimals: Number(e.target.value) })}
            className="min-h-12 w-14 shrink-0 rounded-md bg-elevated px-1 text-base text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {[0, 1, 2].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? "1" : d === 1 ? "0.1" : "0.01"}
              </option>
            ))}
          </select>
          {list.length > 1 && (
            <>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${m.label || "measure"} up`} className={iconButton}>
                <ArrowUpIcon size={18} />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Move ${m.label || "measure"} down`} className={iconButton}>
                <ArrowDownIcon size={18} />
              </button>
              <button type="button" onClick={() => set(list.filter((_, j) => j !== i))} aria-label={`Remove ${m.label || "measure"}`} className={iconButton}>
                <CloseIcon size={16} />
              </button>
            </>
          )}
        </div>
      ))}
      {list.length < 4 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Add a measure">
          {MEASURE_PICKS.map((p) => (
            <button
              key={p.label}
              type="button"
              disabled={taken.has(p.label)}
              onClick={() => add(p.label, p.decimals)}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-control px-3 text-sm font-medium disabled:opacity-40"
            >
              <PlusIcon size={14} /> {p.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => add("", 1)}
            className="inline-flex min-h-11 items-center gap-1 rounded-md border border-dashed border-control px-3 text-sm font-medium text-accent"
          >
            <PlusIcon size={14} /> Custom
          </button>
        </div>
      )}
    </fieldset>
  );
}

/** The type's own settings. Units and the kind of reps are fixed once saved. */
function FieldSettings({ f, onChange }: { f: FieldDraft; onChange: (patch: Partial<FieldDraft>) => void }) {
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v.replace(",", ".")));
  const seg = "min-h-9 flex-1 rounded-sm px-3 text-sm font-medium text-ink-muted aria-checked:bg-accent-soft aria-checked:text-accent disabled:opacity-50";
  switch (f.type) {
    case "number":
      return (
        <div className="flex flex-col gap-3">
          <MeasuresSettings f={f} onChange={onChange} />
          {!f.measures && (
            // Limits belong to a field with one unit; with measures each value only has decimals.
            <div className="grid grid-cols-2 gap-2">
              <label className="text-sm font-medium">
                Lowest
                <input inputMode="decimal" defaultValue={f.min ?? ""} onChange={(e) => onChange({ min: num(e.target.value) })} className={`${input} mt-1`} />
              </label>
              <label className="text-sm font-medium">
                Highest
                <input inputMode="decimal" defaultValue={f.max ?? ""} onChange={(e) => onChange({ max: num(e.target.value) })} className={`${input} mt-1`} />
              </label>
            </div>
          )}
        </div>
      );
    case "select":
      return (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className={small}>Options</legend>
          {(f.options ?? []).map((o, i) =>
            o.archived ? null : (
              <div key={i} className="flex items-center gap-1">
                <input
                  aria-label={`Option ${i + 1}`}
                  value={o.label}
                  maxLength={40}
                  onChange={(e) => onChange({ options: f.options!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                  className={input}
                />
                <button
                  type="button"
                  aria-label={`Remove option ${o.label || i + 1}`}
                  disabled={(f.options ?? []).filter((x) => !x.archived).length <= 2}
                  // A saved option may be in logged values: archive it.
                  onClick={() =>
                    onChange({ options: o.value ? f.options!.map((x, j) => (j === i ? { ...x, archived: true } : x)) : f.options!.filter((_, j) => j !== i) })
                  }
                  className={iconButton}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            ),
          )}
          <button
            type="button"
            disabled={(f.options ?? []).filter((x) => !x.archived).length >= 12}
            onClick={() => onChange({ options: [...(f.options ?? []), { value: "", label: "" }] })}
            className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-accent disabled:opacity-40"
          >
            <PlusIcon size={16} /> Add option
          </button>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            Pick more than one
            <input type="checkbox" checked={Boolean(f.multiple)} disabled={f.saved} onChange={(e) => onChange({ multiple: e.target.checked })} className="size-5 accent-accent" />
          </label>
        </fieldset>
      );
    case "text":
      return (
        <label className="text-sm font-medium">
          Longest answer (characters)
          <input inputMode="numeric" defaultValue={f.max_length ?? 200} onChange={(e) => onChange({ max_length: num(e.target.value) })} className={`${input} mt-1`} />
        </label>
      );
    case "sets":
      return (
        <div className="flex flex-col gap-3">
          <div>
            <span className={small}>Each rep is</span>
            <div role="radiogroup" aria-label="Each rep is" className="flex rounded-full border border-control bg-surface p-1">
              {(["reps", "s"] as const).map((u) => (
                <button key={u} type="button" role="radio" aria-checked={f.reps_unit === u} disabled={f.saved} onClick={() => onChange({ reps_unit: u })} className={seg}>
                  {u === "reps" ? "Reps" : "Seconds"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className={small}>Load</span>
            <div role="radiogroup" aria-label="Load" className="flex rounded-full border border-control bg-surface p-1">
              {(["kg", "lb", null] as const).map((u) => (
                <button key={String(u)} type="button" role="radio" aria-checked={f.load_unit === u} disabled={f.saved} onClick={() => onChange({ load_unit: u })} className={seg}>
                  {u ?? "None"}
                </button>
              ))}
            </div>
          </div>
          {f.load_unit && (
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
              Allow negative load (assisted)
              <input type="checkbox" checked={Boolean(f.load_signed)} onChange={(e) => onChange({ load_signed: e.target.checked })} className="size-5 accent-accent" />
            </label>
          )}
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={small}>Extra columns (up to 2)</legend>
            {(f.extras ?? []).map((c, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-center gap-1">
                <input aria-label={`Column ${i + 1} name`} value={c.label} placeholder="Edge" onChange={(e) => onChange({ extras: f.extras!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} className={input} />
                <input
                  aria-label={`Column ${i + 1} unit`}
                  value={c.unit ?? ""}
                  placeholder="mm"
                  disabled={Boolean(c.key)}
                  maxLength={8}
                  onChange={(e) => onChange({ extras: f.extras!.map((x, j) => (j === i ? { ...x, unit: e.target.value || undefined } : x)) })}
                  className={input}
                />
                <button
                  type="button"
                  aria-label={`Remove column ${c.label || i + 1}`}
                  disabled={Boolean(c.key) && f.saved}
                  onClick={() => onChange({ extras: f.extras!.filter((_, j) => j !== i) })}
                  className={iconButton}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            ))}
            {(f.extras ?? []).length < 2 && (
              <button
                type="button"
                onClick={() => onChange({ extras: [...(f.extras ?? []), { key: "", label: "" }] })}
                className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-accent"
              >
                <PlusIcon size={16} /> Add column
              </button>
            )}
          </fieldset>
        </div>
      );
    case "climbs":
      return <p className="text-sm text-ink-muted">Grade chips with your gyms, as in the built-in Climb form.</p>;
    case "exercises": {
      const shown = (f.options ?? []).filter((x) => !x.archived).length;
      return (
        <div className="flex flex-col gap-3">
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={small}>Exercises, in the order you do them</legend>
            <p className="text-meta text-ink-muted">
              A new name here goes into your{" "}
              <Link href="/exercises" className="font-medium text-accent underline">
                exercises
              </Link>
              , where you rename them and link them to other log forms.
            </p>
            {(f.options ?? []).map((o, i) =>
              o.archived ? null : (
                <div key={i} className="flex items-center gap-1">
                  {o.value ? (
                    // From the library: renamed under Exercises, so every form shows the new name.
                    <span aria-label={`Exercise ${i + 1}`} className={`${input} flex items-center`}>
                      {o.label}
                    </span>
                  ) : (
                    <input
                      aria-label={`Exercise ${i + 1}`}
                      value={o.label}
                      maxLength={40}
                      placeholder={i === 0 ? "Bench press" : ""}
                      onChange={(e) => onChange({ options: f.options!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                      className={input}
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`Remove exercise ${o.label || i + 1}`}
                    // A saved exercise may be in logged workouts: archive it.
                    onClick={() =>
                      onChange({ options: o.value ? f.options!.map((x, j) => (j === i ? { ...x, archived: true } : x)) : f.options!.filter((_, j) => j !== i) })
                    }
                    className={iconButton}
                  >
                    <CloseIcon size={16} />
                  </button>
                </div>
              ),
            )}
            <button
              type="button"
              disabled={shown >= 40}
              onClick={() => onChange({ options: [...(f.options ?? []), { value: "", label: "" }] })}
              className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-accent disabled:opacity-40"
            >
              <PlusIcon size={16} /> Add exercise
            </button>
          </fieldset>
          <div>
            <span className={small}>Load</span>
            <div role="radiogroup" aria-label="Load" className="flex rounded-full border border-control bg-surface p-1">
              {(["kg", "lb", null] as const).map((u) => (
                <button key={String(u)} type="button" role="radio" aria-checked={f.load_unit === u} disabled={f.saved} onClick={() => onChange({ load_unit: u })} className={seg}>
                  {u ?? "None"}
                </button>
              ))}
            </div>
          </div>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            Log RPE for each set
            <input type="checkbox" checked={Boolean(f.rpe)} onChange={(e) => onChange({ rpe: e.target.checked })} className="size-5 accent-accent" />
          </label>
        </div>
      );
    }
    default:
      return null;
  }
}
