"use client";

import { useRef } from "react";
import { Bars } from "@/components/bars";
import { BigNumber } from "@/components/big-number";
import { DayLine } from "@/components/day-line";
import type { PlannedSession } from "@/lib/api";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { longDay, longRange, oneDecimal, planUnit, sessionAmount, sessionNote, shortUnit, weekAmount, weekChange, type WeekNumbers } from "@/lib/plan-numbers";
import { KIND_WORD, weekDays } from "@/lib/plans";
import { shortDay } from "@/lib/today";

const KIND_LINE = { deload: "Lighter week", taper: "Taper week", test: "Test week" } as const;

/** The chosen week's number, and every week of the plan as a bar to choose from.
 *  The bars all count the same thing; a week without running in a running plan
 *  has no bar, and its number is in minutes. */
export function WeekLead({
  weeks,
  shown,
  current,
  onShow,
}: {
  weeks: WeekNumbers[];
  shown: number;
  /** This week, or null outside the plan. */
  current: number | null;
  onShow: (index: number) => void;
}) {
  const bars = useRef<HTMLDivElement>(null);
  const week = weeks[shown - 1];
  const unit = planUnit(weeks);
  const amount = weekAmount(week);
  const kind = week.kind === "build" ? null : KIND_LINE[week.kind];
  const change = weekChange(weeks, shown, current);
  return (
    <>
      <div {...REVEAL_UNIT} className="-mt-1 -ml-1">
        <BigNumber value={amount.value} caption={<span className="pl-1">{`${amount.unit}, ${longRange(week.from, week.to)}`}</span>} />
      </div>
      <div ref={bars}>
        <Bars
          label={unit === "km" ? "Kilometres a week" : "Minutes a week"}
          bars={weeks.map((w) => ({
            key: String(w.index),
            label: String(w.index),
            name: `week ${w.index}${KIND_WORD[w.kind] ? `, ${KIND_WORD[w.kind]}` : ""}${w.index === current ? ", this week" : ""}`,
            value: w[unit],
            text: oneDecimal(w[unit]),
          }))}
          chosen={shown - 1}
          onChoose={(i) => onShow(i + 1)}
          unit={`${shortUnit(unit)} planned`}
          number={null}
          height={84}
        />
        {(kind || change || (current !== null && shown !== current)) && (
          <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
            <p className="text-ink-muted">
              {kind}
              {kind && change && ". "}
              {change && <span {...SENSITIVE}>{change}</span>}
            </p>
            {current !== null && shown !== current && (
              <button
                type="button"
                onClick={() => {
                  onShow(current);
                  // The button goes away: the keyboard stays with the bars it belongs to.
                  bars.current?.querySelector("input")?.focus();
                }}
                className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]"
              >
                Show this week
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

const STATE = { not_done: "Not done", skipped: "Skipped", paused: "Paused" } as const;

/** The seven days of a week, one line per session, today taller. A tap opens the session. */
export function WeekDays({
  startDate,
  shown,
  sessions,
  today,
  onOpen,
}: {
  startDate: string;
  shown: number;
  sessions: PlannedSession[];
  today: string;
  onOpen: (s: PlannedSession) => void;
}) {
  return (
    <ol aria-label={`Week ${shown}`} className="border-b border-line">
      {weekDays(startDate, shown).flatMap((date) => {
        const [weekday, number] = shortDay(date).split(" ");
        const day = { weekday, date: number, name: longDay(date) };
        const mine = sessions.filter((s) => s.date === date).sort((a, b) => a.slot - b.slot);
        if (!mine.length) return [<DayLine key={date} day={day} sport={null} name="Rest" done={false} today={date === today} />];
        return mine.map((s, i) => {
          const amount = sessionAmount(s);
          const state = s.status === "skipped" ? "skipped" : s.state;
          return (
            <DayLine
              key={s.id ?? `${date}-${s.slot}`}
              day={i === 0 ? day : null}
              sport={s.sport}
              name={s.title}
              note={sessionNote(s)}
              value={amount?.value}
              unit={amount ? shortUnit(amount.unit) : undefined}
              done={state === "done"}
              state={state && state in STATE ? STATE[state as keyof typeof STATE] : undefined}
              today={date === today && i === 0}
              onClick={() => onOpen(s)}
            />
          );
        });
      })}
    </ol>
  );
}
