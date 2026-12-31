"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useAppRouter } from "@/components/app-link";
import { sheetBehind } from "@/components/bottom-sheet";
import { FormError } from "@/components/form-error";
import { PlanIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { PainLine } from "@/components/pain-line";
import { PlannedSheet } from "@/components/planned-sheet";
import { SavedNote } from "@/components/saved-note";
import { Button, ButtonLink, EmptyState, ErrorState, Skeleton } from "@/components/states";
import { TwoColumns } from "@/components/two-columns";
import { WhySessionSheet } from "@/components/why-session-sheet";
import { ApiError, changePlan, getGoals, getPlans, leavePlan, undoImport, type Goal, type LoadChoice, type Plan, type PlannedSession, type PlanUndo } from "@/lib/api";
import { isDemo } from "@/lib/demo/mode";
import { SENSITIVE } from "@/lib/discreet";
import { todayIso } from "@/lib/format";
import { growFrom } from "@/lib/grow";
import { askLiveOwner, beginLive } from "@/lib/live-session";
import { forgetAccepted, wasAccepted } from "@/lib/import-draft";
import { handPlannedToForm } from "@/lib/log-planned";
import { planWeeks } from "@/lib/plan-numbers";
import { dateRange, goalLine, weekCount, weeksLeft } from "@/lib/plans";
import { plainRules } from "@/lib/rule-words";
import { READS } from "@/lib/saved-reads";
import { planStreak, streakHint, streakText } from "@/lib/streak";
import { shortDay } from "@/lib/today";
import { useReads } from "@/lib/use-reads";
import { WeekDays, WeekLead } from "./plan-weeks";

const NEVER = () => () => {};
type Action = "pause" | "resume" | "finish" | "leave" | "undo";

/** What each action asks before it runs. Leaving or finishing deletes nothing (P23). */
const CONFIRM: Record<Exclude<Action, "undo">, { question: string; yes: string }> = {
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

/** The question opens under the button that asked for it, which can be at the menu's edge. */
function inView(el: HTMLElement | null) {
  el?.scrollIntoView?.({ block: "center" });
}

/** The stored choice to build faster than the cautious default, in one line. */
function loadChoiceLine(c: LoadChoice): string {
  if (c.choice === "own") {
    return `Your own plan builds faster than the cautious default of ${c.default_pct}%: up to ${c.max_pct}% more running in a week.`;
  }
  const on = new Date(`${c.chosen_on}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `You asked to build faster: up to ${c.max_pct}% more running in a week, above the cautious default of ${c.default_pct}% (chosen ${on}).`;
}

/** The current plan and the goal it serves (goals are optional extras: a failed goals call doesn't block the plan). */
const PLAN_READS = {
  plans: { path: READS.plans, get: (signal: AbortSignal) => getPlans(signal) },
  goals: { path: READS.goals, get: (signal: AbortSignal) => getGoals(signal) },
};
type Values = { plans: { current: Plan | null; can_import?: boolean; undo?: PlanUndo | null }; goals: Goal[] };

const undoQuestion = ({ previous }: PlanUndo) => ({
  question: `Take the import back? ${previous ? `“${previous.name}” is your plan again${previous.status === "paused" ? ", paused as it was" : ""}.` : "You have no plan then."} What you logged stays.`,
  yes: "Undo the import",
});

/** The Plan tab: one week at a time. Its number leads, the plan's weeks are bars
 *  to choose from, and every day has a line; a tap on one opens the session with
 *  what can be done with it. "Not done" is grey, never red, and never counted
 *  against the user (P17, P24, Q7). The plan itself, with its goal and what can be
 *  done to it, comes last. */
export function PlanView() {
  const router = useAppRouter();
  const { values, failed, age, confirmed, offline, refetch, settle } = useReads<Values>(PLAN_READS);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  /** The week a bar chose; null is this week. */
  const [week, setWeek] = useState<number | null>(null);
  const [opened, setOpened] = useState<PlannedSession | null>(null);
  const [asked, setAsked] = useState<PlannedSession | null>(null);
  const closeOpened = useCallback(() => setOpened(null), []);

  // The page can stay alive while another one shows, so it is asked each time.
  const justAccepted = useSyncExternalStore(NEVER, wasAccepted, () => false);

  useEffect(() => {
    void askLiveOwner(); // before a tap on Start
    return forgetAccepted;
  }, []);

  async function act(plan: Plan, action: Action) {
    setBusy(true);
    setActionError(null);
    setEnded(null);
    try {
      // The copy can be from before the plan was changed on another device.
      if (!confirmed) {
        const now = (await settle())?.values.plans;
        if (!now) return setActionError("Couldn't check the plan. Try again when you have a connection.");
        if (now.current?.id !== plan.id || now.current.status !== plan.status) return setConfirming(null);
      }
      if (action === "leave") await leavePlan(plan.id);
      else if (action === "undo") await undoImport(plan.id);
      else await changePlan(plan.id, { status: action === "pause" ? "paused" : action === "resume" ? "active" : "finished" });
      if (action === "leave" || action === "finish") setEnded(action === "leave" ? "You left the plan." : "Plan finished.");
      if (action === "undo") {
        forgetAccepted(); // the plan that comes back was not saved just now
        setEnded("The import is undone.");
      }
      await refetch(); // the question stays, with "One moment…": the line at the top can be out of view
      setConfirming(null);
    } catch (e) {
      setActionError(e instanceof ApiError ? plainRules(e.message) : "That didn't go through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!values.plans && failed.plans) {
    return (
      <div>
        <PageHeader title="Plan" />
        <ErrorState offline={failed.plans.status === null} message={failed.plans.message} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!values.plans || !(values.goals || failed.goals)) return <Loading />;
  const plan = values.plans.current;
  const goal = plan?.goal_id != null ? (values.goals?.find((g) => g.id === plan.goal_id) ?? null) : null;
  if (!plan) {
    return (
      <div>
        <PageHeader title="Plan" />
        <SavedNote age={age} />
        <EmptyState
          icon={<PlanIcon size={26} />}
          title={ended ?? "No plan yet"}
          action={
            <span className="flex flex-col items-center gap-2">
              <ButtonLink href="/coach">Ask the coach</ButtonLink>
              {values.plans.can_import && (
                <ButtonLink variant="text" href="/plan/import">
                  Import my plan
                </ButtonLink>
              )}
            </span>
          }
        >
          Ask the coach for one, e.g. &ldquo;{isDemo() ? "Plan my half marathon" : "Make me a 6-week plan to send a red"}&rdquo;. Nothing is saved until you
          accept it.
        </EmptyState>
      </div>
    );
  }

  const undo = values.plans.undo?.plan_id === plan.id ? values.plans.undo : null;
  const ask = confirming && (confirming === "undo" ? undo && undoQuestion(undo) : CONFIRM[confirming]);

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
    setOpened(null);
    router.push("/session");
  }

  function logPlanned(s: PlannedSession) {
    // "Log this" (#132): the Log form opens prefilled and links the two on save.
    handPlannedToForm(s);
    setOpened(null); // Next keeps this page, and the sheet would lie over it on the way back
    router.push("/log");
  }

  const failure = actionError && (
    <FormError key={actionError} className="mt-4">
      {actionError}
    </FormError>
  );

  const question = ask && confirming && (
    <div ref={inView} role="alertdialog" aria-label={ask.yes} className="mt-4 border-t border-line pt-4">
      <p {...(confirming === "undo" ? SENSITIVE : {})}>{ask.question}</p>
      {offline && <p className="mt-2 text-ink-muted">You can&apos;t change the plan without a connection.</p>}
      {confirming === "undo" && failure}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button autoFocus={confirming === "undo"} onClick={() => act(plan, confirming)} disabled={busy || offline}>
          {busy ? "One moment…" : ask.yes}
        </Button>
        <Button
          variant="text"
          disabled={busy}
          onClick={() => {
            setConfirming(null);
            if (confirming === "undo") setTimeout(() => document.getElementById("undo-import")?.focus());
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );

  // Right after Accept it stands first, so the way back is in sight.
  const imported = undo && (
    <>
      {confirming !== "undo" && (
        <LineSection label={justAccepted ? "Saved" : "Imported"} side>
          <p role={justAccepted ? "status" : undefined}>
            {justAccepted ? "Your plan is saved. You can undo it here until" : "You imported this plan. You can undo it until"} {shortDay(undo.until)}.
          </p>
          <Button variant="text" id="undo-import" onClick={() => setConfirming("undo")} className="-ml-3">
            Undo the import
          </Button>
        </LineSection>
      )}
      {confirming === "undo" && question}
    </>
  );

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
      <SavedNote age={age} />
      {ended && <p role="status">{ended}</p>}
      {justAccepted && imported}
      <WeekLead weeks={weeks} shown={shown} current={current} onShow={setWeek} />
      <PainLine sessions={plan.sessions.filter((s) => s.week === shown)} />
      {!justAccepted && imported}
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
      {confirming !== "undo" && failure}
      {confirming && confirming !== "undo" ? (
        question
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
          {values.plans.can_import && (
            <ButtonLink variant="text" href="/plan/import">
              Import my plan
            </ButtonLink>
          )}
        </div>
      )}
    </LineSection>
  );

  return (
    <>
      <div inert={covered} aria-busy={age?.kind === "updating"} className={`min-w-0 pb-8 ${sheetBehind(covered)}`}>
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
