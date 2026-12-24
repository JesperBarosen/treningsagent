import type { ReactNode } from "react";

/** The ground of a dark full-screen moment (Live, Effort, Summary): dark in both
 *  modes, with a level that stands `level` (0 to 1) of the way up in the
 *  palette's own colour. `data-moment` switches every token inside it, so the
 *  shared parts work here as they are (globals.css). The level only shows what
 *  a number on the page already says. */
export function Moment({ level, children, className = "" }: { level: number; children: ReactNode; className?: string }) {
  const share = Math.min(1, Math.max(0, level));
  return (
    <div data-moment="" className={`relative isolate overflow-hidden bg-canvas text-ink ${className}`}>
      <div
        aria-hidden="true"
        data-level=""
        className="absolute inset-x-0 bottom-0 -z-10 border-t border-line bg-linear-to-b from-level to-level-deep transition-[height] duration-600 motion-reduce:transition-none"
        style={{ height: `${share * 100}%` }}
      />
      {children}
    </div>
  );
}
