"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { NOT_IN_USE, RuleProposalCard } from "@/components/rule-proposal-card";
import { ErrorState, Skeleton } from "@/components/states";
import { ApiError, getResearchRules, getRuleProposals, type RuleProposal, type RuleSources } from "@/lib/api";
import { plainRules, ruleName } from "@/lib/rule-words";
import { ruleSentence } from "@/lib/why-session";

type Inbox = { pending: RuleProposal[]; approved: RuleProposal[]; decided: RuleProposal[] };

const DECIDED: Record<string, string> = { rejected: "Not used", replaced: "Replaced" };

/** You → Plan rules: sources the coach proposed for a rule's number, waiting
 *  for the user's Approve, the ones in use, and every rule the plans follow. */
export function RulesView() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [rules, setRules] = useState<RuleSources | null>(null);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback((signal?: AbortSignal) => {
    Promise.all([getRuleProposals(signal), getResearchRules(signal)])
      .then(([i, r]) => {
        setInbox(i);
        setRules(r.rules);
        setError(null);
      })
      .catch((e) => {
        if (signal?.aborted) return;
        const offline = e instanceof ApiError && e.status === null;
        setError({ offline, message: e instanceof ApiError ? e.message : "Couldn't load your plan rules." });
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  function decided() {
    // An approval can replace another source and changes the rules: read both again.
    setNotice(null);
    load();
  }

  /** A decision route said 409: the proposal is no longer in that state. */
  function stale() {
    setNotice("That changed in the meantime. The list below is up to date.");
    load();
  }

  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader title="Plan rules" back="/you" />
      <p className="mt-2 text-ink-muted">
        Your plans stay within these rules. The coach can propose a study as the source for a rule&apos;s number.
        Nothing changes until you approve it.
      </p>
      {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
      {!inbox && !error && (
        <div className="mt-8 divide-y divide-line border-y border-line" aria-label="Loading your plan rules">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-2 py-4">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      )}
      {inbox && (
        <>
          <section className="mt-8" aria-labelledby="waiting">
            <h2 id="waiting" className="section-label">
              Waiting for you{inbox.pending.length > 0 && ` (${inbox.pending.length})`}
            </h2>
            {notice && (
              <p role="status" className="mt-2 rounded-md bg-sunken px-3 py-2 text-sm text-ink-muted">
                {notice}
              </p>
            )}
            {inbox.pending.length === 0 ? (
              <>
                <p className="mt-2 text-sm text-ink-muted">
                  Nothing waiting. Ask the coach about the research behind a rule, and it may find a newer study.
                </p>
                <Link
                  href="/coach"
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline-offset-2 hover:underline"
                >
                  Ask the coach
                </Link>
              </>
            ) : (
              <div className="mt-2 divide-y divide-line border-y border-line">
                {inbox.pending.map((p) => (
                  <RuleProposalCard key={p.id} proposal={p} onDecided={decided} onStale={stale} row />
                ))}
              </div>
            )}
          </section>

          {inbox.approved.length > 0 && (
            <section className="mt-8" aria-labelledby="in-use">
              <h2 id="in-use" className="section-label">
                Sources you approved
              </h2>
              <div className="mt-2 divide-y divide-line border-y border-line">
                {inbox.approved.map((p) => (
                  <RuleProposalCard key={p.id} proposal={p} onDecided={decided} onStale={stale} row />
                ))}
              </div>
            </section>
          )}

          {rules && Object.keys(rules).length > 0 && (
            <section className="mt-8" aria-labelledby="all-rules">
              <h2 id="all-rules" className="section-label">
                The rules your plans follow
              </h2>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {Object.entries(rules).map(([code, r]) => (
                  <li key={code} className="py-3 text-sm">
                    <span className="block font-semibold">{ruleName(code)}</span>{" "}
                    {ruleSentence(plainRules(r.text))}
                    <span className="mt-1 block text-meta text-ink-muted">
                      {r.live?.length
                        ? `Source you approved: ${r.live.map((s) => s.cite).join(", ")}`
                        : `From the research library: ${r.sources.length} ${r.sources.length === 1 ? "finding" : "findings"}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {inbox.decided.length > 0 && (
            <section className="mt-8" aria-labelledby="earlier">
              <h2 id="earlier" className="section-label">
                Earlier
              </h2>
              <ul className="mt-2 divide-y divide-line border-b border-line">
                {inbox.decided.map((p) => (
                  <li key={p.id} className="flex min-h-12 items-center gap-3 text-sm">
                    <span className="line-clamp-2 min-w-0 flex-1">
                      <span className="font-semibold">{ruleName(p.code)}</span> {p.cite}
                    </span>
                    <span className="text-right text-ink-muted">
                      {p.status === "approved" ? NOT_IN_USE : DECIDED[p.status]}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
