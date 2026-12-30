// Saving the session that just ended. One save at a time for the whole app, not
// for one screen: a second tap, or a page that was left and opened again, joins
// the save that is on its way. What the user said stays on the device until the
// server has the session.

import { ApiError, createSession, deleteSession, getPlans, getSessions, updateSession, type PlannedSession, type Session, type SessionInput } from "./api";
import { todayIso } from "./format";
import { isWhole, liveOwner, loggedMinutes, saveLive, type After, type Live, type Sent, type Stored } from "./live-session";
import { plannedAsSession } from "./plans";

/** The distance field: what is typed, or the planned one after a whole run. With
 *  no planned time nobody knows if it was whole, so the user says it. */
export function kmText(l: Live): string {
  if (l.after?.km !== undefined) return l.after.km;
  const km = isWhole(l) ? l.planned.target?.distance_km : null;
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
    notes: isWhole(l) ? (s.notes ?? null) : null,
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
      workout: isWhole(l) ? l.planned.target?.workout : undefined,
    },
  };
}

const near = (a?: number | null, b?: number | null) => Math.abs((a ?? 0) - (b ?? 0)) < 0.005;
const sameRun = (a: Sent, b: Omit<Stored, "id">) => a.date === b.date && a.duration_min === b.duration_min;
const same = (a: Sent, b: Omit<Stored, "id">) => sameRun(a, b) && a.effort === b.effort && near(a.distance_km, b.distance_km);

/** What was sent before. A run from before that was kept only says that it was
 *  sent: its day and its minutes can't have changed since. */
function sentBefore(l: Live, input: SessionInput): Sent[] {
  const sent = l.after?.sent;
  if (Array.isArray(sent)) return sent;
  return sent ? [{ date: input.date, duration_min: input.duration_min }] : [];
}

type There = { there?: { session: Stored; planned?: PlannedSession }; taken?: PlannedSession };

/** After a failure nobody knows if the server has it: its answer may be what was
 *  lost. So look for what was sent, not for what the user says now. `taken`:
 *  the planned session, when another session counts for it. */
async function alreadyThere(input: SessionInput, sent: Sent[]): Promise<There> {
  let taken: PlannedSession | undefined;
  if (input.planned_id != null) {
    try {
      const { current } = await getPlans();
      const p = current?.sessions.find((s) => s.id === input.planned_id);
      const done = p?.done;
      // By its day and minutes: the rest may have been changed in Sessions since.
      if (p?.session_id && done && sent.some((s) => sameRun(s, done))) return { there: { session: { ...done, id: p.session_id }, planned: p } };
      if (p?.session_id) taken = p;
    } catch {
      // The save itself says what is wrong, and the server refuses a second one for the same plan.
    }
  }
  // Sent without the plan's link: only the log can say. No answer, no new try.
  const loose = sent.filter((s) => s.effort !== undefined && s.planned_id == null);
  if (loose.length) {
    const session = (await getSessions(56)).find((s) => s.sport === input.sport && loose.some((x) => same(x, s)));
    if (session) return { there: { session } };
  }
  return { taken };
}

/** A session that may be the run, changed in Sessions since it was sent: the one that counts for
 *  the planned one, else one of its sport on that day, else one with the same numbers on another. */
function lookalike(input: SessionInput, sent: Sent[], log: Session[], planned: PlannedSession | undefined, not: number[]): Stored | undefined {
  const open = log.filter((s) => !not.includes(s.id));
  const forPlan = planned?.session_id;
  if (forPlan && !not.includes(forPlan)) {
    const found = open.find((s) => s.id === forPlan) ?? (planned.done ? { ...planned.done, id: forPlan } : undefined);
    if (found) return found;
  }
  const ofSport = open.filter((s) => s.sport === input.sport);
  return (
    ofSport.find((s) => s.date === input.date) ??
    ofSport.find((s) => sent.some((x) => x.duration_min === s.duration_min && x.effort === s.effort && near(x.distance_km, s.distance_km)))
  );
}

/** What the user answered to "Is this the same run?". */
export type Answer = "same" | "other";

/** One session on the server, with what the user says now, or `ask`: one that may be it. `remember`
 *  keeps what is about to be sent, before it is. */
async function send(input: SessionInput, sent: Sent[], after: After, answer: Answer | undefined, remember: (s: SessionInput) => () => void): Promise<Session | { ask: Stored }> {
  const create = async (s: SessionInput): Promise<Session> => {
    const forget = remember(s);
    try {
      return await createSession(s);
    } catch (e) {
      // A clear no: the server does not have it. (408 is a lost answer.)
      const status = e instanceof ApiError ? (e.status ?? 0) : 0;
      if (status < 400 || status >= 500 || status === 408) throw e;
      forget();
      // The planned session is gone, and the run is still a run.
      if (status === 404 && s.planned_id != null) return create({ ...s, planned_id: undefined });
      throw e;
    }
  };
  const loose = { ...input };
  delete loose.planned_id;
  if (!sent.length) return create(input);
  const { there, taken } = await alreadyThere(input, sent);
  if (!there) {
    // Nothing is there as it was sent. Never a second one without a word from the user.
    const log = await getSessions(56);
    if (answer === "same") {
      const kept = log.find((s) => s.id === after.twin?.id);
      if (kept) return taken?.session_id === kept.id ? { ...kept, plan_link: { linked: taken, auto: false } } : kept;
    }
    // A "no" is about one session: another may still be it.
    const ask = lookalike(input, sent, log, taken, after.notSame ?? []);
    if (ask) return { ask };
    return create(taken ? loose : input);
  }

  // It is there, and may have been changed in Sessions since. Only what the user
  // changed here after it was sent is new; the rest stays as the server has it.
  const { session, planned } = there;
  const link = planned ? { planned_id: input.planned_id } : {};
  const latest = [...sent].reverse();
  const was = latest.find((s) => same(s, session)) ?? latest.find((s) => sameRun(s, session));
  const before = was?.effort === undefined ? session : was;
  const effort = input.effort === before.effort ? session.effort : input.effort;
  const newKm = !near(input.distance_km, before.distance_km) && !near(input.distance_km, session.distance_km);
  const change: Partial<SessionInput> = {
    ...(effort !== session.effort ? { effort } : {}),
    ...(newKm && input.distance_km !== undefined ? { distance_km: input.distance_km } : {}),
  };

  let saved: Session;
  if (newKm && input.distance_km === undefined) {
    // A change can't take a distance away (backend/api.py, _fields), so it is made
    // again with all that was added to it. The phone has the run until it is stored.
    const full = (await getSessions(56)).find((s) => s.id === session.id);
    await deleteSession(session.id);
    return create({
      ...loose,
      ...link,
      effort,
      ...(full ? { notes: full.notes ?? null } : {}),
      ...(full?.tags?.length ? { tags: full.tags } : {}),
      ...(full?.elevation_m != null ? { elevation_m: full.elevation_m } : {}),
    });
  } else if (Object.keys(change).length) {
    remember({ ...loose, ...link });
    saved = await updateSession(session.id, change);
  } else {
    const log = await getSessions(56).catch(() => []);
    saved = log.find((s) => s.id === session.id) ?? { ...loose, ...session };
  }
  return planned ? { ...saved, plan_link: { linked: planned, auto: false } } : saved;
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

/** Sends the finished session, once. The result is in `saveState`; an error, and a question about a
 *  session that may be the same, are kept with the session. */
export async function saveFinished(l: Live, onSaved?: () => void, answer?: Answer): Promise<void> {
  const input = sessionInput(l);
  if (!input || state.saving) return;
  set({ saving: true, saved: null });
  // Whoever is signed in when the answer comes, the run stays with its owner.
  const owner = liveOwner();
  let sent = sentBefore(l, input);
  const { twin } = l.after ?? {};
  // "No" is kept: a lost answer must not bring the same question back.
  const notSame = answer === "other" && twin ? [...(l.after?.notSame ?? []), twin.id] : l.after?.notSame;
  let kept: Live = { ...l, after: { ...l.after, sent, error: undefined, ...(notSame ? { notSame } : {}) } };
  const keep = (after: After) => {
    kept = { ...kept, after: { ...kept.after, ...after } };
    saveLive(kept, owner);
  };
  keep({});
  try {
    const saved = await send(input, sent, kept.after!, answer, (s) => {
      const before = sent;
      if (!sent.some((x) => JSON.stringify(x) === JSON.stringify(s))) sent = [...sent, s];
      // Sending: the question has had its answer.
      keep({ sent, twin: undefined });
      return () => keep({ sent: (sent = before) });
    });
    if ("ask" in saved) {
      const { id, date, duration_min, effort, distance_km } = saved.ask;
      keep({ twin: { id, date, duration_min, effort, distance_km } });
      return set({ saving: false, saved: null });
    }
    onSaved?.();
    // With no screen there to show it, the summary would come up on a later visit.
    set({ saving: false, saved: listeners.size ? saved : null });
    saveLive(null, owner);
  } catch (e) {
    const why = e instanceof ApiError && e.status !== null ? e.message : "Check your connection.";
    keep({ error: `Couldn't save it. ${why} Everything is kept on this phone.` });
    set({ saving: false, saved: null });
  }
}
