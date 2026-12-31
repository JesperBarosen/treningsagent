"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError, WEEKDAYS, type Injury, type ProfileChanges, type Sport, type TrainingProfile, type Weekday } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { YEARS_SPORTS } from "@/lib/profile";
import { FIELD, HELP, LABEL, TEXTAREA } from "./field";
import { FormError } from "./form-error";
import { CloseIcon, PlusIcon } from "./icons";
import { LineSection } from "./line-section";
import { Button } from "./states";
import { Stepper } from "./stepper";

const num = (text: string): number | null => {
  const t = text.trim().replace(",", ".");
  return t === "" ? null : Number(t);
};

const inRange = (text: string, low: number, high: number, whole = false): boolean => {
  const n = num(text);
  return n === null || (n >= low && n <= high && (!whole || Number.isInteger(n)));
};
const text = (n: number | null | undefined) => (n != null ? String(n) : "");

/** "Monday", for screen readers; the button shows "M". */
const dayName = (d: Weekday) => d.charAt(0).toUpperCase() + d.slice(1);

/** The training profile's fields (#137):
 *  the first-login step and the You tab editor. Every field is optional.
 *  Values blur in discreet mode, labels stay. Saves the changed fields; the caller
 *  adds `onboarding`. */
export function ProfileForm({
  initial,
  onSave,
  saveLabel = "Save",
  extra,
}: {
  initial: TrainingProfile;
  onSave: (changes: ProfileChanges) => Promise<void>;
  saveLabel?: string;
  /** More buttons next to Save, e.g. Skip in the first-login step. */
  extra?: ReactNode;
}) {
  const [sessions, setSessions] = useState<number | null>(initial.sessions_per_week || null);
  const [days, setDays] = useState(new Set(initial.preferred_days));
  const [longest, setLongest] = useState(initial.longest_run_km != null ? String(initial.longest_run_km) : "");
  const [weekly, setWeekly] = useState(initial.weekly_run_km != null ? String(initial.weekly_run_km) : "");
  const [climbing, setClimbing] = useState(initial.climbing_level ?? "");
  const [injuries, setInjuries] = useState<Injury[]>(initial.injuries);
  // The injury whose form is open (adding or editing); the rest are rows.
  const [editing, setEditing] = useState<number | null>(null);
  const [other, setOther] = useState(initial.other_sports ?? "");
  const [goals, setGoals] = useState(initial.goals_note ?? "");
  const [years, setYears] = useState<Record<Sport, string>>(() => {
    const y = initial.years_training ?? {};
    return { running: text(y.running), climbing: text(y.climbing), strength: text(y.strength), other: text(y.other) };
  });
  const [minutes, setMinutes] = useState(text(initial.session_max_min));
  const [equipment, setEquipment] = useState(initial.equipment ?? "");
  const [limits, setLimits] = useState(initial.limits_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const badMinutes = !inRange(minutes, 10, 600, true);
  const badYears = YEARS_SPORTS.some((s) => !inRange(years[s], 0, 80));
  const bad =
    badMinutes ||
    badYears ||
    [longest, weekly].some((t) => t.trim() !== "" && !Number.isFinite(num(t))) ||
    injuries.some((i) => !i.body_part.trim());

  const values = {
    sessions_per_week: sessions,
    preferred_days: WEEKDAYS.filter((d) => days.has(d)),
    longest_run_km: num(longest),
    weekly_run_km: num(weekly),
    climbing_level: climbing.trim() || null,
    injuries: injuries.map((i) => ({ ...i, body_part: i.body_part.trim(), note: i.note?.trim() || null })),
    other_sports: other.trim() || null,
    goals_note: goals.trim() || null,
    years_training: YEARS_SPORTS.some((s) => num(years[s]) !== null)
      ? Object.fromEntries(YEARS_SPORTS.filter((s) => num(years[s]) !== null).map((s) => [s, num(years[s])]))
      : null,
    equipment: equipment.trim() || null,
    session_max_min: num(minutes),
    limits_note: limits.trim() || null,
  } satisfies ProfileChanges;
  // Only what the user changed goes out: a longest run that is sent counts as said today.
  const [saved, setSaved] = useState(values);
  // Fields that go out even when they look the same: the user said it again, or a save
  // failed and may have been stored all the same.
  const [again, setAgain] = useState<string[]>([]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (bad) return;
    setBusy(true);
    setError(null);
    const changed = Object.fromEntries(
      Object.entries(values).filter(
        ([k, v]) => again.includes(k) || JSON.stringify(v) !== JSON.stringify(saved[k as keyof typeof values]),
      ),
    );
    try {
      await onSave(changed);
      setSaved(values);
      setAgain([]);
      setEditing(null);
    } catch (err) {
      setAgain(Object.keys(changed));
      setError(err instanceof ApiError ? err.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const setInjury = (i: number, change: Partial<Injury>) =>
    setInjuries((list) => list.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const removeInjury = (i: number) => {
    setInjuries((list) => list.filter((_, j) => j !== i));
    setEditing(null);
  };

  return (
    <form onSubmit={submit} className="min-w-0 space-y-6" aria-label="Training profile">
      <LineSection label="Goals">
        <div className="space-y-4">
        <div>
          <label htmlFor="pf-goals" className={LABEL}>
            Ambition and goals, in your words
          </label>
          <textarea id="pf-goals" value={goals} onChange={(e) => setGoals(e.target.value)} maxLength={500} rows={2}
            placeholder="For example a half marathon in spring, send a red" className={TEXTAREA} {...SENSITIVE} />
        </div>
        </div>
      </LineSection>

      <LineSection label="Your week">
        <div className="space-y-4">
        <div>
          <span className={LABEL}>
            Sessions a week
          </span>
          <Stepper label="Sessions a week" value={sessions} min={1} max={14} onChange={setSessions} />
        </div>

        <fieldset className="min-w-0">
          <legend className={LABEL}>Days you can train</legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(44px,1fr))] gap-1 sm:gap-2">
            {WEEKDAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days.has(d)}
                aria-label={dayName(d)}
                onClick={() =>
                  setDays((s) => {
                    const next = new Set(s);
                    if (next.has(d)) next.delete(d);
                    else next.add(d);
                    return next;
                  })
                }
                className="grid min-h-12 place-items-center rounded-md border border-control text-base font-medium text-ink aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-on-accent"
              >
                <span aria-hidden="true">{d.charAt(0).toUpperCase()}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="pf-minutes" className={LABEL}>
            Most time for one session (min)
          </label>
          <input id="pf-minutes" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)}
            aria-invalid={badMinutes || undefined} aria-describedby="pf-minutes-help" className={FIELD} {...SENSITIVE} />
          <p id="pf-minutes-help" className={HELP}>
            {badMinutes ? "Give whole minutes, from 10 to 600." : "The coach keeps each session within this, unless you ask for more."}
          </p>
        </div>
        <div>
          <label htmlFor="pf-limits" className={LABEL}>
            Practical limits
          </label>
          <input id="pf-limits" value={limits} onChange={(e) => setLimits(e.target.value)} maxLength={300}
            placeholder="For example not before 9, no track nearby" className={FIELD} {...SENSITIVE} />
        </div>
        <div>
          <label htmlFor="pf-equipment" className={LABEL}>
            Equipment
          </label>
          <input id="pf-equipment" value={equipment} onChange={(e) => setEquipment(e.target.value)} maxLength={300}
            placeholder="For example hangboard, dumbbells" className={FIELD} {...SENSITIVE} />
        </div>
        </div>
      </LineSection>

      <LineSection label="Your background">
        <div className="space-y-4">
        <div>
          <label htmlFor="pf-climbing" className={LABEL}>
            Climbing level
          </label>
          <input id="pf-climbing" value={climbing} onChange={(e) => setClimbing(e.target.value)} maxLength={60}
            placeholder="For example projecting V5" className={FIELD} {...SENSITIVE} />
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-3">
          <div>
            <label htmlFor="pf-longest" className={LABEL}>
              Longest recent run (km)
            </label>
            <input id="pf-longest" inputMode="decimal" value={longest}
              onChange={(e) => {
                setLongest(e.target.value);
                setAgain((a) => [...a, "longest_run_km"]);
              }}
              className={FIELD} {...SENSITIVE} />
          </div>
          <div>
            <label htmlFor="pf-weekly" className={LABEL}>
              Typical week (km)
            </label>
            <input id="pf-weekly" inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)}
              className={FIELD} {...SENSITIVE} />
          </div>
        </div>
        <fieldset className="min-w-0">
          <legend className={LABEL}>Years of training</legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] items-end gap-3">
            {YEARS_SPORTS.map((s) => (
              <div key={s} className="min-w-0">
                <label htmlFor={`pf-years-${s}`} className={HELP}>
                  {s.charAt(0).toUpperCase() + s.slice(1)} (years)
                </label>
                <input id={`pf-years-${s}`} inputMode="decimal" value={years[s]}
                  onChange={(e) => setYears((y) => ({ ...y, [s]: e.target.value }))}
                  aria-invalid={!inRange(years[s], 0, 80) || undefined} aria-describedby={badYears ? "pf-years-help" : undefined} className={FIELD} {...SENSITIVE} />
              </div>
            ))}
          </div>
          {badYears && <p id="pf-years-help" className={HELP}>Give a number of years, from 0 to 80.</p>}
        </fieldset>
        <div>
          <label htmlFor="pf-other" className={LABEL}>
            Other sports
          </label>
          <input id="pf-other" value={other} onChange={(e) => setOther(e.target.value)} maxLength={200}
            placeholder="For example yoga, cycling to work" className={FIELD} {...SENSITIVE} />
        </div>
        </div>
      </LineSection>

      <LineSection label="Injuries or pain">
        <div className="space-y-4">
        <p className="text-meta text-ink-muted">
          The coach never diagnoses. It plans more gently around these. If pain persists, see a physiotherapist.
        </p>
        {injuries.length > 0 && (
          <ul className="divide-y divide-line">
            {injuries.map((inj, i) =>
              editing === i ? (
                <li key={i} className="space-y-4 py-4">
                  <div>
                    <label htmlFor={`pf-part-${i}`} className={LABEL}>
                      Body part
                    </label>
                    <input id={`pf-part-${i}`} value={inj.body_part} maxLength={40} autoFocus
                      onChange={(e) => setInjury(i, { body_part: e.target.value })} className={FIELD} {...SENSITIVE} />
                  </div>
                  <div>
                    <span className={LABEL}>Pain 0 to 10</span>
                    <Stepper label="Pain 0 to 10" value={inj.pain} min={0} max={10} sensitive
                      onChange={(pain) => setInjury(i, { pain })} />
                  </div>
                  <div>
                    <label htmlFor={`pf-note-${i}`} className={LABEL}>
                      Note (optional)
                    </label>
                    <input id={`pf-note-${i}`} value={inj.note ?? ""} maxLength={200}
                      onChange={(e) => setInjury(i, { note: e.target.value })} className={FIELD} {...SENSITIVE} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" disabled={!inj.body_part.trim()}
                      onClick={() => setEditing(null)}>
                      Done
                    </Button>
                    <Button variant="text" onClick={() => removeInjury(i)}
                      aria-label={`Remove ${inj.body_part || "injury"}`}>
                      Remove
                    </Button>
                  </div>
                </li>
              ) : (
                <li key={i} className="flex min-h-14 flex-wrap items-center justify-end gap-x-2 py-2">
                  <button type="button" onClick={() => setEditing(i)} className="min-w-0 flex-1 basis-40 text-left"
                    aria-label={`Edit ${inj.body_part || "injury"}`}>
                    <span {...SENSITIVE} className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="line-clamp-2 max-w-full min-w-0 text-lg [overflow-wrap:anywhere]">{inj.body_part}</span>
                      {inj.pain != null && (
                        <span className="shrink-0 text-meta text-ink-muted">
                          pain <span className="font-semibold text-ink tabular-nums">{inj.pain}</span>/10
                        </span>
                      )}
                    </span>
                    {inj.note && (
                      <span {...SENSITIVE} className="mt-1 line-clamp-2 text-meta text-ink-muted break-words">
                        {inj.note}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeInjury(i)}
                    aria-label={`Remove ${inj.body_part || "injury"}`}
                    className="grid size-11 shrink-0 place-items-center rounded-md text-ink-muted"
                  >
                    <CloseIcon size={18} />
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
        {injuries.length < 10 && editing === null && (
          <Button
            variant="text"
            className="-ml-3"
            onClick={() => {
              setInjuries((list) => [...list, { body_part: "", pain: null, note: null }]);
              setEditing(injuries.length);
            }}
          >
            <PlusIcon size={16} /> Add injury or pain
          </Button>
        )}
        </div>
      </LineSection>

      {error && (
        <FormError>{error}</FormError>
      )}
      <p className={HELP}>Everything here is optional.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || bad} className="flex-1">
          {busy ? "Saving…" : saveLabel}
        </Button>
        {extra}
      </div>
    </form>
  );
}
