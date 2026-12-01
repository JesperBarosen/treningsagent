"use client";

import { useEffect, useRef, useState } from "react";
import { HIT_AREA_Y } from "./states";

/** The one filter chip row (Sessions, the Dashboard): round chips, the only
 *  round controls, tight enough that all five fit at 375 px, 40 px with a 48 px hit area, in a radio group that scrolls
 *  sideways and fades its right edge while there is more to see. */
export function ChipRow<T extends string>({
  label,
  options,
  value,
  onChange,
  testId,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  testId?: string;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const check = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      observer?.disconnect();
    };
  }, []);

  return (
    <div
      ref={rowRef}
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      className={`scrollbar-none flex min-w-0 flex-1 gap-1 overflow-x-auto py-1 pr-2 ${more ? "fade-right" : ""}`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`${HIT_AREA_Y} min-h-10 shrink-0 rounded-full bg-elevated px-2.5 text-[0.8125rem] font-medium whitespace-nowrap text-ink aria-checked:bg-accent-soft aria-checked:font-semibold`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
