"use client";

import { useAppRouter } from "@/components/app-link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TrendChip } from "@/app/dashboard/dashboard-view";
import { GradeDot } from "@/components/grade";
import { LABEL, TEXTAREA } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { Button, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getProgression, getTrainingLoad } from "@/lib/api";
import { BAND_LABELS } from "@/lib/dashboard";
import { SENSITIVE } from "@/lib/discreet";
import { recordEvent } from "@/lib/events";
import { formatPace, nf, weekStart } from "@/lib/format";
import {
  buildWeekReview,
  getWeekReview,
  lastWeekStart,
  NOTE_MAX,
  saveWeekReview,
  weekRange,
  weeksAgo,
  type StoredWeekReview,
  type WeekReviewData,
  type WeekReviewStatus,
} from "@/lib/week-review";

/** The backend serves at most 12 weeks, and the review needs the week before too. */
const MAX_WEEKS_AGO = 10;

/** `?week=` if it is a Monday of a finished week we can show, else last week. */
export function reviewedWeek(param: string | undefined, today: Date = new Date()): string {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && weekStart(param) === param) {
    const ago = weeksAgo(param, today);
    if (ago >= 1 && ago <= MAX_WEEKS_AGO) return param;
  }
  return lastWeekStart(today);
}

type State =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; review: WeekReviewData | null; stored: StoredWeekReview | null };

/** The review for `?week=` (or last week), read in the browser. */
export function ReviewViewFromUrl() {
  return <ReviewView week={useSearchParams().get("week") ?? undefined} />;
}

/** What the prerendered page shows until the browser has read `?week=`. */
export function ReviewSkeleton() {
  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader title="Your week" back="/" />
      <div className="mt-8">
        <LoadingReview />
      </div>
    </div>
  );
}

export function ReviewView({ week: weekParam }: { week?: string }) {
  const week = reviewedWeek(weekParam);
  const [state, setState] = useState<State>({ status: "loading" });
  const recorded = useRef(false);

  const fetchAll = useCallback(
    (signal?: AbortSignal) => {
      const weeks = Math.min(weeksAgo(week) + 2, 12);
      Promise.all([
        getTrainingLoad(weeks, signal),
        getProgression(Math.max(weeks, 8), signal),
        // A missing or unreadable review only means "not reviewed yet".
        getWeekReview(week).catch(() => null),
      ])
        .then(([load, progression, stored]) =>
          setState({ status: "ready", review: buildWeekReview(load, progression, week), stored }),
        )
        .catch((e) => {
          if (signal?.aborted) return;
          setState({ status: "error", error: e instanceof ApiError ? e : new ApiError(String(e), 0) });
        });
    },
    [week],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAll(controller.signal);
    return () => controller.abort();
  }, [fetchAll]);

  // The success signal for N1: share of active weeks where the review is opened.
  useEffect(() => {
    if (recorded.current) return;
    recorded.current = true;
    recordEvent("weekly_review_opened");
  }, []);

  const fresh = weeksAgo(week) === 1;

  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader
        title="Your week"
        back="/"
        below={
          <>
            {weekRange(week)}
            {fresh && " · a fresh week has started"}
          </>
        }
      />
      <div className="mt-8">
        {state.status === "loading" && <LoadingReview />}
        {state.status === "error" && (
          <ErrorState
            offline={state.error.status === null}
            message={state.error.message}
            onRetry={() => {
              setState({ status: "loading" });
              fetchAll();
            }}
          />
        )}
        {state.status === "ready" && (
          <Review week={week} review={state.review} stored={state.stored} />
        )}
      </div>
    </div>
  );
}

function Review({
  week,
  review,
  stored,
}: {
  week: string;
  review: WeekReviewData | null;
  stored: StoredWeekReview | null;
}) {
  const router = useAppRouter();
  const [note, setNote] = useState(stored?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function finish(status: WeekReviewStatus) {
    setBusy(true);
    setError(null);
    try {
      await saveWeekReview(week, { status, note: status === "done" ? note : stored?.note ?? null });
      recordEvent(status === "done" ? "weekly_review_done" : "weekly_review_skipped");
      router.push("/coach");
    } catch {
      setError("Couldn't save your review. Try again in a moment.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {review ? <WeekNumbers review={review} /> : <p className="text-ink-muted">No numbers for this week.</p>}

      <div>
        <label htmlFor="week-note" className={LABEL}>
          Note for next week
        </label>
        <textarea
          {...SENSITIVE}
          id="week-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={NOTE_MAX}
          rows={2}
          placeholder="For example one easy run, rest fingers Wednesday"
          className={TEXTAREA}
        />
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button onClick={() => finish("done")} disabled={busy} className="flex-1">
          {stored?.status === "done" ? "Save" : "Done"}
        </Button>
        {stored?.status !== "done" && (
          <Button variant="ghost" onClick={() => finish("skipped")} disabled={busy} className="border border-control">
            Skip
          </Button>
        )}
      </div>
    </div>
  );
}

function WeekNumbers({ review: r }: { review: WeekReviewData }) {
  const before = (n: number | null, fmt: (n: number) => string) =>
    n === null ? null : `${fmt(n)} the week before`;
  return (
    <>
      {/* The stat line, as on Today: the sessions biggest, a thin divider, then the load. */}
      <dl {...SENSITIVE} className="flex divide-x divide-line">
        <Tile label="Sessions" big value={String(r.sessions)} sub={before(r.prevSessions, String)} />
        <Tile label="Load" value={nf.format(r.load)} sub={before(r.prevLoad, (n) => nf.format(n))} />
      </dl>

      {(r.runs > 0 || r.climbingSessions > 0) && (
        <section {...SENSITIVE} aria-label="Highlights" className="border-y border-line py-4 text-sm">
          <p className="text-ink-muted">
            {[
              r.runs > 0 && `${r.runs} ${r.runs === 1 ? "run" : "runs"}`,
              r.climbingSessions > 0 &&
                `${r.climbingSessions} climbing ${r.climbingSessions === 1 ? "session" : "sessions"}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {r.hardestSent && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span>Hardest send</span>
              <span className="flex items-center gap-2 capitalize">
                <GradeDot grade={r.hardestSent} />
                {r.hardestSent}
                <TrendChip trend={r.hardestSentTrend} />
              </span>
            </div>
          )}
          {r.pace && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span>Pace, {BAND_LABELS[r.pace.band].toLowerCase()}</span>
              <span className="flex items-center gap-2 tabular-nums">
                {formatPace(r.pace.minPerKm)} /km
                <TrendChip trend={r.pace.trend} />
              </span>
            </div>
          )}
        </section>
      )}

      <p {...SENSITIVE} className="leading-relaxed">
        <span className="sr-only">Coach: </span>
        {r.sentence}
      </p>
      <p className="text-meta text-ink-muted">Trends compare the last 2 weeks with the 4 before, like the Dashboard.</p>
    </>
  );
}

function Tile({ label, value, sub, big = false }: { label: string; value: string; sub: string | null; big?: boolean }) {
  return (
    <div className={`min-w-0 ${big ? "flex-[1.4] pr-4" : "flex-1 pl-4"}`}>
      <dt className="label-caps">{label}</dt>
      <dd>
        <span className={`block font-bold tabular-nums ${big ? "text-[2rem] leading-tight" : "text-xl leading-tight"}`}>{value}</span>
        {sub && <span className="block text-meta text-ink-muted tabular-nums">{sub}</span>}
      </dd>
    </div>
  );
}

function LoadingReview() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading your week">
      <div className="grid grid-cols-2 gap-2">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
      <Skeleton className="h-24" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}
