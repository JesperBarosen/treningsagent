// The coach orb's shapes (redesign 2026-11-30, docs/design/redesign-2026-11-30/
// coach-orb-standalone.html), as pure functions so they can be tested and drawn
// by components/coach-orb.tsx. All in one 400 x 400 box with the orb centred.

export const ORB_BOX = 400;
const C = ORB_BOX / 2;
/** The silhouette's base radius; the rest of the box is room for the glow. */
export const ORB_R = 128;
/** The part of the box the orb shows: the blob at its widest (R × 1.13) with a
 *  little room. The glow outside it spills over the edge (overflow visible). */
export const ORB_VIEW = 288;
/** Points around each closed path. */
export const ORB_POINTS = 120;
/** The time the static frame is drawn at (reduced motion, the server render). */
export const STILL_TIME = 2.3;
/** How far the silhouette moves when the orb is active, and when it is calm. */
export const AMP_ACTIVE = 1;
export const AMP_CALM = 0.4;

/** The wobble at angle `th`: four sines (3θ, 5θ, 8θ, 11θ), each at its own speed. */
export function wobble(th: number, time: number, ph = 0): number {
  return (
    0.05 * Math.sin(3 * th + 1.3 * time + ph) +
    0.04 * Math.sin(5 * th - 1.7 * time + 1 + ph * 0.7) +
    0.025 * Math.sin(8 * th + 2.3 * time + 2 - ph) +
    0.014 * Math.sin(11 * th - 2.9 * time + ph * 1.3)
  );
}

/** A closed path of ORB_POINTS points at radius R * scale * (1 + amp * k * wobble),
 *  with a slow breath on top. */
export function orbPath(time: number, amp: number, scale = 1, ph = 0, k = 1): string {
  const breath = 1 + 0.012 * Math.sin(time * 1.1);
  let d = "";
  for (let i = 0; i <= ORB_POINTS; i++) {
    const th = (i / ORB_POINTS) * Math.PI * 2;
    const r = ORB_R * scale * (1 + amp * wobble(th, time, ph) * k) * breath;
    d += `${i ? "L" : "M"}${(C + r * Math.cos(th)).toFixed(1)} ${(C + r * Math.sin(th)).toFixed(1)}`;
  }
  return `${d}Z`;
}

export type Contour = { d: string; hi: boolean; opacity: number };

/** The 16 inner contour lines: smaller copies, each with its own phase and a
 *  stronger wobble; every third one in the light rim colour. */
export function contours(time: number, amp: number): Contour[] {
  return Array.from({ length: 16 }, (_, i) => {
    const k = i + 1;
    return {
      d: orbPath(time, amp, 1 - k * 0.052, k * 0.45, 1.3 + k * 0.06),
      hi: k % 3 === 0,
      opacity: Number((0.45 - k * 0.018).toFixed(2)),
    };
  });
}

export type Patch = { cx: number; cy: number; rx: number; ry: number; tone: "deep" | "orb" | "shade"; opacity: number };

/** The 6 blurred patches that drift inside the orb: dark ones, apricot ones and one fainter dark one (it was violet before the warm palette). */
export function patches(time: number): Patch[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = i * 1.05 + time * (0.25 + i * 0.04);
    const rr = 40 + (i % 3) * 22;
    const tone = i % 2 ? "deep" : i === 2 ? "shade" : "orb";
    return {
      cx: Number((C + rr * Math.cos(a)).toFixed(1)),
      cy: Number((C + rr * Math.sin(a * 1.2)).toFixed(1)),
      rx: 34 + (i % 2) * 18,
      ry: 26 + (i % 3) * 10,
      tone,
      opacity: tone === "deep" ? 0.35 : tone === "shade" ? 0.25 : 0.45,
    };
  });
}

/** The small static mark (nav icon, suggestion cards) in a 40 x 40 box: a blob
 *  and four inner lines, from the Today mockup. */
export function markPath(scale: number, ph: number): string {
  let d = "";
  for (let i = 0; i <= 48; i++) {
    const th = (i / 48) * Math.PI * 2;
    const r = 15 * scale * (1 + 0.06 * Math.sin(3 * th + ph) + 0.04 * Math.sin(5 * th - ph + 1));
    d += `${i ? "L" : "M"}${(20 + r * Math.cos(th)).toFixed(1)} ${(20 + r * Math.sin(th)).toFixed(1)}`;
  }
  return `${d}Z`;
}
