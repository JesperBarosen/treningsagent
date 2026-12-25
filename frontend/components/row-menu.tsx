"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MoreIcon } from "./icons";

export type RowMenuItem = { label: string; onSelect: () => void; disabled?: boolean };

/** A row's "⋯" menu: the row's less frequent actions (a goal's Pause, Add a
 *  date and Remove; a template's Duplicate), so one row doesn't carry several
 *  outlined buttons. A 44 px button and a small floating menu on a solid
 *  ground, so it reads over any text behind it, that
 *  closes on a choice, Escape or a tap outside; focus goes to the first item
 *  and back to the button. */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    boxRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not([disabled])")?.focus({ preventScroll: true });
    // The whole menu, clear of the bar at the bottom of a phone (scroll padding of the page).
    boxRef.current?.querySelector("[role=menu]")?.scrollIntoView?.({ block: "nearest" });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="-mr-2 grid size-[44px] place-items-center rounded-md text-ink-muted"
      >
        <MoreIcon size={20} />
      </button>
      {open && (
        <div id={id} role="menu" aria-label={label} className="absolute top-11 right-0 z-20 min-w-[min(11rem,100vw-4rem)] rounded-md border border-control bg-elevated py-1 shadow-sheet">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
                item.onSelect();
              }}
              className="flex min-h-11 w-full items-center px-4 text-left text-sm font-medium text-ink disabled:text-faint"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
