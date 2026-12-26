// The plan rules have codes (L1a, L2b) and principles (P31) in the backend and
// in the coach's prompt. Users never see one: every text from the server that can
// hold a code goes through `plainRules` on its way to the screen, and a place
// that names a rule uses `ruleName`. Work out sources (lib/citations.ts,
// `sourcesFor`) from the original text, before this.

import { parseDay } from "./format";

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

/** Where each rule's own number stands in the server's text. */
const NUMBER: Record<string, RegExp> = {
  L1a: /\bmore than (\d+(?:\.\d+)?)(%)/,
  L1b: /\bat most (\d+(?:\.\d+)?)(%)/,
  L2: /\bevery (\d+)(st|nd|rd|th) week/,
  L2b: /\bat most (\d+(?:\.\d+)?)(%)/,
  L3: /\bat most (\d+) (weeks?)\b/,
  L8: /\babout (\d+(?:\.\d+)?)(%)/,
};

/** The number that leads a rule ("10%", "4th", "2 weeks"), read from the server's
 *  text, so a source the user approves changes it too. Null when the text has none
 *  where it should be: then the words say it all. */
export function ruleNumber(code: string, text: string): { value: string; unit: string; joined: boolean } | null {
  const m = NUMBER[code]?.exec(text);
  return m ? { value: m[1], unit: m[2], joined: !m[2].startsWith("week") } : null;
}

/** "weekly running", "the taper": what the rule is about, inside a sentence. */
const topic = (code: string) => NAME[code] && NAME[code].charAt(0).toLowerCase() + NAME[code].slice(1);
/** "the rule for weekly running". */
const inWords = (code: string) => (topic(code) ? `the rule for ${topic(code)}` : "a plan rule");

const NO_SOURCE = "no study gives the number yet";

// --- What is a code ------------------------------------------------------------
// "L1a" can only be a rule. "L2" can also be a vertebra and "P30" a pitch, so
// those count as codes only in the forms that the backend and the coach's prompt
// write: first in a bracket ("(L2, P27)", "[P31 (Frandsen 2025)]"), after "rule",
// or in a sentence that speaks of rules or lighter weeks.

const LETTERED = /\bL\d[a-c]\b/;
const RULE_BEFORE = /\b(?:rules?(?:\(s\))?|principles?|defaults?)\W{1,3}(?:(?:L\d[a-c]?|P\d{2})\W+(?:(?:and|or)\s+)?)*$/i;
const RULE_TALK = /\b(?:rules?|principles?|defaults?|limits?|taper|deload|lighter)\b/i;
/** The words that make it a vertebra, right before it or right after. */
const BODY = "(?:pain|ache|aching|sore|stiff|hurts?|back|spine|spinal|lumbar|vertebrae?|vertebral|dis[ck]s?|nerve|root)";
const BODY_BEFORE = new RegExp(`\\b${BODY}(?:[ (]+\\w+)?[ (]+(?:L\\d,? )?$`, "i");
const BODY_AFTER = new RegExp(`^\\)? (?:\\w+ )?${BODY}\\b`, "i");
/** L4/L5, L5-S1: two vertebrae and what is between them. */
const SPINE_BEFORE = /\b[LS]\d\s?[/–-]\s?$/;
const SPINE_AFTER = /^\s?[/–-]\s?[LS]\d\b(?![a-c])/;
/** A word about an injury anywhere in the sentence: a bare L1 to L5 there is the back. */
const BODY_TALK = /\b(?:pain|ach(?:e|ing)|sore|stiff|hurts?|spine|spinal|lumbar|vertebra\w*|dis[ck]s?|nerve|scan|mri|injur\w+|irritat\w+|herniat\w+|surgery|lower back|(?:my|your) back)\b/i;
const PITCH = /\b(?:pitch(?:es)?|crux|belays?|topo)\b/i;

/** The sentence, or the line, around a place in the text. */
function sentence(text: string, at: number): string {
  const from = Math.max(...[...text.slice(0, at).matchAll(/[.!?]\s|\n/g)].map((m) => m.index + 1), 0);
  const to = text.slice(at).search(/[.!?](?:\s|$)|\n/);
  return text.slice(from, to < 0 ? undefined : at + to);
}

/** Whether the code at this place is first in its bracket, or alone between two commas in it. */
function inCitation(before: string, after: string): boolean {
  const open = Math.max(before.lastIndexOf("("), before.lastIndexOf("["));
  if (open < 0 || /[)\]]/.test(before.slice(open).replace(/\([^()]*\)/g, ""))) return false;
  const inner = before.slice(open + 1);
  return /^(?:see |rules? )?(?:(?:L\d[a-c]?|P\d{2})(?: \([^()]*\))?\W+(?:and )?)*$/i.test(inner) || (/,\s*$/.test(inner) && /^\s*[,)\]]/.test(after));
}

function isCode(text: string, at: number, code: string): boolean {
  if (LETTERED.test(code)) return true;
  const before = text.slice(0, at);
  const after = text.slice(at + code.length);
  if (RULE_BEFORE.test(before)) return true;
  if (code[0] === "P") {
    // The app's principles are P17 to P37 (docs/training-plans.md); a paper follows some of them.
    if (Number(code.slice(1)) < 17 || Number(code.slice(1)) > 39) return false;
    if (/^ \([A-Z][^()]*\d{4}\)/.test(after)) return true;
    const line = sentence(text, at);
    return !PITCH.test(line) && (inCitation(before, after) || LETTERED.test(line) || RULE_TALK.test(line));
  }
  if (SPINE_BEFORE.test(before) || SPINE_AFTER.test(after)) return false;
  // "with pain (L6, P28)": a principle beside it settles that it is a rule.
  if (/^\s*[,/]\s*P\d{2}\b/.test(after)) return true;
  if (BODY_BEFORE.test(before) || BODY_AFTER.test(after)) return false;
  if (/[0678]/.test(code[1])) return true; // the lower back has L1 to L5
  if (inCitation(before, after)) return true;
  const line = sentence(text, at);
  if (BODY_TALK.test(line)) return false;
  return LETTERED.test(line) || RULE_TALK.test(line);
}

// --- The words -----------------------------------------------------------------
// Each code found is first marked, so what follows can't touch anything else.

const [A, Z] = ["\uE000", "\uE001"];
const L = `${A}L\\d[a-z]?${Z}`;
const P = `${A}P\\d+${Z}`;
const re = (source: string, flags = "g") => new RegExp(source, flags);
const LIST = `${L}(?:(?:\\s*[,/&]\\s*|\\s+(?:and|or)\\s+)+${L})*`;
const mark = (text: string) => text.replace(/\b(?:L\d[a-c]?|P\d{2})\b/g, (code, at: number) => (isCode(text, at, code) ? A + code + Z : code));
const codesIn = (list: string) => [...list.matchAll(re(L))].map((m) => m[0].slice(1, -1));

const swap = (text: string) =>
  text
    .replace(re(`${P}\\s*\\(([^()]*)\\)`), "$1")
    // "the L1b limit", "L1a's limit", "the L1a and L1b limits", also in bold.
    .replace(re(`(\\b(?:the|your|our|its|this|that|an?)\\s+)?([*_]*)(${LIST})(?:'s)?([*_]*)\\s+(rule|limit|cap|default|ceiling)(s?)\\b`, "gi"), (_, det, open, list, close, noun, s) => {
      const about = codesIn(list).map((c) => topic(c) ?? "training plans");
      return `${det ?? "the "}${open}${noun}${s} for ${about.join(" and ")}${close}`;
    })
    .replace(re(`(${L})/(?=${L})`), "$1 and ")
    .replace(re(`\\b(?:the\\s+)?(?:(?:plan|load)\\s+)?rules?(?:\\(s\\))?\\s+(?=[*_]*${L})`, "gi"), "")
    .replace(re(`\\bthe\\s+(?=[*_]*${L})`, "gi"), "")
    .replace(re(L), (code) => inWords(code.slice(1, -1)))
    .replace(re(`(?:\\s*[,/]\\s*|\\s+and\\s+)${P}`), "")
    .replace(re(`(?:\\b(?:the\\s+)?principles?\\s+)?${P}`, "gi"), "a training principle");

/** A bracket with codes in it, "(L1a, P31 (Frandsen 2025))": the rule in words,
 *  the paper's name, and nothing when only a principle's number was there. */
function bracket(inner: string): string {
  const parts = inner
    .split(/,\s*(?![^()]*\))/)
    .flatMap((p) => p.trim().replace(re(`^${P}(?:/${P})*(?::\\s*|$)`), ""))
    .filter(Boolean)
    .map((p) => swap(p.replace(/^needs source$/i, NO_SOURCE).replace(/ needs source\b/i, " has no study behind it yet")).trim());
  return parts.length ? ` (${parts.join(", ")})` : "";
}

const WEEKDAY = "(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day";
/** "Sunday 2027-01-03", "Sunday, 2027-01-03", "Sunday (2027-01-03)" or the date alone. */
const ISO_DAY = new RegExp(`\\b(?:${WEEKDAY} \\((\\d{4}-\\d{2}-\\d{2})\\)|(?:${WEEKDAY},? )?(\\d{4}-\\d{2}-\\d{2})\\b)`, "g");
const HALF_A_YEAR = 183 * 24 * 60 * 60 * 1000;
/** "Sunday 3 January", and "12 March 2025" for a day that is far from today. */
function dayInWords(iso: string): string {
  const day = parseDay(iso);
  const far = Math.abs(day.getTime() - Date.now()) > HALF_A_YEAR;
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(far ? { year: "numeric" } : { weekday: "long" }) }).replace(",", "");
}
const MONTHS = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Oct: "October", Nov: "November", Dec: "December" };
const SHORT_MONTH = new RegExp(`\\b(\\d{1,2}) (${Object.keys(MONTHS).join("|")})\\b( (?=\\d[\\d.]* →|effort \\d))?`, "g");

/** A line of the server's as people write it, for a card: no rule code, dates like
 *  "Sunday 3 January", and a capital first. "1 Dec 36 → 30 min" gets a comma, "6.0 km" is "6 km", and a number
 *  stays on the line of its month, unit or arrow. */
export function plainLine(text: string): string {
  const out = plainRules(text)
    .replace(ISO_DAY, (_, inBrackets?: string, alone?: string) => dayInWords((inBrackets ?? alone)!))
    .replace(SHORT_MONTH, (_, day: string, month: keyof typeof MONTHS, more?: string) => `${day} ${MONTHS[month]}${more ? ", " : ""}`)
    .replace(/(\d)\.0 km\b/g, "$1 km")
    .replace(new RegExp(`(\\d) (km|min|${Object.values(MONTHS).join("|")}|May)\\b`, "g"), "$1\xa0$2")
    .replaceAll(" → ", "\xa0→\xa0")
    .trim();
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** The text without any rule code: "…above last week (L1b, P29/P30)" becomes
 *  "…above last week (the rule for weekly running)". Other text is left alone,
 *  also when it has an L5 or a P10 of its own. */
export function plainRules(text: string): string {
  const marked = mark(text);
  if (!marked.includes(A)) return text;
  const out = swap(marked.replace(/[ \t]*\(((?:[^()]|\([^()]*\))*)\)/g, (all, inner: string, at: number) => {
    if (!inner.includes(A)) return all;
    return at === 0 || marked[at - 1] === "\n" ? bracket(inner).trimStart() : bracket(inner);
  }));
  // A sentence or a line that began with a code begins with a capital.
  return out.replace(/(^|[.!?]\s+|\n)((?:[-*] )?[*_]*)(the rule for|a plan rule)/g, (_, before: string, open: string, words: string) => before + open + words.charAt(0).toUpperCase() + words.slice(1));
}
