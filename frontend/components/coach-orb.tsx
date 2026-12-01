"use client";

import { useEffect, useId, useRef, type CSSProperties } from "react";
import { usePrefersReducedMotion } from "@/lib/motion";
import {
  AMP_ACTIVE,
  AMP_CALM,
  contours,
  markPath,
  ORB_BOX,
  ORB_VIEW,
  orbPath,
  patches,
  STILL_TIME,
  type Patch,
} from "@/lib/orb";

/** A frame at most every 33 ms (about 30 a second): smooth enough for a slow
 *  shape, and half the work of 60 on a phone. */
const FRAME_MS = 33;

const TONE: Record<Patch["tone"], string> = { deep: "var(--orb-deep)", orb: "var(--orb)", shade: "var(--orb-deep)" };

/** The coach orb (docs/design/redesign-2026-11-30, coach-orb-standalone.html):
 *  an apricot blob with a deep ember heart, inner contour lines and drifting
 *  patches, animated with requestAnimationFrame. Decorative: it is hidden from
 *  screen readers, so whatever sits on it carries the meaning.
 *
 *  `active` false calms it down (a smaller wobble). With `reducedMotion` (by
 *  default the system setting) it draws one still frame. The loop pauses while
 *  the orb is off screen or the tab is hidden. The first render is the still
 *  frame, so the server and the browser agree. */
export function CoachOrb({
  size = 280,
  active = true,
  reducedMotion,
  className,
}: {
  /** Width and height: px, or any CSS length such as "min(70vw, 300px)". */
  size?: number | string;
  active?: boolean;
  reducedMotion?: boolean;
  className?: string;
}) {
  const systemReduced = usePrefersReducedMotion();
  const still = reducedMotion ?? systemReduced;
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  // Read by the running loop, so changing `active` eases the wobble without a restart.
  const targetAmp = useRef(active ? AMP_ACTIVE : AMP_CALM);
  useEffect(() => {
    targetAmp.current = active ? AMP_ACTIVE : AMP_CALM;
  }, [active]);

  // The still frame. While animating it stays the same whatever `active` is,
  // so a re-render never resets what the loop drew.
  const amp0 = still && !active ? AMP_CALM : AMP_ACTIVE;
  const blob = orbPath(STILL_TIME, amp0);
  const lines = contours(STILL_TIME, amp0);
  const spots = patches(STILL_TIME);

  useEffect(() => {
    const svg = svgRef.current;
    if (still || !svg) return;
    const blobs = [...svg.querySelectorAll("[data-orb-blob]")];
    const lineEls = [...svg.querySelectorAll("[data-orb-line]")];
    const patchEls = [...svg.querySelectorAll("[data-orb-patch]")];
    let frame = 0;
    let last = 0;
    let time = STILL_TIME;
    let amp = targetAmp.current;
    let onScreen = true;
    let running = false;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (last && now - last < FRAME_MS) return;
      // Time only moves while drawing, so a pause doesn't make it jump.
      time += last ? Math.min(now - last, 100) / 1000 : 0;
      last = now;
      amp += (targetAmp.current - amp) * 0.08;
      const d = orbPath(time, amp);
      for (const el of blobs) el.setAttribute("d", d);
      contours(time, amp).forEach((c, i) => lineEls[i]?.setAttribute("d", c.d));
      patches(time).forEach((p, i) => {
        patchEls[i]?.setAttribute("cx", String(p.cx));
        patchEls[i]?.setAttribute("cy", String(p.cy));
      });
    };

    const update = () => {
      const visible = onScreen && document.visibilityState !== "hidden";
      if (visible && !running) {
        running = true;
        last = 0;
        frame = requestAnimationFrame(draw);
      } else if (!visible && running) {
        running = false;
        cancelAnimationFrame(frame);
      }
    };

    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            onScreen = entry?.isIntersecting ?? true;
            update();
          });
    observer?.observe(svg);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [still]);

  // The box is the blob itself (288 of the 400 units); the glow spills over it.
  const box: CSSProperties = { width: size, height: size, overflow: "visible" };

  return (
    <svg
      ref={svgRef}
      viewBox={`${(ORB_BOX - ORB_VIEW) / 2} ${(ORB_BOX - ORB_VIEW) / 2} ${ORB_VIEW} ${ORB_VIEW}`}
      style={box}
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="coach-orb"
      data-still={still ? "" : undefined}
    >
      <defs>
        <radialGradient id={`${id}-body`} cx="0.45" cy="0.42" r="0.6">
          <stop offset="0" style={{ stopColor: "var(--orb-ember)", stopOpacity: 0.35 }} />
          <stop offset="0.55" style={{ stopColor: "var(--orb)", stopOpacity: 0.55 }} />
          <stop offset="0.9" style={{ stopColor: "var(--orb)", stopOpacity: 0.92 }} />
          <stop offset="1" style={{ stopColor: "var(--orb-hi)", stopOpacity: 1 }} />
        </radialGradient>
        <filter id={`${id}-soft`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <filter id={`${id}-patch`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
        <filter id={`${id}-rim`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <clipPath id={`${id}-clip`}>
          <path data-orb-blob="" d={blob} />
        </clipPath>
      </defs>
      {/* Outside: a soft apricot glow. */}
      <path
        data-orb-blob=""
        d={blob}
        fill="none"
        strokeWidth={22}
        filter={`url(#${id}-soft)`}
        style={{ stroke: "var(--orb)", strokeOpacity: 0.35 }}
      />
      <path data-orb-blob="" d={blob} fill={`url(#${id}-body)`} />
      {/* Inside, clipped to the blob: drifting patches, then the contour lines. */}
      <g clipPath={`url(#${id}-clip)`}>
        {spots.map((p, i) => (
          <ellipse
            key={i}
            data-orb-patch=""
            cx={p.cx}
            cy={p.cy}
            rx={p.rx}
            ry={p.ry}
            filter={`url(#${id}-patch)`}
            style={{ fill: TONE[p.tone], fillOpacity: p.opacity }}
          />
        ))}
        {lines.map((l, i) => (
          <path
            key={i}
            data-orb-line=""
            d={l.d}
            fill="none"
            strokeWidth={0.6}
            style={{ stroke: l.hi ? "var(--orb-hi)" : "var(--orb)", strokeOpacity: l.opacity }}
          />
        ))}
      </g>
      {/* The rim: a blurred light edge and a sharp one on top. */}
      <path
        data-orb-blob=""
        d={blob}
        fill="none"
        strokeWidth={4}
        filter={`url(#${id}-rim)`}
        style={{ stroke: "var(--orb-hi)", strokeOpacity: 0.55 }}
      />
      <path data-orb-blob="" d={blob} fill="none" strokeWidth={1.4} style={{ stroke: "var(--orb-hi)", strokeOpacity: 0.95 }} />
    </svg>
  );
}

const MARK_BLOB = markPath(1, 0);
const MARK_LINES = [0.8, 0.62, 0.45, 0.3].map((s, i) => markPath(s, 0.6 + i * 0.5));

/** The orb as a small still mark (about 32 px): the Coach tab's icon and the
 *  sign of a coach suggestion. The lines take the text colour, so it follows
 *  the tab's state like the other icons. Decorative. */
export function CoachOrbMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="coach-orb-mark"
    >
      <path d={MARK_BLOB} fill="none" strokeWidth={4} style={{ stroke: "var(--orb)", strokeOpacity: 0.3 }} />
      <path d={MARK_BLOB} style={{ fill: "var(--orb)", fillOpacity: 0.45 }} />
      {MARK_LINES.map((d) => (
        <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth={0.5} strokeOpacity={0.35} />
      ))}
      <path d={MARK_BLOB} fill="none" stroke="currentColor" strokeWidth={1.1} strokeOpacity={0.9} />
    </svg>
  );
}
