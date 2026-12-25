"use client";

import { useId } from "react";

/** One setting that is on or off, and that counts the moment it is tapped. The
 *  whole row is the target. For a choice that is saved with a form, use a checkbox. */
export function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-4 py-2">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span id={id} className="block text-lg">
          {label}
        </span>
        {hint && (
          <span id={`${id}-hint`} className="block text-meta text-ink-muted">
            {hint}
          </span>
        )}
      </span>
      <span className="relative h-[32px] w-[54px] shrink-0">
        <input
          type="checkbox"
          role="switch"
          aria-labelledby={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer absolute inset-0 cursor-pointer appearance-none rounded-full border border-control checked:border-accent checked:bg-accent"
        />
        <span aria-hidden="true" className="pointer-events-none absolute top-[5px] left-[5px] size-[22px] rounded-full bg-ink peer-checked:translate-x-[22px] peer-checked:bg-on-accent" />
      </span>
    </label>
  );
}
