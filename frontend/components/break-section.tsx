"use client";

import { PauseControl } from "@/components/pause-panel";

/** Start or end a break (N5). Lives on the You tab (phones) and on the Account
 *  page, which the top bar's key icon opens at every width, so a break can be
 *  started and ended on desktop too. */
export function BreakSection({ className = "" }: { className?: string }) {
  return (
    <section aria-labelledby="break-title" className={className}>
      <h2 id="break-title" className="section-label">
        A break from training
      </h2>
      <p className="mt-2 mb-4 text-sm text-ink-muted">
        For injury, illness or travel. During a break, trends and the load ratio leave those days out instead of
        reading them as a drop.
      </p>
      <PauseControl />
    </section>
  );
}
