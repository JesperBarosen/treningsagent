"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BigTitle } from "@/components/big-number";
import { PageHeader } from "@/components/page-header";
import { PauseBanner, PauseForm } from "@/components/pause-panel";
import { ButtonLink, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getPause, getPlans, type Pause } from "@/lib/api";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string; offline: boolean }
  /** No break is on. `over`: one was just ended here. */
  | { kind: "none"; over: boolean }
  /** `started`: just now, on this page. */
  | { kind: "on"; pause: Pause; started: boolean };

/** Start a break, or see, edit and end the one that is on. Opened from You,
 *  Account, Today and Plan. */
export function BreakView() {
  const [state, setState] = useState<State>({ kind: "loading" });
  // Only a running plan waits for a break. Without one, or when it can't be read, no word about it.
  const [planWaits, setPlanWaits] = useState(false);

  const load = useCallback((signal?: AbortSignal) => {
    getPause(signal)
      .then((p) => setState(p.active ? { kind: "on", pause: p.active, started: false } : { kind: "none", over: false }))
      .catch((e) => {
        if (signal?.aborted) return;
        setState({
          kind: "error",
          offline: e instanceof ApiError && e.status === null,
          message: e instanceof ApiError ? e.message : "Couldn't load your break.",
        });
      });
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    getPlans(ctrl.signal)
      .then((p) => setPlanWaits(p.current?.status === "active"))
      .catch(() => {});
    return () => ctrl.abort();
  }, [load]);

  /** What a new state says first. */
  const news = useRef<HTMLDivElement & HTMLParagraphElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) news.current?.focus({ preventScroll: true });
    moved.current = false;
  }, [state]);

  /** After Start or End the page is a new one: begin at its top, with the focus too. */
  function go(next: State) {
    moved.current = true;
    setState(next);
    document.getElementById("main")?.scrollTo?.({ top: 0 });
    window.scrollTo?.({ top: 0 });
  }

  return (
    <div className="pb-8">
      <PageHeader title={state.kind === "on" ? "Your break" : "Take a break"} back="/you" />
      <div className="mt-4 flex flex-col gap-6">
        {state.kind === "loading" && (
          <div aria-label="Loading your break" className="space-y-4">
            <Skeleton className="h-20" />
            <Skeleton className="h-11" />
            <Skeleton className="h-14" />
          </div>
        )}
        {state.kind === "error" && <ErrorState offline={state.offline} message={state.message} onRetry={() => load()} />}
        {state.kind === "none" &&
          (state.over ? (
            <div ref={news} tabIndex={-1} className="flex flex-col gap-6 outline-none">
              <BigTitle as="h2">The break is over</BigTitle>
              <p role="status" className="text-lg text-ink-muted">
                {planWaits ? "Your plan goes on from today." : "Your training counts in the trends again."}
              </p>
              {planWaits ? <ButtonLink href="/plan">See the plan</ButtonLink> : <ButtonLink href="/">Go to Today</ButtonLink>}
            </div>
          ) : (
            <>
              <BigTitle as="h2">Rest without losing your place</BigTitle>
              <PauseForm planWaits={planWaits} onStarted={(pause) => go({ kind: "on", pause, started: true })} />
            </>
          ))}
        {state.kind === "on" && (
          <>
            {state.started && (
              <p ref={news} role="status" tabIndex={-1} className="text-xl leading-snug font-light outline-none">
                The break has started.{planWaits && " Your plan waits."}
              </p>
            )}
            <PauseBanner
              pause={state.pause}
              onEnded={() => go({ kind: "none", over: true })}
              onEdited={(pause) => setState({ kind: "on", pause, started: false })}
            />
            {planWaits && (
              <ButtonLink variant="outline" href="/plan">
                See the plan
              </ButtonLink>
            )}
          </>
        )}
      </div>
    </div>
  );
}
