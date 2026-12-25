import Link from "@/components/app-link";
import type { Sport } from "@/lib/api";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { SportMark } from "./sport-mark";

/** One session on one line: day and date, the sport's mark, the name, one short
 *  line, and a thin number. Filled mark: done. Outline: planned. Today is taller,
 *  with a large number between two strong lines. Lines stack in a list with no
 *  gap; each draws its own line on top. A second session on the same day leaves
 *  the day out (`day` null). A day with nothing on it has no sport, and says
 *  "Rest". What did not happen is said in a quiet word (`state`), never in red.
 *  With large text the number goes on a line of its own. */
export function DayLine({
  day,
  sport,
  name,
  note,
  value,
  unit,
  done,
  state,
  today = false,
  href,
  onClick,
}: {
  /** "Mon", "21" and, for a screen reader, "Monday 21 December". */
  day: { weekday: string; date: string; name: string } | null;
  /** Null on a day without a session. */
  sport: Sport | null;
  name: string;
  note?: string;
  value?: string;
  unit?: string;
  done: boolean;
  /** "Not done", "Skipped", "Paused": said before the note, instead of "planned". */
  state?: string;
  today?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const quiet = !today && (done || !sport || !!state);
  const row = `grid w-full grid-cols-[3.125rem_minmax(0,1fr)_auto] items-center gap-x-3 border-t py-2 text-left @max-[15rem]:grid-cols-[3.125rem_minmax(0,1fr)] ${
    today ? "min-h-27 border-line-strong" : "min-h-[74px] border-line"
  }`;
  const content = (
    <>
      <span className="self-center">
        {day && (
          <>
            <span className="sr-only">{today ? `Today, ${day.name}` : day.name}: </span>
            <span aria-hidden="true" className={`block text-meta ${today ? "font-semibold text-ink" : "text-ink-muted"}`}>
              {today ? "Today" : day.weekday}
            </span>
            <span aria-hidden="true" className={`block text-xl leading-6 ${today ? "font-semibold" : ""} ${quiet ? "text-ink-muted" : "text-ink"}`}>
              {day.date}
            </span>
          </>
        )}
      </span>
      <span className="min-w-0">
        <span className={`flex items-center gap-2 text-lg leading-6 ${today ? "font-semibold" : "font-medium"} ${quiet ? "text-ink-muted" : "text-ink"}`}>
          {sport && <SportMark sport={sport} done={done} />}
          <span className="line-clamp-3 min-w-0 [overflow-wrap:anywhere]">{name}</span>
        </span>
        {sport && !state && <span className="sr-only">, {done ? "done" : "planned"}</span>}
        {(state || note) && (
          <span className="line-clamp-2 pl-5 text-meta [overflow-wrap:anywhere] text-ink-muted">
            {state && <span className="sr-only">, </span>}
            {state}
            {state && note && ". "}
            {note && <span {...SENSITIVE}>{note}</span>}
          </span>
        )}
      </span>
      {value && (
        <span
          {...SENSITIVE}
          className={`whitespace-nowrap @max-[15rem]:col-span-2 @max-[15rem]:justify-self-end ${quiet ? "text-ink-muted" : "text-ink"}`}
        >
          <span data-large="" className={`leading-none font-light tracking-[-0.04em] ${today ? "text-[min(3.75rem,18cqi)]" : "text-[min(2.125rem,14cqi)]"}`}>{value}</span>
          {unit && " "}
          {unit && <span className="text-meta text-ink-muted">{unit}</span>}
        </span>
      )}
    </>
  );
  return (
    <li aria-current={today && day ? "date" : undefined} className={`@container ${today ? "border-b border-line-strong [&+li>*]:border-transparent" : ""}`}>
      {href ? (
        <Link href={href} onClick={onClick} {...REVEAL_UNIT} className={row}>
          {content}
        </Link>
      ) : onClick ? (
        <button type="button" aria-haspopup="dialog" onClick={onClick} {...REVEAL_UNIT} className={row}>
          {content}
        </button>
      ) : (
        <div {...REVEAL_UNIT} className={row}>
          {content}
        </div>
      )}
    </li>
  );
}
