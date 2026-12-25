"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { HIDE_IN_DISCREET, REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { BigNumber } from "./big-number";
import { DiscreetToggle } from "./discreet-toggle";

/** The ground of a dark moment (Live, Effort, Summary): dark in both
 *  modes, with a level that stands `level` (0 to 1) of the way up in the
 *  palette's own colour. `data-moment` switches every token inside it, so the
 *  shared parts work here as they are (globals.css). The level only shows what
 *  a number on the page already says; null when there is nothing to show. */
export function Moment({
  level,
  personal = false,
  full = false,
  children,
  className = "",
}: {
  level: number | null;
  /** The level gives away a number that the eye blurs, so discreet mode hides it. */
  personal?: boolean;
  /** Covers the whole screen, the menu too, and scrolls when its content is taller. */
  full?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const share = Math.min(1, Math.max(0, level ?? 0));
  // The attribute hides the menu (globals.css). Next keeps a page you leave in the
  // document, hidden, so it must go when the page goes: an effect's cleanup runs then.
  // It is not in the markup, because an answer can draw this in a page that is hidden
  // already, where no effect runs.
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!full || !el) return;
    el.setAttribute("data-moment-full", "");
    return () => el.removeAttribute("data-moment-full");
  }, [full]);
  return (
    <div
      ref={box}
      data-moment=""
      className={`isolate overflow-hidden bg-canvas text-ink ${full ? "fixed inset-0 z-40" : "relative"} ${className}`}
    >
      {level !== null && (
        <div
          aria-hidden="true"
          data-level=""
          {...(personal ? HIDE_IN_DISCREET : {})}
          className="absolute inset-x-0 bottom-0 -z-10 bg-linear-to-b from-level to-level-deep transition-[height] duration-600 motion-reduce:transition-none"
          style={{ height: `${share * 100}%` }}
        />
      )}
      {full ? (
        // Room for a button that stays at the bottom, so it never covers what has the focus.
        <div
          data-moment-scroll=""
          className="size-full overflow-y-auto overscroll-contain"
          style={{ scrollPaddingBottom: "8rem" }}
          // A tap that a new scene lets through must not take the focus from its heading.
          onMouseDown={(e) => e.currentTarget.querySelector("[data-settling]") && e.preventDefault()}
        >
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/** A double tap takes less than this. */
export const SETTLE_MS = 500;

/** What takes the place of a button that was just tapped, such as a question
 *  with Delete: for half a second it takes no finger and no mouse. */
export function Settling({ children }: { children: ReactNode }) {
  const settling = useSettling(true);
  return (
    <div data-settling={settling ? "" : undefined} className="data-settling:pointer-events-none">
      {children}
    </div>
  );
}

function useSettling(from: boolean): boolean {
  const [settling, setSettling] = useState(from);
  useEffect(() => {
    const id = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => clearTimeout(id);
  }, []);
  return settling;
}

/** One of the screens that follow each other on a full moment. It rises into
 *  place; the one before it fades away (`fadeAway` in lib/grow.ts). The page's
 *  heading takes the focus when it replaces another, so it is read out and the
 *  next Tab starts there. For half a second it takes no finger and no mouse: the
 *  second tap of a double tap was meant for the screen before. Nothing looks
 *  switched off, and the keyboard works from the start. */
export function Scene({ title, aside, replaces = true, testId, children }: { title: string; aside?: ReactNode; /** False for the first one on the page. */ replaces?: boolean; testId?: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const takesFocus = useRef(replaces);
  const settling = useSettling(replaces);
  useEffect(() => {
    if (!takesFocus.current) return;
    // The one before it may have been scrolled.
    const scroller = heading.current?.closest("[data-moment-scroll]");
    if (scroller) scroller.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      data-testid={testId}
      data-scene=""
      data-settling={settling ? "" : undefined}
      className="data-settling:pointer-events-none mx-auto flex min-h-full w-full max-w-content flex-col gap-3 px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] transition-[opacity,translate] duration-600 ease-out-strong motion-safe:starting:translate-y-6 motion-safe:starting:opacity-0"
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-3">
        <h1 ref={heading} tabIndex={-1} className="line-clamp-3 min-w-24 flex-1 basis-0 py-1 text-[1.0625rem] leading-6 font-medium text-balance outline-none [overflow-wrap:anywhere]">
          {title}
        </h1>
        <div className="-mr-2 ml-auto flex max-w-full items-center gap-1">
          {aside && (
            <span {...SENSITIVE} className="text-[1.0625rem]">
              {aside}
            </span>
          )}
          <DiscreetToggle />
        </div>
      </header>
      {children}
    </div>
  );
}

/** Two to four numbers in a row under a line: the facts of a run. */
export function MomentFacts({ facts }: { facts: { value: string; label: string }[] }) {
  if (!facts.length) return null;
  return (
    <div {...REVEAL_UNIT} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-3 border-t border-line-strong pt-4">
      {facts.map((f) => (
        <BigNumber key={f.label} size="stat" value={f.value} caption={f.label} />
      ))}
    </div>
  );
}
