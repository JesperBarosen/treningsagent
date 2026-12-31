"use client";

import Link from "@/components/app-link";
import { type CSSProperties, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SheetHeader } from "@/components/bottom-sheet";
import { DateInput } from "@/components/date-input";
import { DotSlider } from "./dot-slider";
import { FormError } from "@/components/form-error";
import { climbLabel, GradeDot, triesWord } from "@/components/grade";
import { BoltIcon, CheckIcon, ChevronIcon, CloseIcon, MinusIcon, PinIcon, PlusIcon } from "@/components/icons";
import { FIELD, LABEL, TEXTAREA } from "@/components/field";
import { LeadField, SideField } from "@/components/number-field";
import { Segmented } from "@/components/segmented";
import { Button, Skeleton } from "@/components/states";
import {
  ApiError,
  climbInput,
  FONT_GRADES,
  getGyms,
  getTemplates,
  GRADES,
  V_GRADES,
  type Template,
  type TemplateInput,
  updateTemplate,
  type Climb,
  type Grade,
  type GradeSystem,
  type Gym,
  type Session,
  TAG_LABELS,
  TAGS,
  type SessionInput,
  type Sport,
  type Tag,
} from "@/lib/api";
import { keepClearOfBar } from "@/lib/keep-clear";
import { SENSITIVE } from "@/lib/discreet";
import { EFFORT_ENDS, effortWord } from "@/lib/effort";
import { climbOutcome, dayLabel, formatPace, parseDay } from "@/lib/format";
import { useKeyboardInset } from "@/lib/keyboard-inset";
import { checkValues, cleanValues } from "@/lib/form-values";
import { activeColours, startGym } from "@/lib/grades";
import { shortTime } from "@/lib/plan-numbers";
import { savedWorkouts } from "@/lib/sets";
import { useModal } from "@/lib/use-modal";
import { TemplateFields, type FormValues } from "./template-fields";

type Style = Climb["style"];
type FormClimb = {
  grade: Grade;
  style: Style;
  sent: boolean;
  attempts: number | null;
  /** Unset for a "My gym" colour picked before the gyms loaded. */
  grade_system?: GradeSystem;
  gym_id?: number | null;
  colour?: string | null;
};

const STYLES: { value: Style; label: string }[] = [
  { value: "boulder", label: "Boulder" },
  { value: "kilter", label: "Kilter" },
  { value: "rope", label: "Rope" },
];

export const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local

const noSubscribe = () => () => {};

/** Today's date, read only in the browser. The server and the prerender see
 *  "" so the date is never frozen into the page at build time (with
 *  cacheComponents, reading the clock during a prerender is an error). */
function useToday(): string {
  return useSyncExternalStore(noSubscribe, today, () => "");
}

/** Tapping a climb row: not sent -> sent -> flash -> not sent. A flash is a
 *  send in one attempt, the same rule the backend and the chips use. */
export function nextOutcome(c: FormClimb): FormClimb {
  switch (climbOutcome(c)) {
    case "tried":
      // A send that isn't a flash took at least 2 attempts (1 would be a flash), so
      // the count starts there instead of going blank (#111: it showed "–", and −
      // then made it a flash).
      return {
        ...c,
        sent: true,
        attempts: c.attempts && c.attempts > 1 ? c.attempts : 2,
      };
    case "sent":
      return { ...c, sent: true, attempts: 1 };
    case "flash":
      return { ...c, sent: false, attempts: 1 };
  }
}

const field = FIELD;
const label = LABEL;
/** A part of the form: under a thin line, as everywhere in the app. */
const SECTION = "border-t border-line-strong pt-3";
/** The log form behind the Strength tile: the first strength one with exercises. */
function strengthFormOf(templates: Template[]): Template | null {
  return templates.find((t) => t.sport === "strength" && !t.archived && t.fields.some((f) => f.type === "exercises" && !f.archived)) ?? null;
}

/** The three big choices; the other log forms are under them. */
const MAIN_SPORTS: { value: Sport; label: string }[] = [
  { value: "running", label: "Run" },
  { value: "climbing", label: "Climb" },
  { value: "strength", label: "Strength" },
];
const choice =
  "inline-flex min-w-0 items-center justify-center rounded-md border border-control font-medium text-ink aria-checked:border-accent aria-checked:bg-accent aria-checked:text-on-accent";
/** What the title calls each sport, and what Save saves. */
const SPORT_WORD: Record<Sport, string> = { running: "Run", climbing: "Climb", strength: "Strength", other: "Other" };
const SAVE_WORD: Record<Sport, string> = { running: "run", climbing: "climb", strength: "workout", other: "session" };
/** Two equal columns that can shrink below their content's width. */
const pair = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] max-[23.375rem]:grid-cols-1 gap-3";

/** The session sheet's sticky bar covers the bottom of the sheet: tell the
 *  sheet, so a control that gets focus is scrolled clear of it. Measured, since
 *  the bar grows with an error and the safe area. */
function keepClearOfSheetBar(bar: HTMLDivElement) {
  const sheet = bar.closest("dialog");
  if (!sheet) return;
  const pad = () => {
    sheet.style.scrollPaddingBottom = `${bar.offsetHeight}px`;
  };
  pad();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(pad);
  observer?.observe(bar);
  return () => {
    observer?.disconnect();
    sheet.style.scrollPaddingBottom = "";
  };
}

/** The browser only brings a text box's caret into view, which can leave the
 *  rest of the box under the sheet's bar. */
function showWholeTextBox({ target }: React.FocusEvent) {
  if (target instanceof HTMLTextAreaElement) target.scrollIntoView?.({ block: "nearest" });
}

/** The Log form. Without `session` it logs a new one; with `session` and
 *  `editing` it edits that session; with `session` alone it starts as a copy
 *  of it dated today ("repeat last session"). */
export function SessionForm({
  session,
  editing = false,
  keepDate = false,
  onSubmit,
  onCancel,
  stickySubmit = false,
  onSportChange,
  onTitle,
  startWorkout = false,
}: {
  session?: Session;
  editing?: boolean;
  /** Prefill the date from `session` too (a chat draft), instead of today. */
  keepDate?: boolean;
  /** "not-saved": nothing was stored, and the form stays as it is. */
  onSubmit: (input: SessionInput) => Promise<void | "not-saved">;
  onCancel?: () => void;
  /** Keep the save button in view. `true` is the Log page: above the tab bar
   *  and the keyboard. `"sheet"` is the bottom of the session sheet. */
  stickySubmit?: boolean | "sheet";
  /** Told when the sport changes (a planned run logged as a climb no longer counts for it). */
  onSportChange?: (sport: Sport) => void;
  /** "Run, today": what is being logged, for the page's title; null before a choice. */
  onTitle?: (title: string | null) => void;
  /** The Log page: a log form with exercises opens the workout screen when picked. */
  startWorkout?: boolean;
}) {
  const keyboardInset = useKeyboardInset();
  const [sport, setSport] = useState<Sport | null>(session?.sport ?? null);
  const todayIso = useToday();
  // null means "today", resolved after mount; editing (and a reviewed chat draft,
  // `keepDate`) keeps the session's own date.
  const [pickedDate, setDate] = useState<string | null>((editing || keepDate) && session ? session.date : null);
  const date = pickedDate ?? todayIso;
  // A planned session's target may have no duration (#132): the field starts empty.
  const [duration, setDuration] = useState(session?.duration_min != null ? String(session.duration_min) : "");
  const [distance, setDistance] = useState(session?.distance_km ? String(session.distance_km) : "");
  const [elevation, setElevation] = useState(session?.elevation_m != null ? String(session.elevation_m) : "");
  const [effort, setEffort] = useState(session?.effort ?? 5);
  const [notes, setNotes] = useState(session?.notes ?? "");
  const [tags, setTags] = useState<Tag[]>(session?.tags ?? []);
  const [style, setStyle] = useState<Style>(session?.climbs?.[0]?.style ?? "boulder");
  const [climbs, setClimbs] = useState<FormClimb[]>(
    (session?.climbs ?? []).map(({ grade, style, sent, attempts, grade_system, gym_id, colour }) => ({
      grade,
      style,
      sent,
      // A send with no count (a coach draft, or a repeated old session) starts at
      // 2 like a tapped one, instead of "–" (#123). An edit keeps what was saved.
      attempts: attempts ?? (sent && !editing ? 2 : null),
      grade_system,
      gym_id,
      colour,
    })),
  );
  // Templates (#101): picked as tiles next to the sports (T4 variant A). An
  // edit starts with the session's own template, archived or not.
  const [templates, setTemplates] = useState<Template[]>([]);
  // Until the templates arrive, a placeholder tile shows where they will be,
  // and the "Make a log form" hint waits, so it doesn't flash for users who have one.
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [templateId, setTemplateId] = useState<number | null>(session?.template_id ?? null);
  const isNew = session === undefined;
  const [values, setValues] = useState<FormValues>(session?.custom_values ?? {});
  // Workouts put aside with Save in the workout screen, offered at the top of Log.
  const [saved, setSaved] = useState<ReturnType<typeof savedWorkouts>>([]);
  useEffect(() => {
    const ctrl = new AbortController();
    getTemplates(ctrl.signal)
      .then((r) => {
        setTemplates(r.templates);
        if (isNew) setSaved(savedWorkouts(Date.now()));
      })
      .catch(() => {}) // without templates the form is the built-in one, as before
      .finally(() => {
        if (!ctrl.signal.aborted) setTemplatesLoaded(true);
      });
    return () => ctrl.abort();
  }, [isNew]);
  const template = templates.find((t) => t.id === templateId) ?? null;
  const picker = templates.filter((t) => !t.archived || t.id === templateId);
  // The Strength tile: the first strength log form with exercises (the workout screen).
  const strengthForm = strengthFormOf(picker);
  // Strength tapped before the log forms were drawn: it becomes the workout form.
  if (isNew && strengthForm && sport === "strength" && templateId === null) setTemplateId(strengthForm.id);
  const forms = picker.filter((t) => t.id !== strengthForm?.id);
  // "Other" without a log form only for a session that already is one.
  const showOther = session?.sport === "other";
  function pickSport(s: Sport) {
    setSport(s);
    onSportChange?.(s);
    setTemplateId(null);
  }
  function pickTemplate(t: Template) {
    setSport(t.sport);
    onSportChange?.(t.sport);
    if (templateId !== t.id) setValues(session?.template_id === t.id ? (session.custom_values ?? {}) : {});
    setTemplateId(t.id);
  }
  /** A new exercise typed in the workout's search: saved to the log form, then picked. */
  async function addExercise(t: Template, fieldKey: string, name: string): Promise<string> {
    const fields = t.fields.map((f) => (f.key === fieldKey ? { ...f, options: [...(f.options ?? []), { value: "", label: name }] } : f));
    const input = fields.map((f) => ({ ...f, options: f.options?.map((o) => (o.value ? o : { label: o.label })) }));
    const saved = await updateTemplate(t.id, { name: t.name, sport: t.sport, core_fields: t.core_fields, fields: input as TemplateInput["fields"] });
    setTemplates((ts) => ts.map((x) => (x.id === saved.id ? saved : x)));
    const field = saved.fields.find((f) => f.key === fieldKey);
    const made = field?.options?.find((o) => o.label === name && !o.archived);
    if (!made) throw new Error("not saved");
    return made.value;
  }
  const valueProblem = template
    ? checkValues(template, cleanValues(values), session?.template_id === template.id ? session.custom_values : {})
    : null;
  const core = (name: "distance_km" | "elevation_m") => !templateId || (template?.core_fields.includes(name) ?? false);
  const climbsShown =
    sport === "climbing" && (!templateId || (template?.fields.some((f) => f.type === "climbs") ?? false));

  // Gyms (#99): the gym starts as the session's own, else the last one used.
  const [gyms, setGyms] = useState<Gym[]>([]);
  const [gymId, setGymId] = useState<number | null>(null);
  const [outdoors, setOutdoors] = useState(false);
  const gymsLoaded = useRef(false);
  const firstSystem = session?.climbs?.find((c) => c.grade_system)?.grade_system ?? "gym";
  const [system, setSystem] = useState<GradeSystem>(firstSystem);
  useEffect(() => {
    if (sport !== "climbing") return;
    const ctrl = new AbortController();
    getGyms(ctrl.signal)
      .then(({ gyms: all, last_gym_id }) => {
        const live = all.filter((g) => !g.archived);
        setGyms(live);
        // Again when the page comes back from Gyms: what the user chose stays.
        setGymId((id) => (live.some((g) => g.id === id) ? id : (startGym(live, last_gym_id, session?.climbs)?.id ?? null)));
        const first = !gymsLoaded.current;
        if (live.length) gymsLoaded.current = true;
        if (first && live.length && firstSystem !== "gym" && !session?.climbs?.some((c) => c.gym_id != null)) {
          setOutdoors(true);
        }
      })
      .catch(() => {}); // without gyms the form offers My gym's colours, as before
    return () => ctrl.abort();
  }, [sport, session?.climbs, firstSystem]);
  const gym = gyms.find((g) => g.id === gymId) ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const minutes = Number(duration);
  const km = Number(distance.replace(",", "."));
  const durationOk = Number.isInteger(minutes) && minutes > 0;
  const distanceOk = distance === "" || km > 0;
  const metres = Number(elevation);
  const elevationOk = elevation === "" || (Number.isInteger(metres) && metres >= 0);
  const valid =
    sport !== null &&
    date !== "" &&
    durationOk &&
    distanceOk &&
    (sport !== "running" || elevationOk) &&
    (templateId === null || (template !== null && valueProblem === null));
  const leadsKm = sport === "running" && core("distance_km");
  const lead = stickySubmit === "sheet" ? "sheet" : "page";
  const pace = leadsKm && durationOk && km > 0 ? formatPace(minutes / km) : null;

  const day = date && todayIso ? dayLabel(date, parseDay(todayIso)) : "";
  const title = sport && [template?.name ?? SPORT_WORD[sport], /^(Today|Yesterday)$/.test(day) ? day.toLowerCase() : day].filter(Boolean).join(", ");
  useEffect(() => onTitle?.(title), [onTitle, title]);

  // The chosen one is in view when the choices become one row.
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = choices.current;
    const on = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (row && on) row.scrollLeft = on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [sport, templateId, templatesLoaded]);

  const updateClimb = (i: number, f: (c: FormClimb) => FormClimb) =>
    setClimbs((cs) => cs.map((c, j) => (j === i ? f(c) : c)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || !sport) return;
    const input: SessionInput = {
      sport,
      date,
      duration_min: minutes,
      effort,
      notes: notes.trim() || null,
    };
    if (sport === "running" && distance !== "" && core("distance_km")) input.distance_km = km;
    // A chat draft's elevation survives "Review in Log form" (#84).
    if (sport === "running" && elevation !== "" && core("elevation_m")) input.elevation_m = metres;
    if (climbsShown) input.climbs = climbs.map(climbInput);
    if (template) {
      input.template_id = template.id;
      input.values = cleanValues(values);
    } else if (session?.template_id != null) {
      input.template_id = null; // an edit back to the built-in form
    }
    // Only when used: [] is sent to clear tags a session already had.
    if (tags.length || session?.tags?.length) input.tags = tags;
    setBusy(true);
    setError(null);
    try {
      if ((await onSubmit(input)) === "not-saved") setBusy(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save the session.");
      setBusy(false);
    }
  }

  const climbsField = (
    <ClimbsField
      style={style}
      onStyle={setStyle}
      climbs={climbs}
      onAdd={({ grade, colour }) =>
        setClimbs((cs) => [
          ...cs,
          {
            grade,
            style,
            sent: false,
            attempts: 1,
            colour,
            // Before the gyms load, a colour goes to the backend's default gym.
            ...(system !== "gym" || gym
              ? {
                  grade_system: system,
                  gym_id: outdoors ? null : (gym?.id ?? null),
                }
              : {}),
          },
        ])
      }
      gyms={gyms}
      gym={gym}
      system={system}
      outdoors={outdoors}
      onGym={(g) => {
        setOutdoors(g === null);
        if (g) setGymId(g.id);
        if (g === null && system === "gym") setSystem("v");
        if (g !== null) setSystem("gym");
      }}
      onSystem={setSystem}
      onCycle={(i) => updateClimb(i, nextOutcome)}
      onAttempts={(i, delta) =>
        updateClimb(i, (c) => ({
          ...c,
          // A send keeps at least 2 attempts: − never turns it into a flash silently.
          attempts: Math.max(climbOutcome(c) === "sent" ? 2 : 1, (c.attempts ?? (c.sent ? 2 : 1)) + delta),
        }))
      }
      onRemove={(i) => setClimbs((cs) => cs.filter((_, j) => j !== i))}
    />
  );

  const savedForms = saved
    .map((w) => ({ ...w, t: templates.find((t) => t.id === w.templateId && !t.archived) }))
    .filter((w) => w.t && templateId === null);
  const errorAlert = error && (
    <FormError key={error} className="w-full">
      {error}
    </FormError>
  );
  return (
    <form
      onSubmit={submit}
      onFocus={stickySubmit === "sheet" ? showWholeTextBox : undefined}
      className="flex flex-col gap-5"
      noValidate
    >
      {savedForms.map(({ t, done, total }) => (
        <div key={t!.id} role="status" className="flex flex-wrap items-center gap-3 border-t border-line-strong pt-3">
          <p className="min-w-0 flex-1 basis-40">
            <span className="font-semibold">Saved workout: {t!.name}.</span>{" "}
            <span className="tabular-nums">
              {done} of {total} sets ticked
            </span>
          </p>
          <Button variant="outline" onClick={() => pickTemplate(t!)}>
            Resume
          </Button>
        </div>
      ))}
      <fieldset className="min-w-0">
        <legend className={sport ? "sr-only" : label}>What did you do?</legend>
        {/* Run, Climb and Strength first; Strength is the strength log form with
            exercises when there is one, so it never shows twice. Large until one is
            chosen, then one row that scrolls sideways. The same buttons in both, so
            the focus stays on the one that was tapped. */}
        <div
          ref={choices}
          role="radiogroup"
          aria-label="Sport"
          className={sport ? "scrollbar-none -mx-1 flex gap-2 overflow-x-auto p-1" : "grid grid-cols-6 gap-2"}
        >
          {MAIN_SPORTS.map((s) => {
            const form = s.value === "strength" ? strengthForm : null;
            const on = form ? templateId === form.id : sport === s.value && templateId === null;
            return (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => (form ? pickTemplate(form) : pickSport(s.value))}
                className={`${choice} ${sport ? "min-h-11 shrink-0 px-4" : "col-span-2 min-h-24 px-1 text-lg"}`}
              >
                {s.label}
              </button>
            );
          })}
          {forms.map((t) => (
            <button
              key={`t${t.id}`}
              type="button"
              role="radio"
              aria-checked={templateId === t.id}
              onClick={() => pickTemplate(t)}
              className={`${choice} ${sport ? "min-h-11 max-w-56 shrink-0 px-4" : "col-span-3 min-h-14 px-3"}`}
            >
              <span className="min-w-0 truncate">{t.name}</span>
            </button>
          ))}
          {showOther && (
            <button
              type="button"
              role="radio"
              aria-checked={sport === "other" && templateId === null}
              onClick={() => pickSport("other")}
              className={`${choice} ${sport ? "min-h-11 shrink-0 px-4" : "col-span-3 min-h-14 px-3"}`}
            >
              Other
            </button>
          )}
          {!templatesLoaded && (
            <div role="status" aria-label="Loading your log forms" className={sport ? "h-11 w-32 shrink-0" : "col-span-3 h-14"}>
              <Skeleton className="h-full" />
            </div>
          )}
        </div>
        {templatesLoaded && templates.length === 0 && (
          <p className="mt-3 text-ink-muted">
            Want your own fields?{" "}
            <Link href="/templates" className="inline-flex min-h-11 items-center font-medium text-ink underline decoration-control underline-offset-[5px]">
              Make a log form
            </Link>
          </p>
        )}
        {templatesLoaded && templates.length > 0 && !strengthForm && sport === "strength" && (
          <p className="mt-3 text-ink-muted">
            Want sets per exercise?{" "}
            <Link href="/templates" className="inline-flex min-h-11 items-center font-medium text-ink underline decoration-control underline-offset-[5px]">
              Add an Exercises field to a strength log form
            </Link>
          </p>
        )}
      </fieldset>

      {sport && (
        <>
          {/* What the session is measured in leads: a run's kilometres, else the minutes. */}
          {leadsKm ? (
            <>
              <LeadField id="distance" label="Distance (km)" unit="km" size={lead} step={0.5} decimals value={distance} onChange={setDistance} invalid={!distanceOk} />
              <SideField id="duration" label="Time (min)" step={1} value={duration} onChange={setDuration} invalid={duration !== "" && !durationOk} note={[durationOk && minutes >= 60 && shortTime(minutes), pace && `${pace} per km`].filter(Boolean).join(", ")} />
            </>
          ) : (
            <LeadField id="duration" label="Time (min)" unit={durationOk && minutes >= 60 ? `minutes, ${shortTime(minutes)}` : "minutes"} size={lead} step={5} value={duration} onChange={setDuration} invalid={duration !== "" && !durationOk} />
          )}

          <div className={SECTION}>
            <label htmlFor="effort" className="section-label block">
              How hard was it?
            </label>
            <p aria-hidden="true" {...SENSITIVE} className="mb-1 flex flex-wrap items-baseline gap-x-3 text-lg text-ink-muted">
              <span data-large="" className="text-[2.875rem] leading-tight font-light tracking-[-0.04em] text-ink">
                {effort}
              </span>
              {effortWord(effort)}
            </p>
            <DotSlider id="effort" value={effort} onChange={setEffort} valueText={`${effort} of 10, ${effortWord(effort)}`} ends={EFFORT_ENDS} personal />
          </div>

          {template ? (
            <>
              <TemplateFields
                template={template}
                values={values}
                onChange={(key, v) => setValues((vs) => ({ ...vs, [key]: v }))}
                climbs={climbsShown ? climbsField : null}
                startWorkout={startWorkout}
                onWorkoutFinish={(minutes) => setDuration(String(minutes))}
                onAddExercise={(key, name) => addExercise(template, key, name)}
              />
              {valueProblem && (
                <p role="status" className="text-ink-muted">
                  {valueProblem}
                </p>
              )}
            </>
          ) : (
            climbsShown && climbsField
          )}

          <div className={SECTION}>
            <label htmlFor="notes" className={label}>
              Anything to remember?
            </label>
            <textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={TEXTAREA} {...SENSITIVE} />
          </div>

          <TagsField
            tags={tags}
            onToggle={(t) =>
              setTags((ts) =>
                ts.includes(t) ? ts.filter((x) => x !== t) : TAGS.filter((x) => x === t || ts.includes(x)),
              )
            }
          />

          <div className={`${SECTION} ${pair} items-end`}>
            <div>
              <label htmlFor="date" className={label}>
                Date
              </label>
              <DateInput id="date" value={date} max={todayIso || undefined} onChange={setDate} />
            </div>
            {sport === "running" && core("elevation_m") && (
              <div>
                <label htmlFor="elevation" className={label}>
                  Elevation gain (m) <span className="font-normal text-ink-muted">(optional)</span>
                </label>
                <input
                  id="elevation"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={elevation}
                  onChange={(e) => setElevation(e.target.value)}
                  aria-invalid={!elevationOk}
                  className={field}
                  {...SENSITIVE}
                />
              </div>
            )}
          </div>

          {stickySubmit !== "sheet" && errorAlert}

          {/* Full width, 56 px. On the Log page it sticks to the bottom of the
              screen, above the tab bar, and above the keyboard while one is up.
              Below md, <main> is the scroll area and its pb-tab-bar padding
              already keeps sticky content clear of the tab bar, so bottom is 0
              there (bottom-tab-bar on top of it left a tab bar's height of form
              showing under the button). From md the window scrolls.
              In the session sheet the sheet scrolls and covers the tab bar, so
              bottom is 0 at every width, and the bar's negative margins match
              the sheet's padding (session-sheet.tsx). There the error sits in the
              bar too: below the form's end it would be off screen. */}
          <div
            ref={stickySubmit === "sheet" ? keepClearOfSheetBar : stickySubmit ? keepClearOfBar : undefined}
            data-testid="form-submit"
            style={stickySubmit === true && keyboardInset > 0 ? ({ "--kb": `${keyboardInset}px` } as CSSProperties) : undefined}
            className={`flex gap-2 ${
              !stickySubmit
                ? ""
                : stickySubmit === "sheet"
                  ? "sticky bottom-0 z-10 flex-wrap -mx-4 -mb-[max(1rem,env(safe-area-inset-bottom))] bg-elevated px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6"
                  : `sticky z-10 data-tall:static -mx-5 bg-canvas px-5 pt-3 pb-3 sm:-mx-6 sm:px-6 ${
                      keyboardInset > 0
                        ? "bottom-[max(0px,calc(var(--kb)-var(--tab-bar-h)-env(safe-area-inset-bottom)))] md:bottom-(--kb)"
                        : "bottom-0 md:bottom-tab-bar"
                    }`
            }`}
          >
            {stickySubmit === "sheet" && errorAlert}
            <Button type="submit" disabled={!valid || busy} className="min-h-14 flex-1">
              {busy ? "Saving…" : editing ? "Save changes" : `Save the ${template && template.id !== strengthForm?.id ? "session" : SAVE_WORD[sport]}`}
            </Button>
            {onCancel && (
              <Button variant="text" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        </>
      )}
    </form>
  );
}

/** "How did it feel?": optional context tags (N6), off by default, one tap each. */
function TagsField({ tags, onToggle }: { tags: Tag[]; onToggle: (t: Tag) => void }) {
  return (
    <fieldset className={`min-w-0 ${SECTION}`}>
      <legend className={`${label} float-left w-full`}>
        How did it feel? <span className="font-normal text-ink-muted">(optional)</span>
      </legend>
      <div {...SENSITIVE} className="clear-both flex flex-wrap gap-2" role="group" aria-label="How did it feel?">
        {TAGS.map((t) => {
          const on = tags.includes(t);
          return (
            <button
              key={t}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(t)}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-control px-3 text-meta font-medium text-ink aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent"
            >
              {on && <CheckIcon size={16} className="-ml-1" />}
              {TAG_LABELS[t]}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The grade chips to add a climb: the gym's colours with their approximate
 *  range, or the V or Font scale. Before the gyms load (or without any),
 *  "My gym"'s colours; the backend then uses the last gym or makes My gym. */
function gradeChoices(system: GradeSystem, gym: Gym | null): GradeChoice[] {
  if (system === "v") return V_GRADES.map((g) => ({ grade: g, colour: null, range: null }));
  if (system === "font") return FONT_GRADES.map((g) => ({ grade: g, colour: null, range: null }));
  if (!gym) return GRADES.map((g) => ({ grade: g, colour: null, range: null }));
  return activeColours(gym).map((c) => ({
    grade: c.name,
    colour: c.colour,
    range: c.range_text ?? null,
  }));
}

type GradeChoice = {
  grade: Grade;
  colour: string | null;
  range: string | null;
};

const SYSTEMS: { value: GradeSystem; label: string }[] = [
  { value: "gym", label: "Gym colours" },
  { value: "v", label: "V-scale" },
  { value: "font", label: "Font" },
];

/** Where did you climb? A button with the gym's name (G1 variant A in
 *  docs/custom-log-forms.md) that opens a sheet with the gyms and "Outdoors". */
function GymPicker({
  gyms,
  gym,
  outdoors,
  onPick,
}: {
  gyms: Gym[];
  gym: Gym | null;
  outdoors: boolean;
  onPick: (gym: Gym | null) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const closed = useModal(ref, open, close);
  const option = "flex min-h-14 w-full items-center gap-3 px-1 text-left";
  return (
    <div>
      <span className={label} id="gym-label">
        Gym
      </span>
      <button
        type="button"
        aria-labelledby="gym-label"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={`${field} flex items-center gap-2 text-left`}
      >
        <PinIcon size={18} className="shrink-0 text-climb" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {outdoors ? "Outdoors or a board" : (gym?.name ?? "My gym")}
        </span>
        <ChevronIcon size={16} className="shrink-0 rotate-90 text-ink-muted" />
      </button>
      <dialog
        ref={ref}
        aria-labelledby="gym-sheet-title"
        onClose={closed}
        onClick={(e) => e.target === ref.current && close()}
        className="m-0 mx-auto mt-auto max-h-[85dvh] w-full max-w-content overflow-y-auto rounded-t-bubble border-t border-line-strong bg-elevated p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink shadow-sheet backdrop:bg-canvas/40"
      >
        <SheetHeader id="gym-sheet-title" title="Where did you climb?" onClose={close} />
        <ul className="divide-y divide-line">
          {gyms.map((g) => (
            <li key={g.id}>
              <button
                type="button"
                aria-pressed={!outdoors && gym?.id === g.id}
                onClick={() => {
                  onPick(g);
                  close();
                }}
                className={option}
              >
                <PinIcon size={18} className="shrink-0 text-climb" />
                <span className="flex-1">
                  <span className="block font-medium">{g.name}</span>
                  <span className="flex items-center gap-1 text-meta text-ink-muted">
                    {activeColours(g).map((c) => (
                      <GradeDot key={c.name} grade={c.name} colour={c.colour} size={8} />
                    ))}
                    <span className="ml-1">{activeColours(g).length} colours</span>
                  </span>
                </span>
                {!outdoors && gym?.id === g.id && <CheckIcon size={16} className="text-accent" />}
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              aria-pressed={outdoors}
              onClick={() => {
                onPick(null);
                close();
              }}
              className={option}
            >
              <span className="flex-1">
                <span className="block font-medium">Outdoors or a board</span>
                <span className="block text-meta text-ink-muted">V or Font grades, no gym</span>
              </span>
              {outdoors && <CheckIcon size={16} className="text-accent" />}
            </button>
          </li>
          <li>
            <Link href="/gyms" onClick={close} className={`${option} font-medium text-accent`}>
              <PlusIcon size={18} /> Add or edit gyms
            </Link>
          </li>
        </ul>
      </dialog>
    </div>
  );
}

function ClimbsField({
  style,
  onStyle,
  climbs,
  onAdd,
  onCycle,
  onAttempts,
  onRemove,
  gyms,
  gym,
  system,
  outdoors,
  onGym,
  onSystem,
}: {
  style: Style;
  onStyle: (s: Style) => void;
  climbs: FormClimb[];
  onAdd: (choice: GradeChoice) => void;
  onCycle: (i: number) => void;
  onAttempts: (i: number, delta: number) => void;
  onRemove: (i: number) => void;
  gyms: Gym[];
  gym: Gym | null;
  system: GradeSystem;
  outdoors: boolean;
  onGym: (gym: Gym | null) => void;
  onSystem: (s: GradeSystem) => void;
}) {
  const choices = gradeChoices(system, gym);
  return (
    // min-w-0: a fieldset's default min width is its content's, so a long row inside
    // (the gym button, grade chips) would widen the whole page (#110).
    <fieldset className={`flex min-w-0 flex-col gap-3 ${SECTION}`}>
      <legend className="section-label float-left w-full">Climbs</legend>
      {gyms.length > 0 && <GymPicker gyms={gyms} gym={gym} outdoors={outdoors} onPick={onGym} />}
      <Segmented
        label="Grades"
        options={SYSTEMS.filter((s) => !(outdoors && s.value === "gym"))}
        value={system}
        onChange={onSystem}
      />
      <Segmented label="Default style" className="w-full max-w-xs" options={STYLES} value={style} onChange={onStyle} />

      <div
        // Every grade system wraps onto several rows; V and Font used to sit in one
        // long row, which (inside a fieldset) widened the page (#110).
        className="flex flex-wrap gap-2"
        aria-label="Tap a grade to add a climb"
        role="group"
      >
        {choices.map((c) => (
          <button
            key={c.grade}
            type="button"
            onClick={() => onAdd(c)}
            aria-label={`Add ${c.grade}${c.range ? `, about ${c.range}` : ""}`}
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md border border-control px-3 text-meta font-medium capitalize active:bg-sunken"
          >
            <GradeDot grade={c.grade} colour={c.colour} size={12} />
            {c.grade}
            {c.range && (
              <span {...SENSITIVE} className="text-meta font-normal text-ink-muted normal-case">
                {c.range}
              </span>
            )}
          </button>
        ))}
      </div>

      {climbs.length > 0 ? (
        <ul {...SENSITIVE} className="divide-y divide-line border-y border-line" aria-label="Logged climbs">
          {climbs.map((c, i) => {
            const outcome = climbOutcome(c);
            return (
              <li key={i} className="flex flex-wrap items-center gap-x-1">
                <button
                  type="button"
                  onClick={() => onCycle(i)}
                  aria-label={`${climbLabel(c)}. Tap to change.`}
                  className="flex min-h-11 min-w-0 flex-1 basis-36 flex-wrap items-center gap-x-3 text-left"
                >
                  <GradeDot grade={c.grade} colour={c.colour} size={14} />
                  <span className="flex-1 font-medium capitalize">{c.grade}</span>
                  <span
                    className={`inline-flex items-center gap-1 text-meta font-medium ${
                      outcome === "tried" ? "text-ink-muted" : "text-accent"
                    }`}
                  >
                    {outcome === "flash" && <BoltIcon size={12} />}
                    {outcome === "sent" && <CheckIcon size={12} />}
                    {outcome === "flash" ? "Flash" : outcome === "sent" ? "Sent" : "Not sent"}
                  </span>
                </button>
                <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onAttempts(i, -1)}
                  aria-label={`Fewer tries on ${c.grade}`}
                  className="grid size-[44px] place-items-center rounded-md hover:bg-sunken"
                >
                  <MinusIcon size={20} />
                </button>
                {/* The unit sits under the number, so the counter can't be read as a grade
                    or a set count, and the row stays one line at 375 px. <output> also
                    announces the new count after − or +. */}
                <output
                  aria-label={c.attempts == null ? "Tries not set" : `${c.attempts} ${triesWord(c.attempts)}`}
                  className="flex min-w-8 flex-col items-center py-1 leading-none"
                >
                  <span aria-hidden="true" className="text-sm tabular-nums">
                    {c.attempts ?? "–"}
                  </span>
                  <span aria-hidden="true" className="mt-1 text-meta leading-none text-ink-muted">
                    {triesWord(c.attempts)}
                  </span>
                </output>
                <button
                  type="button"
                  onClick={() => onAttempts(i, 1)}
                  aria-label={`More tries on ${c.grade}`}
                  className="grid size-[44px] place-items-center rounded-md hover:bg-sunken"
                >
                  <PlusIcon size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(i)}
                  aria-label={`Remove ${c.grade}`}
                  className="grid size-[44px] place-items-center rounded-md text-ink-muted hover:bg-sunken"
                >
                  <CloseIcon size={16} />
                </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-ink-muted">Tap a grade to add a climb.</p>
      )}
    </fieldset>
  );
}
