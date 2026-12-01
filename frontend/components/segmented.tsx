"use client";

import { useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  /** A small colour mark before the label (a sport's colour), instead of an icon. */
  mark?: string;
  /** The accessible name when the label isn't plain text. */
  name?: string;
};

/** The one segmented control (sign in, the Plan's Days/Weeks, a template's
 *  sport): a 12 px track on elevated with 4 px of padding, equal segments, and
 *  the selected one filled with the accent tint at 8 px, so the inner corners
 *  follow the outer ones. The fill slides in 150 ms, instantly with reduced
 *  motion. A radio group: arrow keys move the choice, Tab enters on it. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  label: string;
  options: SegmentedOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = options.length;
  const index = options.findIndex((o) => o.value === value);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + n) % n;
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  const indicator: CSSProperties = {
    width: `calc((100% - 0.5rem) / ${n})`,
    transform: `translateX(${Math.max(index, 0) * 100}%)`,
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`relative grid overflow-hidden rounded-md bg-elevated p-1 ${className}`}
      style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
    >
      {index >= 0 && (
        <span
          aria-hidden="true"
          data-segment-fill=""
          style={indicator}
          className="absolute top-1 bottom-1 left-1 rounded-sm bg-accent-soft transition-transform duration-150 ease-out motion-reduce:transition-none"
        />
      )}
      {options.map((o, i) => {
        const on = i === index;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.name}
            tabIndex={on || (index < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className="relative flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-sm px-2 text-sm font-medium text-ink-muted aria-checked:font-semibold aria-checked:text-ink"
          >
            {o.mark && (
              <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-sm" style={{ backgroundColor: o.mark }} />
            )}
            <span className="truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
