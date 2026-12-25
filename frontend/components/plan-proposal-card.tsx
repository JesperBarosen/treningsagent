"use client";

import Link from "@/components/app-link";
import { useState } from "react";
import { ApiError, type Citation, type PlanProposal } from "@/lib/api";
import { chipFor, liveChips, onePerPaper, ruleCodes } from "@/lib/citations";
import { SENSITIVE } from "@/lib/discreet";
import { dateRange, KIND_WORD, weekChip, weekVolume } from "@/lib/plans";
import { plainRules } from "@/lib/rule-words";
import { Logo } from "./logo";
import { CheckIcon, PlanIcon } from "./icons";
import { LoadNotes } from "./load-notes";
import { SourceChips } from "./paper-sheet";
import { Button } from "./states";

const SPORT_WORD = { running: "run", climbing: "climb", strength: "strength", other: "other" } as const;

/** A plan the coach proposed (#119, mockup 1): shown like a session draft (N4).
 *  Nothing is stored until Accept, whatever "Save without asking" says (Q5);
 *  Dismiss leaves nothing behind; View plan opens the whole proposal first
 *  (#135). Planned volume per week is drawn as bars with the lighter weeks
 *  marked; the numbers blur in discreet mode. */
export function PlanProposalCard({
  proposal,
  status,
  onAccept,
  onDismiss,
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
  // Each week's planned volume as a real bar (#135: they were flat when no
  // session had both duration and effort, so planned load was 0 everywhere).
  const volume = weekVolume(plan.weekly, plan.weekly_running_km);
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
    <section
      aria-label={`Proposed plan: ${plan.name}`}
      className={`rounded-lg border bg-surface p-3 ${status === "open" ? "border-dashed border-control" : "border-line"}`}
    >
      <div className="flex items-start gap-3">
        {/* The coach's mark: this is the coach's suggestion. */}
        <Logo size={32} className="shrink-0 text-ink" />
        <div className="min-w-0 flex-1">
          <p className="text-meta font-medium text-ink-muted">
            {status === "accepted" ? "Plan saved" : "Proposed plan · not saved yet"}
          </p>
          <p className="font-semibold text-balance">{plan.name}</p>
          <p className="text-meta text-ink-muted">
            {plan.weeks} weeks · {dateRange(plan.start_date, plan.end_date)}
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 pl-11">
        <span className="inline-flex h-6 items-center rounded-full bg-sunken px-2 text-xs font-semibold text-ink-muted">
          {perWeek} sessions a week
        </span>
        {bySport && (
          <span className="inline-flex h-6 items-center rounded-full bg-sunken px-2 text-xs font-semibold text-ink-muted">
            {bySport}
          </span>
        )}
      </div>

      {/* Planned volume per week: filled bars; a lighter week in accent with a dashed edge. */}
      <div className="mt-3 pl-11">
        <div {...SENSITIVE} className="flex h-14 items-end gap-1" aria-hidden="true" data-testid="week-bars">
          {plan.weekly.map((w, i) => (
            <span
              key={w.index}
              data-volume={volume.values[i]}
              className={`block flex-1 rounded-t-sm border-[1.5px] border-b-0 ${
                w.kind === "build" ? "border-control bg-sunken" : "border-dashed border-accent bg-accent-soft"
              }`}
              style={{ height: `${Math.max(6, volume.heights[i] * 100)}%` }}
            />
          ))}
        </div>
        <ol className="mt-1 flex gap-1 text-[11px] text-ink-muted" aria-label="Weeks">
          {plan.weekly.map((w, i) => (
            <li
              key={w.index}
              className={`min-w-0 flex-1 truncate text-center ${KIND_WORD[w.kind] ? "text-accent" : ""}`}
              title={weekChip(w)}
            >
              <span className="sr-only">
                {weekChip(w)}, planned {volume.unit === "load" ? "load" : volume.unit === "km" ? "running km" : "sessions"}{" "}
                {volume.values[i]}, {w.sessions} sessions
              </span>
              <span aria-hidden="true">{KIND_WORD[w.kind] ? weekChip(w).replace(" · ", " ") : `W${w.index}`}</span>
            </li>
          ))}
        </ol>
      </div>

      {plan.rationale && <p className="mt-3 pl-11 text-sm">{plainRules(plan.rationale)}</p>}
      {proposal.short_start && (
        <p {...SENSITIVE} data-testid="short-start" className="mt-2 pl-11 text-sm text-ink-muted">
          {plainRules(proposal.short_start)}
        </p>
      )}
      <LoadNotes
        advice={proposal.load_advice}
        limit={proposal.load_limit}
        className="mt-2 pl-11"
        onSlower={status === "open" ? onSlower : undefined}
        disabled={busy || slowerDisabled}
      />
      {said.length > 0 && (
        // What the user said that shaped the plan (#135), in their words.
        <p className="mt-2 pl-11 text-sm text-ink-muted">
          Based on what you said: {said.map((s) => `“${s}”`).join(", ")}
        </p>
      )}

      {onCite && sources.length > 0 && (
        <p className="mt-2 pl-11">
          <SourceChips label="Built on" citations={sources.map((id) => chipFor(id, liveChips(proposal.rule_live)))} onOpen={onCite} />
        </p>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {status === "accepted" ? (
        <Link
          href="/plan"
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-control px-5 text-sm font-semibold text-ink transition hover:bg-sunken"
        >
          <CheckIcon size={16} /> Open the plan
        </Link>
      ) : (
        <>
          {/* A link, so it works as navigation; onView hands the proposal to the preview first. */}
          <Link
            href="/plan/proposal"
            onClick={onView}
            aria-disabled={busy}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-control px-5 text-sm font-semibold text-ink transition hover:bg-sunken aria-disabled:pointer-events-none aria-disabled:opacity-40"
          >
            <PlanIcon size={16} /> View plan
          </Link>
          <div className="mt-2 flex gap-2">
            <Button onClick={accept} disabled={busy} className="flex-1">
              {busy ? "Saving…" : "Accept"}
            </Button>
            <button
              type="button"
              onClick={onDismiss}
              disabled={busy}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-control px-5 text-sm font-semibold text-ink transition hover:bg-sunken disabled:opacity-40"
            >
              Dismiss
            </button>
          </div>
        </>
      )}
    </section>
  );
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
