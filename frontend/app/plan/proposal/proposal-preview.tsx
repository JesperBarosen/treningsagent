"use client";

import Link, { useAppRouter } from "@/components/app-link";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { sheetBehind } from "@/components/bottom-sheet";
import { PlanIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { LoadNotes } from "@/components/load-notes";
import { PageHeader } from "@/components/page-header";
import { PlannedSheet } from "@/components/planned-sheet";
import { Button, ButtonLink, EmptyState } from "@/components/states";
import { TwoColumns } from "@/components/two-columns";
import { answeredElsewhere } from "@/lib/card-check";
import { ApiError, createPlan, type PlannedSession } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { todayIso } from "@/lib/format";
import { focusMessageField } from "@/lib/message-field";
import { planWeeks } from "@/lib/plan-numbers";
import { dateRange, goalLine, weekContaining } from "@/lib/plans";
import { parsePreview, peekPreview, reportProposalSettled, subscribePreview } from "@/lib/plan-preview";
import { plainRules } from "@/lib/rule-words";
import { WeekDays, WeekLead } from "../plan-weeks";

/** The bar with the answers lies over the bottom of the page: a control that
 *  gets focus is scrolled clear of it. Measured, since it grows with an error. */
function keepClearOfBar(bar: HTMLDivElement | null) {
  const main = bar?.closest<HTMLElement>("main");
  if (!bar || !main) return;
  const scrollers = [main, document.documentElement];
  const pad = () => scrollers.forEach((s) => (s.style.scrollPaddingBottom = `${bar.offsetHeight + 72}px`));
  pad();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(pad);
  observer?.observe(bar);
  return () => {
    observer?.disconnect();
    scrollers.forEach((s) => (s.style.scrollPaddingBottom = ""));
  };
}

/** The whole proposed plan, week by week with every target (#135), before
 *  anything is saved. Accept stores it (POST /plans), Ask for something else goes
 *  to the coach's message field and leaves the proposal open, and Dismiss leaves
 *  nothing behind; the chat card is told of an answer when the chat next opens.
 *  The answers stay in view while the plan scrolls. */
export function ProposalPreview() {
  const raw = useSyncExternalStore(subscribePreview, peekPreview, () => null);
  const handed = useMemo(() => parsePreview(raw), [raw]);
  const router = useAppRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Answered on another device before this Accept: no buttons left.
  const [stale, setStale] = useState(false);
  const [week, setWeek] = useState<number | null>(null);
  const [opened, setOpened] = useState<PlannedSession | null>(null);
  const closeOpened = useCallback(() => setOpened(null), []);

  if (!handed) {
    return (
      <div>
        <PageHeader title="Proposed plan" back="/coach" />
        <EmptyState icon={<PlanIcon size={26} />} title="No proposal to show" action={<ButtonLink href="/coach">Back to the coach</ButtonLink>}>
          Ask the coach for a plan, then tap View plan on its card.
        </EmptyState>
      </div>
    );
  }

  const { ref, proposal } = handed;
  const { plan } = proposal;
  const said = proposal.context?.user_said ?? [];
  const now = todayIso();
  // The week containing today once the plan has started, otherwise week 1;
  // never the last week just because the start date has passed.
  const current = weekContaining(plan.start_date, plan.weeks, now);
  const shown = week ?? current ?? 1;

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
      setError(e instanceof ApiError ? plainRules(e.message) : "Couldn't save the plan. Try again.");
      setBusy(false);
    }
  }

  function askForMore() {
    router.push("/coach");
    focusMessageField();
  }

  function dismiss() {
    reportProposalSettled(ref, { dismissed: proposal });
    router.push("/coach");
  }

  const lead = (
    <>
      <PageHeader
        title={plan.name}
        back="/coach"
        below={
          <>
            <span role="status">Proposal, not saved</span> · {plan.weeks} weeks · {dateRange(plan.start_date, plan.end_date)}
          </>
        }
      />
      <WeekLead weeks={planWeeks(plan)} shown={shown} current={current} onShow={setWeek} />
      {(plan.rationale || proposal.goal || said.length > 0 || proposal.short_start || proposal.load_advice || proposal.load_limit) && (
        <LineSection label="Why" side>
          <div className="space-y-2">
            {plan.rationale && <p {...SENSITIVE}>{plainRules(plan.rationale)}</p>}
            {proposal.goal && <p {...SENSITIVE} className="text-ink-muted">Goal: {goalLine(proposal.goal)}</p>}
            {proposal.short_start && (
              <p {...SENSITIVE} className="text-ink-muted">
                {plainRules(proposal.short_start)}
              </p>
            )}
            <LoadNotes advice={proposal.load_advice} limit={proposal.load_limit} />
            {said.length > 0 && <p {...SENSITIVE} className="text-ink-muted">Based on what you said: {said.map((s) => `“${s}”`).join(", ")}</p>}
          </div>
        </LineSection>
      )}
    </>
  );

  return (
    <>
      <div inert={opened !== null} className={`min-w-0 ${sheetBehind(opened !== null)}`}>
        <TwoColumns
          lead={lead}
          main={<WeekDays startDate={plan.start_date} shown={shown} sessions={plan.sessions as PlannedSession[]} today={now} onOpen={setOpened} />}
        />
        <div
          ref={keepClearOfBar}
          data-testid="proposal-actions"
          className="sticky bottom-0 z-10 -mx-5 mt-4 border-t border-line-strong bg-canvas px-5 py-3 sm:-mx-6 sm:px-6 md:mx-0 md:px-0"
        >
          {error && (
            <p role="alert" className="mb-3 max-h-30 overflow-y-auto rounded-md bg-danger-soft px-3 py-2 text-danger">
              <span {...SENSITIVE}>{error}</span>
            </p>
          )}
          {stale ? (
            <p role="alert">
              This plan was already answered on another device, so nothing was saved now.{" "}
              <Link href="/coach" className="inline-flex min-h-11 items-center font-semibold underline">
                Back to the coach
              </Link>
            </p>
          ) : (
            <div className="flex flex-col gap-x-3 md:flex-row md:items-center">
              <Button onClick={accept} disabled={busy} className="md:min-w-48">
                {busy ? "Saving…" : "Accept"}
              </Button>
              <div className="mt-1 flex flex-wrap justify-between md:mt-0">
                <Button variant="text" onClick={askForMore} disabled={busy}>
                  Ask for something else
                </Button>
                <Button variant="text" onClick={dismiss} disabled={busy}>
                  Dismiss
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
      <PlannedSheet session={opened} onClose={closeOpened} />
    </>
  );
}
