"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  /** A small colour mark before the label (a sport's colour), instead of an icon. */
  mark?: string;
  /** The accessible name when the label isn't plain text. */
  name?: string;
};

/** One choice of a few. Two looks: `buttons` (an answer in a form: a template's
 *  sport, a grade system) are outlined with the chosen one filled, and `tabs`
 *  (which view of a page: Days or Weeks, the way to sign in) are words with a line
 *  under the chosen one. Both are a radio group: arrow keys move the choice, Tab
 *  enters on it. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  look = "buttons",
  disabled = false,
  className = "",
  room = "3.5rem",
}: {
  label: string;
  options: SegmentedOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  look?: "buttons" | "tabs";
  /** The answer is fixed: it still shows which one it is. */
  disabled?: boolean;
  className?: string;
  /** The least width of an answer, for a longer word: with large text the answers wrap before it is cut. */
  room?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = options.length;
  // Four words with a mark need a phone of 375 px. With less, two rows of two, and
  // with large text on a small phone one under the other.
  const least = n === 4 && options.some((o) => o.mark) ? "max(clamp(0px, (20.5rem - 100%) * 999, 50% - 0.25rem - 1px), clamp(0px, (9rem - 100%) * 999, 100%))" : `min(100%, ${room})`;
  const index = options.findIndex((o) => o.value === value);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + n) % n;
    onChange(options[next].value);
    refs.current[next]?.focus();
  }

  const box =
    look === "tabs"
      ? "rounded-t-sm border-b-2 border-transparent text-ink-muted aria-checked:border-ink aria-checked:text-ink"
      : "rounded-md border border-control text-ink aria-checked:border-accent aria-checked:bg-accent aria-checked:text-on-accent not-aria-checked:disabled:border-line not-aria-checked:disabled:text-faint";

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`grid ${look === "tabs" ? "border-b border-line" : "gap-2"} ${className}`}
      // One row, until large text leaves a word less room than it needs: then the answers wrap.
      style={{ gridTemplateColumns: look === "tabs" ? `repeat(${n}, minmax(0, 1fr))` : `repeat(auto-fit, minmax(max(calc((100% - ${n - 1} * 0.5rem) / ${n} - 1px), ${least}), 1fr))` }}
    >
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
            disabled={disabled}
            tabIndex={on || (index < 0 && i === 0) ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`flex min-h-11 min-w-0 items-center justify-center gap-1 px-1 text-meta font-medium aria-checked:font-semibold ${box}`}
          >
            {o.mark && (
              <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-sm" style={{ backgroundColor: o.mark }} />
            )}
            <span className="min-w-0 py-1 leading-5 text-balance">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
