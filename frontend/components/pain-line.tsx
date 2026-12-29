import type { PlannedSession } from "@/lib/api";

/** Two lines at 375 px (e2e/layout/pain-line.layout.ts), so there is no room for one more word. */
export const PAIN_LINE = "Ill or in pain? Your plan is no go-ahead. Chest pain, trouble breathing, racing heart: stop, get medical help, 113 if now.";

/** The fixed line about pain. No code decides if anyone is unwell: it is always above the message
 *  field in Coach, and with `sessions` it stands where one of them is a run. It can't be removed. */
export function PainLine({ sessions }: { sessions?: PlannedSession[] }) {
  if (sessions && !sessions.some((s) => s.sport === "running")) return null;
  return (
    // 8 px wider than its column: a phone that draws the letters wider still has two lines. In Coach it never
    // takes the message field off the screen, also with very large text: it scrolls then.
    <p role="note" className={`-mr-2 text-[0.8125rem] leading-5 text-ink-muted ${sessions ? "" : "mb-2 max-h-[max(15cqh,calc(100cqh-14rem))] overflow-y-auto overscroll-contain"}`}>
      {PAIN_LINE}
    </p>
  );
}
