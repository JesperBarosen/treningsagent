// One reading of a pasted plan (POST /plans/read). It takes 5 to 60 seconds and goes on
// when the page is left, so it lives here and not in the page. Only the answer of the newest
// reading is kept (Draft.asked): a late one never replaces it, and none is kept after sign-out.

import { ApiError, LimitError, readPlan } from "./api";
import { parseDraft, peekDraft, saveDraft, tellDraft } from "./import-draft";
import { limitMessage } from "./limits";

/** The server ends a reading within 300 s. Past that a request only hangs (the phone slept). */
export const READ_LIMIT_MS = 310_000;

export type Failure = {
  /** A usage limit: a title of its own, and no fault. */
  title?: string;
  text: string;
  supportUrl?: string;
};
export type Status = { reading: boolean; failed: Failure | null; /** Another tab is reading, and its answer counts here too. */ waits?: boolean };

export const IDLE: Status = { reading: false, failed: null };
const statuses = new Map<string, Status & { asked: string }>();

/** Of the newest reading only: after sign-out, or when another tab asked anew, there is none. */
export function readingStatus(user: string): Status {
  const status = statuses.get(user);
  const draft = parseDraft(peekDraft(user));
  // The other tab has its answer: "already reading" is over.
  return status && status.asked === draft.asked && !(status.waits && !draft.open) ? status : IDLE;
}

function setStatus(user: string, asked: string, reading: boolean, failed: Failure | null = null, waits = false): void {
  statuses.set(user, { asked, reading, failed, waits });
  tellDraft();
}

const FAILED = "The app could not read your plan this time. Nothing is saved, and your text is still here. Try again.";

function failureOf(e: unknown, late: boolean): Failure {
  if (late) return { text: "No answer came. Nothing is saved, and your text is still here. Try again." };
  if (e instanceof LimitError) {
    const { title, text } = limitMessage(e.limit, "plan");
    return { title, text, supportUrl: e.limit.limit === "global_month" ? e.limit.support_url : undefined };
  }
  const status = e instanceof ApiError ? e.status : 0;
  if (status === null) return { text: "The connection was lost before the answer came. Your text is kept here. Check your connection and try again." };
  // These carry a sentence for the user (backend/plan_import.py).
  return { text: status === 409 || status === 422 || status === 502 ? (e as ApiError).message : FAILED };
}

/** Reads the kept text, and keeps the answer. */
export async function readPasted(user: string): Promise<void> {
  const draft = parseDraft(peekDraft(user));
  const asked = `${Date.now()}.${Math.random().toString(36).slice(2)}`;
  saveDraft(user, { ...draft, asked, open: true });
  setStatus(user, asked, true);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), READ_LIMIT_MS);
  try {
    const answer = await readPlan(draft.text, stop.signal);
    if (!Array.isArray(answer?.weeks) || !Array.isArray(answer.pieces)) throw new ApiError("Not an answer.", 0);
    const now = parseDraft(peekDraft(user));
    if (now.asked !== asked) return;
    // A new reading has other sessions, so the corrections of the last one can't stay.
    saveDraft(user, { text: now.text, asked, read: { text: draft.text, answer } });
    setStatus(user, asked, false);
  } catch (e) {
    const now = parseDraft(peekDraft(user));
    if (now.asked !== asked) return;
    // The server is still reading for another tab: that answer is the one to wait for, so its question stands again.
    const other = e instanceof ApiError && e.status === 409 && draft.open ? draft.asked : undefined;
    saveDraft(user, { ...now, asked: other ?? asked, open: other ? true : undefined });
    setStatus(user, other ?? asked, false, failureOf(e, stop.signal.aborted), !!other);
  } finally {
    clearTimeout(timer);
  }
}
