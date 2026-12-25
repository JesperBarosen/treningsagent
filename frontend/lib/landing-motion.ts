// How the landing page moves (app/welcome): a pure function from how far the
// page is scrolled to where everything stands. Only transform and opacity, so a
// phone can draw it 60 times a second. The page itself scrolls as any page does.

/** How far to scroll from one step to the next, in screens. A press on Page
 *  Down (0.9 of a screen) always ends where a step can be read. */
export const STEP_SCREENS = 1.4;
/** The part of that way, at each end, where the step stands still. */
const REST = 0.2;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n));

/** 0 to 2: which step is shown, and how far it is on the way to the next. */
export function progress(scrolled: number, screen: number): number {
  const way = Math.min(2, Math.max(0, scrolled / (screen * STEP_SCREENS)));
  const step = Math.min(1, Math.floor(way));
  return step + ease((way - step - REST) / (1 - 2 * REST));
}

/** Where to scroll to for a step. */
export const scrollFor = (step: number, screen: number) => Math.round(step * screen * STEP_SCREENS);

export type Frame = {
  steps: { opacity: number; y: number }[];
  /** How far down the blue level stands, in % of the screen. */
  level: number;
  /** The phone: closed is 0, all its layers apart is 1. */
  open: number;
  turn: number;
  /** How large the phone is, and how far it moves aside (% of the window) or up (px),
   *  so its open layers have room beside or under the text of the second step. */
  size: number;
  across: number;
  up: number;
  /** The coach's answer over Today, in the front layer. */
  coach: number;
};

/** `edge`: where the level stands on the second step of a narrow screen, in %.
 *  `room`: how much of its size the open phone has on a wide one, so it ends before the text. */
export function frame(p: number, wide: boolean, { edge = 39, room = 1 } = {}): Frame {
  const open = ease(1 - Math.abs(p - 1) / 0.8);
  return {
    steps: [0, 1, 2].map((i) => ({ opacity: ease((0.42 - Math.abs(p - i)) / 0.16), y: (i - p) * 90 })),
    level: wide ? Math.max(0, 78 - p * 63) : p < 1 ? 78 - p * (78 - edge) : edge * (2 - p),
    open,
    turn: -13 + ease(p / 2) * 26 - 13 * open + (p > 1 ? 6 * (p - 1) : 0),
    size: 1 - open * (wide ? 1 - 0.78 * room : 0.34),
    across: wide ? -36 * open : 0,
    up: wide ? 0 : 150 * open,
    coach: ease((p - 1.42) / 0.16),
  };
}

const n = (x: number) => Number(x.toFixed(3));
export const tilt = ({ open, turn, size }: Frame) =>
  `scale(${n(size)}) rotateX(${n(open * 56)}deg) rotateY(${n(turn)}deg) rotateZ(${n(open * -38)}deg)`;
/** How far a layer stands from the middle of the phone when it is open, in px. */
export const LAYER_Z = { case: -230, plan: -220, paper: 0, today: 220, coach: 220 } as const;
