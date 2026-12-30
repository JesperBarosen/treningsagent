"use client";

import { useState } from "react";
import { InfoIcon } from "@/components/icons";
import { SportMark } from "@/components/sport-mark";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { folded, linesOf, type ImportPage, type Row, type SessionRow, type Shown, type UnusedRow, type Week } from "@/lib/import-plan";
import { oneDecimal } from "@/lib/plan-numbers";
import { dateRange } from "@/lib/plans";
import { shortDay } from "@/lib/today";

// The user's text on the left and the plan on the right, week by week and line by line, so a
// session that is wrong stands beside their own words, and one that is missing says "Not used".
// lib/import-plan.ts decides what stands where.

export type Open = { change: SessionRow } | { add: UnusedRow[]; at: number };

const GRID = "grid grid-cols-2 gap-x-3 gap-y-1 @max-[15rem]:grid-cols-1";
const RIGHT = "self-start min-h-11 min-w-0 rounded-md py-2 text-left";
const NOT: Record<NonNullable<SessionRow["not"]>, string> = {
  past: "Before today, so not saved",
  done: "Marked as done, so not saved",
  no_day: "No day in your text. Choose one",
};

const amountOf = ({ km, min, sport }: SessionRow["fields"]) =>
  [km && sport === "running" ? `${oneDecimal(km)} km` : null, min ? `${Math.round(min)} min` : null].filter(Boolean).join(", ");

export function Mark({ children }: { children: string }) {
  return (
    <span data-look="" className="mt-1 flex items-start gap-1 text-meta text-ink">
      <InfoIcon size={16} className="mt-1 shrink-0" />
      <span className="min-w-0">
        <span className="font-semibold">Look: </span>
        {children}
      </span>
    </span>
  );
}

function Words({ children }: { children: string }) {
  return (
    <p {...SENSITIVE} className="min-w-0 py-2 text-meta whitespace-pre-line text-ink-muted [overflow-wrap:anywhere]">
      {children}
    </p>
  );
}

/** A row of a table that was pasted without its columns plans the whole week, so its words stand once. */
const sameAs = (s: SessionRow, above?: Shown) => above?.row === "session" && s.words.length > 0 && above.words.join() === s.words.join();

function Below({ label, children }: { label: string; children: string }) {
  return (
    <p {...SENSITIVE} className="pb-2 pl-4 text-meta whitespace-pre-line text-ink-muted [overflow-wrap:anywhere]">
      <span className="font-medium text-ink">{label}: </span>
      {children}
    </p>
  );
}

function SessionLine({ s, above, onOpen }: { s: SessionRow; above?: Shown; onOpen: (o: Open) => void }) {
  const amount = amountOf(s.fields);
  const muted = s.not === "past" || s.not === "done";
  return (
    <>
      <div className={GRID}>
        <Words>{s.words.length === 0 ? (s.id.startsWith("a") ? "Added by you" : "No words in your text") : sameAs(s, above) ? "The same line as above" : s.words.join(" · ")}</Words>
        <button type="button" id={`plan-${s.id}`} onClick={() => onOpen({ change: s })} className={`${RIGHT} ${muted ? "text-ink-muted" : "text-ink"}`}>
          <span className="sr-only">Change: </span>
          <span className={`block font-medium ${s.not === "no_day" ? "underline decoration-control decoration-dashed underline-offset-[5px]" : ""}`}>{s.date ? shortDay(s.date) : "No day"}</span>
          <span {...SENSITIVE} className="block text-meta [overflow-wrap:anywhere]">
            <SportMark sport={s.fields.sport} done={false} className="mr-2" />
            {s.fields.title}
            {amount && `, ${amount}`}
          </span>
          {s.not && <span className={`block text-meta ${s.not === "no_day" ? "font-medium" : ""}`}>{NOT[s.not]}</span>}
          {s.edited && <span className="block text-meta text-ink-muted">Changed by you</span>}
          {s.marks.map((m) => (
            <Mark key={m}>{m}</Mark>
          ))}
        </button>
      </div>
      {s.about.length > 0 && <Below label={s.saves === null ? "Saved with it" : "In your text"}>{s.about.join("\n")}</Below>}
      {s.saves !== null && (s.saves || s.about.length > 0) && <Below label="Saved with it">{s.saves || "Nothing"}</Below>}
    </>
  );
}

const DASHED = "inline-block rounded-md border border-dashed border-control px-2";

function UnusedLine({ rows, week, onOpen }: { rows: UnusedRow[]; week: number; onOpen: (o: Open) => void }) {
  const [r] = rows;
  return (
    <div className={GRID}>
      <Words>{linesOf(rows)}</Words>
      <button type="button" id={`plan-new-${r.n}`} onClick={() => onOpen({ add: rows, at: week * 7 })} className={RIGHT}>
        <span className={DASHED}>{rows.every((u) => u.why === "start") ? "The start" : rows.every((u) => u.why === "rest") ? "Rest" : "Not used"}</span>
        <span className="sr-only">: add it as a session</span>
        {r.mark && <Mark>{r.mark}</Mark>}
      </button>
    </div>
  );
}

/** Lines with no day and no number. */
function Fold({ rows, week, onOpen }: { rows: UnusedRow[]; week: number; onOpen: (o: Open) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="inline-flex min-h-11 items-center text-left font-medium underline decoration-control underline-offset-[5px]">
        {open ? "Show less" : `${rows.length} more lines of your text, not used`}
      </button>
      {open && <Lines rows={rows} week={week} onOpen={onOpen} whole />}
    </>
  );
}

/** The days of rest of a week stand together, after its sessions. */
function restTogether(rows: Row[]): Row[] {
  const rest = rows.filter((r) => r.row === "unused" && r.why === "rest" && !r.mark);
  return rest.length < 2 ? rows : [...rows.filter((r) => !rest.includes(r)), ...rest];
}

export function Lines({ rows, week, onOpen, onBack, whole = false }: { rows: Row[]; week: number; onOpen: (o: Open) => void; onBack?: (id: string) => void; whole?: boolean }) {
  return (
    <ul className="divide-y divide-line border-t border-line">
      {(whole ? rows : folded(restTogether(rows))).map((r: Shown, i, all) => {
        const key = r.row === "session" || r.row === "deleted" ? r.id : r.row === "unused" ? `u${r.n}` : r.row === "fold" || r.row === "group" ? `f${r.rows[0].n}` : `o${r.day}${i}`;
        return (
          <li key={key} {...REVEAL_UNIT} data-row={r.row}>
            {r.row === "session" ? (
              <SessionLine s={r} above={all[i - 1]} onOpen={onOpen} />
            ) : r.row === "unused" || r.row === "group" ? (
              <UnusedLine rows={r.row === "group" ? r.rows : [r]} week={week} onOpen={onOpen} />
            ) : r.row === "fold" ? (
              <Fold rows={r.rows} week={week} onOpen={onOpen} />
            ) : r.row === "off" ? (
              <div className={GRID}>
                <Words>{r.words.join(" · ")}</Words>
                <p className="py-2">
                  <span className={DASHED}>No session on {r.day}</span>
                </p>
              </div>
            ) : (
              <div className={GRID}>
                <Words>{r.words.join(" · ")}</Words>
                <button type="button" id={`plan-${r.id}`} onClick={() => onBack?.(r.id)} className={RIGHT}>
                  <span className={DASHED}>Deleted by you</span>
                  <span className="mt-1 block text-meta font-medium underline decoration-control underline-offset-[5px]">Put it back</span>
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function WeekPart({ week: w, onOpen, onBack }: { week: Week; onOpen: (o: Open) => void; onBack: (id: string) => void }) {
  const id = `week-${w.place}`;
  return (
    <section aria-labelledby={id} data-week={w.place} className="@container mt-8 border-t border-line-strong pt-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 pb-2">
        <div className="min-w-0">
          <h2 id={id} {...SENSITIVE} className="font-semibold [overflow-wrap:anywhere]">
            {w.name}
          </h2>
          <p className="text-meta text-ink-muted">{dateRange(w.monday, w.sunday)}</p>
        </div>
        <p {...SENSITIVE} data-testid="week-sum" className="text-right text-lg tabular-nums">
          {w.sessions ? plural(w.sessions, "session") : "No sessions"}
          {w.km > 0 && <span className="block">{oneDecimal(w.km)} km of running</span>}
        </p>
      </div>
      {w.rows.length > 0 ? (
        <Lines rows={w.rows} week={w.place} onOpen={onOpen} onBack={onBack} />
      ) : (
        <p className="border-t border-line py-2 text-meta text-ink-muted">Your text has nothing here for this week.</p>
      )}
      <button type="button" id={`plan-week-${w.place}`} onClick={() => onOpen({ add: [], at: w.place * 7 })} className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
        Add a session<span className="sr-only"> from {dateRange(w.monday, w.sunday)}</span>
      </button>
    </section>
  );
}

export function Weeks({ page, onOpen, onBack }: { page: ImportPage; onOpen: (o: Open) => void; onBack: (id: string) => void }) {
  return (
    <>
      <div aria-hidden="true" className="mt-8 grid grid-cols-2 gap-x-3 text-sm font-semibold">
        <span>Your words</span>
        <span>In the plan</span>
      </div>
      {page.before.length > 0 && <Rest label="Before the first week" rows={page.before} week={0} onOpen={onOpen} />}
      {page.weeks.map((w) => (
        <WeekPart key={w.place} week={w} onOpen={onOpen} onBack={onBack} />
      ))}
      {page.after.length > 0 && <Rest label="After the last week" rows={page.after} week={page.weeks.at(-1)?.place ?? 0} onOpen={onOpen} />}
    </>
  );
}

function Rest({ label, rows, week, onOpen }: { label: string; rows: UnusedRow[]; week: number; onOpen: (o: Open) => void }) {
  return (
    <section aria-label={label} className="@container mt-8 border-t border-line-strong pt-3">
      <h2 className="pb-2 font-semibold">{label}</h2>
      <Lines rows={rows} week={week} onOpen={onOpen} />
    </section>
  );
}
