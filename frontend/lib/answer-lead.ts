// How an answer of the coach starts (DESIGN.md, "Type"). Only the size of the
// first sentence changes, never a word or the order: a number that starts it is
// large with the rest of the sentence as its caption, and a short sentence is
// large and thin. A number from inside the text is never picked: it can be the
// wrong one.

export type AnswerLead =
  | { kind: "number"; value: string; unit?: string; caption: string; rest: string }
  | { kind: "sentence"; text: string; rest: string };

/** Longer than this, a first sentence stays normal text: about three lines on a phone. */
const SHORT = 60;

/** A list or a heading: no sentence to lead with. */
const NOT_TEXT = /^\s*(?:[-*•]\s|\d+[.)]\s|#{1,6}\s)/;
const SOURCES = /^(?:\s*\[\[[^[\]\s]+\]\])+/;
/** What follows the end of a sentence, so "approx. 48 min" is not one. */
const NEXT = /^\s+["“'(*_]*\p{Lu}/u;

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
/** "41 to 60%", "3 x 10", "2 of 4", "24 December": the number alone would say something else. */
const PART_OF_MORE = new RegExp(`^(?:to|or|and|of|out|by|x|×|[–—/+-]|${MONTH}[a-z]*)(?![a-zæøå])`);
/** The caption goes on with the number: "1 h 45 min", "1 000 m", "10 % more", "2 hours 30 minutes". */
const GOES_ON = /^(?:\d|%|per ?cent\b|(?:hundred|thousand|million)s?\b|(?:h|hours?|min|minutes?|m|km) \d)/i;
/** "9 in 10", "1 in three": without a unit, or "5 km in 30 min" would be one. */
const SHARE = /^in (?:every )?(?:\d|(?:two|three|four|five|six|seven|eight|nine|ten)\b)/i;
/** A number about pain is not one to show off. */
const PAIN = /\b(?:pain\w*|ach(?:e|es|ed|ing)|sore\w*|hurt\w*|injur\w*|sprain\w*|strain\w*|torn|tears?|rupture\w*|swell\w*|swollen|tendin\w*|tendon\w*|fractur\w*|pulleys?|inflam\w*|rehab\w*|surgery|ill|illness|sick\w*)\b/i;
const NUMBER = /^(\d+(?:[.,:]\d+)*%?) (?:(s|sec|min|h|km|m|kg|cm|mm) )?(\S.*)$/;

/** Where the first sentence of the line ends, with the sources right after it. */
function firstSentence(line: string): string {
  for (const m of line.matchAll(/[.!?]+(?:\*\*)?["”')]*(?=\s|$|\[\[)/g)) {
    const end = m.index + m[0].length;
    const sources = SOURCES.exec(line.slice(end))?.[0] ?? "";
    const after = line.slice(end + sources.length);
    if (!after.trim() || NEXT.test(after)) return line.slice(0, end + sources.length);
  }
  return line.trimEnd();
}

/** The large start of an answer and the rest of it, or null for normal text. */
export function answerLead(answer: string): AnswerLead | null {
  const text = answer.replace(/^(?:[ \t]*\n)+/, "");
  const line = text.split("\n", 1)[0];
  if (!line.trim() || NOT_TEXT.test(line)) return null;
  const said = firstSentence(line);
  // Bold means nothing in a line that is large already.
  const plain = said.replace(/\*\*([^*]+)\*\*/g, "$1");
  if (plain.includes("*") || plain.endsWith(":")) return null;
  const rest = text.slice(said.length);
  const [, value, unit, caption] = NUMBER.exec(plain) ?? [];
  if (value && PAIN.test(plain)) return null;
  if (value && !GOES_ON.test(caption) && (unit || !SHARE.test(caption)) && !/^(?:19|20)\d\d$/.test(value) && !PART_OF_MORE.test(caption)) {
    return { kind: "number", value, ...(unit ? { unit } : {}), caption, rest };
  }
  const length = plain.replace(/\s*\[\[[^[\]\s]+\]\]/g, "").length;
  return length <= SHORT ? { kind: "sentence", text: plain, rest } : null;
}
