import type { PlannedSession } from "@/lib/api";

/** Two lines at 375 px (e2e/layout/pain-line.layout.ts), so there is no room for one more word. */
export const PAIN_LINE = "Ill or in pain? Don't just follow the plan. Chest pain, fainting, trouble breathing: call 113. If it passed, see a doctor.";

/** The fixed line about pain. No code decides if anyone is unwell: it is always above the message
 *  field in Coach, and with `sessions` it stands where one of them is a run. It can't be removed. */
export function PainLine({ sessions }: { sessions?: PlannedSession[] }) {
  if (sessions && !sessions.some((s) => s.sport === "running")) return null;
  return (
    // 8 px wider than its column: a phone that draws the letters wider still has two lines. With very large
    // text it grows to 20 px, so that all of it stands above the message field in Coach (at 320 px it scrolls).
    <p role="note" className={`-mr-2 text-[min(0.8125rem,20px)] leading-[1.54] text-ink-muted ${sessions ? "" : "mb-2 max-h-[max(15cqh,calc(100cqh-14rem))] overflow-y-auto overscroll-contain"}`}>
      {PAIN_LINE}
    </p>
  );
}
