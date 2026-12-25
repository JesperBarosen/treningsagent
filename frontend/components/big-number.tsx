import type { ReactNode } from "react";
import { SENSITIVE } from "@/lib/discreet";

const SIZE = {
  /** Fills a dark moment: 300 px, and less on a low screen, so the buttons stay in view.
   *  Its digits start where the text under them does. */
  full: { rem: "min(18.75rem, 36dvh)", look: "-translate-x-[0.04em] leading-[0.86] font-light tracking-[-0.065em]", unit: "text-[2.75rem] font-light" },
  /** Leads Today and Log: 176 px, and 290 px on a wide screen. */
  hero: { rem: "11rem", wide: "18.125rem", look: "leading-[0.92] font-light tracking-[-0.055em]", unit: "text-2xl" },
  /** Leads any other page: 148 px. */
  page: { rem: "9.25rem", look: "leading-[0.92] font-light tracking-[-0.055em]", unit: "text-2xl" },
  /** Leads a step of the landing page: 112 px, and up to 250 px on a wide screen. */
  step: { rem: "7rem", wide: "min(19vw, 15.625rem, 30dvh)", look: "leading-[0.9] font-light tracking-[-0.06em]", unit: "text-2xl font-light md:text-[min(4.5vw,3.5rem)]" },
  /** Leads a section: 72 px. */
  section: { rem: "4.5rem", look: "leading-none font-light tracking-[-0.05em]", unit: "text-lg" },
  /** One of a few in a row: 44 px, and 48 px on a wide screen. */
  row: { rem: "2.75rem", wide: "3rem", look: "leading-[1.05] font-light tracking-[-0.04em]", unit: "text-meta" },
  /** A fact beside others: 28 px, and 34 px on a wide screen. */
  stat: { rem: "1.75rem", wide: "2.125rem", look: "leading-[1.2] font-normal tracking-[-0.01em]", unit: "text-meta" },
} as const;

/** How wide a value is in Figtree 300, in em, a little on the safe side. */
export function widthInEm(value: string): number {
  let em = 0;
  for (const c of value) em += /[.,:'’\s]/.test(c) ? 0.3 : /[A-ZÆØÅmw%–—]/.test(c) ? 0.92 : 0.62;
  return em;
}

/** A digit's own width in Figtree 300, in em, measured. */
const DIGIT: Record<string, number> = { 0: 0.64, 1: 0.41, 2: 0.55, 3: 0.54, 4: 0.62, 5: 0.57, 6: 0.56, 7: 0.53, 8: 0.62, 9: 0.56, ":": 0.24, ".": 0.2 };

/** The same for the largest size, which has no room to give away: the digits as
 *  they are, set as tight as that size is. */
function tightEm(value: string, ticking: boolean): number {
  let em = 0.03;
  for (const c of value) em += (/\d/.test(c) && ticking ? 0.62 : (DIGIT[c] ?? widthInEm(c))) - 0.065;
  return em;
}

/** The number is the design: one large thin number, with its unit after it and
 *  its caption under it. It takes its size from `size`, and gets smaller only
 *  when the value would not fit its box ("12 450", "1:51", large text), so it is
 *  never cut. The box must have a width (a block, or flex-1 in a row).
 *  With no number to show, say it in words: `BigTitle`. */
export function BigNumber({
  value,
  unit,
  joined = false,
  caption,
  size = "page",
  as: Tag = "p",
  sensitive = true,
  ticking = false,
  id,
}: {
  value: string;
  /** Small, right after the number: "km", "of 38 km". */
  unit?: string;
  /** The unit belongs to the number, with no space between: "10%", "4th". */
  joined?: boolean;
  /** Muted, under it: "km, Thursday 24 December". */
  caption?: ReactNode;
  size?: keyof typeof SIZE;
  /** "h1" when the number is the page's heading; the caption is then part of it. */
  as?: "h1" | "h2" | "p" | "div" | "span";
  /** Blurred in discreet mode. False only for a number that is not personal. */
  sensitive?: boolean;
  /** Digits of one width, for a number that counts on screen. The widest it gets
   *  ("00:00") keeps it at one size all the way. */
  ticking?: boolean | string;
  id?: string;
}) {
  const s = SIZE[size];
  const widest = typeof ticking === "string" && ticking.length > value.length ? ticking : value;
  const fit =
    size === "full"
      ? `calc((100cqi - ${unit ? (widthInEm(unit) * 2.75 + 0.75).toFixed(2) : 0}rem) / ${tightEm(widest, Boolean(ticking)).toFixed(3)})`
      : `calc(100cqi / ${widthInEm(widest).toFixed(2)})`;
  const vars = {
    "--n": `min(${s.rem}, ${fit})`,
    "--n-wide": `min(${"wide" in s ? s.wide : s.rem}, ${fit})`,
  } as React.CSSProperties;
  return (
    <Tag id={id} className="@container block w-full min-w-0 font-normal" data-big-number={size}>
      <span {...(sensitive ? SENSITIVE : {})} className="block" style={vars}>
        {/* Its font is taller than its line, and must not catch a tap meant for what is above. */}
        <span data-large="" className={`pointer-events-none inline-block text-(length:--n) whitespace-nowrap md:text-(length:--n-wide) ${s.look} ${ticking ? "tabular-nums" : ""}`}>
          {value}
        </span>
        {unit && !joined && " "}
        {unit && <span data-large="" className={`${joined ? "" : "pl-1"} ${s.unit} tracking-normal text-ink-muted`}>{unit}</span>}
      </span>
      {/* The space keeps the two apart when they are read out as one heading. */}
      {caption && " "}
      {caption && <span className={`block [overflow-wrap:anywhere] text-ink-muted ${size === "row" || size === "stat" ? "text-meta" : size === "full" ? "mt-3 text-xl" : "mt-2 text-lg"}`}>{caption}</span>}
    </Tag>
  );
}

/** A page's own sentence, thin and large, where no number leads the page. */
export function BigTitle({ children, id, as: Tag = "h1" }: { children: ReactNode; id?: string; as?: "h1" | "h2" | "p" }) {
  return (
    <Tag id={id} className="text-title font-light tracking-[-0.03em] text-balance [overflow-wrap:anywhere]">
      {children}
    </Tag>
  );
}
