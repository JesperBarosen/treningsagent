import type { Sport } from "@/lib/api";

const SHAPE: Record<Sport, { name: string; look: string; fill: string }> = {
  running: { name: "circle", look: "rounded-full border-run", fill: "bg-run" },
  climbing: { name: "square", look: "rounded-[3px] border-climb", fill: "bg-climb" },
  strength: { name: "diamond", look: "scale-[0.86] rotate-45 rounded-[2px] border-ink-muted", fill: "bg-ink-muted" },
  other: { name: "dot", look: "scale-[0.7] rounded-full border-ink-muted", fill: "bg-ink-muted" },
};

/** A sport's mark: a circle for a run, a square for a climb, a diamond for
 *  strength, a small dot for the rest. Filled is done, an outline is planned.
 *  Decorative: the session's name and state are in words beside it. */
export function SportMark({ sport, done, className = "" }: { sport: Sport; done: boolean; className?: string }) {
  const { name, look, fill } = SHAPE[sport];
  return (
    <span
      aria-hidden="true"
      data-mark={name}
      data-done={done ? "" : undefined}
      className={`inline-block size-[11px] shrink-0 border-[1.5px] ${look} ${done ? fill : ""} ${className}`}
    />
  );
}
