// The app's own line under an answer that goes past the limits for running
// (backend/run_check.py, `line`). The screen shows the limit above the advice, as
// the only large text, so the number that is safe to follow is the one people see.
// Stored chats hold the same line. backend/tests/fixtures/server_texts.json has
// both forms, and a test on each side reads it.

export type AppLimit = {
  /** What fits, one large line each: "At most 4 km on Sunday". */
  limits: string[];
  /** What the limit is about. */
  about: string;
  /** The answer without the app's line. */
  answer: string;
};

const LINE = /(?:^|\n)[ \t]*\(From the app: going by your log, ([^\n]*)\)[ \t]*(?=\n|$)/;
const DAYS = /What fits with the other runs above: (.+)\.$/;
const DAY = /^(\w+): (at most [\d.]+ km|no run)$/;
const WEEK = /^next week holds (at most [\d.]+ km) of running in all\.$/;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The limit in an answer, or null when the app added none. */
export function appLimit(text: string): AppLimit | null {
  const found = LINE.exec(text);
  if (!found) return null;
  const answer = (text.slice(0, found.index) + text.slice(found.index + found[0].length)).trim();
  const said = found[1];
  const week = WEEK.exec(said);
  if (week) return { limits: [`${capital(week[1])} in all next week`], about: "This counts all your runs together, going by your log.", answer };
  const days = DAYS.exec(said)?.[1].split("; ").map((d) => DAY.exec(d)) ?? [];
  if (days.length && days.every((d) => d !== null)) {
    return { limits: days.map((d) => `${capital(d[2])} on ${d[1]}`), about: "This is what fits with your other runs, going by your log.", answer };
  }
  // A wording this file does not know: the server's own words, still first.
  return { limits: [capital(said)], about: "This is the app's limit, going by your log.", answer };
}
