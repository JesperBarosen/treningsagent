"use client";

import Link from "@/components/app-link";
import { useState } from "react";
import { ApiError, type Citation, type PlannedSession, type PlanProposal } from "@/lib/api";
import { chipFor, liveChips, onePerPaper, ruleCodes } from "@/lib/citations";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { oneDecimal, planUnit, planWeeks, shortUnit, weekAmount } from "@/lib/plan-numbers";
import { dateRange, KIND_WORD } from "@/lib/plans";
import { plainRules } from "@/lib/rule-words";
import { Bars } from "./bars";
import { BigNumber } from "./big-number";
import { AnswerBar, ChatCard, useFocusAfter } from "./chat-card";
import { LoadNotes } from "./load-notes";
import { SourceChips } from "./paper-sheet";
import { Button, ButtonLink } from "./states";

const SPORT_WORD = { running: "run", climbing: "climb", strength: "strength", other: "other" } as const;

/** A plan the coach proposed (#119, mockup 1): shown like a session draft (N4).
 *  Nothing is stored until Accept, whatever "Save without asking" says (Q5);
 *  Dismiss leaves nothing behind; View plan opens the whole proposal first
 *  (#135). The first week's number leads, over a bar for each week: the same
 *  numbers as on the page that View plan opens. */
export function PlanProposalCard({
  proposal,
  status,
  onAccept,
  onDismiss,
  onAskMore,
  onView,
  onCite,
  onSlower,
  slowerDisabled,
}: {
  proposal: PlanProposal;
  status: "open" | "accepted" | "dismissed";
  /** Store the plan. Resolves when saved; throws to show an error. */
  onAccept: () => Promise<void>;
  onDismiss: () => void;
  /** Say in the message field what should be different. */
  onAskMore?: () => void;
  /** Hand the proposal to the preview, just before View plan navigates there. */
  onView?: () => void;
  /** Open the paper behind a source chip (#171). Without it, no chips. */
  onCite?: (c: Citation) => void;
  /** Ask the coach for the slower version of a faster plan, as a new chat turn. */
  onSlower?: () => void;
  slowerDisabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { plan } = proposal;
  const perWeek = Math.round((plan.sessions.length / plan.weeks) * 10) / 10;
  const bySport = Object.entries(
    plan.sessions.reduce<Record<string, number>>((acc, s) => ({ ...acc, [s.sport]: (acc[s.sport] ?? 0) + 1 }), {}),
  )
    .map(([sport, n]) => `${Math.round((n / plan.weeks) * 10) / 10} ${SPORT_WORD[sport as keyof typeof SPORT_WORD]}`)
    .join(" · ");
  const planRef = useFocusAfter(status === "accepted" && busy);
  const weeks = weekBars(plan);
  const lighter = plan.weekly.filter((w) => w.kind !== "build");
  const said = proposal.context?.user_said ?? [];
  const sources = planSources(proposal);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await onAccept();
    } catch (e) {
      setError(e instanceof ApiError ? plainRules(e.message) : "Couldn't save the plan. Try again.");
      setBusy(false);
    }
  }

  if (status === "dismissed") return null;

  return (
    <ChatCard
      label={`Proposed plan: ${plan.name}`}
      open={status === "open"}
      state={status === "accepted" ? "Plan saved" : "Proposed plan · not saved yet"}
    >
      <p className="mt-1 text-lg font-medium text-balance">{plan.name}</p>
      <p className="text-meta text-ink-muted">
        {plan.weeks} weeks · {dateRange(plan.start_date, plan.end_date)}
      </p>

      <div {...REVEAL_UNIT} className="mt-3 space-y-4" data-testid="week-bars">
        <BigNumber size="section" {...weeks.lead} caption="week 1" />
        <Bars label={weeks.label} bars={weeks.bars} chosen={0} unit={weeks.unit} number={null} height={56} />
      </div>
      {lighter.length > 0 && (
        <p className="mt-2 text-meta text-ink-muted">
          {lighter.map((w) => `Week ${w.index}: ${KIND_WORD[w.kind]}`).join(", ")}
        </p>
      )}
      <p {...SENSITIVE} className="mt-2">
        <span>{`${perWeek} session${perWeek === 1 ? "" : "s"} a week`}</span>
        {bySport && <span className="text-ink-muted">: {bySport}</span>}
      </p>

      {plan.rationale && (
        <p {...SENSITIVE} className="mt-3">
          {plainRules(plan.rationale)}
        </p>
      )}
      {proposal.short_start && (
        <p {...SENSITIVE} data-testid="short-start" className="mt-2 text-ink-muted">
          {plainRules(proposal.short_start)}
        </p>
      )}
      <LoadNotes
        advice={proposal.load_advice}
        limit={proposal.load_limit}
        className="mt-2"
        onSlower={status === "open" ? onSlower : undefined}
        disabled={busy || slowerDisabled}
      />
      {said.length > 0 && (
        // What the user said that shaped the plan (#135), in their words.
        <p {...SENSITIVE} className="mt-2 text-ink-muted">
          Based on what you said: {said.map((s) => `“${s}”`).join(", ")}
        </p>
      )}

      {onCite && sources.length > 0 && (
        <p className="mt-2">
          <SourceChips label="Built on" citations={sources.map((id) => chipFor(id, liveChips(proposal.rule_live)))} onOpen={onCite} />
        </p>
      )}

      {status === "accepted" ? (
        <Link ref={planRef} href="/plan" className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]">
          Open the plan
        </Link>
      ) : (
        <>
          {/* 12 px: the hit area of a source chip above reaches 10 px down. */}
          <div className="mt-3 -ml-3 flex flex-wrap">
            {/* A link, so it works as navigation; onView hands the proposal to the preview first. */}
            <ButtonLink
              variant="text"
              href="/plan/proposal"
              onClick={onView}
              aria-disabled={busy}
              className="aria-disabled:pointer-events-none aria-disabled:opacity-40"
            >
              View plan
            </ButtonLink>
            {onAskMore && (
              <Button variant="text" onClick={onAskMore} disabled={busy}>
                Ask for something else
              </Button>
            )}
          </div>
          <AnswerBar error={error}>
            <Button onClick={accept} disabled={busy} className="flex-1">
              {busy ? "Saving…" : "Accept"}
            </Button>
            <Button variant="text" onClick={onDismiss} disabled={busy}>
              Dismiss
            </Button>
          </AnswerBar>
        </>
      )}
    </ChatCard>
  );
}

/** A bar a week: kilometres, or minutes in a plan without them. A plan whose
 *  sessions have neither still has a number of sessions. */
function weekBars(plan: PlanProposal["plan"]) {
  const weeks = planWeeks({ ...plan, sessions: plan.sessions as PlannedSession[] });
  const unit = planUnit(weeks);
  const counted = weeks.some((w) => w[unit] > 0);
  const value = (i: number) => (counted ? weeks[i][unit] : (plan.weekly[i]?.sessions ?? 0));
  // As on the page of the plan: a week without kilometres says its minutes.
  const first = weekAmount(weeks[0]);
  const lead = Number(first.value) > 0 ? { value: first.value, unit: shortUnit(first.unit) } : { value: String(plan.weekly[0]?.sessions ?? 0), unit: "sessions" };
  return {
    lead,
    label: !counted ? "Sessions a week" : unit === "km" ? "Kilometres a week" : "Minutes a week",
    unit: counted ? shortUnit(unit) : "sessions",
    bars: weeks.map((w, i) => ({
      key: String(w.index),
      label: String(w.index),
      name: `week ${w.index}${KIND_WORD[w.kind] ? `, ${KIND_WORD[w.kind]}` : ""}`,
      value: value(i),
      text: oneDecimal(value(i)),
    })),
  };
}

/** The papers behind the rules every plan follows (L1a, L1b, L2), the taper
 *  rule when the plan has a taper week, and any rule the rationale names.
 *  One chip per paper; rules that still need a source have none. */
export function planSources(proposal: PlanProposal): string[] {
  const rs = proposal.rule_sources ?? {};
  const codes = ["L1a", "L1b", "L2"];
  if (proposal.plan.weekly.some((w) => w.kind === "taper")) codes.push("L3");
  codes.push(...ruleCodes(proposal.plan.rationale ?? ""));
  return onePerPaper([...new Set(codes)].flatMap((c) => rs[c] ?? []));
}
