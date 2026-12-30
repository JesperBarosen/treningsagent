"use client";

import { useId, useState, type FormEvent } from "react";
import { BottomSheet } from "@/components/bottom-sheet";
import { DateInput } from "@/components/date-input";
import { FIELD, LABEL, TEXTAREA } from "@/components/field";
import { FormError } from "@/components/form-error";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/states";
import type { Sport } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { addDays, guessOf, linesOf, MOST, titleOf, type Fields } from "@/lib/import-plan";
import type { Open } from "./import-weeks";

const SPORTS: { value: Sport; label: string }[] = [
  { value: "running", label: "Run" },
  { value: "climbing", label: "Climb" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
];
const KINDS: [NonNullable<Fields["kind"]> | "", string][] = [
  ["", "Run"], ["easy", "Easy"], ["long", "Long"], ["recovery", "Recovery"], ["strides", "Strides"], ["intervals", "Intervals"], ["tempo", "Tempo"], ["race", "Race"],
];

/** One session: another day, sport or amount, or away. For a line that was not used it starts
 *  with what the line says. */
export function SessionSheet({ open, times, start, weeks, onClose, onSave, onDelete }: {
  open: Open | null;
  times: number;
  start: string;
  weeks: number;
  onClose: () => void;
  onSave: (fields: Fields) => void;
  onDelete: () => void;
}) {
  const words = open && ("change" in open ? open.change.words.join(" · ") : linesOf(open.add));
  return (
    <BottomSheet open={open !== null} onClose={onClose} title={open && "change" in open ? "Change the session" : "Add a session"}>
      {open && (
        <>
          {words && (
            <p {...SENSITIVE} className="text-meta text-ink-muted [overflow-wrap:anywhere]">
              Your words: {words}
            </p>
          )}
          <Form
            key={times}
            first={"change" in open ? open.change.fields : guessOf(linesOf(open.add), open.at)}
            start={start}
            weeks={weeks}
            onSave={onSave}
            onDelete={"change" in open ? onDelete : undefined}
          />
        </>
      )}
    </BottomSheet>
  );
}

const number = (text: string) => (text.trim() === "" ? null : Number(text.trim().replace(",", ".")));

function Form({ first, start, weeks, onSave, onDelete }: { first: Fields; start: string; weeks: number; onSave: (f: Fields) => void; onDelete?: () => void }) {
  const id = useId();
  const [f, setF] = useState(first);
  const [date, setDate] = useState(first.at === null ? "" : addDays(start, first.at));
  const [km, setKm] = useState(first.km === null ? "" : String(first.km));
  const [min, setMin] = useState(first.min === null ? "" : String(Math.round(first.min)));
  const [problem, setProblem] = useState<string | null>(null);
  // Also a week that the reading lost, before the first or after the last.
  const [early, last] = [addDays(start, -7 * MOST.weeks), addDays(start, 7 * (weeks + MOST.weeks) - 1)];

  /** A title that only names the kind follows it. */
  const as = (sport: Sport, kind: Fields["kind"]) => setF({ ...f, sport, kind, title: !f.title || f.title === titleOf(f.sport, f.kind) ? titleOf(sport, kind) : f.title });

  function save(e: FormEvent) {
    e.preventDefault();
    const [k, m] = [f.sport === "running" ? number(km) : null, number(min)];
    const bad = (n: number | null, most: number) => n !== null && !(n > 0 && n <= most);
    if (!date) return setProblem("Choose a day.");
    if (date < early || date > last) return setProblem("This day is too far from the plan. Look at the year.");
    if (bad(k, MOST.km)) return setProblem(`Write the distance as a number, at most ${MOST.km} km, or leave it empty.`);
    if (bad(m, MOST.min)) return setProblem(`Write the time in minutes, at most ${MOST.min}, or leave it empty.`);
    onSave({ ...f, at: Math.round((Date.parse(date) - Date.parse(start)) / 86_400_000), km: k, min: m, title: f.title.trim() || titleOf(f.sport, f.kind), text: f.text.trim() });
  }

  return (
    <form onSubmit={save} noValidate className="space-y-4">
      <div>
        <label htmlFor={`${id}-day`} className={LABEL}>Day</label>
        <DateInput id={`${id}-day`} value={date} min={early} max={last} onChange={setDate} />
      </div>
      <Segmented label="Sport" options={SPORTS} value={f.sport} onChange={(sport) => as(sport, sport === "running" ? f.kind : null)} room="4.5rem" />
      {f.sport === "running" && (
        <div>
          <label htmlFor={`${id}-kind`} className={LABEL}>Kind of run</label>
          <select id={`${id}-kind`} value={f.kind ?? ""} onChange={(e) => as("running", (e.target.value || null) as Fields["kind"])} className={FIELD}>
            {KINDS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-title`} className={LABEL}>Name</label>
        <input id={`${id}-title`} value={f.title} maxLength={MOST.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={FIELD} {...SENSITIVE} />
      </div>
      <div className="flex flex-wrap gap-4">
        {f.sport === "running" && (
          <div className="min-w-28 flex-1">
            <label htmlFor={`${id}-km`} className={LABEL}>Kilometres</label>
            <input id={`${id}-km`} inputMode="decimal" autoComplete="off" value={km} onChange={(e) => setKm(e.target.value)} className={FIELD} {...SENSITIVE} />
          </div>
        )}
        <div className="min-w-28 flex-1">
          <label htmlFor={`${id}-min`} className={LABEL}>Minutes</label>
          <input id={`${id}-min`} inputMode="numeric" autoComplete="off" value={min} onChange={(e) => setMin(e.target.value)} className={FIELD} {...SENSITIVE} />
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-text`} className={LABEL}>What to do</label>
        <textarea id={`${id}-text`} rows={3} value={f.text} maxLength={MOST.text} onChange={(e) => setF({ ...f, text: e.target.value })} className={`${TEXTAREA} field-sizing-content max-h-[30dvh]`} {...SENSITIVE} />
      </div>
      {problem && <FormError key={problem}>{problem}</FormError>}
      <Button type="submit" className="w-full">{onDelete ? "Save the change" : "Add it to the plan"}</Button>
      {onDelete && (
        <Button variant="danger" onClick={onDelete} className="w-full">
          Delete this session
        </Button>
      )}
    </form>
  );
}
