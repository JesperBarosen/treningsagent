"use client";

import type { KeyboardEvent } from "react";
import { MinusIcon, PlusIcon } from "./icons";

/** A number picked with − and + (56 px each) around a thin number,
 *  instead of a native select (Training profile: sessions a week, pain 0 to
 *  10). Below `min` it is "Not set" (null). A spin button for assistive tech:
 *  the arrow keys step it too. */
export function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  sensitive = false,
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  onChange: (value: number | null) => void;
  /** Blur the number in discreet mode. */
  sensitive?: boolean;
}) {
  const down = () => onChange(value === null ? null : value <= min ? null : value - 1);
  const up = () => onChange(value === null ? min : Math.min(max, value + 1));

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowUp" || e.key === "ArrowRight") up();
    else if (e.key === "ArrowDown" || e.key === "ArrowLeft") down();
    else return;
    e.preventDefault();
  }

  // 56 px at every text size: a finger does not grow with the text, and the three fit at 320 px.
  const button = "grid size-[56px] shrink-0 place-items-center rounded-md border border-control text-ink disabled:border-line disabled:text-faint";
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={down} disabled={value === null} aria-label={`Less: ${label}`} className={button}>
        <MinusIcon size={20} />
      </button>
      <div
        role="spinbutton"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value ?? undefined}
        aria-valuetext={value === null ? "Not set" : String(value)}
        onKeyDown={onKeyDown}
        data-sensitive={sensitive ? "" : undefined}
        className="min-w-[64px] rounded-md text-center"
      >
        {value === null ? (
          <span className="text-base text-ink-muted">Not set</span>
        ) : (
          <span className="text-[min(2.75rem,64px)] leading-none font-light tracking-[-0.04em]">{value}</span>
        )}
      </div>
      <button type="button" onClick={up} disabled={value === max} aria-label={`More: ${label}`} className={button}>
        <PlusIcon size={20} />
      </button>
    </div>
  );
}
