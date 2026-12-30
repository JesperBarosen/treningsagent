"use client";

import { useRef, useState } from "react";
import { FIELD } from "./field";

/** The date field's own classes. iOS Safari draws a native date value at the
 *  top of the box. Plain appearance plus a line-height of the inner height
 *  (54 px minus the 2 px border) centres it. The line-height must be a utility:
 *  text-base sets its own, which beats any @layer base rule (#88, #89).
 *  h-13.5 also keeps an empty field 54 px tall on iOS, where the empty value has
 *  no height of its own. globals.css keeps -webkit-appearance and the value's
 *  left alignment. */
export const DATE_FIELD = "h-13.5 appearance-none text-left leading-[calc(3.375rem-2px)]";

const input =
  `${FIELD} ${DATE_FIELD}`;

/** Every date field in the app. Give it an `id` and point a <label htmlFor> at
 *  it (a wrapping <label> would also take the Clear button's text).
 *  With `optional`, a 44 px Clear button empties a set date. iOS has no clear
 *  control once appearance is none. `className` styles the wrapper (margins, width). */
export function DateInput({
  id,
  value,
  onChange,
  optional = false,
  min,
  max,
  describedBy,
  className = "",
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  min?: string;
  max?: string;
  /** The id of the words about this field. */
  describedBy?: string;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const group = useRef<HTMLDivElement>(null);
  // Bumped on Clear so React mounts a fresh <input>: iOS Safari doesn't
  // repaint a controlled date input whose value is set to "".
  const [generation, setGeneration] = useState(0);
  const [cleared, setCleared] = useState(false);
  const clearable = optional && value !== "";

  function clear() {
    if (ref.current) ref.current.value = "";
    onChange("");
    setGeneration((g) => g + 1);
    setCleared(true);
    // Never focus the input here: on iOS that opens the date picker, which
    // writes a date back when dismissed. Focus stays in place on the group
    // (the button is about to disappear), and the live region says what happened.
    group.current?.focus();
  }

  return (
    <div ref={group} tabIndex={-1} className={`flex min-w-0 items-center gap-1 outline-none ${className}`}>
      <input
        key={generation}
        ref={ref}
        id={id}
        type="date"
        value={value}
        min={min}
        max={max}
        aria-describedby={describedBy}
        onChange={(e) => {
          setCleared(false);
          onChange(e.target.value);
        }}
        className={input}
      />
      {clearable && (
        <button
          type="button"
          aria-label="Clear date"
          onClick={clear}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md px-3 text-sm font-medium text-ink-muted transition hover:bg-sunken hover:text-ink"
        >
          Clear
        </button>
      )}
      <span role="status" className="sr-only">
        {cleared && value === "" ? "Date cleared" : ""}
      </span>
    </div>
  );
}
