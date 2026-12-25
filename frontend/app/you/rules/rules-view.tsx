"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BigNumber, BigTitle } from "@/components/big-number";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { NOT_IN_USE, RuleProposalCard } from "@/components/rule-proposal-card";
import { ButtonLink, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getResearchRules, getRuleProposals, type RuleProposal, type RuleSources } from "@/lib/api";
import { citeFromKey, onePerPaper } from "@/lib/citations";
import { plainRules, ruleName, ruleNumber } from "@/lib/rule-words";
import { ruleSentence } from "@/lib/why-session";

type Inbox = { pending: RuleProposal[]; approved: RuleProposal[]; decided: RuleProposal[] };

const DECIDED: Record<string, string> = { rejected: "Not used", replaced: "Replaced" };

/** "Bell 2023. From the research library: 2 findings", or the source the user approved. */
function sourceLine(rule: RuleSources[string]): string {
  if (rule.live?.length) return `Source you approved: ${rule.live.map((s) => s.cite).join(", ")}`;
  const papers = onePerPaper(rule.sources).filter((id) => !id.startsWith("pmid:")).map((id) => citeFromKey(id.split(":", 1)[0]));
  const from = `From the research library: ${rule.sources.length} ${rule.sources.length === 1 ? "finding" : "findings"}`;
  return papers.length ? `${papers.join(", ")}. ${from}` : from;
}

/** You → Plan rules: the rules every plan follows, each led by its number, what
 *  the coach proposed as a source and waits for an answer (first on the page), and
 *  the sources in use. */
export function RulesView() {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [rules, setRules] = useState<RuleSources | null>(null);
  const [error, setError] = useState<{ message: string; offline: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  /** The button that was tapped goes away with its card: the keyboard goes on from here. */
  const decidedHere = useRef(false);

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

  useEffect(() => {
    if (decidedHere.current && document.activeElement === document.body) top.current?.focus();
    decidedHere.current = false;
  }, [inbox]);

  function decided() {
    // An approval can replace another source and changes the rules: read both again.
    decidedHere.current = true;
    setNotice(null);
    load();
  }

  /** A decision route said 409: the proposal is no longer in that state. */
  function stale() {
    decidedHere.current = true;
    setNotice("That changed in the meantime. The list below is up to date.");
    load();
  }

  const cards = (proposals: RuleProposal[]) => (
    <div className="-mt-2 divide-y divide-line">
      {proposals.map((p) => (
        <RuleProposalCard key={p.id} proposal={p} onDecided={decided} onStale={stale} row />
      ))}
    </div>
  );

  return (
    <div className="mx-auto flex max-w-content flex-col gap-6 pb-12">
      <div>
        <PageHeader title="Plan rules" back="/you" />
        <div ref={top} tabIndex={-1} className="mt-3 outline-none">
          <BigTitle as="p">What keeps a plan safe</BigTitle>
          {notice && (
            <p role="status" className="mt-3 text-lg">
              {notice}
            </p>
          )}
        </div>
      </div>
      {error && <ErrorState offline={error.offline} message={error.message} onRetry={() => load()} />}
      {!inbox && !error && (
        <div aria-label="Loading your plan rules">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-4 border-t border-line-strong py-4">
              <Skeleton className="h-16 w-24 shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-1/2" />
                <Skeleton className="h-12" />
              </div>
            </div>
          ))}
        </div>
      )}
      {inbox && (
        <>
          {inbox.pending.length > 0 && <LineSection label={`Waiting for you (${inbox.pending.length})`}>{cards(inbox.pending)}</LineSection>}

          {rules && Object.keys(rules).length > 0 && (
            <section aria-label="The rules your plans follow">
              <ul className="flex flex-col gap-6">
                {Object.entries(rules).map(([code, r]) => (
                  <Rule key={code} code={code} rule={r} />
                ))}
              </ul>
            </section>
          )}

          {inbox.approved.length > 0 && <LineSection label="Sources you approved">{cards(inbox.approved)}</LineSection>}

          {inbox.decided.length > 0 && (
            <LineSection label="Earlier">
              <ul className="-mt-2 divide-y divide-line">
                {inbox.decided.map((p) => (
                  <li key={p.id} className="flex min-h-12 flex-wrap items-center gap-x-3 py-2">
                    <span className="line-clamp-2 min-w-0 flex-1 basis-40">
                      <span className="font-medium">{ruleName(p.code)}</span> {p.cite}
                    </span>
                    <span className="text-meta text-ink-muted">{p.status === "approved" ? NOT_IN_USE : DECIDED[p.status]}</span>
                  </li>
                ))}
              </ul>
            </LineSection>
          )}

          <LineSection label="When a rule changes">
            <p>
              The coach can propose a study as the source for a rule&apos;s number. Nothing changes until you approve it.
              {inbox.pending.length === 0 && " Nothing waiting. Ask about the research behind a rule, and it may find a newer study."}
            </p>
          </LineSection>
          <ButtonLink href="/coach" className="w-full">
            Ask the coach
          </ButtonLink>
        </>
      )}
    </div>
  );
}

function Rule({ code, rule }: { code: string; rule: RuleSources[string] }) {
  const number = ruleNumber(code, rule.text);
  return (
    <li className="@container border-t border-line-strong pt-3">
      <div className={`grid gap-x-4 gap-y-2 ${number ? "grid-cols-[7rem_minmax(0,1fr)] @max-[17rem]:grid-cols-1" : ""}`}>
        {number && <BigNumber size="section" value={number.value} unit={number.unit} joined={number.joined} sensitive={false} />}
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h3 className="text-lg font-semibold">{ruleName(code)}</h3> <p>{ruleSentence(plainRules(rule.text))}</p>
          <p className="mt-1 text-meta text-ink-muted">{sourceLine(rule)}</p>
        </div>
      </div>
    </li>
  );
}
