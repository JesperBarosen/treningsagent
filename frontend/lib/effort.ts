/** The effort from 1 to 10 in words, as Live, "How hard was it?" and Log say it. */
const WORDS = [
  "very easy",
  "very easy",
  "easy",
  "easy enough to talk",
  "moderate",
  "a bit hard",
  "hard",
  "very hard",
  "very hard",
  "everything you had",
];

export const effortWord = (n: number): string => WORDS[Math.min(10, Math.max(1, Math.round(n))) - 1];

/** The words under the line of dots. */
export const EFFORT_ENDS: [string, string, string] = ["Easy", "Moderate", "All out"];
