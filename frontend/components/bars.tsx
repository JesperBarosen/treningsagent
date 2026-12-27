"use client";

import { useRef, type CSSProperties, type MouseEvent } from "react";
import { isBlurred, reveal, REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { stepAt } from "@/lib/pick";
import { BigNumber, widthInEm } from "./big-number";

export type Bar = {
  key: string;
  /** Under the bar: "21 Dec". Empty for a bar that has no room for one. */
  label: string;
  /** In full, for the number's caption and a screen reader: "week of 21 December". */
  name: string;
  value: number;
  /** What is done, as it is written, without its unit: "21.1". */
  text: string;
  /** What the plan has for it: a dashed outline up to there, around what is done.
   *  With `value` 0 the bar is only planned. */
  plan?: { value: number; text: string };
};

/** Bars with the chosen one's number above them. Only the chosen bar has a
 *  colour. A tap or the arrow keys choose; under the bars lies one real range
 *  input, so a phone's finger and a screen reader get a control they know, and
 *  the target is the whole column, also with 24 bars. Grey bars are quiet on
 *  purpose: the number, the label and the line under it say the same.
 *  Without `onChoose` they are a picture beside a number, with the same table for
 *  a screen reader. */
export function Bars({
  label,
  bars,
  chosen,
  onChoose,
  unit,
  sport = "running",
  number = "page",
  height = 120,
}: {
  /** What the bars are: "Kilometres a week". */
  label: string;
  bars: Bar[];
  /** Index of the chosen bar. */
  chosen: number;
  /** Left out: the bars only show, and nothing can be tapped. */
  onChoose?: (index: number) => void;
  unit: string;
  /** Whose colour the chosen bar has; null (all sports, or one without a colour) is ink. */
  sport?: "running" | "climbing" | null;
  /** The size of the number above; null when the page shows it itself. */
  number?: "page" | "section" | null;
  height?: number;
}) {
  /** This press only shows blurred numbers: a range input moves before the click that shows them. */
  const onlyShows = useRef(false);
  if (!bars.length) return null;
  const at = Math.min(Math.max(chosen, 0), bars.length - 1);
  const now = bars[at];
  const max = Math.max(...bars.flatMap((b) => [b.value, b.plan?.value ?? 0]));
  const tall = (v: number) => `${max ? Math.max(v / max, v ? 0.03 : 0) * 100 : 0}%`;
  const onlyPlanned = (b: Bar) => !b.value && !!b.plan;
  const amount = (b: Bar) =>
    onlyPlanned(b) ? `${b.plan!.text} ${unit}, planned` : `${b.text} ${unit}${b.plan ? `, of ${b.plan.text} planned` : ""}`;
  function choose(e: MouseEvent) {
    const i = stepAt(e, bars.length);
    if (i !== null && i !== at) onChoose?.(i);
  }
  /** As large as text-sm until the longest label would touch the next one. */
  const column = `(100cqi - ${bars.length - 1} * var(--spacing)) / ${(bars.length * (Math.max(...bars.map((b) => widthInEm(b.label))) + 0.15)).toFixed(2)}`;
  const labelSizes = {
    "--label": `min(0.875rem, calc(${column}))`,
    // Very large text on a narrow phone: every other label goes, and the rest get its room.
    "--label-half": `min(0.875rem, calc(2 * ${column}))`,
  } as CSSProperties;
  // More than twelve on a phone: the same, at any text size.
  const thin =
    bars.length > 12
      ? ["@max-[40rem]:text-(length:--label-half)", "@max-[40rem]:invisible"]
      : bars.length > 6
        ? ["@max-[10rem]:text-(length:--label-half)", "@max-[10rem]:invisible"]
        : ["", ""];
  const labels = Boolean(onChoose) || bars.some((b) => b.label);
  const [edge, fill] = sport === "running" ? ["border-run", "bg-run"] : sport === "climbing" ? ["border-climb", "bg-climb"] : ["border-ink", "bg-ink"];
  return (
    <div {...REVEAL_UNIT} className="relative">
      {number && <BigNumber size={number} value={onlyPlanned(now) ? now.plan!.text : now.text} unit={unit} caption={`${now.name}${onlyPlanned(now) ? ", planned" : ""}`} />}
      <div className={`relative ${number ? "mt-4" : ""} rounded-sm has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus`}>
        <div aria-hidden="true" className="@container flex gap-1">
          {bars.map((b, i) => {
            const on = i === at;
            return (
              <div key={b.key} data-bar={on ? "chosen" : ""} className="min-w-0 flex-1">
                <div {...SENSITIVE} className="relative" style={{ height }}>
                  {b.plan && (
                    <div
                      className={`absolute inset-x-0 bottom-0 rounded-t-sm border-[1.5px] border-b-0 border-dashed ${on ? edge : "border-control"}`}
                      style={{ height: tall(b.plan.value) }}
                    />
                  )}
                  <div className={`absolute inset-x-0 bottom-0 ${b.plan ? "" : "rounded-t-sm"} ${on ? fill : "bg-bar"}`} style={{ height: tall(b.value) }} />
                </div>
                {labels && (
                  <div
                    data-bar-label=""
                    className={`flex min-h-7 flex-col items-center justify-end gap-px pt-1 leading-5 whitespace-nowrap text-(length:--label) ${thin[0]} ${(i - at) % 2 ? thin[1] : ""} ${on ? "font-semibold text-ink" : "text-ink-muted"}`}
                    style={labelSizes}
                  >
                    <span>{b.label}</span>
                    <span data-bar-line={on ? "on" : ""} className={`h-[3px] w-5 max-w-full ${on ? "bg-ink" : ""}`} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {onChoose && <input
          type="range"
          aria-label={label}
          aria-valuetext={`${now.name}: ${amount(now)}`}
          min={0}
          max={bars.length - 1}
          step={1}
          value={at}
          onPointerDown={(e) => {
            onlyShows.current = isBlurred(e.currentTarget);
          }}
          onKeyDown={() => {
            onlyShows.current = false;
          }}
          onChange={(e) => {
            if (!onlyShows.current) onChoose(Number(e.target.value));
          }}
          onPointerUp={(e) => {
            if (e.pointerType === "mouse") return; // its click comes next
            if (onlyShows.current) reveal(e.currentTarget);
            else choose(e);
          }}
          onClick={(e) => {
            // An iPhone sends a click after the finger that only showed the numbers.
            if (!onlyShows.current) choose(e);
          }}
          className="absolute inset-0 h-full min-h-11 w-full cursor-pointer touch-pan-y opacity-0"
        />}
      </div>
      {/* In a box: a table itself ignores the 1 px of sr-only and makes the page longer. */}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>
            {bars.map((b) => (
              <tr key={b.key}>
                <th scope="row">{b.name}</th>
                <td>{amount(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
