"use client";

import type { CSSProperties, KeyboardEvent } from "react";
import { SENSITIVE } from "@/lib/discreet";
import { widthInEm } from "./big-number";
import { MinusIcon, PlusIcon } from "./icons";

// A number that is typed or stepped, on a line instead of in a box: the Log
// form's kilometres and minutes. The line under it is the field's edge.

const INPUT =
  "block w-full min-w-0 rounded-t-sm border-b border-control bg-transparent font-light text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
const STEP = "grid size-14 shrink-0 place-items-center rounded-md border border-control text-ink active:bg-sunken";

const read = (text: string) => Number(text.trim().replace(",", "."));

/** One step up or down, from whatever was typed. Down stops at one step, and
 *  leaves a number that is under it already as it is. */
export function stepped(text: string, by: number): string {
  const step = Math.abs(by);
  const n = read(text);
  if (text.trim() === "" || !Number.isFinite(n)) return by > 0 ? String(step) : text;
  const next = Math.max(step, Math.round((n + by) * 100) / 100);
  return String(by > 0 ? next : Math.min(n, next));
}

type Props = {
  id: string;
  /** Its name, also when only the unit shows: "Distance (km)". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  step: number;
  decimals?: boolean;
  invalid?: boolean;
};

function useField({ value, onChange, step }: Pick<Props, "value" | "onChange" | "step">) {
  const move = (by: number) => onChange(stepped(value, by));
  return {
    move,
    onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      move(e.key === "ArrowUp" ? step : -step);
    },
  };
}

const lower = (label: string) => label.replace(/ \(.*/, "").toLowerCase();

/** The number that leads the form: 176 px, or 72 px in a sheet, smaller only when
 *  it would not fit. Over and under each other: + and −. */
export function LeadField({ unit, size = "page", ...p }: Props & { unit: string; size?: "page" | "sheet" }) {
  const { move, onKeyDown } = useField(p);
  const em = widthInEm(p.value || "0") + 0.1;
  const page = size === "page";
  return (
    <div className={`flex gap-4 ${page ? "items-end" : "items-start"}`}>
      <div className="@container min-w-0 flex-1">
        <input
          id={p.id}
          type="text"
          inputMode={p.decimals ? "decimal" : "numeric"}
          autoComplete="off"
          aria-label={p.label}
          aria-invalid={p.invalid || undefined}
          placeholder="0"
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={onKeyDown}
          className={`${INPUT} h-[1.02em] text-(length:--n) leading-none tracking-[-0.055em]`}
          style={{ "--n": `min(${page ? "11rem" : "4.5rem"}, calc(100cqi / ${em.toFixed(2)}))` } as CSSProperties}
          {...SENSITIVE}
        />
        <p aria-hidden="true" className="mt-2 text-lg text-ink-muted">
          {unit}
        </p>
      </div>
      <div className={`flex gap-3 ${page ? "flex-col" : "flex-row-reverse"}`}>
        <button type="button" aria-label={`More ${lower(p.label)}`} onClick={() => move(p.step)} className={STEP}>
          <PlusIcon size={20} />
        </button>
        <button type="button" aria-label={`Less ${lower(p.label)}`} onClick={() => move(-p.step)} className={STEP}>
          <MinusIcon size={20} />
        </button>
      </div>
    </div>
  );
}

/** A second number, with its name on the left. Under it: what follows from it. */
export function SideField({ note, ...p }: Props & { note?: string | null }) {
  const { move, onKeyDown } = useField(p);
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-line-strong pt-3">
      <label htmlFor={p.id} className="section-label w-21 shrink-0 pt-1">
        {p.label}
      </label>
      <div className="min-w-20 flex-1 basis-20">
        <input
          id={p.id}
          type="text"
          inputMode={p.decimals ? "decimal" : "numeric"}
          autoComplete="off"
          aria-invalid={p.invalid || undefined}
          placeholder="0"
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={onKeyDown}
          className={`${INPUT} min-h-12 text-[2.25rem] leading-none tracking-[-0.04em]`}
          {...SENSITIVE}
        />
        <p aria-live="polite" {...SENSITIVE} className="mt-1 min-h-5 text-meta text-ink-muted">
          {note}
        </p>
      </div>
      <div className="flex gap-3">
        <button type="button" aria-label={`Less ${lower(p.label)}`} onClick={() => move(-p.step)} className={STEP}>
          <MinusIcon size={20} />
        </button>
        <button type="button" aria-label={`More ${lower(p.label)}`} onClick={() => move(p.step)} className={STEP}>
          <PlusIcon size={20} />
        </button>
      </div>
    </div>
  );
}
