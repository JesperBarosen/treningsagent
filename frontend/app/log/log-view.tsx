"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { asSession } from "@/components/draft-card";
import { RefreshIcon } from "@/components/icons";
import { takeRepeatIntent } from "@/components/log-shortcuts";
import { SessionSummary } from "@/components/session-summary";
import { SessionForm } from "@/components/session-form";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/states";
import { answeredElsewhere } from "@/lib/card-check";
import { createSession, getSessions, type Session, type Sport } from "@/lib/api";
import {
  clearDraftForForm,
  parseHandedDraft,
  peekDraftForForm,
  reportDraftSaved,
  subscribeChatDrafts,
} from "@/lib/chat-drafts";
import { todayIso } from "@/lib/format";
import { clearPlannedForForm, parseHandedPlanned, peekPlannedForForm, subscribeLogPlanned } from "@/lib/log-planned";
import { plannedAsSession, plannedName } from "@/lib/plans";

/** The Log tab: the form, plus "Repeat last session" once history has loaded.
 *  Opened from a chat draft's Review button, it starts prefilled with the
 *  draft, date included, and tells the chat when it is saved (N4). Opened from
 *  "Log this" in the Plan view (#132), it starts from the planned session's
 *  target and links the two on save (#117). After any save it says whether the
 *  session counted for a planned one, with Undo, or asks which one it was. */
export function LogView() {
  const [last, setLast] = useState<Session | null>(null);
  const [template, setTemplate] = useState<Session | undefined>(undefined);
  const [formKey, setFormKey] = useState(0);
  const [logged, setLogged] = useState<Session | null>(null);
  // The sport picked in the form, once it differs from the planned session's.
  const [pickedSport, setPickedSport] = useState<Sport | null>(null);
  // The last 8 weeks, for the summary's wins.
  const [history, setHistory] = useState<Session[]>([]);
  // The coach's draft was answered on another device before this Save.
  const [stale, setStale] = useState(false);
  // That draft's form, without the hand-off: what the user typed stays in it.
  const [kept, setKept] = useState<{ key: string; session: Session | undefined } | null>(null);

  // Hand-offs from the chat's Review button and the Plan view's "Log this"
  // (browser storage, so read after hydration; the server render has none).
  const raw = useSyncExternalStore(subscribeChatDrafts, peekDraftForForm, () => null);
  const handed = useMemo(() => parseHandedDraft(raw), [raw]);
  const rawPlanned = useSyncExternalStore(subscribeLogPlanned, peekPlannedForForm, () => null);
  const planned = useMemo(() => (handed ? null : parseHandedPlanned(rawPlanned)), [handed, rawPlanned]);
  // Only with a hand-off, which exists only in the browser: prerendering reads no clock.
  const today = planned ? todayIso() : "";

  useEffect(() => {
    const controller = new AbortController();
    getSessions(56, controller.signal)
      .then((sessions) => {
        setHistory(sessions);
        const latest = sessions.at(-1) ?? null; // oldest first
        setLast(latest);
        // The Coach's "Repeat" shortcut (N3) opens the form prefilled with it.
        if (takeRepeatIntent() && latest) restart(latest);
      })
      .catch(() => {}); // the button just stays hidden
    return () => controller.abort();
  }, []);

  function restart(next?: Session) {
    clearDraftForForm(); // starting over drops a reviewed draft
    clearPlannedForForm(); // and a planned session's hand-off
    setTemplate(next);
    setPickedSport(null);
    setKept(null);
    setStale(false);
    setFormKey((k) => k + 1);
  }

  const prefill = handed ? asSession(handed.draft) : planned ? plannedAsSession(planned, today) : kept ? kept.session : template;
  // Logged as another sport, it can't count for the planned session: the
  // backend refuses that link, so it is left off and the note says so.
  const otherSport = planned !== null && pickedSport !== null && pickedSport !== planned.sport;
  const key = handed ? `draft-${handed.ref.key}` : planned ? `planned-${planned.id}` : (kept?.key ?? `form-${formKey}`);

  return (
    <div className="pb-12">
      <PageHeader title="Log a session" back="/" />
      <div className="flex items-end justify-between gap-4">
        {last && (
          <Button
            variant="ghost"
            onClick={() => {
              setLogged(null);
              restart(last);
            }}
            className="-mr-3"
          >
            <RefreshIcon size={16} />
            Repeat last session
          </Button>
        )}
      </div>

      {handed && (
        <p role="status" className="mt-4 rounded-md bg-sunken px-4 py-3 text-sm">
          Filled in from the coach. Check the details, then save.
        </p>
      )}

      {stale && (
        <p role="alert" className="mt-4 rounded-md bg-sunken px-4 py-3 text-sm">
          This draft was already answered on another device, so nothing was saved now. What you typed is
          still here. Log it only if the session is not in Sessions already.
        </p>
      )}

      {planned && (
        <div role="status" className="mt-4 flex items-center gap-3 rounded-md bg-sunken px-4 py-2 text-sm">
          <p className="min-w-0 flex-1">
            {otherSport
              ? `Planned: ${plannedName(planned, today)}. Logged as another sport, it won't count for it.`
              : `Planned: ${plannedName(planned, today)}. Filled in from its target. Change anything you did differently.`}
          </p>
          <Button variant="ghost" className="-mr-2 shrink-0" onClick={() => restart()}>
            Clear
          </Button>
        </div>
      )}

      {logged && (
        // The summary after a save (Summary.dc.html): the form waits behind "Log another".
        <SessionSummary
          session={logged}
          history={history}
          today={todayIso()}
          onAnother={() => {
            setLogged(null);
            restart();
          }}
        />
      )}

      {/* The one card on the page: the form, flat on the surface colour. */}
      <div data-testid="log-form" className={`mt-4 rounded-lg bg-surface p-4 ${logged ? "hidden" : ""}`}>
        <SessionForm
          key={key}
          session={prefill}
          keepDate={handed !== null || planned !== null || kept !== null}
          stickySubmit
          startWorkout
          onSportChange={setPickedSport}
          onSubmit={async (input) => {
            setStale(false);
            if (handed && (await answeredElsewhere(handed.ref, "drafts"))) {
              setStale(true);
              setKept({ key, session: prefill });
              clearPlannedForForm();
              clearDraftForForm();
              return "not-saved";
            }
            const counts = planned != null && planned.id != null && input.sport === planned.sport;
            const saved = await createSession(counts ? { ...input, planned_id: planned.id! } : input);
            if (handed) reportDraftSaved(handed.ref, saved);
            setLogged(saved);
            setHistory((h) => [...h, saved]);
            setLast(saved);
            restart();
          }}
        />
      </div>
    </div>
  );
}
