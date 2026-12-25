import type { Citation } from "@/lib/api";
import { chipFor, EVIDENCE_LABEL, onePerPaper, splitCitations } from "@/lib/citations";
import { ChevronIcon } from "./icons";
import { LineSection } from "./line-section";

/** What the row says about a paper before it is opened. Nothing is fetched for
 *  it: the sheet does that. */
function about(c: Citation): string {
  if (c.live) return [c.approved ? "Approved by you, not reviewed" : "Found in PubMed, not reviewed", c.journal].filter(Boolean).join(", ");
  return c.evidence ? EVIDENCE_LABEL[c.evidence] : "From the research library";
}

/** Under an answer that builds on research: one row a paper, in the order of the
 *  text. A row opens the same sheet as the chip in the text. */
export function AnswerSources({ text, citations, onOpen }: { text: string; citations?: Citation[]; onOpen: (c: Citation) => void }) {
  const claims = splitCitations(text).flatMap((p) => ("claim" in p ? [p.claim] : []));
  const papers = onePerPaper(claims).map((id) => chipFor(id, citations));
  if (!papers.length) return null;
  return (
    <LineSection label="Where it comes from" side className="mt-6">
      <ul className="-mt-3 divide-y divide-line">
        {papers.map((c) => (
          <li key={c.claim_id}>
            <button type="button" data-source-row={c.paper_key} onClick={() => onOpen(c)} className="flex min-h-11 w-full items-center gap-3 py-3 text-left">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block font-medium">{c.cite}</span>{" "}
                <span className="block text-meta text-ink-muted">{about(c)}</span>
              </span>
              <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
            </button>
          </li>
        ))}
      </ul>
    </LineSection>
  );
}
