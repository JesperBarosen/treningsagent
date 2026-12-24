"use client";

import { useEffect, useState } from "react";
import { getResearchRules, type Citation, type PlannedSession, type RuleSources, type WeekKind } from "@/lib/api";
import { approvedChip, chipFor, onePerPaper } from "@/lib/citations";
import { isDemo } from "@/lib/demo/mode";
import { SENSITIVE } from "@/lib/discreet";
import { fullDate } from "@/lib/format";
import { ruleSentence, whySession } from "@/lib/why-session";
import { BottomSheet } from "./bottom-sheet";
import { InfoIcon } from "./icons";
import { LivePaperDetails, PaperDetails, SourceChips } from "./paper-sheet";
import { Button } from "./states";

// One request serves every sheet on the page. The rules change only when the
// user decides on a rule source, and the card for that clears this.
let rulesRequest: Promise<RuleSources> | null = null;

function loadRules(): Promise<RuleSources> {
  // The demo keeps nothing in this cache, and shows nothing a signed-in page left in it.
  if (isDemo()) return getResearchRules().then((r) => r.rules);
  rulesRequest ??= getResearchRules()
    .then((r) => r.rules)
    .catch((e) => {
      rulesRequest = null; // try again next time the sheet opens
      throw e;
    });
  return rulesRequest;
}

/** Forget the cached rules: after a decision on a rule source, and in tests. */
export function resetRulesCache() {
  rulesRequest = null;
}

/** "Why this session?" (#171): what the session and its week are for, then
 *  the plan rules behind it with a chip per paper. A chip shows the paper in
 *  the same sheet, with Back to return. Mount it only while it is open. */
export function WhySessionSheet({
  session,
  kind,
  onClose,
}: {
  session: PlannedSession;
  kind: WeekKind | null;
  onClose: () => void;
}) {
  const [rules, setRules] = useState<RuleSources | null>(null);
  const [failed, setFailed] = useState(false);
  const [paper, setPaper] = useState<Citation | null>(null);

  useEffect(() => {
    let live = true;
    loadRules()
      .then((r) => {
        if (!live) return;
        setRules(r);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const why = whySession(session, kind);
  const shown = rules ? why.rules.flatMap((code) => (rules[code] ? [{ code, ...rules[code] }] : [])) : [];

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={paper ? paper.cite : "Why this session?"}
      subtitle={paper ? (paper.live ? "Approved by you, not reviewed" : "From the research library") : session.title}
    >
      {paper ? (
        <>
          <Button variant="text" className="-ml-3 self-start" onClick={() => setPaper(null)}>
            Back
          </Button>
          {paper.live ? <LivePaperDetails citation={paper} /> : <PaperDetails claimId={paper.claim_id} />}
        </>
      ) : (
        <div className="space-y-4 text-[0.9375rem] leading-relaxed" data-testid="why-session">
          <p>{why.purpose}</p>
          {why.week && <p>{why.week}</p>}
          {!!session.why?.notes.length && (
            <section className="border-t border-line pt-4" data-testid="why-notes">
              <h3 className="section-label">Notes behind it</h3>
              <ul className="mt-2 space-y-3 text-sm">
                {session.why.notes.map((note) => (
                  <li key={note.id}>
                    <p {...SENSITIVE} className="break-words">
                      {note.text}
                    </p>
                    <p className="text-meta text-ink-muted">Observed {fullDate(note.observed_on)}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!!session.why?.claims.length && (
            <section className="border-t border-line pt-4" data-testid="why-claims">
              <h3 className="section-label">Research behind it</h3>
              <SourceChips citations={session.why.claims} onOpen={setPaper} />
            </section>
          )}
          {shown.length > 0 && (
            <section className="border-t border-line pt-4">
              <h3 className="section-label">The rules behind it</h3>
              <ul className="mt-2 space-y-3">
                {shown.map((rule) => (
                  <li key={rule.code} className="text-sm">
                    {ruleSentence(rule.text)}
                    <SourceChips
                      citations={onePerPaper(rule.sources).map((id) => chipFor(id, (rule.live ?? []).map(approvedChip)))}
                      onOpen={setPaper}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {failed && <p className="text-sm text-ink-muted">The sources couldn&apos;t be loaded right now.</p>}
        </div>
      )}
    </BottomSheet>
  );
}

/** The session's title as a button that opens "Why this session?" (#171),
 *  with a small info mark so it reads as something to tap. */
export function WhyTitle({ s, onWhy }: { s: PlannedSession; onWhy: (s: PlannedSession) => void }) {
  return (
    <button
      type="button"
      onClick={() => onWhy(s)}
      aria-label={`Why this session? ${s.title}`}
      className="relative text-left before:absolute before:inset-x-0 before:-inset-y-2.5"
    >
      {s.title}
      <InfoIcon size={15} className="ml-1 inline align-[-0.125em] text-ink-muted" />
    </button>
  );
}
