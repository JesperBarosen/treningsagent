"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ClimbLegend } from "@/components/grade";
import { ListIcon, PlusIcon } from "@/components/icons";
import { SessionRow } from "@/components/session-card";
import { ErrorState, EmptyState, HIT_AREA_Y, Skeleton } from "@/components/states";
import { ApiError, getSessions, type Session, type Sport } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { groupByWeek, nf, noneYetTitle, sportNoun, weekLabel } from "@/lib/format";
import { SessionSheet } from "./session-sheet";

const DAYS = 56; // 8 weeks

type State =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; sessions: Session[] };

const FILTERS: { value: Sport | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "running", label: "Running" },
  { value: "climbing", label: "Climbing" },
  { value: "strength", label: "Strength" },
  { value: "other", label: "Other" },
];

export function SessionsView() {
  const [state, setState] = useState<State>({ status: "loading" });
  const [filter, setFilter] = useState<Sport | "all">("all");
  const [open, setOpen] = useState<Session | null>(null);

  const load = useCallback((signal?: AbortSignal) => {
    getSessions(DAYS, signal)
      .then((sessions) => setState({ status: "ready", sessions }))
      .catch((e) => {
        if (signal?.aborted) return;
        setState({ status: "error", error: e instanceof ApiError ? e : new ApiError(String(e), 0) });
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function retry() {
    setState({ status: "loading" });
    load();
  }

  return (
    <div className="pt-4 pb-12">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold">Sessions</h1>
          <p className="text-sm text-ink-muted">The last 8 weeks</p>
        </div>
        {/* Log has no tab since Today came (#183); it starts here, on Today and in the chat. */}
        <Link
          href="/log"
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent"
        >
          <PlusIcon size={18} /> Log
        </Link>
      </div>

      {state.status === "ready" && state.sessions.length > 0 && (
        <div
          role="radiogroup"
          aria-label="Show"
          // Five sports since #100: on a phone the row scrolls inside its own pill
          // instead of widening the page (#110). p-1 keeps the 44 px hit areas inside it.
          className="scrollbar-none mt-4 inline-flex max-w-full overflow-x-auto rounded-full border border-control bg-surface p-1"
        >
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`min-h-9 shrink-0 rounded-full px-4 text-sm font-medium whitespace-nowrap text-ink-muted transition aria-checked:bg-accent-soft aria-checked:text-accent ${HIT_AREA_Y}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4">
        {state.status === "loading" && <LoadingList />}
        {state.status === "error" && (
          <ErrorState
            offline={state.error.status === null}
            message={state.error.message}
            onRetry={retry}
          />
        )}
        {state.status === "ready" && (
          <WeekList
            sessions={state.sessions.filter((s) => filter === "all" || s.sport === filter)}
            anyAtAll={state.sessions.length > 0}
            filter={filter}
            onOpen={setOpen}
          />
        )}
      </div>

      <SessionSheet
        session={open}
        onClose={() => setOpen(null)}
        onChanged={() => {
          setOpen(null);
          load();
        }}
      />
    </div>
  );
}

function WeekList({
  sessions,
  anyAtAll,
  filter,
  onOpen,
}: {
  sessions: Session[];
  anyAtAll: boolean;
  filter: Sport | "all";
  onOpen: (s: Session) => void;
}) {
  if (!anyAtAll) {
    return (
      <EmptyState
        icon={<ListIcon size={26} />}
        title="No sessions yet"
        action={
          <Link
            href="/coach"
            className="inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-sm font-semibold text-on-accent"
          >
            Log your first session
          </Link>
        }
      >
        Tell the coach about a run or a climbing session and it shows up here.
      </EmptyState>
    );
  }
  if (sessions.length === 0) {
    return (
      <EmptyState icon={<ListIcon size={26} />} title={filter === "all" ? "No sessions yet" : noneYetTitle(filter)}>
        {filter === "all" ? "No sessions" : `No ${sportNoun(filter)}`} in the last 8 weeks.
      </EmptyState>
    );
  }
  const hasClimbs = sessions.some((s) => s.climbs?.length);
  return (
    <div className="space-y-6">
      {hasClimbs && <ClimbLegend />}
      {groupByWeek(sessions).map((week) => {
        const load = week.sessions.reduce((sum, s) => sum + (s.load ?? 0), 0);
        const n = week.sessions.length;
        return (
          <section key={week.weekStart} aria-labelledby={`week-${week.weekStart}`}>
            <div className="mb-1 flex items-baseline justify-between px-3">
              <h2
                id={`week-${week.weekStart}`}
                className="text-meta font-semibold text-ink-muted"
              >
                {weekLabel(week.weekStart)}
              </h2>
              <p {...SENSITIVE} className="text-meta text-ink-muted tabular-nums">
                {n} {n === 1 ? "session" : "sessions"} · load {nf.format(load)}
              </p>
            </div>
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {week.sessions.map((s) => (
                <li key={s.id}>
                  <SessionRow session={s} onOpen={() => onOpen(s)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function LoadingList() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading sessions">
      {[3, 2].map((rows, w) => (
        <div key={w}>
          <Skeleton className="mb-2 ml-3 h-3 w-24" />
          <div className="divide-y divide-line rounded-lg border border-line bg-surface">
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="flex gap-3 p-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1 space-y-2 py-1">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
