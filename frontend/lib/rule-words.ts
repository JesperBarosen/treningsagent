// The plan rules have codes (L1a, L2b) and principles (P31) in the backend and
// in the coach's prompt. Users never see one: every text from the server that can
// hold a code goes through `plainRules` on its way to the screen, and a place
// that names a rule uses `ruleName`. Work out sources (lib/citations.ts,
// `sourcesFor`) from the original text, before this.

/** What each rule is about, as a heading. In a sentence: "the rule for" + this. */
const NAME: Record<string, string> = {
  L0: "Measuring load",
  L1a: "The longest run",
  L1b: "Weekly running",
  L1c: "Weekly load in other sports",
  L2: "Lighter weeks",
  L2b: "How much lighter a week gets",
  L3: "The taper",
  L4: "Hard days in a row",
  L4b: "Finger load",
  L5: "This week against the last four",
  L6: "Coming back after a break",
  L7: "A half marathon",
  L8: "Easy running",
};

/** "Weekly running": the rule's name on a card or in a list. */
export function ruleName(code: string): string {
  return NAME[code]?.replace(/^The (.)/, (_, c: string) => c.toUpperCase()) ?? "Plan rule";
}

/** "the rule for weekly running": the rule inside a sentence. */
function inWords(code: string): string {
  const name = NAME[code];
  return name ? `the rule for ${name.charAt(0).toLowerCase()}${name.slice(1)}` : "a plan rule";
}

const NO_SOURCE = "no study gives the number yet";

/** Codes in running text, with "rule" or "rules" in front of them taken along. */
const swap = (text: string) =>
  text
    .replace(/\b(L\d[a-z]?)\/(?=L\d)/g, "$1 and ")
    .replace(/\b(?:the\s+)?(?:(?:plan|load)\s+)?rules?\s+(?=L\d)/gi, "")
    .replace(/\bL\d[a-z]?\b/g, inWords)
    .replace(/\bP\d{2}\s*\(([^()]*)\)/g, "$1")
    .replace(/(?:\/|,\s*|\b(?:principle|principles)\s+)?\bP\d{2}\b(?:\/P\d{2}\b)*/g, "");

/** A bracket with codes in it, "(L1a, P31 (Frandsen 2025))": the rule in words,
 *  the paper's name, and nothing when only a principle's number was there. */
function bracket(inner: string): string {
  const parts = inner
    .split(/,\s*(?![^()]*\))/)
    .map((p) => swap(p.trim().replace(/^needs source$/i, NO_SOURCE)).trim())
    .filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** The text without any rule code: "…above last week (L1b, P29/P30)" becomes
 *  "…above last week (the rule for weekly running)". Other text is left alone. */
export function plainRules(text: string): string {
  if (!/\bL\d[a-z]?\b|\bP\d{2}\b/.test(text)) return text;
  const out = swap(
    text.replace(/\s*\(((?:[^()]|\([^()]*\))*)\)/g, (all, inner: string) =>
      /\bL\d[a-z]?\b|\bP\d{2}\b/.test(inner) ? bracket(inner) : all,
    ),
  );
  // A sentence that began with a code begins with a capital.
  return out.replace(/(^|[.!?]\s+)(the rule for|a plan rule)/g, (_, before: string, words: string) => before + words.charAt(0).toUpperCase() + words.slice(1));
}
