"use client";

import { useCallback, useEffect, useState } from "react";
import { useAppRouter } from "@/components/app-link";
import { sheetBehind } from "@/components/bottom-sheet";
import { PlanIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { PlannedSheet } from "@/components/planned-sheet";
import { Button, ButtonLink, EmptyState, ErrorState, Skeleton } from "@/components/states";
import { TwoColumns } from "@/components/two-columns";
import { WhySessionSheet } from "@/components/why-session-sheet";
import { ApiError, changePlan, getGoals, getPlans, leavePlan, type Goal, type LoadChoice, type Plan, type PlannedSession } from "@/lib/api";
import { isDemo } from "@/lib/demo/mode";
import { SENSITIVE } from "@/lib/discreet";
import { todayIso } from "@/lib/format";
import { growFrom } from "@/lib/grow";
import { askLiveOwner, beginLive } from "@/lib/live-session";
import { handPlannedToForm } from "@/lib/log-planned";
import { planWeeks } from "@/lib/plan-numbers";
import { dateRange, goalLine, weekCount, weeksLeft } from "@/lib/plans";
import { plainRules } from "@/lib/rule-words";
import { planStreak, streakHint, streakText } from "@/lib/streak";
import { WeekDays, WeekLead } from "./plan-weeks";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string; offline: boolean }
  | { kind: "ready"; plan: Plan | null; goal: Goal | null };

type Action = "pause" | "resume" | "finish" | "leave";

/** What each action asks before it runs. Leaving or finishing deletes nothing (P23). */
const CONFIRM: Record<Action, { question: string; yes: string }> = {
  pause: { question: "Pause this plan? Its sessions stay, and you can resume it any time.", yes: "Pause plan" },
  resume: { question: "Resume this plan?", yes: "Resume plan" },
  finish: {
    question: "Finish this plan? It's kept as a record, and you can ask the coach for a new one.",
    yes: "Finish plan",
  },
  leave: {
    question: "Leave this plan? Nothing is deleted: its sessions stay as a record. Ending a plan early can be the right call.",
    yes: "Leave plan",
  },
};

/** The stored choice to build faster than the cautious default, in one line. */
function loadChoiceLine(c: LoadChoice): string {
  if (c.choice === "own") {
    return `Your own plan builds faster than the cautious default of ${c.default_pct}%: up to ${c.max_pct}% more running in a week.`;
  }
  const on = new Date(`${c.chosen_on}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `You asked to build faster: up to ${c.max_pct}% more running in a week, above the cautious default of ${c.default_pct}% (chosen ${on}).`;
}

/** The current plan and the goal it serves (goals are optional extras: a failed goals call doesn't block the plan). */
async function loadPlan(signal?: AbortSignal): Promise<Load> {
  const [{ current }, goals] = await Promise.all([getPlans(signal), getGoals(signal).catch(() => [] as Goal[])]);
  const goal = current?.goal_id != null ? (goals.find((g) => g.id === current.goal_id) ?? null) : null;
  return { kind: "ready", plan: current, goal };
}

function failed(e: unknown): Load {
  const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
  return { kind: "error", message: err.message, offline: err.status === null };
}

/** The Plan tab: one week at a time. Its number leads, the plan's weeks are bars
 *  to choose from, and every day has a line; a tap on one opens the session with
 *  what can be done with it. "Not done" is grey, never red, and never counted
 *  against the user (P17, P24, Q7). The plan itself, with its goal and what can be
 *  done to it, comes last. */
export function PlanView() {
  const router = useAppRouter();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  /** The week a bar chose; null is this week. */
  const [week, setWeek] = useState<number | null>(null);
  const [opened, setOpened] = useState<PlannedSession | null>(null);
  const [asked, setAsked] = useState<PlannedSession | null>(null);
  const closeOpened = useCallback(() => setOpened(null), []);

  const fetchPlan = useCallback(async () => {
    try {
      setLoad(await loadPlan());
    } catch (e) {
      setLoad(failed(e));
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    void askLiveOwner(); // before a tap on Start
    loadPlan(ctrl.signal)
      .then(setLoad)
      .catch((e) => {
        if (!ctrl.signal.aborted) setLoad(failed(e));
      });
    return () => ctrl.abort();
  }, []);

  async function act(plan: Plan, action: Action) {
    setBusy(true);
    setActionError(null);
    try {
      if (action === "leave") await leavePlan(plan.id);
      else await changePlan(plan.id, { status: action === "pause" ? "paused" : action === "resume" ? "active" : "finished" });
      setConfirming(null);
      if (action === "leave" || action === "finish") setEnded(action === "leave" ? "You left the plan." : "Plan finished.");
      await fetchPlan();
    } catch (e) {
      setActionError(e instanceof ApiError ? plainRules(e.message) : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (load.kind === "loading") return <Loading />;
  if (load.kind === "error") {
    return (
      <div>
        <PageHeader title="Plan" />
        <ErrorState offline={load.offline} message={load.message} onRetry={() => void fetchPlan()} />
      </div>
    );
  }
  const { plan, goal } = load;
  if (!plan) {
    return (
      <div>
        <PageHeader title="Plan" />
        <EmptyState icon={<PlanIcon size={26} />} title={ended ?? "No plan yet"} action={<ButtonLink href="/coach">Ask the coach</ButtonLink>}>
          Ask the coach for one, e.g. &ldquo;{isDemo() ? "Plan my half marathon" : "Make me a 6-week plan to send a red"}&rdquo;. Nothing is saved until you
          accept it.
        </EmptyState>
      </div>
    );
  }

  // As the last load gave it: the page can be older than a note the user just deleted.
  const fresh = (s: PlannedSession | null) => s && (plan.sessions.find((p) => p.id === s.id) ?? s);
  const why = fresh(asked);
  const covered = why !== null || opened !== null;
  const today = plan.today ?? todayIso();
  const current = plan.current_week ?? null;
  const weeks = planWeeks(plan);
  const shown = Math.min(week ?? current ?? (today < plan.start_date ? 1 : plan.weeks), plan.weeks);
  const count = current ? weekCount(plan.sessions, current) : null;
  const streak = planStreak(plan, today);
  const streakLine = streakText(streak);
  const hint = plan.status === "active" ? streakHint(streak) : null;
  const left = weeksLeft(plan.end_date, today);
  // The server marks what a break covers. Today or later: the break is still on.
  const onBreak = plan.status === "active" && plan.sessions.some((s) => s.date >= today && s.state === "paused");

  function startPlanned(s: PlannedSession, button: HTMLElement) {
    // The button grows into the screen during the session (app/session).
    growFrom(button);
    beginLive(s);
    router.push("/session");
  }

  function logPlanned(s: PlannedSession) {
    // "Log this" (#132): the Log form opens prefilled and links the two on save.
    handPlannedToForm(s);
    router.push("/log");
  }

  const lead = (
    <>
      <PageHeader
        title={`Week ${shown} of ${plan.weeks}`}
        actions={
          <ButtonLink variant="text" href="/coach">
            Ask for a change
          </ButtonLink>
        }
      />
      <WeekLead weeks={weeks} shown={shown} current={current} onShow={setWeek} />
      {onBreak && (
        <LineSection label="Break" side>
          <p>You are on a break, so your plan waits.</p>
          <ButtonLink variant="text" href="/you/break" className="-ml-3">
            See or end the break
          </ButtonLink>
        </LineSection>
      )}
      {plan.load_now && (
        <LineSection label="This week" side>
          <div {...SENSITIVE} data-testid="load-now">
            <p>{plainRules(plan.load_now.text)} The plan stays as it is until you change it.</p>
            <ButtonLink variant="text" href="/coach" className="-ml-3 text-left">
              Ask the coach for a shorter week
            </ButtonLink>
          </div>
        </LineSection>
      )}
    </>
  );

  const about = (
    <LineSection label={plan.name}>
      <p className="text-ink-muted">
        {plan.weeks} weeks · {dateRange(plan.start_date, plan.end_date)}
        {plan.status === "paused" && " · paused"}
      </p>
      <p className="mt-2 [overflow-wrap:anywhere]">
        {goal ? <span {...SENSITIVE}>Goal: {goalLine(goal)} · </span> : null}
        <span className="text-ink-muted">{left === 1 ? "1 week left" : `${left} weeks left`}</span>
      </p>
      {(streakLine || (count && count.of > 0)) && (
        <p {...SENSITIVE} className="mt-2 tabular-nums">
          {/* Counts up only: what's done this week, never what's missing. */}
          {count && count.of > 0 && (
            <span>
              {count.done} of {count.of} this week
            </span>
          )}
          {streakLine && count && count.of > 0 && " · "}
          {/* Weeks in a row with 80 % of the plan done (lib/streak.ts). Shown only once there is one. */}
          {streakLine && <span data-testid="plan-streak">{streakLine}</span>}
        </p>
      )}
      {hint && <p {...SENSITIVE} className="mt-2 text-ink-muted">{hint}. A week counts when 80 % of it is done, rest days included.</p>}
      {plan.load_choice && (
        <p {...SENSITIVE} data-testid="load-choice" className="mt-2 text-ink-muted">
          {loadChoiceLine(plan.load_choice)}
        </p>
      )}
      {actionError && (
        <p role="alert" className="mt-4 rounded-md bg-danger-soft px-3 py-2 text-danger">
          {actionError}
        </p>
      )}
      {confirming ? (
        <div role="alertdialog" aria-label={CONFIRM[confirming].yes} className="mt-4 border-t border-line pt-4">
          <p>{CONFIRM[confirming].question}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => act(plan, confirming)} disabled={busy}>
              {busy ? "One moment…" : CONFIRM[confirming].yes}
            </Button>
            <Button variant="text" onClick={() => setConfirming(null)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="-mx-3 mt-3 flex flex-wrap">
          <Button variant="text" onClick={() => setConfirming(plan.status === "paused" ? "resume" : "pause")}>
            {plan.status === "paused" ? "Resume plan" : "Pause plan"}
          </Button>
          <Button variant="text" onClick={() => setConfirming("finish")}>
            Finish plan
          </Button>
          <Button variant="text" onClick={() => setConfirming("leave")}>
            Leave plan
          </Button>
        </div>
      )}
    </LineSection>
  );

  return (
    <>
      <div inert={covered} className={`min-w-0 pb-8 ${sheetBehind(covered)}`}>
        <TwoColumns
          lead={lead}
          main={<WeekDays startDate={plan.start_date} shown={shown} sessions={plan.sessions} today={today} onOpen={setOpened} />}
          rest={about}
        />
      </div>
      <PlannedSheet
        session={fresh(opened)}
        onClose={closeOpened}
        onStart={startPlanned}
        onLog={logPlanned}
        onWhy={(s) => {
          setOpened(null);
          setAsked(s);
        }}
      />
      {why && (
        <WhySessionSheet session={why} kind={plan.week_meta.find((w) => w.index === why.week)?.kind ?? null} onClose={() => setAsked(null)} />
      )}
    </>
  );
}

/** Skeletons in the page's own shapes: the number, the bars and the days. */
function Loading() {
  return (
    <div aria-label="Loading the plan" className="lg:grid lg:grid-cols-2 lg:gap-x-12 lg:pt-8">
      <div className="space-y-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Skeleton className="my-3 h-5 w-28" />
        <Skeleton className="h-32 w-44" />
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-28" />
      </div>
      <div className="mt-8 divide-y divide-line border-y border-line">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex h-18 items-center justify-between">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-8 w-12" />
          </div>
        ))}
      </div>
    </div>
  );
}
