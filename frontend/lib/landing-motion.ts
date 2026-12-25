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
  /** How far apart the open layers stand, as a part of LAYER_Z. */
  spread: number;
  /** The coach's answer over Today, in the front layer. */
  coach: number;
};

/** `edge`: where the level stands on the second step of a narrow screen, in %.
 *  `room`: how much of its size the open phone has on a wide one, so it ends before the text.
 *  `place`: where the open phone stands on a narrow one (openPlace). */
export function frame(p: number, wide: boolean, { edge = 39, room = 1, place = { size: 0.66, across: 0, up: 150 } } = {}): Frame {
  const open = ease(1 - Math.abs(p - 1) / 0.8);
  return {
    steps: [0, 1, 2].map((i) => ({ opacity: ease((0.42 - Math.abs(p - i)) / 0.16), y: (i - p) * 90 })),
    level: wide ? Math.max(0, 78 - p * 63) : p < 1 ? 78 - p * (78 - edge) : edge * (2 - p),
    open,
    turn: -13 + ease(p / 2) * 26 - 13 * open + (p > 1 ? 6 * (p - 1) : 0),
    size: 1 - open * (1 - (wide ? 0.78 * room : place.size)),
    across: (wide ? -36 : place.across) * open,
    up: wide ? 0 : place.up * open,
    spread: wide ? 1 : NARROW_SPREAD,
    coach: ease((p - 1.42) / 0.16),
  };
}

const n = (x: number) => Number(x.toFixed(3));
export const tilt = ({ open, turn, size }: Frame) =>
  `scale(${n(size)}) rotateX(${n(open * 56)}deg) rotateY(${n(turn)}deg) rotateZ(${n(open * -38)}deg)`;
/** How far a layer stands from the middle of the phone when it is open, in px. */
export const LAYER_Z = { case: -230, plan: -220, paper: 0, today: 220, coach: 220 } as const;

/** On a narrow screen the layers stand closer, so each can be larger. */
const NARROW_SPREAD = 0.75;
/** The phone in landing.css: half its size, its corners, and the perspective, in px. */
const HALF = { x: 144.5, y: 312.5, corner: 43, perspective: 1700 };

/** The box around all the open layers on a narrow screen, in px from the middle of
 *  the phone at its full size. The same turns as `tilt`, for points along each edge. */
function openBox() {
  const { open, turn } = frame(1, false);
  const [ax, ay, az] = [open * 56, turn, open * -38].map((deg) => (deg * Math.PI) / 180);
  const box = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const [name, z] of Object.entries(LAYER_Z)) {
    const out = name === "case" ? 9 : 0; // the case is a little larger (inset in landing.css)
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * 2 * Math.PI;
      const r = HALF.corner + out;
      const x = Math.sign(Math.cos(a)) * (HALF.x - HALF.corner) + r * Math.cos(a);
      const y = Math.sign(Math.sin(a)) * (HALF.y - HALF.corner) + r * Math.sin(a);
      const x1 = x * Math.cos(az) - y * Math.sin(az);
      const y1 = x * Math.sin(az) + y * Math.cos(az);
      const x2 = x1 * Math.cos(ay) + z * NARROW_SPREAD * Math.sin(ay);
      const z2 = z * NARROW_SPREAD * Math.cos(ay) - x1 * Math.sin(ay);
      const near = HALF.perspective / (HALF.perspective - (y1 * Math.sin(ax) + z2 * Math.cos(ax)));
      const [sx, sy] = [x2 * near, (y1 * Math.cos(ax) - z2 * Math.sin(ax)) * near];
      box.left = Math.min(box.left, sx);
      box.right = Math.max(box.right, sx);
      box.top = Math.min(box.top, sy);
      box.bottom = Math.max(box.bottom, sy);
    }
  }
  return box;
}

/** The size and place that show the whole open phone on a narrow screen: between
 *  `top` (under the text) and `bottom` (over the button), and inside the width.
 *  `middle` is where the middle of the closed phone is. All in px from the top. */
export function openPlace({ width, top, bottom, middle }: { width: number; top: number; bottom: number; middle: number }) {
  const box = openBox();
  const size = Math.min(0.9, (width - 16) / (box.right - box.left), Math.max(0, bottom - top) / (box.bottom - box.top));
  return {
    size,
    across: ((-(box.left + box.right) / 2) * size * 100) / width,
    up: middle - (top + bottom) / 2 + ((box.top + box.bottom) / 2) * size,
  };
}
