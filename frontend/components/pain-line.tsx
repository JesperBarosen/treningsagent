import type { PlannedSession } from "@/lib/api";

/** Two lines at 375 px (e2e/layout/pain-line.layout.ts), so there is no room for one more word. */
export const PAIN_LINE = "Ill or in pain? Don't just follow the plan. Chest pain, fainting, trouble breathing: call 113. If it passed, see a doctor.";

/** In Coach the message field must stay on the screen: very large text stops at 20 px here, and what has no room scrolls. */
const IN_COACH =
  "mb-2 text-[min(0.8125rem,20px)] max-h-[max(15cqh,calc(100cqh-14rem))] overflow-y-auto overscroll-contain group-data-new-chat/composer:max-h-[max(45cqh,calc(100cqh-14rem))]";

/** The fixed line about pain. No code decides if anyone is unwell: it is always above the message
 *  field in Coach, and with `sessions` it stands where one of them is a run. It can't be removed. */
export function PainLine({ sessions }: { sessions?: PlannedSession[] }) {
  if (sessions && !sessions.some((s) => s.sport === "running")) return null;
  return (
    // 8 px wider than its column: a phone that draws the letters wider still has two lines.
    <p role="note" className={`-mr-2 leading-[1.54] text-ink-muted ${sessions ? "text-[0.8125rem]" : IN_COACH}`}>
      {PAIN_LINE}
    </p>
  );
}
