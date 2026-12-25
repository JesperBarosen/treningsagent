"use client";

import type { MouseEvent } from "react";
import { HIDE_IN_DISCREET } from "@/lib/discreet";
import { stepAt } from "@/lib/pick";

const FIRST_KEYS = ["Home", "ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp", "Enter", " "];

/** A number from 1 to 10, or 0 to 10, on a line of dots (effort, pain). A real range input lies on
 *  top, unseen: it takes the drag, the arrow keys and the screen reader. With no
 *  answer yet (`value` null) the line has no knob, and the first tap or key sets it. */
export function DotSlider({
  id,
  label,
  value,
  onChange,
  min = 1,
  max = 10,
  valueText,
  ends,
  personal = false,
}: {
  /** For a <label htmlFor>; or give the name as `label`. */
  id?: string;
  label?: string;
  value: number | null;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** The value in words, for a screen reader: "6 of 10, hard". */
  valueText?: string;
  /** The words under the two ends, or the ends and the middle: ["Very easy", "Max"]. */
  ends?: [string, string] | [string, string, string];
  /** The number beside it is blurred in discreet mode, so the knob, which gives it away, is hidden. */
  personal?: boolean;
}) {
  const count = max - min + 1;
  const dots = Array.from({ length: count }, (_, i) => min + i);
  /** The middle of a dot's column, so a tap and the knob agree. */
  const x = (n: number) => `${((n - min + 0.5) / count) * 100}%`;
  function choose(e: MouseEvent) {
    const i = stepAt(e, count);
    if (i !== null && min + i !== value) onChange(min + i);
  }
  return (
    <div>
      <div className="relative h-12 rounded-md has-focus-visible:outline-3 has-focus-visible:outline-focus">
        <span aria-hidden="true" className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-control" style={{ left: x(min), right: x(min) }} />
        {dots.map((n) => (
          <span
            key={n}
            aria-hidden="true"
            data-dot=""
            className="absolute top-1/2 size-1.5 -translate-1/2 rounded-full bg-ink"
            style={{ left: x(n) }}
          />
        ))}
        {value !== null && (
          <span
            aria-hidden="true"
            data-knob=""
            {...(personal ? HIDE_IN_DISCREET : {})}
            className="absolute top-1/2 size-[30px] -translate-1/2 rounded-full bg-accent ring-5 ring-run-soft"
            style={{ left: x(value) }}
          />
        )}
        <input
          id={id}
          type="range"
          aria-label={label}
          aria-valuetext={value === null ? "Not set" : (valueText ?? `${value} of ${max}`)}
          min={min}
          max={max}
          step={1}
          value={value ?? min}
          onKeyDown={(e) => {
            // The input stands on `min` while nothing is chosen, so the first key gives that.
            if (value !== null || !FIRST_KEYS.includes(e.key)) return;
            e.preventDefault();
            onChange(min);
          }}
          onChange={(e) => onChange(Number(e.target.value))}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse") choose(e); // a mouse sends its click next
          }}
          onClick={choose}
          className="absolute inset-0 h-full w-full cursor-pointer touch-pan-y opacity-0"
        />
      </div>
      {ends && (
        // The words stay on one line: with very large text they stop where they would touch.
        <div className="@container mt-2" aria-hidden="true">
          <div className="flex justify-between gap-3 text-[length:min(var(--text-meta),7cqi)] leading-snug whitespace-nowrap text-ink-muted">
            {ends.map((word) => (
              <span key={word}>{word}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
