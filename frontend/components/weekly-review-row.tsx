"use client";

import Link from "@/components/app-link";
import { useEffect, useState } from "react";
import type { TrainingLoad } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { recordEvent } from "@/lib/events";
import { nf } from "@/lib/format";
import { getWeekReview, lastWeekStart, saveWeekReview, weekRange } from "@/lib/week-review";

/** "Your week, 23–29 Nov" on Today (design-proposals-2.md N1; it moved here
 *  from Coach): a plain row, not a card, until last week is reviewed or
 *  skipped. Only for a week with sessions; on any error it simply doesn't show. */
export function WeeklyReviewRow({ load }: { load: TrainingLoad | null }) {
  const lastWeek = lastWeekStart();
  // null until the stored review is read; unreadable counts as not reviewed.
  const [reviewed, setReviewed] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getWeekReview(lastWeek)
      .catch(() => null)
      .then((stored) => {
        if (!cancelled) setReviewed(stored !== null);
      });
    return () => {
      cancelled = true;
    };
  }, [lastWeek]);

  const week = load?.weekly.find((w) => w.week_start === lastWeek);
  if (!week || week.sessions === 0 || reviewed !== false || dismissed) return null;

  function skip() {
    setDismissed(true); // quiet after one dismissal, even if saving fails
    recordEvent("weekly_review_skipped");
    saveWeekReview(lastWeek, { status: "skipped", note: null }).catch(() => {});
  }

  return (
    <section aria-labelledby="your-week-title" className="flex items-center gap-2 py-3">
      <div className="min-w-0 flex-1">
        <h2 id="your-week-title" className="font-semibold">
          Your week, {weekRange(lastWeek)}
        </h2>
        <p {...SENSITIVE} className="text-sm text-ink-muted">
          {week.sessions} {week.sessions === 1 ? "session" : "sessions"} · load {nf.format(week.load)}
        </p>
      </div>
      <Link
        href="/review"
        className="inline-flex min-h-11 shrink-0 items-center rounded-md bg-elevated px-3 text-sm font-semibold text-accent"
      >
        Look back
      </Link>
      <button
        type="button"
        onClick={skip}
        className="inline-flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium text-ink-muted"
      >
        Skip
      </button>
    </section>
  );
}
