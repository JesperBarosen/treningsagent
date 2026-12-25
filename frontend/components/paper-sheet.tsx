"use client";

import { useEffect, useState } from "react";
import { ApiError, getResearchClaim, suggestPaper, type Citation, type PaperSheetData } from "@/lib/api";
import { EVIDENCE_LABEL, LIVE_GRADE_LABEL, STUDY_TYPE_LABEL } from "@/lib/citations";
import { usePresence } from "@/lib/presence";
import { BottomSheet, SHEET_CLOSE_MS } from "./bottom-sheet";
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
      aria-label={
        citation.approved
          ? `Source approved by you, not reviewed: ${citation.cite}`
          : citation.live
            ? `Source, not reviewed: ${citation.cite}`
            : `Source: ${citation.cite}`
      }
      data-testid="citation-chip"
      data-source={citation.claim_id}
      className="relative mx-1 inline-flex min-h-6 max-w-full flex-wrap items-center rounded-sm bg-sunken px-2 py-1 text-left align-[0.1em] text-xs leading-4 font-semibold text-ink-muted transition before:absolute before:inset-x-0 before:-inset-y-2.5 hover:text-ink"
    >
      {citation.cite}
      {citation.live && (
        <span className="pl-1 font-normal">· {citation.approved ? "approved by you, not reviewed" : "not reviewed"}</span>
      )}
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
      <div aria-busy="true" aria-label="Loading the paper" className="space-y-3">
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
        <Button variant="text" className="-ml-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  const p = load.paper;
  // A review's sample can count studies, and its population line then says so
  // ("27 taper studies of ..."): never call that number people.
  const countsStudies =
    p.sample_size !== null && new RegExp(`\\b${p.sample_size} (?:[a-z-]+ ){0,2}studies\\b`).test(p.population ?? "");
  const facts = [
    STUDY_TYPE_LABEL[p.study_type] ?? p.study_type,
    p.sample_size && !countsStudies ? `${p.sample_size} people` : null,
    p.population,
  ].filter(Boolean);
  return (
    <div className="space-y-4 text-[0.9375rem] leading-relaxed" data-testid="paper-details">
      <section>
        <h3 className="section-label">What it found</h3>
        <p className="mt-2">{p.claim}</p>
      </section>
      <section className="rounded-md bg-sunken px-4 py-3">
        <p className="font-semibold">{EVIDENCE_LABEL[p.evidence]}</p>
        <p className="mt-1 text-sm text-ink-muted">{p.evidence_reason}</p>
      </section>
      <section>
        <h3 className="section-label">The study</h3>
        <p className="mt-2 font-semibold">{p.title}</p>
        <p className="text-sm text-ink-muted">
          {p.journal}, {p.year}
          {facts.length > 0 && ` · ${facts.join(" · ")}`}
        </p>
        <p className="mt-2">{p.summary}</p>
      </section>
      <section>
        <h3 className="section-label">What it can&apos;t tell you</h3>
        <p className="mt-2">{p.limits}</p>
      </section>
      <a
        href={p.link}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline-offset-2 hover:underline"
      >
        Read the paper{p.link.includes("pubmed") ? " on PubMed" : ""}
      </a>
    </div>
  );
}

type Suggest = "idle" | "sending" | "sent" | "error";

/** A paper the coach found in PubMed just now (#173): what the search gave,
 *  said plainly to be unreviewed, with a way to ask for it to be reviewed. */
export function LivePaperDetails({ citation }: { citation: Citation }) {
  const [suggest, setSuggest] = useState<Suggest>("idle");
  const pmid = citation.claim_id.replace(/^pmid:/, "");
  const link = citation.link ?? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  const meta = [citation.journal, citation.year, citation.publication_type && sentence(citation.publication_type)].filter(Boolean);

  function send() {
    setSuggest("sending");
    suggestPaper(pmid, citation.title || citation.cite)
      .then(() => setSuggest("sent"))
      .catch(() => setSuggest("error"));
  }

  return (
    <div className="space-y-4 text-[0.9375rem] leading-relaxed" data-testid="live-paper-details">
      <section className="rounded-md bg-sunken px-4 py-3">
        <p className="font-semibold">Not reviewed yet</p>
        <p className="mt-1 text-sm text-ink-muted">
          {citation.approved
            ? "You approved it as the source for a plan rule. We haven't read it ourselves."
            : "The coach found this in PubMed just now. We haven't read it, so it sets a number in your plan only if the coach proposes it for a plan rule and you approve it."}
        </p>
      </section>
      <section>
        <h3 className="section-label">The study</h3>
        {citation.title && <p className="mt-2 font-semibold">{citation.title}</p>}
        {meta.length > 0 && <p className="text-sm text-ink-muted">{meta.join(" · ")}</p>}
      </section>
      {citation.grade && (
        <section>
          <h3 className="section-label">Automatic grade</h3>
          <p className="mt-2">{LIVE_GRADE_LABEL[citation.grade]}</p>
          <p className="text-sm text-ink-muted">From the study type alone, not from reading it.</p>
        </section>
      )}
      <div className="flex flex-col items-start gap-1">
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline-offset-2 hover:underline"
        >
          Read it on PubMed
        </a>
        {suggest === "sent" ? (
          <p role="status" className="inline-flex min-h-11 items-center text-sm text-ink-muted">
            Suggested. We&apos;ll read it before it joins the library.
          </p>
        ) : (
          <Button variant="text" className="-ml-3" onClick={send} disabled={suggest === "sending"}>
            {suggest === "sending" ? "Suggesting…" : "Suggest for the library"}
          </Button>
        )}
        {suggest === "error" && (
          <p role="alert" className="text-sm text-ink-muted">
            That didn&apos;t go through. Try again.
          </p>
        )}
      </div>
    </div>
  );
}

function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The sheet a chip opens: open while `citation` is set. After it closes it
 *  keeps the last paper long enough to slide out, then unmounts, so a page
 *  without an open chip has no extra dialog in it. */
export function PaperSheet({ citation, onClose }: { citation: Citation | null; onClose: () => void }) {
  const { shown } = usePresence(citation, SHEET_CLOSE_MS);
  if (!shown) return null;
  const open = citation !== null;
  if (shown.live) {
    return (
      <BottomSheet open={open} onClose={onClose} title={shown.cite} subtitle={shown.approved ? "Approved by you, not reviewed" : "Found in PubMed, not reviewed"}
      >
        <LivePaperDetails citation={shown} />
      </BottomSheet>
    );
  }
  return (
    <BottomSheet open={open} onClose={onClose} title={shown.cite} subtitle="From the research library">
      <PaperDetails claimId={shown.claim_id} />
    </BottomSheet>
  );
}
