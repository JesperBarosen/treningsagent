// Citations in the coach's answers and on plan cards (#171,
// docs/research-library.md 7.2). The backend has already removed markers for
// claims no tool returned this turn; these helpers only decide how to show
// the ones that are left.

import type { Citation, Evidence, LiveGrade, RuleLiveSource } from "./api";

/** "[[bosquet-2007:c2]]", like citations.MARKER in the backend. */
const MARKER = /\[\[([^[\]\s]{1,80})\]\]/g;

export type Piece = { text: string } | { claim: string };

/** The text cut at each marker: plain text and claim ids, in order. */
export function splitCitations(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(MARKER)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ claim: m[1] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The text without markers, and without the space left in front of one. */
export function stripCitations(text: string): string {
  return text.replace(/[ \t]?\[\[[^[\]\s]{1,80}\]\]/g, "");
}

/** "damsted-2019" -> "Damsted 2019", when the chip has no cite of its own. */
export function citeFromKey(paperKey: string): string {
  const parts = paperKey.split("-");
  const y = parts.findIndex((p) => /^\d{4}$/.test(p));
  if (y <= 0) return paperKey;
  const name = parts
    .slice(0, y)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
  return `${name} ${parts[y]}`;
}

/** The chip for a claim id: from the reply's citations list when it is there. */
export function chipFor(claimId: string, citations: Citation[] = []): Citation {
  const known = citations.find((c) => c.claim_id === claimId);
  if (known) return known;
  if (claimId.startsWith("pmid:")) return { claim_id: claimId, cite: "PubMed", paper_key: claimId, evidence: null, live: true };
  const paperKey = claimId.split(":", 1)[0];
  return { claim_id: claimId, cite: citeFromKey(paperKey), paper_key: paperKey, evidence: null };
}

/** A rule source the user approved, as a chip (Plan rules). */
export function approvedChip(s: RuleLiveSource): Citation {
  return {
    claim_id: s.id,
    cite: s.cite,
    paper_key: s.id,
    evidence: null,
    live: true,
    approved: true,
    title: s.title,
    journal: s.journal,
    year: s.year,
    grade: s.grade,
    link: s.link,
  };
}

/** The approved sources a plan card carries, as chips to look a "pmid:N" up in. */
export function liveChips(live: Record<string, RuleLiveSource> | undefined): Citation[] {
  return Object.values(live ?? {}).map(approvedChip);
}

/** The rule codes a warning names: "L1a", "L2b", "L3". */
export function ruleCodes(text: string): string[] {
  return [...new Set(text.match(/\bL\d[a-c]?\b/g) ?? [])];
}

/** The claims behind the rules a warning names, one per paper so a warning
 *  never gets a row of chips for the same paper. A rule still "needs source"
 *  has none, and gets no chip. */
export function sourcesFor(text: string, ruleSources: Record<string, string[]> = {}): string[] {
  return onePerPaper(ruleCodes(text).flatMap((code) => ruleSources[code] ?? []));
}

/** The first claim of each paper, in order. A live paper ("pmid:N") is its own paper. */
export function onePerPaper(claimIds: string[]): string[] {
  const seen = new Set<string>();
  return claimIds.filter((id) => {
    const key = id.startsWith("pmid:") ? id : id.split(":", 1)[0];
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** How strong the evidence is, in plain words (7.3: never "science proves"). */
export const EVIDENCE_LABEL: Record<Evidence, string> = {
  strong: "Strong evidence",
  moderate: "Moderate evidence",
  weak: "Weak evidence",
};

/** A live paper's automatic grade (#173): from its study type alone, never
 *  "strong" or "moderate", which are kept for papers we have read. */
export const LIVE_GRADE_LABEL: Record<LiveGrade, string> = {
  review: "A review of several studies",
  "single trial": "A single trial",
  weak: "A weaker study type",
};

export const STUDY_TYPE_LABEL: Record<string, string> = {
  meta_analysis: "Meta-analysis",
  systematic_review: "Systematic review",
  rct: "Randomised trial",
  controlled_trial: "Controlled trial",
  prospective_cohort: "Cohort study",
  validation_study: "Validation study",
  cross_sectional: "Cross-sectional study",
  case_series: "Case series",
  consensus: "Expert consensus",
  narrative_review: "Narrative review",
};
