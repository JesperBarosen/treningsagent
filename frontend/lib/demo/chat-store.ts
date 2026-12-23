// What the demo adds around a recorded answer: the tool steps while it plays,
// and the note on the finished answer. Holds no data of its own, so the Coach
// screen can import it without pulling the demo into the normal bundle.

export type DemoStep = { label: string; refused: boolean };
export type DemoNote = { kind: "recorded"; recordedOn: string; /** The plan card has dates, and they move. */ movedDates: boolean; /** The weekday its numbers are from, when the screens have newer ones. */ logUpTo?: string; steps: DemoStep[] } | { kind: "demo" };

let playing: DemoStep[] = [];
const listeners = new Set<() => void>();

/** Notes by reply text: the chat keeps the text, and nothing else of the demo's. */
export const demoNotes = new Map<string, DemoNote>();

export function showSteps(steps: DemoStep[]): void {
  playing = steps;
  listeners.forEach((l) => l());
}

export const playingSteps = () => playing;

export function subscribeSteps(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
}
