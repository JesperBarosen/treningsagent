"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { SENSITIVE } from "@/lib/discreet";
import { CloseIcon } from "./icons";

/** How long the sheet takes to slide out. Something that unmounts the sheet
 *  when it closes waits this long first (`usePresence`). */
export const SHEET_CLOSE_MS = 220;

/** One timing for the sheet, its backdrop and the page behind, all on the
 *  drawer curve (`ease-drawer`): opening is the user's choice and takes
 *  340 ms; closing is the app answering and is quicker. The duration class
 *  of the state being entered is the one the browser uses. */
const timing = (open: boolean) => `ease-drawer ${open ? "duration-[340ms]" : "duration-[220ms]"}`;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where focus goes back to. One sheet can open another: by then focus is on
 *  nothing (the page behind is inert), so the next sheet takes this over. */
let returnTo: HTMLElement | null = null;

/** A solid sheet that slides up from the bottom edge. It closes with its X, a tap on the dimmed background or
 *  Escape. While it is open, Tab stays inside it, and closing gives focus back
 *  to whatever opened it. The page behind dims itself (`sheetBehind`). It stays
 *  mounted so it can slide out; closed, it is inert and hidden. */
export function BottomSheet({
  open,
  onClose,
  title,
  sensitiveTitle = false,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** The title holds a personal number: the eye hides it. */
  sensitiveTitle?: boolean;
  subtitle?: string;
  children: ReactNode;
}) {
  const id = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // While it slides out it keeps what it showed, also when the page has already let go of it.
  const [last, setLast] = useState({ title, sensitiveTitle, subtitle, children });
  if (open && (last.title !== title || last.subtitle !== subtitle || last.children !== children)) setLast({ title, sensitiveTitle, subtitle, children });
  const shown = open ? { title, sensitiveTitle, subtitle, children } : last;

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    const onPage = active instanceof HTMLElement && active !== document.body && !active.closest('[role="dialog"]');
    opener.current = returnTo = onPage ? active : returnTo;
    closeRef.current?.focus();
    // A sheet that was hidden takes no focus until `visibility` has started to change: a frame or two.
    let tries = 10;
    let frame = requestAnimationFrame(function retry() {
      if (sheetRef.current?.contains(document.activeElement)) return;
      closeRef.current?.focus();
      if (--tries > 0) frame = requestAnimationFrame(retry);
    });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      // Back to the card that opened it, if it is still there.
      if (opener.current?.isConnected) opener.current.focus();
    };
  }, [open, onClose]);

  /** Keep Tab and Shift+Tab inside the sheet. */
  function trap(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab" || !sheetRef.current) return;
    const items = [...sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      {/* The dimmed background: a tap closes. Not a tab stop; Escape and the X do the same. */}
      <div
        aria-hidden="true"
        data-testid="sheet-backdrop"
        onClick={onClose}
        className={`motion-fade fixed inset-0 z-40 bg-canvas/40 transition-opacity ${timing(open)} ${open ? "opacity-100 starting:opacity-0" : "pointer-events-none opacity-0"}`}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-hidden={!open}
        inert={!open}
        onKeyDown={trap}
        // A link to another page closes it: Next keeps this page, and the sheet would lie over it on the way back.
        onClick={(e) => (e.target as Element).closest("a[href]:not([target])") && onClose()}
        // `visibility` is in the transition so `invisible` waits until the slide
        // out has finished; without it the sheet vanishes the moment it closes.
        // `starting:` (@starting-style) slides in a sheet that mounts already open.
        // It moves with `translate` only: a solid surface, not one that fades as it goes.
        // Tailwind v4's translate-y-* sets `translate`, not `transform`, so that is
        // the property to transition (`transform` here would never animate).
        // With reduced motion (`motion-fade`) it stays put and fades instead.
        className={`motion-fade fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] max-w-content flex-col gap-4 overflow-y-auto rounded-t-bubble border-t border-line-strong bg-elevated p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-sheet transition-[translate,visibility] ${timing(open)} ${
          open
            ? "translate-y-0 starting:translate-y-[115%] motion-reduce:starting:opacity-0"
            : "pointer-events-none invisible translate-y-[115%] motion-reduce:opacity-0"
        }`}
      >
        <SheetHeader id={`${id}-title`} title={shown.title} sensitiveTitle={shown.sensitiveTitle} subtitle={shown.subtitle} closeRef={closeRef} onClose={onClose} />
        {shown.children}
      </div>
    </>
  );
}

/** The top of every sheet: its title in the middle, and the X at the right. */
export function SheetHeader({
  id,
  title,
  sensitiveTitle = false,
  subtitle,
  closeRef,
  onClose,
}: {
  id: string;
  title: string;
  sensitiveTitle?: boolean;
  subtitle?: string;
  closeRef?: Ref<HTMLButtonElement>;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="w-11 shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-center">
        <h2 id={id} {...(sensitiveTitle ? SENSITIVE : {})} className="text-lg font-semibold">
          {title}
        </h2>
        {subtitle && <p className="text-meta text-ink-muted">{subtitle}</p>}
      </div>
      <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="grid size-11 shrink-0 place-items-center rounded-md text-ink">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

/** Classes for the page behind an open sheet: it fades and shrinks a little,
 *  in step with the sheet. No blur: it is costly on a phone. */
export const sheetBehind = (open: boolean) =>
  `motion-fade origin-top transition-[opacity,scale] ${timing(open)} ${open ? "scale-[0.96] opacity-40" : ""}`;
