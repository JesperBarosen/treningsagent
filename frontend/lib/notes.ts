// Words for what the coach remembers (docs/coach-memory.md).

import { TAG_LABELS, type LogPattern, type NoteKind, type Sport } from "./api";

export const NOTE_MAX = 300; // coach_notes.TEXT_MAX
/** log_facts.PATTERN_DAYS: the window the server counts a pattern in. */
const PATTERN_DAYS = 28;

export const KIND_LABELS: Record<NoteKind, string> = {
  preference: "Preference",
  reaction: "Reaction",
  circumstance: "Circumstance",
  research: "Research",
};

export const SPORT_NAMES: Record<Sport, string> = {
  running: "Running",
  climbing: "Climbing",
  strength: "Strength",
  other: "Other",
};

/** What the server counted: "Harder than planned in 3 running sessions in the last 28 days". */
export function patternLine({ signal, sport, count }: LogPattern): string {
  const sessions = `${count} ${sport && sport !== "other" ? `${sport} ` : ""}${count === 1 ? "session" : "sessions"}`;
  const when = `in the last ${PATTERN_DAYS} days`;
  if (signal === "harder_than_planned") return `Harder than planned in ${sessions} ${when}`;
  if (signal === "easier_than_planned") return `Easier than planned in ${sessions} ${when}`;
  return `Tagged "${TAG_LABELS[signal] ?? signal}" on ${sessions} ${when}`;
}
