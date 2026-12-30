// What "Import my plan" keeps on this device, so the phone can lock and the app can close: the
// pasted text, what the app read in it, the start that the user confirmed and their corrections.
// Per user, until Accept or sign-out (lib/forget-visit.ts). No API client here: the landing page
// loads this to forget.

import type { PlanReading } from "./api";
import { localStore } from "./demo/storage";
import type { Edits } from "./import-plan";

export type Draft = {
  text: string;
  /** The newest reading that was asked for: only its answer is kept. */
  asked?: string;
  /** Its answer has not come. After a reload nobody waits for it any more. */
  open?: boolean;
  /** The last answer, and the text it was read from. */
  read?: { text: string; answer: PlanReading };
  /** The Monday that the user confirmed for the first week. */
  start?: string;
  edits?: Edits;
};

/** Accept opens Plan, and Plan says once that it is saved and where Undo is. */
let accepted = false;
export const sayAccepted = () => void (accepted = true);
export const wasAccepted = () => accepted;
export const forgetAccepted = () => void (accepted = false);

const PREFIX = "treningsagent.import.";
const key = (user: string) => `${PREFIX}v2.${user}`;

/** For a full or blocked storage: the page still works, it just does not survive a reload. */
const memory = new Map<string, string>();

const listeners = new Set<() => void>();
export const tellDraft = () => [...listeners].forEach((l) => l());
export function subscribeDraft(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener); // another tab
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The kept draft as it is stored, a stable string for useSyncExternalStore; null if none. */
export function peekDraft(user: string): string | null {
  try {
    return localStore().getItem(key(user)) ?? memory.get(key(user)) ?? null;
  } catch {
    return memory.get(key(user)) ?? null;
  }
}

export function parseDraft(raw: string | null): Draft {
  try {
    const d = JSON.parse(raw ?? "null") as Draft | null;
    if (typeof d?.text === "string") return d;
  } catch {}
  return { text: "" };
}

export function saveDraft(user: string, draft: Draft): void {
  const value = JSON.stringify(draft);
  try {
    // With no user there is nobody to keep it for.
    if (!user) throw new Error("no user");
    localStore().setItem(key(user), value);
    memory.delete(key(user));
  } catch {
    memory.set(key(user), value);
    try {
      localStore().removeItem(key(user)); // never leave an older one
    } catch {}
  }
  tellDraft();
}

export function forgetDraft(user: string): void {
  memory.delete(key(user));
  try {
    localStore().removeItem(key(user));
  } catch {}
  tellDraft();
}

/** For the end of a visit: every user's. */
export function forgetDrafts(): void {
  memory.clear();
  try {
    const keys = Array.from({ length: localStore().length }, (_, i) => localStore().key(i));
    keys.forEach((k) => {
      if (k?.startsWith(PREFIX)) localStore().removeItem(k);
    });
  } catch {}
  tellDraft();
}
