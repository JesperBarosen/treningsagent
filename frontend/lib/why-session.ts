// "Why this session?" (#171): what a planned session is for, what its week
// is for, and the plan rules behind it with their papers. The words here are
// the app's own and name no study or number; the research comes only from the
// rules' sources (GET /research/rules), so nothing is cited from memory
// (docs/research-library.md 7.3).

import type { PlannedSession, RunType, WeekKind } from "./api";

const PURPOSE: Record<RunType, string> = {
  easy: "An easy run builds your base without much strain. Keep it relaxed enough to talk in full sentences.",
  long: "The long run builds endurance for your goal. It grows a little at a time, never in big jumps.",
  strides:
    "An easy run with a few short, relaxed speed-ups at the end. They keep your legs used to faster running without making the day hard.",
  intervals:
    "Hard repeats with easy jogging between. They lift the pace you can hold, and the rest of the week stays easy so you recover from them.",
  tempo:
    "A steady, comfortably hard stretch. It teaches you to hold a strong pace for longer, and the rest of the week stays easy around it.",
  recovery: "Short and very easy, to keep moving without adding load.",
};

const WEEK: Record<WeekKind, string | null> = {
  build: null,
  deload: "This is a lighter week: less planned load than the week before, so the work of the last weeks can settle.",
  taper: "This is a taper week: less running before your goal, with the same kinds of sessions as before.",
  test: "This is a test week, to see where you are before the next block.",
};

/** The rules each kind of run follows: L1a caps the long run, L1b the week,
 *  L8 keeps most running easy around the hard days. */
const RUN_RULES: Record<RunType, string[]> = {
  easy: ["L8", "L1b"],
  long: ["L1a", "L1b"],
  strides: ["L8", "L1b"],
  intervals: ["L8", "L1b"],
  tempo: ["L8", "L1b"],
  recovery: ["L8", "L1b"],
};

const WEEK_RULES: Record<WeekKind, string[]> = { build: [], deload: ["L2"], taper: ["L3"], test: [] };

const SPORT_WORD = {
  running: "run",
  climbing: "climbing session",
  strength: "strength session",
  other: "session",
} as const;

export type Why = { purpose: string; week: string | null; rules: string[] };

export function whySession(s: Pick<PlannedSession, "sport" | "target">, kind: WeekKind | null): Why {
  const type = s.sport === "running" ? s.target?.session_type : undefined;
  const purpose = type ? PURPOSE[type] : `A ${SPORT_WORD[s.sport]} in this week's plan.`;
  const runRules = s.sport === "running" ? (type ? RUN_RULES[type] : ["L1b"]) : [];
  const weekRules = kind ? WEEK_RULES[kind] : [];
  return { purpose, week: kind ? WEEK[kind] : null, rules: [...new Set([...weekRules, ...runRules])] };
}

/** "No planned run more than 10% longer…": a rule's words as a sentence. */
export function ruleSentence(text: string): string {
  const t = text.trim();
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".");
}
