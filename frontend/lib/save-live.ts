// Saving the session that just ended. One save at a time for the whole app, not
// for one screen: a second tap, or a page that was left and opened again, joins
// the save that is on its way. What the user said stays on the device until the
// server has the session.

import { ApiError, createSession, getPlans, getSessions, type PlannedSession, type Session, type SessionInput } from "./api";
import { todayIso } from "./format";
import { isEarly, loadLive, loggedMinutes, saveLive, type Live } from "./live-session";
import { plannedAsSession } from "./plans";

/** The distance field: what is typed, or the planned one after a whole run. */
export function kmText(l: Live): string {
  if (l.after?.km !== undefined) return l.after.km;
  const km = isEarly(l) ? null : l.planned.target?.distance_km;
  return km ? String(km) : "";
}

/** "8,4" -> 8.4, "" -> null. Undefined when it is no distance. */
export function readKm(text: string): number | null | undefined {
  const t = text.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export const chosenEffort = (l: Live): number | null => l.after?.effort ?? l.planned.target?.effort ?? null;

/** What the Log form would send for it, with the real time. */
export function sessionInput(l: Live, today = todayIso()): SessionInput | null {
  const effort = chosenEffort(l);
  const km = readKm(kmText(l));
  if (effort === null || km === undefined || l.finishedAt === null) return null;
  const s = plannedAsSession(l.planned, today);
  return {
    sport: s.sport,
    date: s.date,
    duration_min: loggedMinutes(l, l.finishedAt),
    effort,
    // The note says what the workout was, so it is only true after a whole one.
    notes: isEarly(l) ? null : (s.notes ?? null),
    ...(s.sport === "running" && km !== null ? { distance_km: km } : {}),
    ...(l.planned.id != null ? { planned_id: l.planned.id } : {}),
  };
}

/** The planned session with what the user said: what the Log form opens with. */
export function forLogForm(l: Live): PlannedSession {
  const km = readKm(kmText(l));
  return {
    ...l.planned,
    target: {
      ...l.planned.target,
      duration_min: loggedMinutes(l, l.finishedAt ?? 0),
      effort: chosenEffort(l) ?? undefined,
      distance_km: km ?? undefined,
    },
  };
}

/** After a failure nobody knows if the server has it: its answer may be what was
 *  lost. The planned session says so. "taken": another session counts for it. */
async function alreadyThere(input: SessionInput): Promise<Session | "taken" | null> {
  if (input.planned_id == null) return null;
  try {
    const { current } = await getPlans();
    const p = current?.sessions.find((s) => s.id === input.planned_id);
    if (!p?.session_id) return null;
    const ours = p.done?.date === input.date && p.done.duration_min === input.duration_min && p.done.effort === input.effort;
    if (!ours) return "taken";
    const saved = (await getSessions(56)).find((s) => s.id === p.session_id);
    return saved ?? { id: p.session_id, ...input, notes: input.notes ?? null, climbs: undefined };
  } catch {
    return null; // the save itself says what is wrong
  }
}

async function send(l: Live, input: SessionInput): Promise<Session> {
  if (l.after?.sent) {
    const there = await alreadyThere(input);
    if (there === "taken") return createSession({ ...input, planned_id: undefined });
    if (there) return there;
  }
  return createSession(input);
}

export type SaveState = { saving: boolean; saved: Session | null };
let state: SaveState = { saving: false, saved: null };
const listeners = new Set<() => void>();

function set(next: SaveState) {
  state = next;
  listeners.forEach((f) => f());
}

export const saveState = () => state;
export function subscribeSave(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** The summary was left. */
export const forgetSaved = () => set({ ...state, saved: null });

/** Sends the finished session, once. The result is in `saveState`; an error is kept with the session. */
export async function saveFinished(l: Live, onSaved?: () => void): Promise<void> {
  const input = sessionInput(l);
  if (!input || state.saving) return;
  set({ saving: true, saved: null });
  saveLive({ ...l, after: { ...l.after, sent: true, error: undefined } });
  try {
    const saved = await send(l, input);
    onSaved?.();
    // With no screen there to show it, the summary would come up on a later visit.
    set({ saving: false, saved: listeners.size ? saved : null });
    saveLive(null);
  } catch (e) {
    const why = e instanceof ApiError && e.status !== null ? e.message : "Check your connection.";
    const now = loadLive() ?? l;
    saveLive({ ...now, after: { ...now.after, error: `Couldn't save it. ${why} Everything is kept on this phone.` } });
    set({ saving: false, saved: null });
  }
}
