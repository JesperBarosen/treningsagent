"use client";

import Link, { useAppRouter } from "@/components/app-link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { PlanIcon } from "@/components/icons";
import { LoadNotes } from "@/components/load-notes";
import { PageHeader } from "@/components/page-header";
import { Button, EmptyState } from "@/components/states";
import { answeredElsewhere } from "@/lib/card-check";
import { ApiError, createPlan, type PlannedSession } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { dateRange, goalLine, weekContaining } from "@/lib/plans";
import { parsePreview, peekPreview, reportProposalSettled, subscribePreview } from "@/lib/plan-preview";
import { PlanCalendar } from "../plan-view";

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD, local

/** The whole proposed plan, week by week with every target (#135), before
 *  anything is saved. Accept stores it (POST /plans) and Dismiss leaves nothing
 *  behind; either way the chat card is told when the chat next opens. */
export function ProposalPreview() {
  const raw = useSyncExternalStore(subscribePreview, peekPreview, () => null);
  const handed = useMemo(() => parsePreview(raw), [raw]);
  const router = useAppRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answered on another device before this Accept: no buttons left.
  const [stale, setStale] = useState(false);

  if (!handed) {
    return (
      <div>
        <PageHeader title="Plan proposal" back="/coach" />
        <EmptyState
          icon={<PlanIcon size={26} />}
          title="No proposal to show"
          action={
            <Link
              href="/coach"
              className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-on-accent"
            >
              Back to the coach
            </Link>
          }
        >
          Ask the coach for a plan, then tap View plan on its card.
        </EmptyState>
      </div>
    );
  }

  const { ref, proposal } = handed;
  const { plan } = proposal;
  const said = proposal.context?.user_said ?? [];
  const now = today();

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      if (await answeredElsewhere(ref, "proposals")) {
        setStale(true);
        return;
      }
      const stored = await createPlan(proposal.accept);
      reportProposalSettled(ref, { accepted: stored });
      router.push("/plan");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the plan. Try again.");
      setBusy(false);
    }
  }

  function dismiss() {
    reportProposalSettled(ref, { dismissed: proposal });
    router.push("/coach");
  }

  return (
    <div className="min-w-0 pb-12">
      <PageHeader
        title={plan.name}
        back="/coach"
        above={
          <p role="status" className="section-label mb-1">
            Proposal, not saved
          </p>
        }
        below={
          <>
            {plan.weeks} weeks · {dateRange(plan.start_date, plan.end_date)}
            {proposal.goal ? ` · goal: ${goalLine(proposal.goal)}` : ""}
          </>
        }
      />

      {(plan.rationale || said.length > 0 || proposal.short_start || proposal.load_advice || proposal.load_limit) && (
        <div className="mt-4 space-y-2 border-y border-line py-3 text-sm">
          {plan.rationale && <p>{plan.rationale}</p>}
          {proposal.short_start && (
            <p {...SENSITIVE} className="text-ink-muted">
              {proposal.short_start}
            </p>
          )}
          <LoadNotes advice={proposal.load_advice} limit={proposal.load_limit} />
          {said.length > 0 && (
            <p className="text-ink-muted">
              Based on what you said: {said.map((s) => `“${s}”`).join(", ")}
            </p>
          )}
        </div>
      )}

      <PlanCalendar
        startDate={plan.start_date}
        weeks={plan.weeks}
        weekMeta={plan.week_meta}
        sessions={plan.sessions as PlannedSession[]}
        today={now}
        // The week containing today once the plan has started, otherwise week 1;
        // never the last week just because the start date has passed.
        current={weekContaining(plan.start_date, plan.weeks, now)}
        opensOn={1}
      />

      {error && (
        <p role="alert" className="mt-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {stale ? (
        <p role="alert" className="mt-4 rounded-md bg-sunken px-4 py-3 text-sm">
          This plan was already answered on another device, so nothing was saved now.{" "}
          <Link href="/coach" className="inline-flex min-h-11 items-center font-semibold underline">
            Back to the coach
          </Link>
        </p>
      ) : (
      <>
      <div className="mt-4 flex gap-2">
        <Button onClick={accept} disabled={busy} className="flex-1">
          {busy ? "Saving…" : "Accept"}
        </Button>
        <button
          type="button"
          onClick={dismiss}
          disabled={busy}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-elevated px-5 text-sm font-semibold text-ink disabled:text-faint"
        >
          Dismiss
        </button>
      </div>
      <p className="mt-2 text-center text-meta text-ink-muted">Nothing is saved until you tap Accept.</p>
      </>
      )}
    </div>
  );
}
