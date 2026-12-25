// The pull up for a new chat, as a rule without a screen. A finger that starts
// at the end of the messages and moves up fills it; what counts is where the
// finger is when it lets go. components/pull-new-chat.tsx feeds it the touches.

/** How far up the finger goes before letting go starts a new chat. */
export const PULL_PX = 150;
/** The list must have been left alone for this long: no scroll, and no finger that
 *  scrolled. Or the finger only stops a fling, or is one of a row of quick flicks
 *  to the end, of which the last ones move nothing. */
export const STILL_MS = 300;
/** Less than this says nothing about the direction. */
const SLOP_PX = 4;

type Point = { x: number; y: number };
export type Pull = { from: Point; pulling: boolean; /** 0 to 1. */ progress: number };

/** Null: this touch is not a pull, whatever it does next. */
export function pullStart(from: Point, list: { atEnd: boolean; stillFor: number; free: boolean }): Pull | null {
  return list.atEnd && list.free && list.stillFor >= STILL_MS ? { from, pulling: false, progress: 0 } : null;
}

/** Null when the first real move is down or sideways: a scroll or a swipe. */
export function pullMove(pull: Pull, to: Point): Pull | null {
  const up = pull.from.y - to.y;
  const aside = Math.abs(to.x - pull.from.x);
  if (!pull.pulling) {
    if (Math.max(Math.abs(up), aside) < SLOP_PX) return pull;
    if (up <= 0 || aside > up) return null;
  }
  return { ...pull, pulling: true, progress: Math.min(1, Math.max(0, up / PULL_PX)) };
}
