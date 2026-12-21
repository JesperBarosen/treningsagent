"use client";

import { useState } from "react";
import Link from "next/link";
import { ApiError, decideRuleProposal, type RuleDecision, type RuleProposal } from "@/lib/api";
import { LIVE_GRADE_LABEL } from "@/lib/citations";
import { SENSITIVE } from "@/lib/discreet";
import { ruleSentence } from "@/lib/why-session";
import { Button } from "./states";

const STATUS: Record<RuleProposal["status"], string> = {
  pending: "Plan rule · waiting for you",
  approved: "Plan rule · approved by you, not reviewed",
  rejected: "Plan rule · not used",
  replaced: "Plan rule · replaced by a newer source",
};

/** An approved row whose number is outside the allowed range: the rule keeps its default. */
export const NOT_IN_USE = "Not in use: outside the allowed range";

/** A paper the coach proposed as the source for a plan rule's number: the
 *  rule with the new number and as it is now, the abstract's own sentence,
 *  the paper, and the coach's reason. Nothing changes until Approve; an
 *  approved source can be stopped again. The same card shows in the chat and
 *  under You → Plan rules. `row` drops the card's box for a source in use,
 *  which sits in a divided list. */
export function RuleProposalCard({
  proposal,
  onDecided,
  onNotNow,
  onStale,
  inChat = false,
  row = false,
}: {
  proposal: RuleProposal;
  /** The proposal as the backend stored the decision. */
  onDecided: (updated: RuleProposal, decision: RuleDecision) => void;
  /** In the chat: "Not now" closes the card and calls nothing. The proposal
   *  stays under You → Plan rules, where "Don't use" rejects it. */
  onNotNow?: () => void;
  /** The backend says the proposal is no longer in this state (409). */
  onStale?: () => void;
  /** In the chat: a link to all plan rules. */
  inChat?: boolean;
  row?: boolean;
}) {
  const [busy, setBusy] = useState<RuleDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = proposal;
  const open = p.status === "pending";
  const meta = [p.journal, p.year, LIVE_GRADE_LABEL[p.grade]].filter(Boolean).join(" · ");

  async function decide(decision: RuleDecision) {
    setBusy(decision);
    setError(null);
    try {
      onDecided(await decideRuleProposal(p.id, decision), decision);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && onStale) {
        onStale();
        return;
      }
      setError(
        e instanceof ApiError && e.status === 409
          ? "This proposal changed in the meantime. Open Plan rules to see where it stands."
          : e instanceof ApiError
            ? e.message
            : "That didn't go through. Try again.",
      );
    } finally {
      setBusy(null);
    }
  }

  const box = row
    ? "py-4"
    : `rounded-lg border bg-surface p-4 ${open ? "border-dashed border-control" : "border-line"}`;

  return (
    <section aria-label={`Plan rule ${p.code}: proposed source`} className={`min-w-0 ${box}`}>
      <p className="text-meta font-medium text-ink-muted">
        {p.status === "approved" && p.in_use === false ? NOT_IN_USE : STATUS[p.status]}
      </p>
      <p className="mt-1 text-sm">
        <span className="font-bold">{p.code} </span>
        {ruleSentence(p.text)}
      </p>
      <p className="mt-1 text-sm text-ink-muted">
        {p.status === "approved" ? "Default: " : "Now: "}
        {p.default_text ? ruleSentence(p.default_text) : "No number yet, so the app doesn't check this rule."}
      </p>

      <figure className="mt-3 rounded-md bg-sunken px-3 py-3">
        <blockquote className="text-sm leading-relaxed">“{p.quote}”</blockquote>
        <figcaption className="mt-2 text-meta text-ink-muted">
          <span className="font-bold text-ink">{p.cite}</span>
          {meta && ` · ${meta}`}
          <span className="line-clamp-2 block">{p.title}</span>
          <span className="block">Found in PubMed by the coach, not reviewed by us.</span>
        </figcaption>
      </figure>

      <p className="mt-3 text-sm" {...SENSITIVE}>
        <span className="font-bold">Why: </span>
        {p.reason}
      </p>

      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <a
          href={p.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center text-sm font-bold text-accent underline-offset-2 hover:underline"
        >
          Read it on PubMed
        </a>
        {inChat && (
          <Link
            href="/you/rules"
            className="inline-flex min-h-11 items-center text-sm font-bold text-accent underline-offset-2 hover:underline"
          >
            All plan rules
          </Link>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {open && (
        <div className="mt-2 flex gap-2">
          <Button onClick={() => decide("approve")} disabled={!!busy} className="flex-1">
            {busy === "approve" ? "Approving…" : "Approve"}
          </Button>
          <button
            type="button"
            onClick={() => (inChat && onNotNow ? onNotNow() : decide("reject"))}
            disabled={!!busy}
            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-control px-5 text-sm font-bold text-ink transition hover:bg-sunken disabled:text-faint"
          >
            {inChat && onNotNow ? "Not now" : busy === "reject" ? "Saving…" : "Don't use"}
          </button>
        </div>
      )}
      {p.status === "approved" && (
        <Button variant="ghost" className="-ml-3" onClick={() => decide("stop")} disabled={!!busy}>
          {busy === "stop" ? "Stopping…" : "Stop using it"}
        </Button>
      )}
    </section>
  );
}
