"use client";

import { useAppRouter } from "@/components/app-link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { TrendChip } from "@/app/dashboard/dashboard-view";
import { Bars } from "@/components/bars";
import { BigNumber } from "@/components/big-number";
import { FormError } from "@/components/form-error";
import { GradeDot } from "@/components/grade";
import { LABEL, TEXTAREA } from "@/components/field";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { Button, ButtonLink, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getProgression, getSessions, getTrainingLoad, type Session } from "@/lib/api";
import { BAND_LABELS } from "@/lib/dashboard";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { recordEvent } from "@/lib/events";
import { formatPace, nf, parseDay, toIso, weekStart } from "@/lib/format";
import { openedInApp } from "@/lib/opener";
import { longRange } from "@/lib/plan-numbers";
import { effortDays, sessionLine } from "@/lib/session-numbers";
import {
  buildWeekReview,
  getWeekReview,
  lastWeekStart,
  NOTE_MAX,
  saveWeekReview,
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
  | { status: "ready"; review: WeekReviewData | null; stored: StoredWeekReview | null; sessions: Session[] };

const range = (monday: string) => {
  const end = parseDay(monday);
  end.setDate(end.getDate() + 6);
  return longRange(monday, toIso(end));
};

/** The review for `?week=` (or last week), read in the browser. */
export function ReviewViewFromUrl() {
  return <ReviewView week={useSearchParams().get("week") ?? undefined} />;
}

/** What the prerendered page shows until the browser has read `?week=`. */
export function ReviewSkeleton() {
  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader title="Your week" back="/you" />
      <div className="mt-3">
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
        // Only for how hard each day was: without them the rest still shows.
        getSessions((weeksAgo(week) + 1) * 7, signal).catch(() => []),
      ])
        .then(([load, progression, stored, sessions]) =>
          setState({ status: "ready", review: buildWeekReview(load, progression, week), stored, sessions }),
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
        title={`Your week, ${range(week)}`}
        back="/you"
      />
      <div className="mt-3">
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
          <Review week={week} review={state.review} stored={state.stored} sessions={state.sessions} fresh={fresh} />
        )}
      </div>
    </div>
  );
}

function Review({
  week,
  review,
  stored,
  sessions,
  fresh,
}: {
  week: string;
  review: WeekReviewData | null;
  stored: StoredWeekReview | null;
  sessions: Session[];
  /** The week before this one: it has just ended. */
  fresh: boolean;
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
      setBusy(false); // Next keeps this page, and the user can open it again
      if (openedInApp()) window.history.back();
      else router.push("/");
    } catch {
      setError("Couldn't save your review. Try again in a moment.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {review ? <WeekNumbers review={review} week={week} sessions={sessions} /> : <p className="text-ink-muted">No numbers for this week.</p>}

      <div className="border-t border-line-strong pt-3">
        {fresh && <p className="mb-3 text-ink-muted">A fresh week has started.</p>}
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

      {error && <FormError>{error}</FormError>}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => finish("done")} disabled={busy} className="min-w-[min(100%,10rem)] flex-1">
          {stored?.status === "done" ? "Save" : "Done"}
        </Button>
        {stored?.status !== "done" && (
          <Button variant="outline" onClick={() => finish("skipped")} disabled={busy} className="min-h-14">
            Skip
          </Button>
        )}
      </div>
      <ButtonLink href="/plan" variant="text" className="w-full">
        See this week&apos;s plan
      </ButtonLink>
    </div>
  );
}

function WeekNumbers({ review: r, week, sessions }: { review: WeekReviewData; week: string; sessions: Session[] }) {
  const before = (n: number | null) => (n === null ? null : `${nf.format(n)} the week before`);
  return (
    <>
      <div {...REVEAL_UNIT} className="-mt-1 -ml-1">
        <BigNumber value={r.lead.value} caption={<span className="pl-1">{r.lead.caption}</span>} />
      </div>

      <HowHard week={week} sessions={sessions} />

      <LineSection label="What it means" side>
        <p {...SENSITIVE} className="text-lg leading-7">
          <span className="sr-only">Coach: </span>
          {r.sentence}
        </p>
      </LineSection>

      <LineSection label="The week">
        <dl {...SENSITIVE} className="grid grid-cols-2 gap-3">
          <Fact label={r.sessions === 1 ? "session" : "sessions"} value={nf.format(r.sessions)} sub={before(r.prevSessions)} />
          <Fact label="load" value={nf.format(r.load)} sub={before(r.prevLoad)} />
        </dl>
        {(r.runs > 0 || r.climbingSessions > 0) && (
          <div {...SENSITIVE} role="group" aria-label="Highlights" className="mt-3 space-y-3 border-t border-line pt-3">
            <p className="text-ink-muted">
              {[
                r.runs > 0 && `${r.runs} ${r.runs === 1 ? "run" : "runs"}`,
                r.climbingSessions > 0 && `${r.climbingSessions} climbing ${r.climbingSessions === 1 ? "session" : "sessions"}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {r.hardestSent && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span>Hardest send</span>
                <span className="flex min-w-0 flex-wrap items-center gap-2 capitalize">
                  <GradeDot grade={r.hardestSent} />
                  {r.hardestSent}
                  <TrendChip trend={r.hardestSentTrend} />
                </span>
              </div>
            )}
            {r.pace && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span>Pace, {BAND_LABELS[r.pace.band].toLowerCase()}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  {formatPace(r.pace.minPerKm)} /km
                  <TrendChip trend={r.pace.trend} />
                </span>
              </div>
            )}
            <p className="text-meta text-ink-muted">Trends compare the last 2 weeks with the 4 before, like the Dashboard.</p>
          </div>
        )}
      </LineSection>
    </>
  );
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The effort of each day's hardest session, as bars to choose from. It opens on
 *  the hardest day. Nothing when no session of the week is known. */
function HowHard({ week, sessions }: { week: string; sessions: Session[] }) {
  const days = effortDays(sessions, week);
  const top = Math.max(...days.map((d) => d.effort));
  const [picked, setPicked] = useState<number | null>(null);
  if (!top) return null;
  const at = picked ?? days.findIndex((d) => d.effort === top);
  const day = days[at];
  return (
    <LineSection label="How hard each day was">
      {/* As tall for a rest day as for the longest of two sessions, so the bars stay under the finger. */}
      <div {...REVEAL_UNIT} className="flex min-h-20 flex-wrap items-end justify-between gap-x-4">
        <div className="min-w-[min(100%,8rem)] flex-1">{day.effort ? <BigNumber size="section" value={String(day.effort)} unit="of 10" /> : <p className="py-2 text-[2.75rem] leading-none font-light">Rest</p>}</div>
        <div className="min-w-0 basis-36 text-right" style={{ flexGrow: 2 }}>
          <p className="font-semibold">{DAYS[at]}</p>
          {day.sessions.length ? (
            day.sessions.map((s) => (
              <p key={s.id} {...SENSITIVE} className="line-clamp-2 [overflow-wrap:anywhere] text-ink-muted">
                {sessionLine(s)}
              </p>
            ))
          ) : (
            <p className="text-ink-muted">Nothing logged</p>
          )}
        </div>
      </div>
      <div className="mt-4">
        <Bars
          label="Effort each day"
          bars={days.map((d, i) => ({ key: d.date, label: DAYS[i][0], name: d.effort ? DAYS[i] : `${DAYS[i]}, nothing logged`, value: d.effort, text: String(d.effort) }))}
          chosen={at}
          onChoose={setPicked}
          unit="of 10"
          sport={day.sport === "running" || day.sport === "climbing" ? day.sport : null}
          number={null}
          height={108}
        />
      </div>
    </LineSection>
  );
}

function Fact({ label, value, sub }: { label: string; value: string; sub: string | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-muted">{label}</dt>
      <dd>
        <BigNumber size="stat" as="span" sensitive={false} value={value} />
      </dd>
      {sub && <dd className="text-meta text-ink-muted">{sub}</dd>}
    </div>
  );
}

function LoadingReview() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading your week">
      <Skeleton className="h-32 w-52" />
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-40" />
      <Skeleton className="h-16" />
    </div>
  );
}
