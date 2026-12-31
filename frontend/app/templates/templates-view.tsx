"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { BigTitle } from "@/components/big-number";
import { SheetHeader } from "@/components/bottom-sheet";
import { FIELD, HELP, LABEL } from "@/components/field";
import { FormError } from "@/components/form-error";
import { ArrowDownIcon, ArrowUpIcon, ChevronIcon, CloseIcon, PlusIcon, SportGlyph } from "@/components/icons";
import { LeaveQuestion } from "@/components/leave-question";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { RowMenu } from "@/components/row-menu";
import { Segmented } from "@/components/segmented";
import { SettingRow } from "@/components/setting-row";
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
import { useFormBack } from "@/lib/form-back";
import { usePageSwap } from "@/lib/page-swap";
import { SPORT_COLOUR } from "@/lib/today";
import { useModal } from "@/lib/use-modal";

// Log forms (#101, docs/custom-log-forms.md 6.1-6.2, mockups 1 and 2): the
// built-in forms with the user's own by sport (T1 variant A), the starters the
// user doesn't have (Q3), and the editor with up and down buttons (T2 variant A).
// Keys, types and units are fixed once saved (the backend enforces it); used
// fields and templates are archived, never deleted.

/** Matches forms.TEMPLATE_NAME_MAX: one line in the Log form's picker. */
const TEMPLATE_NAME_MAX = 24;
/** The sport segments in the editor: short, so four fit at 375 px. */
const SEGMENT_LABEL: Record<Sport, string> = { running: "Run", climbing: "Climbing", strength: "Strength", other: "Other" };
const BUILT_IN: Record<Sport, string> = {
  running: "Distance · Elevation",
  climbing: "Climbs",
  strength: "Core fields only",
  other: "Core fields only",
};
const TYPE_INFO: Record<FieldType, { name: string; about: string }> = {
  number: { name: "Number", about: "One value with a unit: kg, mm, s, km, %" },
  select: { name: "Select", about: "Pick one or several from your options" },
  boolean: { name: "Yes or no", about: "A switch, e.g. “Any finger pain?”" },
  text: { name: "Text", about: "A short note in its own field" },
  sets: { name: "Sets × reps × load", about: "Rows of sets, reps or seconds, load and up to 2 extra columns" },
  climbs: { name: "Climbs", about: "Grade chips with your gyms. Climb forms only" },
  exercises: { name: "Exercises", about: "Your exercise list. Logging opens a workout screen with a row per set" },
};

type FieldDraft = TemplateField & { uid: string; saved: boolean };
type Draft = { id: number | null; name: string; sport: Sport; core_fields: Template["core_fields"]; fields: FieldDraft[]; archived: boolean };

let uidCount = 0;
const uid = () => `f${++uidCount}`;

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
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const page = usePageSwap<HTMLDivElement & HTMLFormElement>(draft !== null);

  const load = useCallback((signal?: AbortSignal) => {
    getTemplates(signal)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e) => {
        if (!signal?.aborted) setError({ offline: e instanceof ApiError && e.status === null, message: e instanceof ApiError ? e.message : "Couldn't load your log forms." });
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
        ref={page}
        start={draft}
        onClose={() => setDraft(null)}
        onSaved={() => load()}
      />
    );
  }

  const live = data?.templates.filter((t) => !t.archived) ?? [];
  const archived = data?.templates.filter((t) => t.archived) ?? [];
  const owned = new Set(data?.templates.map((t) => t.name.trim().toLowerCase()));
  const starters = data?.starters.filter((s) => !owned.has(s.name.toLowerCase())) ?? [];
  return (
    <div ref={page} tabIndex={-1} className="mx-auto flex max-w-content flex-col gap-6 pb-12 outline-none">
      <div>
        <PageHeader title="Log forms" back="/you" />
        <div className="mt-3">
          <BigTitle as="p">What you fill in after a session</BigTitle>
        </div>
      </div>
      {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
      {!data && !error && (
        <div className="divide-y divide-line border-t border-line-strong" aria-label="Loading your log forms">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-4 py-5">
              <Skeleton className="size-7" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            </div>
          ))}
        </div>
      )}
      {data && (
        <LineSection label="Yours">
          <ul className="-mt-2 divide-y divide-line">
            {SPORTS.flatMap((sport) => [
              <li key={sport} className={ROW}>
                <FormName sport={sport} name={sportName({ sport })} tag="Built-in" about={BUILT_IN[sport]} />
                <RowMenu
                  label={`More: ${sportName({ sport })}`}
                  items={[{ label: "Duplicate", onSelect: () => setDraft({ ...builtInDraft(sport), name: `${sportName({ sport })} copy` }) }]}
                />
              </li>,
              ...live
                .filter((t) => t.sport === sport)
                .map((t) => (
                  <li key={t.id} className={ROW}>
                    <button type="button" onClick={() => setDraft(toDraft(t))} className="flex min-h-19 min-w-0 flex-1 items-center gap-2 text-left">
                      <FormName sport={sport} name={t.name} about={summary(t.fields)} />
                      <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
                    </button>
                    <RowMenu label={`More: ${t.name}`} items={[{ label: "Duplicate", onSelect: () => setDraft(toDraft(t, true)) }]} />
                  </li>
                )),
            ])}
          </ul>
        </LineSection>
      )}
      {starters.length > 0 && <Starters starters={starters} onAdded={() => load()} />}
      {data && (
        <LineSection label="Also on a form" side>
          <p>Date, duration, effort, notes and tags are always there, so load stays minutes × effort.</p>
          <SettingRow href="/gyms" label="Gyms" />
        </LineSection>
      )}
      {archived.length > 0 && (
        <details className="border-t border-line-strong pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-ink-muted">Archived ({archived.length})</summary>
          <ul className="divide-y divide-line">
            {archived.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => setDraft(toDraft(t))} className="flex min-h-19 w-full items-center gap-2 text-left">
                  <FormName sport={t.sport} name={t.name} about={summary(t.fields)} />
                  <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {data && (
        <Button className="w-full" onClick={() => setDraft(builtInDraft("other"))}>
          Make your own form
        </Button>
      )}
    </div>
  );
}

const ROW = "flex min-h-22 items-center gap-2";
const SPORT_INK: Record<Sport, string> = { running: "text-run", climbing: "text-climb", strength: "text-ink-muted", other: "text-ink-muted" };

/** A form in a list: its sport's icon, its name and what it asks for. With large text
 *  the icon goes above the name, so the name has the row. */
function FormName({ sport, name, tag, about }: { sport: Sport; name: string; tag?: string; about: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 py-3">
      <span className={`shrink-0 ${SPORT_INK[sport]}`}>
        <SportGlyph sport={sport} size={28} />
      </span>
      <span className="min-w-0 flex-1 basis-32 [overflow-wrap:anywhere]">
        <span className="line-clamp-4 text-xl">
          {name}
          {tag && (
            <>
              {" "}
              <span className="text-meta text-ink-muted">{tag}</span>
            </>
          )}
        </span>{" "}
        <span className="line-clamp-4 text-meta text-ink-muted">{about}</span>
      </span>
    </span>
  );
}

/** Ready forms the user doesn't have (Q3): pick some, and each becomes their own. */
function Starters({ starters, onAdded }: { starters: { name: string; sport: Sport }[]; onAdded: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await addStarters(picked);
      setPicked([]);
      onAdded();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The forms were not added. Try again.");
    }
    setBusy(false);
  }

  return (
    <LineSection label="Ready to add">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
        {starters.map((s) => (
          <Button
            key={s.name}
            variant="outline"
            aria-pressed={picked.includes(s.name)}
            onClick={() => setPicked((p) => (p.includes(s.name) ? p.filter((x) => x !== s.name) : [...p, s.name]))}
            className="aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent aria-pressed:hover:bg-accent"
          >
            {s.name}
          </Button>
        ))}
      </div>
      {error && <FormError className="mt-3">{error}</FormError>}
      {picked.length > 0 && (
        <Button variant="outline" className="mt-3 w-full" disabled={busy} onClick={add}>
          {busy ? "Adding…" : `Add ${picked.length}`}
        </Button>
      )}
    </LineSection>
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

function TemplateEditor({ start, onClose, onSaved, ref }: { start: Draft; onClose: () => void; onSaved: () => void; ref: Ref<HTMLFormElement> }) {
  const [draft, setDraft] = useState<Draft>(start);
  const way = useFormBack({ dirty: JSON.stringify(draft) !== JSON.stringify(start), onClose });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [adding, setAdding] = useState(false);
  // The question about what is not saved would be behind the sheet.
  const closed = useModal(sheet, adding && !way.asking, () => setAdding(false));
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
      way.close();
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The log form was not saved. Try again.");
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
  const title = draft.id === null ? "New log form" : "Edit log form";
  return (
    <form
      id="template-form"
      ref={ref}
      tabIndex={-1}
      // What the keyboard reaches going up stops under the header, not behind it.
      className="@container mx-auto flex max-w-content flex-col gap-4 pb-12 outline-none [&>:not(header)_:is(a,button,input,select)]:scroll-mt-24"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save();
      }}
    >
      <div ref={sentinel} aria-hidden="true" className="h-px" />
      {/* Sticky, so Cancel, the title and Save stay readable while the page scrolls. Text so
          large that they need two rows would cover a low screen: then it scrolls away. */}
      <header
        data-testid="editor-header"
        data-scrolled={scrolled ? "" : undefined}
        className={`top-0 z-20 @min-[12rem]:sticky -mx-5 -mt-4 flex flex-wrap items-center gap-2 border-b bg-canvas px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:-mx-6 sm:px-6 ${
          scrolled ? "border-line" : "border-transparent"
        }`}
      >
        <Button variant="text" onClick={way.cancel} className="-ml-3 px-3">
          Cancel
        </Button>
        <h1 className="min-w-min flex-1 text-center text-lg leading-6 font-semibold">{title}</h1>
        <Button type="submit" aria-label="Save form" disabled={!valid || busy} className="-mr-1 ml-auto px-4 py-3">
          {busy ? "Saving…" : "Save"}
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
          <p id="template-name-count" className="mt-1 text-right text-meta text-ink-muted">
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
                className="size-5 shrink-0 accent-accent"
              />
              {text}
            </label>
          ))}
        </fieldset>
      )}

      <section aria-labelledby="fields-title" className="mt-2 border-t border-line-strong pt-3">
        <h2 id="fields-title" className="section-label">
          Fields
        </h2>
        {live.length > 0 && (
          <ul className="mt-2 divide-y divide-line border-b border-line">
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
        <Button variant="outline" onClick={() => setAdding(true)} disabled={live.length >= 20} className="mt-3 w-full">
          <PlusIcon size={18} /> Add field
        </Button>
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
        onClose={closed}
        onClick={(e) => e.target === sheet.current && setAdding(false)}
        className="m-0 mt-auto w-full max-w-none rounded-t-bubble border-t border-line-strong bg-elevated px-4 pt-3 pb-6 text-ink shadow-sheet backdrop:bg-canvas/40 sm:m-auto sm:max-w-md sm:rounded-lg"
      >
        <SheetHeader id="add-field-title" title="Add a field" onClose={() => setAdding(false)} />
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
                  setAdding(false);
                }}
                className="flex min-h-14 w-full flex-col justify-center py-2 text-left disabled:text-faint [&:enabled>span+span]:text-ink-muted"
              >
                <span className="block text-lg">{TYPE_INFO[t].name}</span>
                <span className="block text-meta">{TYPE_INFO[t].about}</span>
              </button>
            </li>
          ))}
        </ul>
      </dialog>

      {error && (
        <FormError>{error}</FormError>
      )}
      {draft.id !== null && (
        <Button variant="text" disabled={busy} onClick={() => save({ archived: !start.archived })} className="self-start -ml-3">
          {start.archived ? "Restore form" : "Archive form"}
        </Button>
      )}
      {way.asking && <LeaveQuestion onLeave={way.close} onKeep={way.keep} />}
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
      {/* Large text: the arrows go under the name, so the name has the row. */}
      <div className="flex flex-wrap items-center gap-x-1">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-16 min-w-0 flex-1 basis-36 flex-col justify-center py-2 text-left">
          <span className="line-clamp-2 text-lg [overflow-wrap:anywhere]">{name}</span>
          <span className="line-clamp-3 text-meta text-ink-muted">
            {info.name}
            {f.unit ? ` · ${f.unit}` : ""}
            {f.required ? " · required" : ""}
          </span>
        </button>
        <span className="ml-auto flex gap-1">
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
        </span>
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
            <label className="flex min-h-11 items-center justify-between gap-3">
              Required
              <input type="checkbox" checked={Boolean(f.required)} onChange={(e) => onChange({ required: e.target.checked })} className="size-5 shrink-0 accent-accent" />
            </label>
          )}
          <Button variant="danger" onClick={onRemove} className="-ml-3 self-start">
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
      <legend className={LABEL}>Measures (up to 4). Step 1 takes whole numbers, 0.1 and 0.01 take decimals.</legend>
      {list.map((m, i) => (
        <div key={m.uid} className="flex min-w-0 flex-wrap items-center gap-1">
          <input
            aria-label={`Measure ${i + 1} name or unit`}
            value={m.label}
            maxLength={12}
            placeholder="kg, reps, s…"
            disabled={m.saved}
            onChange={(e) => edit(i, { label: e.target.value })}
            className={`${FIELD} flex-1 basis-28`}
          />
          <select
            aria-label={`Measure ${i + 1} decimals`}
            value={m.decimals ?? 0}
            onChange={(e) => edit(i, { decimals: Number(e.target.value) })}
            className={`${FIELD} max-w-28 shrink-0 basis-24`}
          >
            {[0, 1, 2].map((d) => (
              <option key={d} value={d}>
                {d === 0 ? "1" : d === 1 ? "0.1" : "0.01"}
              </option>
            ))}
          </select>
          {list.length > 1 && (
            <span className="ml-auto flex">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${m.label || "measure"} up`} className={iconButton}>
                <ArrowUpIcon size={18} />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Move ${m.label || "measure"} down`} className={iconButton}>
                <ArrowDownIcon size={18} />
              </button>
              <button type="button" onClick={() => set(list.filter((_, j) => j !== i))} aria-label={`Remove ${m.label || "measure"}`} className={iconButton}>
                <CloseIcon size={16} />
              </button>
            </span>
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
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-control px-3 text-meta font-medium disabled:border-line disabled:text-faint"
            >
              <PlusIcon size={14} /> {p.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => add("", 1)}
            className="inline-flex min-h-11 items-center gap-1 rounded-md border border-control px-3 text-meta font-medium"
          >
            <PlusIcon size={14} /> Custom
          </button>
        </div>
      )}
    </fieldset>
  );
}

/** kg, lb or no load. Fixed once the field is saved. */
function LoadUnit({ f, onChange }: { f: FieldDraft; onChange: (patch: Partial<FieldDraft>) => void }) {
  return (
    <div>
      <span className={LABEL}>Load</span>
      <Segmented
        label="Load"
        value={f.load_unit ?? "none"}
        disabled={f.saved}
        onChange={(u) => onChange({ load_unit: u === "none" ? null : u })}
        options={[
          { value: "kg", label: "kg" },
          { value: "lb", label: "lb" },
          { value: "none", label: "None" },
        ]}
      />
    </div>
  );
}

/** The type's own settings. Units and the kind of reps are fixed once saved. */
function FieldSettings({ f, onChange }: { f: FieldDraft; onChange: (patch: Partial<FieldDraft>) => void }) {
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v.replace(",", ".")));
  switch (f.type) {
    case "number":
      return (
        <div className="flex flex-col gap-3">
          <MeasuresSettings f={f} onChange={onChange} />
          {!f.measures && (
            // Limits belong to a field with one unit; with measures each value only has decimals.
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
              <label className="section-label min-w-0">
                Lowest
                <input inputMode="decimal" defaultValue={f.min ?? ""} onChange={(e) => onChange({ min: num(e.target.value) })} className={`${FIELD} mt-1`} />
              </label>
              <label className="section-label min-w-0">
                Highest
                <input inputMode="decimal" defaultValue={f.max ?? ""} onChange={(e) => onChange({ max: num(e.target.value) })} className={`${FIELD} mt-1`} />
              </label>
            </div>
          )}
        </div>
      );
    case "select":
      return (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className={LABEL}>Options</legend>
          {(f.options ?? []).map((o, i) =>
            o.archived ? null : (
              <div key={i} className="flex items-center gap-1">
                <input
                  aria-label={`Option ${i + 1}`}
                  value={o.label}
                  maxLength={40}
                  onChange={(e) => onChange({ options: f.options!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                  className={FIELD}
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
            className="inline-flex min-h-11 items-center gap-1 self-start font-medium text-ink disabled:text-faint"
          >
            <PlusIcon size={16} /> Add option
          </button>
          <label className="flex min-h-11 items-center justify-between gap-3">
            Pick more than one
            <input type="checkbox" checked={Boolean(f.multiple)} disabled={f.saved} onChange={(e) => onChange({ multiple: e.target.checked })} className="size-5 shrink-0 accent-accent" />
          </label>
        </fieldset>
      );
    case "text":
      return (
        <label className="section-label min-w-0">
          Longest answer (characters)
          <input inputMode="numeric" defaultValue={f.max_length ?? 200} onChange={(e) => onChange({ max_length: num(e.target.value) })} className={`${FIELD} mt-1`} />
        </label>
      );
    case "sets":
      return (
        <div className="flex flex-col gap-3">
          <div>
            <span className={LABEL}>Each rep is</span>
            <Segmented
              label="Each rep is"
              value={f.reps_unit ?? null}
              disabled={f.saved}
              onChange={(reps_unit) => onChange({ reps_unit })}
              options={[
                { value: "reps", label: "Reps" },
                { value: "s", label: "Seconds" },
              ]}
            />
          </div>
          <LoadUnit f={f} onChange={onChange} />
          {f.load_unit && (
            <label className="flex min-h-11 items-center justify-between gap-3">
              Allow negative load (assisted)
              <input type="checkbox" checked={Boolean(f.load_signed)} onChange={(e) => onChange({ load_signed: e.target.checked })} className="size-5 shrink-0 accent-accent" />
            </label>
          )}
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={LABEL}>Extra columns (up to 2)</legend>
            {(f.extras ?? []).map((c, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] items-center gap-1">
                <input aria-label={`Column ${i + 1} name`} value={c.label} placeholder="Edge" onChange={(e) => onChange({ extras: f.extras!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} className={FIELD} />
                <input
                  aria-label={`Column ${i + 1} unit`}
                  value={c.unit ?? ""}
                  placeholder="mm"
                  disabled={Boolean(c.key)}
                  maxLength={8}
                  onChange={(e) => onChange({ extras: f.extras!.map((x, j) => (j === i ? { ...x, unit: e.target.value || undefined } : x)) })}
                  className={FIELD}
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
                className="inline-flex min-h-11 items-center gap-1 self-start font-medium text-ink"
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
            <legend className={LABEL}>Exercises, in the order you do them</legend>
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
                    <span aria-label={`Exercise ${i + 1}`} className={`${FIELD} flex items-center`}>
                      {o.label}
                    </span>
                  ) : (
                    <input
                      aria-label={`Exercise ${i + 1}`}
                      value={o.label}
                      maxLength={40}
                      placeholder={i === 0 ? "Bench press" : ""}
                      onChange={(e) => onChange({ options: f.options!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                      className={FIELD}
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
              className="inline-flex min-h-11 items-center gap-1 self-start font-medium text-ink disabled:text-faint"
            >
              <PlusIcon size={16} /> Add exercise
            </button>
          </fieldset>
          <LoadUnit f={f} onChange={onChange} />
          <label className="flex min-h-11 items-center justify-between gap-3">
            Log RPE for each set
            <input type="checkbox" checked={Boolean(f.rpe)} onChange={(e) => onChange({ rpe: e.target.checked })} className="size-5 shrink-0 accent-accent" />
          </label>
        </div>
      );
    }
    default:
      return null;
  }
}
