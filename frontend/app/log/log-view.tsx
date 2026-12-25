"use client";

import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { asSession } from "@/components/draft-card";
import { RefreshIcon } from "@/components/icons";
import { takeRepeatIntent } from "@/components/log-shortcuts";
import { SessionSummary } from "@/components/session-summary";
import { SessionForm } from "@/components/session-form";
import { PageHeader } from "@/components/page-header";
import { Button, ButtonLink } from "@/components/states";
import { answeredElsewhere } from "@/lib/card-check";
import { createSession, getSessions, type Session, type Sport } from "@/lib/api";
import {
  clearDraftForForm,
  parseHandedDraft,
  peekDraftForForm,
  reportDraftSaved,
  subscribeChatDrafts,
} from "@/lib/chat-drafts";
import { isDemoPath } from "@/lib/demo/mode";
import { todayIso } from "@/lib/format";
import { clearPlannedForForm, parseHandedPlanned, peekPlannedForForm, subscribeLogPlanned } from "@/lib/log-planned";
import { plannedAsSession, plannedName } from "@/lib/plans";

const NOTE = "mt-3 border-t border-line-strong pt-3";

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
  // "Run, today", from the form.
  const [title, setTitle] = useState<string | null>(null);
  const demo = isDemoPath(usePathname() ?? "");
  // Repeat, Clear and Log another go away when they are tapped: the focus starts over at the top.
  const page = useRef<HTMLDivElement>(null);
  const toForm = () => requestAnimationFrame(() => page.current?.focus());
  const [logged, setLogged] = useState<Session | null>(null);
  // The sport picked in the form, once it differs from the planned session's.
  const [pickedSport, setPickedSport] = useState<Sport | null>(null);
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
        const latest = sessions.at(-1) ?? null; // oldest first
        setLast(latest);
        // The Coach's "Repeat" shortcut (N3) opens the form prefilled with it.
        if (takeRepeatIntent() && latest) restart(latest);
      })
      .catch(() => {}); // the button just stays hidden
    return () => controller.abort();
  }, []);

  // Next keeps this page when you leave it, with its state: come back to a new form.
  useEffect(() => () => setLogged(null), []);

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
    <div className="mx-auto max-w-content pb-12">
      {logged && (
        // The form waits behind "Log another".
        <SessionSummary
          session={logged}
          today={todayIso()}
          onAnother={() => {
            setLogged(null);
            restart();
            toForm();
          }}
        />
      )}

      <div ref={page} tabIndex={-1} className={`outline-none ${logged ? "hidden" : ""}`}>
        <PageHeader
          title={title ?? "Log a session"}
          back="/"
          actions={
            // The demo's coach answers a script, so it can't log for you.
            !demo && (
              <ButtonLink href="/coach" variant="text">
                Tell the coach
              </ButtonLink>
            )
          }
        />
        {/* It starts the form over, so it is there before anything is chosen. */}
        {last && (!title || stale) && (
          <Button
            variant="text"
            onClick={() => {
              restart(last);
              toForm();
            }}
            className="-ml-3"
          >
            <RefreshIcon size={16} />
            Repeat last session
          </Button>
        )}

        {handed && (
          <p role="status" className={NOTE}>
            Filled in from the coach. Check the details, then save.
          </p>
        )}

        {stale && (
          <p role="alert" className={NOTE}>
            This draft was already answered on another device, so nothing was saved now. What you typed is
            still here. Log it only if the session is not in Sessions already.
          </p>
        )}

        {planned && (
          <div role="status" className={`${NOTE} flex flex-wrap items-center gap-x-3`}>
            <p className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              {otherSport
                ? `Planned: ${plannedName(planned, today)}. Logged as another sport, it won't count for it.`
                : `Planned: ${plannedName(planned, today)}. Filled in from its target. Change anything you did differently.`}
            </p>
            <Button
              variant="text"
              className="-mr-3 shrink-0"
              onClick={() => {
                restart();
                toForm();
              }}
            >
              Clear
            </Button>
          </div>
        )}
      </div>

      <div data-testid="log-form" className={`mt-4 ${logged ? "hidden" : ""}`}>
        <SessionForm
          key={key}
          session={prefill}
          keepDate={handed !== null || planned !== null || kept !== null}
          stickySubmit
          startWorkout
          onSportChange={setPickedSport}
          onTitle={setTitle}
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
            setLast(saved);
            restart();
          }}
        />
      </div>
    </div>
  );
}
