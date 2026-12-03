"use client";

import { useEffect, useState } from "react";
import { ApiError, getResearchClaim, type Citation, type PaperSheetData } from "@/lib/api";
import { EVIDENCE_LABEL, STUDY_TYPE_LABEL } from "@/lib/citations";
import { BottomSheet } from "./bottom-sheet";
import { Button, Skeleton } from "./states";

// Citation chips and the paper sheet (#171, docs/research-library.md 7.2).
// The chip is small and quiet, like a footnote; the sheet says what was found,
// how strong the evidence is and why, and what the study can't tell you.
// Onboarding (#37) and Account reuse PaperDetails inside their own sheets.

/** "Bosquet 2007": a footnote-sized button. The hit area grows to 44 px tall
 *  without changing how the line of text around it looks. */
export function CitationChip({ citation, onOpen }: { citation: Citation; onOpen: (c: Citation) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(citation)}
      aria-label={`Source: ${citation.cite}`}
      data-testid="citation-chip"
      className="relative mx-0.5 inline-flex h-6 items-center rounded-sm bg-sunken px-1.5 align-[0.1em] text-xs leading-none font-semibold whitespace-nowrap text-ink-muted transition before:absolute before:inset-x-0 before:-inset-y-2.5 hover:text-ink"
    >
      {citation.cite}
    </button>
  );
}

/** A row of chips for the sources behind a plan warning or rule. */
export function SourceChips({
  citations,
  onOpen,
  label = "Sources",
}: {
  citations: Citation[];
  onOpen: (c: Citation) => void;
  label?: string;
}) {
  if (citations.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-2">
      <span className="text-xs text-ink-muted">{label}:</span>
      {citations.map((c) => (
        <CitationChip key={c.claim_id} citation={c} onOpen={onOpen} />
      ))}
    </span>
  );
}

type Load = { state: "loading" } | { state: "ready"; paper: PaperSheetData } | { state: "error"; offline: boolean };

/** The claim, the paper's summary, evidence and its reason, limits and a link.
 *  Loads when `claimId` is set. */
export function PaperDetails({ claimId }: { claimId: string }) {
  // A new key on Try again starts the load over from its skeleton.
  const [attempt, setAttempt] = useState(0);
  return <Paper key={`${claimId}#${attempt}`} claimId={claimId} onRetry={() => setAttempt((n) => n + 1)} />;
}

function Paper({ claimId, onRetry }: { claimId: string; onRetry: () => void }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    const ctrl = new AbortController();
    getResearchClaim(claimId, ctrl.signal)
      .then((paper) => setLoad({ state: "ready", paper }))
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setLoad({ state: "error", offline: e instanceof ApiError && e.status === null });
      });
    return () => ctrl.abort();
  }, [claimId]);

  if (load.state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading the paper" className="space-y-2.5">
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-16" />
        <Skeleton className="h-10" />
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p className="text-ink-muted">
          {load.offline ? "Can't reach the backend. Check your connection." : "This paper couldn't be loaded."}
        </p>
        <Button variant="ghost" className="-ml-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  const p = load.paper;
  const facts = [
    STUDY_TYPE_LABEL[p.study_type] ?? p.study_type,
    p.sample_size ? `${p.sample_size} people` : null,
    p.population,
  ].filter(Boolean);
  return (
    <div className="space-y-4 text-[0.9375rem] leading-relaxed" data-testid="paper-details">
      <section>
        <h3 className="text-meta text-ink-muted">What it found</h3>
        <p className="mt-1">{p.claim}</p>
      </section>
      <section className="rounded-md bg-sunken px-3.5 py-3">
        <p className="font-semibold">{EVIDENCE_LABEL[p.evidence]}</p>
        <p className="mt-0.5 text-sm text-ink-muted">{p.evidence_reason}</p>
      </section>
      <section>
        <h3 className="text-meta text-ink-muted">The study</h3>
        <p className="mt-1 font-semibold">{p.title}</p>
        <p className="text-sm text-ink-muted">
          {p.journal}, {p.year}
          {facts.length > 0 && ` · ${facts.join(" · ")}`}
        </p>
        <p className="mt-2">{p.summary}</p>
      </section>
      <section>
        <h3 className="text-meta text-ink-muted">What it can&apos;t tell you</h3>
        <p className="mt-1">{p.limits}</p>
      </section>
      <a
        href={p.link}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-sm font-bold text-accent underline-offset-2 hover:underline"
      >
        Read the paper{p.link.includes("pubmed") ? " on PubMed" : ""}
      </a>
    </div>
  );
}

/** The sheet a chip opens. Mount it only while a chip is open, so a page
 *  without one has no extra dialog in it. */
export function PaperSheet({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  return (
    <BottomSheet open onClose={onClose} title={citation.cite} subtitle="From the research library">
      <PaperDetails claimId={citation.claim_id} />
    </BottomSheet>
  );
}
