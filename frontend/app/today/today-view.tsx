"use client";

import Link, { useAppRouter } from "@/components/app-link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@/components/avatar";
import { Bars } from "@/components/bars";
import { BigNumber, BigTitle } from "@/components/big-number";
import { BottomSheet, sheetBehind } from "@/components/bottom-sheet";
import { coachGoal, goalWhat } from "@/components/goals-panel";
import { CheckIcon, ChevronIcon } from "@/components/icons";
import { Intro } from "@/components/intro";
import { LineSection } from "@/components/line-section";
import { LongText } from "@/components/long-text";
import { Logo } from "@/components/logo";
import { PageHeader } from "@/components/page-header";
import { PainLine } from "@/components/pain-line";
import { PlannedSheet } from "@/components/planned-sheet";
import { ProfileStep } from "@/components/profile-step";
import { SavedNote } from "@/components/saved-note";
import { SportMark } from "@/components/sport-mark";
import { Button, ButtonLink, ErrorState, Skeleton } from "@/components/states";
import { TwoColumns } from "@/components/two-columns";
import { WeeklyReviewRow } from "@/components/weekly-review-row";
import { WhySessionSheet } from "@/components/why-session-sheet";
import {
  createSession,
  deleteSession,
  getGoals,
  getPlans,
  getSessions,
  getTrainingLoad,
  type Goal,
  type Plan,
  type PlannedSession,
  type Session,
  type TrainingLoad,
} from "@/lib/api";
import { loadChat } from "@/lib/chat-storage";
import { pendingFromChat, type Pending } from "@/lib/coach-pending";
import { isDemo } from "@/lib/demo/mode";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, weekStart } from "@/lib/format";
import { growFrom } from "@/lib/grow";
import { introWaits } from "@/lib/intro";
import { beginLive, ownLive, underWayText, useUnderWay } from "@/lib/live-session";
import { handPlannedToForm } from "@/lib/log-planned";
import {
  longDay,
  longRange,
  oneDecimal,
  planUnit,
  planWeeks,
  RECENT_WEEKS,
  recentWeeks,
  sessionAmount,
  sessionFacts,
  shortUnit,
  type Amount,
} from "@/lib/plan-numbers";
import { READS } from "@/lib/saved-reads";
import { planStreak, streakText } from "@/lib/streak";
import { currentUserId } from "@/lib/supabase/client";
import {
  comingUp,
  daysUntil,
  doneInput,
  sessionDetail,
  shortDay,
  todayPlan,
  weekLoad,
  weekStrip,
  type StripDay,
  type TodayPlan,
} from "@/lib/today";
import { useReads } from "@/lib/use-reads";

/** An extra that didn't load, which is not the same as one that is empty. */
type Extra = "goal" | "load" | "sessions";
type Sheet = "goal" | "load";

/** The most days the API looks back: no session in them is an account with none. */
const YEAR = 366;

type Values = { plans: { current: Plan | null }; goals: Goal[]; load: TrainingLoad; sessions: Session[] };
const TODAY_READS = {
  plans: { path: READS.plans, get: (signal: AbortSignal) => getPlans(signal) },
  goals: { path: READS.goals, get: (signal: AbortSignal) => getGoals(signal) },
  load: { path: READS.weekLoad, get: (signal: AbortSignal) => getTrainingLoad(2, signal) },
  sessions: { path: READS.recentSessions, get: (signal: AbortSignal) => getSessions(RECENT_WEEKS * 7, signal) },
};

/** Nothing is logged at all: the first visit. Asked while the page still loads, so the intro
 *  never comes after Today was seen. Anything that failed means we can't know. */
async function isFirstVisit(v: Partial<Values>, signal: AbortSignal): Promise<boolean> {
  const none = !!v.plans && !!v.goals && !!v.load && v.sessions?.length === 0;
  return none && introWaits() && getSessions(YEAR, signal).then((s) => s.length === 0, () => false);
}

const isOpen = (p: PlannedSession) => p.state !== "done" && p.state !== "skipped" && p.state !== "paused";

/** How long "Mark as done" waits for the plan as it is now. */
const CHECK_MS = 10_000;

/** The page's small title: what the day is. */
function titleOf(hero: TodayPlan, today: string): ReactNode {
  if (hero.kind === "session") return hero.session.title;
  if (hero.kind === "rest") return `${longDay(today)}, rest`;
  if (hero.kind === "done") {
    return (
      <>
        {hero.sessions[0].title}, done
        {/* The one small motion on Today: the tick when a session is done. */}
        <CheckIcon size={18} className="ml-2 inline animate-check align-[-0.125em] motion-reduce:animate-none" />
      </>
    );
  }
  return longDay(today);
}

/** Today: what the day is, its one big number, Start, and what comes next. The
 *  week, the goal, the load and what waits follow under it, quieter. Every
 *  number comes from the plan or the log; without one the page says so in words.
 *  It fades in once, on first load. */
export function TodayView() {
  const router = useAppRouter();
  const [first, setFirst] = useState(false);
  const options = useMemo(() => ({ before: async (v: Partial<Values>, _failed: unknown, signal: AbortSignal) => setFirst(await isFirstVisit(v, signal)) }), []);
  const { values, failed, age, today, busy: loading, confirmed, offline, refetch, settle } = useReads<Values>(TODAY_READS, options);
  const [pending, setPending] = useState<Pending[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** A session from Coming up, and the one "Why this session?" (#171) is about. */
  const [opened, setOpened] = useState<PlannedSession | null>(null);
  const [asked, setAsked] = useState<PlannedSession | null>(null);
  // "Mark as done": what it saved, for Undo, and how it went.
  const [justLogged, setJustLogged] = useState<{ sessionId: number; plannedId: number } | null>(null);
  const [busy, setBusy] = useState(false);
  /** "Mark as done" was tapped on the saved copy, and waits for the plan as it is now. */
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    // Proposals waiting in the saved Coach chat (lib/coach-pending.ts).
    currentUserId()
      .then((id) => {
        if (id) ownLive(id); // before a tap on Start
        setPending(id ? pendingFromChat(loadChat(id)) : []);
      })
      .catch(() => {});
  }, []);

  /** A session that was started, and is running or on pause: it goes before a new one. */
  const underWay = useUnderWay();
  const [introOver, setIntroOver] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  // Its button is gone: the keyboard goes on from the top of Today.
  useEffect(() => {
    if (introOver) page.current?.focus({ preventScroll: true });
  }, [introOver]);

  const closeSheet = useCallback(() => setSheet(null), []);
  const closeOpened = useCallback(() => setOpened(null), []);

  // On a wide screen the avatar stands in the menu's row (components/nav.tsx).
  const avatar = isDemo() ? null : <Avatar className="ml-1 md:hidden" />;

  // The plan is what Today is about, so it must be here. The goal, the load and the last
  // weeks' sessions are extras: without one, its part says so.
  if (!values.plans && failed.plans) {
    return (
      <div>
        {today && <PageHeader title={longDay(today)} actions={avatar} />}
        <ErrorState offline={failed.plans.status === null} message={failed.plans.message} onRetry={() => void refetch()} />
      </div>
    );
  }
  const known = (["goals", "load", "sessions"] as const).every((k) => values[k] || failed[k]);
  if (!values.plans || !known || !today) return <Loading />;
  // Closed during the intro and opened again: the intro must not come after the saved Today.
  if (loading && !first && values.sessions?.length === 0 && introWaits()) return <Loading />;

  const plan = values.plans.current;
  const goal = values.goals ? coachGoal(values.goals) : null;
  const load = values.load ?? null;
  const sessions = values.sessions ?? [];
  const missing: Extra[] = [...(values.goals ? [] : ["goal" as const]), ...(load ? [] : ["load" as const]), ...(values.sessions ? [] : ["sessions" as const])];
  const retry = () => void refetch();
  // As the last load gave it: the page can be older than a note the user just deleted.
  const fresh = (s: PlannedSession | null) => s && (plan?.sessions.find((p) => p.id === s.id) ?? s);
  const why = fresh(asked);
  const hero = todayPlan(plan, today, !!load?.pause);
  /** It is this session that is under way. */
  const mine = hero.kind === "session" && underWay?.planned.id === hero.session.id;
  const next = comingUp(plan, today, hero);
  const wl = weekLoad(load, plan, today);
  const recent = recentWeeks(plan, sessions, today);
  const goalDays = goal?.target_date ? daysUntil(goal.target_date, today) : null;
  /** The days to the goal lead a rest day, so the goal is not said twice. */
  const goalLeads = hero.kind === "rest" && goalDays !== null && goalDays > 0;
  const covered = sheet !== null || why !== null || opened !== null;

  function start(s: PlannedSession, button: HTMLElement) {
    // The button grows into the screen during the session (app/session).
    growFrom(button);
    beginLive(s);
    setOpened(null);
    router.push("/session");
  }

  function logForm(s: PlannedSession) {
    // The Log flow (#132): prefilled from the target, linked on save.
    handPlannedToForm(s);
    setOpened(null); // Next keeps this page, and the sheet would lie over it on the way back
    router.push("/log");
  }

  function ask(s: PlannedSession) {
    setOpened(null);
    setAsked(s);
  }

  async function markDone(s: PlannedSession) {
    const input = doneInput(s, today!);
    if (!input) return logForm(s); // without a duration and effort, the form asks for them
    setBusy(true);
    setNotice(null);
    try {
      if (!confirmed) {
        // The copy can be from before it was logged on another device.
        setChecking(true);
        const now = await Promise.race([settle(), new Promise<null>((r) => setTimeout(() => r(null), CHECK_MS))]);
        setChecking(false);
        if (!now?.values.plans) return setNotice("Couldn't check the plan. Try again when you have a connection.");
        const open = now.values.plans.current?.sessions.find((p) => p.id === s.id);
        const asShown = (p: PlannedSession) => JSON.stringify([p.date, p.sport, p.title, p.target]);
        if (!open || !isOpen(open) || asShown(open) !== asShown(s)) return setNotice(`${s.title} is already logged, or the plan has changed.`);
      }
      const saved = await createSession(input);
      setJustLogged({ sessionId: saved.id, plannedId: s.id! });
      setNotice(`Logged ${s.title} as done.`);
      await refetch();
    } catch {
      setNotice("Couldn't log it. Try again, or use Start session to fill in the form.");
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!justLogged) return;
    setBusy(true);
    try {
      await deleteSession(justLogged.sessionId);
      setJustLogged(null);
      setNotice("Undone. Nothing is logged.");
      await refetch();
    } catch {
      setNotice("Couldn't undo it. You can delete it under Sessions.");
    } finally {
      setBusy(false);
    }
  }

  const lead = (
    <>
      <PageHeader title={titleOf(hero, today)} actions={avatar} />
      <SavedNote age={age} />
      <Lead hero={hero} today={today} goalDays={goalLeads ? goalDays : null} next={next[0] ?? null} />
      <PainLine sessions={plan?.sessions.filter((s) => s.date === today) ?? []} />
      {underWay && hero.kind !== "session" && (
        <div>
          <p className="mb-3 text-lg text-ink-muted">{underWayText(underWay)}</p>
          <Button className="w-full" onClick={(e) => start(underWay.planned, e.currentTarget)}>
            Carry on
          </Button>
        </div>
      )}
      {hero.kind === "session" && (
        <div>
          {underWay && (
            <p className="mb-3 text-lg text-ink-muted">
              {underWayText(underWay)}
              {!mine && " End it before you start this one."}
            </p>
          )}
          <div className="flex gap-3">
            <Button className="flex-1" onClick={(e) => start(hero.session, e.currentTarget)}>
              {underWay ? "Carry on" : "Start session"}
            </Button>
            {/* The demo has no recorded answer about a session. */}
            {!isDemo() && (
              <ButtonLink variant="outline" href="/coach" className="max-lg:hidden">
                Ask the coach
              </ButtonLink>
            )}
          </div>
          <div className="-mx-3 mt-1 flex flex-wrap">
            {/* Its own screen saves the one that is under way, with its real time. */}
            {!mine && (
              <Button
                variant="text"
                disabled={busy || offline}
                aria-label={checking ? "Checking the plan" : `Mark ${hero.session.title} as done`}
                aria-describedby={offline ? "done-offline" : undefined}
                onClick={() => markDone(hero.session)}
              >
                {checking ? "Checking the plan…" : "Mark as done"}
              </Button>
            )}
            <Button variant="text" onClick={() => ask(hero.session)}>
              Why this session?
            </Button>
          </div>
          {offline && !mine && (
            <p id="done-offline" className="text-meta text-ink-muted">
              You can&apos;t mark it as done without a connection.{!underWay && " Start session works."}
            </p>
          )}
        </div>
      )}
      {hero.kind === "done" && hero.sessions.some((p) => p.id === justLogged?.plannedId) && (
        <Button variant="outline" className="self-start" disabled={busy} onClick={undo}>
          Undo
        </Button>
      )}
      <p role="status" className="sr-only">
        {notice}
      </p>
      {notice && (
        <p aria-hidden="true" className="text-ink-muted">
          {notice}
        </p>
      )}
    </>
  );

  // A rest day has time for the goal and the whole plan, so they come first there.
  const goalLine = missing.includes("goal") ? <NotLoaded label="Goal" what="goal" onRetry={retry} /> : <GoalLine goal={goal} days={goalDays} leads={goalLeads} onOpen={() => setSheet("goal")} />;

  const main = (
    <>
      {next.length > 0 && <ComingUp sessions={next} today={today} onOpen={setOpened} />}
      {hero.kind === "rest" && (
        <>
          {goalLine}
          <WholePlan plan={hero.plan} />
        </>
      )}
      {pending.length > 0 && (
        <LineSection label="From the coach">
          <Suggestion pending={pending[0]} />
        </LineSection>
      )}
      {/* The optional first-login step (#137), until it's saved or skipped once. */}
      <ProfileStep />
      <div className="border-t border-line-strong empty:hidden">
        <WeeklyReviewRow load={load} />
      </div>
      <WeekStrip days={weekStrip(plan, sessions, today)} known={plan !== null || !missing.includes("sessions")} streak={plan?.status === "active" ? streakText(planStreak(plan, today)) : null} />
      {hero.kind !== "rest" &&
        (missing.includes("sessions") ? (
          <NotLoaded label="Training this week" what="sessions" onRetry={retry} />
        ) : (
          <ThisWeeksTraining recent={recent} />
        ))}
    </>
  );

  const rest = (
    <>
      {hero.kind !== "rest" && goalLine}
      {missing.includes("load") ? <NotLoaded label="Week load" what="week load" onRetry={retry} /> : <LoadLine load={wl} onOpen={() => setSheet("load")} />}
      <div className="-mx-3 flex flex-wrap">
        <ButtonLink variant="text" href="/log">
          {hero.kind === "rest" ? "Log something anyway" : "Log a session"}
        </ButtonLink>
        {/* On a wide screen it stands beside Start. */}
        {hero.kind === "session" && !isDemo() && (
          <ButtonLink variant="text" href="/coach" className="lg:hidden">
            Ask the coach
          </ButtonLink>
        )}
      </div>
    </>
  );

  return (
    <div ref={page} tabIndex={-1} className="animate-fade outline-none motion-reduce:animate-none">
      {first && !introOver && <Intro onEnd={() => setIntroOver(true)} />}
      <div inert={covered} aria-busy={age?.kind === "updating"} className={`pb-8 ${sheetBehind(covered)}`}>
        <TwoColumns lead={lead} main={main} rest={rest} />
      </div>
      <PlannedSheet session={fresh(opened)} onClose={closeOpened} onStart={start} onLog={logForm} onWhy={ask} />
      <NumbersSheet
        sheet={sheet}
        onClose={closeSheet}
        hasPlan={hero.kind !== "no-plan" && !(hero.kind === "break" && !hero.plan)}
        goal={goal}
        load={load}
        weekLoad={wl}
        today={today}
      />
      {why && (
        <WhySessionSheet session={why} kind={plan?.week_meta.find((w) => w.index === why.week)?.kind ?? null} onClose={() => setAsked(null)} />
      )}
    </div>
  );
}

/** A part that didn't load: never its empty state, which would say something false. */
function NotLoaded({ label, what, onRetry }: { label: string; what: string; onRetry: () => void }) {
  return (
    <LineSection label={label} side={label !== "Training this week"}>
      <p className="text-ink-muted">Couldn&apos;t load your {what}.</p>
      <Button variant="text" className="-ml-3" onClick={onRetry}>
        Try again
      </Button>
    </LineSection>
  );
}

/** Skeletons in the page's own shapes, so nothing jumps when it loads. */
function Loading() {
  return (
    <div aria-label="Loading today" className="lg:grid lg:grid-cols-2 lg:gap-x-12 lg:pt-8">
      <div className="space-y-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Skeleton className="my-3 h-5 w-24" />
        <Skeleton className="h-40 w-48" />
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-16" />
        <Skeleton className="h-14" />
      </div>
      <div className="mt-8 space-y-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-24" />
        <Skeleton className="h-40" />
      </div>
    </div>
  );
}

/** The day's number and what goes with it. */
function Lead({ hero, today, goalDays, next }: { hero: TodayPlan; today: string; goalDays: number | null; next: PlannedSession | null }) {
  if (hero.kind === "session" || hero.kind === "done") {
    const s = hero.kind === "session" ? hero.session : hero.sessions[0];
    const amount = sessionAmount(s);
    const facts = sessionFacts(s);
    const detail = sessionDetail(s);
    const others = hero.kind === "done" ? hero.sessions.slice(1) : [];
    return (
      <>
        {amount ? (
          <Hero value={amount.value} caption={`${amount.unit}, ${longDay(today)}`} />
        ) : (
          <BigTitle as="p">{hero.kind === "done" ? "Done for today" : longDay(today)}</BigTitle>
        )}
        {(facts.length > 0 || detail || others.length > 0 || hero.kind === "done") && (
          <LineSection label="Today" side>
            {facts.length > 0 && (
              <div {...REVEAL_UNIT} className="grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-2">
                {facts.map((f) => (
                  <BigNumber key={f.label} size="stat" value={f.value} caption={f.label} />
                ))}
              </div>
            )}
            {detail && (
              <div className="mt-2 first:mt-0">
                <LongText text={detail} className="text-ink-muted" />
              </div>
            )}
            {others.length > 0 && (
              <ul className="mt-2 space-y-1">
                {others.map((p) => (
                  <li key={p.id ?? p.slot} className="flex items-center gap-2">
                    <SportMark sport={p.sport} done />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {p.title}
                      <AmountText amount={sessionAmount(p)} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {hero.kind === "done" && <PlanLink />}
          </LineSection>
        )}
      </>
    );
  }

  switch (hero.kind) {
    case "rest":
      return (
        <>
          {goalDays !== null ? (
            <Hero value={String(goalDays)} caption={`${goalDays === 1 ? "day" : "days"} to your goal`} sensitive={false} />
          ) : (
            <BigTitle as="h2">Rest day</BigTitle>
          )}
          <LineSection label="Today" side>
            <p className="text-xl leading-snug font-light">
              Nothing is planned today.
              {next && ` Next is ${next.title}, ${shortDay(next.date)}.`}
            </p>
            <p className="mt-2 text-ink-muted">Recovery counts too: it&apos;s when the training sinks in.</p>
          </LineSection>
        </>
      );
    case "break":
      return (
        <Words title="You are on a break" action={<ButtonLink href="/you/break" variant="outline">See or end the break</ButtonLink>}>
          {hero.plan ? "Your plan waits, and these days are not counted as not done." : "Trends and the load ratio leave these days out."}
        </Words>
      );
    case "paused":
      return (
        <Words title="Your plan is paused" action={<PlanLink />}>
          Nothing is planned while it is paused. Resume it from the plan.
        </Words>
      );
    case "not-started":
      return (
        <Words title={`${hero.plan.name} starts ${shortDay(hero.plan.start_date)}`} action={<PlanLink />}>
          Nothing is planned before then.
        </Words>
      );
    default:
      return (
        <Words title="No plan for today" action={<ButtonLink href="/coach">Ask the coach</ButtonLink>}>
          Ask the coach for a plan, or log what you did.
        </Words>
      );
  }
}

/** The number that leads the page, pulled a little left so its first digit stands on the page's edge. */
function Hero({ value, caption, sensitive }: { value: string; caption: string; sensitive?: boolean }) {
  return (
    <div {...REVEAL_UNIT} className="-mt-1 -ml-1 md:-ml-2">
      <BigNumber size="hero" value={value} caption={<span className="pl-1 md:pl-2">{caption}</span>} sensitive={sensitive} />
    </div>
  );
}

/** A day without a number: a sentence, one line and what to do. */
function Words({ title, children, action }: { title: string; children: ReactNode; action: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-4 py-4">
      <BigTitle as="h2">{title}</BigTitle>
      <p className="text-lg text-ink-muted">{children}</p>
      {action}
    </div>
  );
}

const PlanLink = () => (
  <ButtonLink variant="text" href="/plan" className="-ml-3">
    See the plan
  </ButtonLink>
);

function AmountText({ amount }: { amount: Amount | null }) {
  if (!amount) return null;
  return (
    <span {...SENSITIVE} className="text-ink-muted">
      , {amount.value} {amount.unit}
    </span>
  );
}

/** The next four sessions, side by side. The row scrolls, never the page. */
function ComingUp({ sessions, today, onOpen }: { sessions: PlannedSession[]; today: string; onOpen: (s: PlannedSession) => void }) {
  return (
    <LineSection label="Coming up">
      {/* Out to the screen's edge, so the cut item says that there is more. */}
      <ul className="scrollbar-none -mr-5 flex overflow-x-auto overscroll-x-contain sm:-mr-6 lg:mr-0">
        {sessions.map((s, i) => {
          const amount = sessionAmount(s);
          const [weekday, date] = shortDay(s.date).split(" ");
          return (
            <li key={s.id ?? `${s.date}-${s.slot}`} className={`w-30 shrink-0 lg:w-auto lg:min-w-30 lg:flex-1 ${i > 0 ? "border-l border-line" : ""}`}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => onOpen(s)}
                {...REVEAL_UNIT}
                className={`flex h-full w-full flex-col pr-1 text-left -outline-offset-3 ${i > 0 ? "pl-3 lg:pl-5" : ""}`}
              >
                <span className="text-meta text-ink-muted">{s.date === today ? "Today" : `${weekday} ${date}`}</span>
                {amount ? (
                  <BigNumber as="span" size="row" value={amount.value} unit={shortUnit(amount.unit)} />
                ) : (
                  <span className="flex min-h-12 items-center text-meta text-ink-muted">No numbers</span>
                )}
                <span className="flex w-full items-start gap-2 pb-1 font-medium">
                  <span className="flex h-6 items-center">
                    <SportMark sport={s.sport} done={false} />
                  </span>
                  <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{s.title}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </LineSection>
  );
}

const DAY_LOOK: Record<StripDay["look"], string> = {
  done: "done",
  planned: "planned",
  rest: "nothing planned",
};

/** "This week": seven days with a mark per session, filled once it is done. */
function WeekStrip({ days, known, streak }: { days: StripDay[]; /** False: neither a plan nor the log says what an empty day was. */ known: boolean; streak: string | null }) {
  return (
    <LineSection
      label="This week"
      aside={
        streak && (
          <span {...SENSITIVE} data-testid="today-streak" className="tabular-nums">
            {streak}
          </span>
        )
      }
    >
      <ol className="@container grid grid-cols-7 text-center">
        {days.map((d) => (
          <li
            key={d.date}
            aria-current={d.today ? "date" : undefined}
            aria-label={`${d.weekday} ${d.day}${d.today ? ", today" : ""}: ${d.sport && d.look !== "rest" ? `${[...new Set(d.marks.map((m) => m.sport))].join(" and ") || d.sport}, ` : ""}${known || d.look !== "rest" ? DAY_LOOK[d.look] : "not loaded"}`}
            data-look={d.look}
            className={`flex min-w-0 flex-col items-center gap-1 rounded-md py-2 ${d.today ? "bg-elevated" : ""}`}
          >
            <span aria-hidden="true" className="text-sm text-ink-muted">
              {d.weekday[0]}
            </span>
            {/* Large text stops where seven dates would touch. */}
            <span aria-hidden="true" className={`text-[min(1.125rem,7.5cqi)] leading-6 ${d.today ? "font-semibold" : ""}`}>
              {d.day}
            </span>
            <span className={`flex h-3 items-center ${d.marks.length > 2 ? "gap-px" : "gap-1"}`}>
              {d.marks.slice(0, 3).map((m, i) => (
                <SportMark key={i} sport={m.sport} done={m.done} />
              ))}
            </span>
          </li>
        ))}
      </ol>
    </LineSection>
  );
}

/** What is done of this week's plan, beside last week by the same day. */
function ThisWeeksTraining({ recent }: { recent: ReturnType<typeof recentWeeks> }) {
  if (!recent) {
    return (
      <LineSection label="Training this week">
        <p className="text-ink-muted">Nothing is logged yet. Your weeks show here as you log.</p>
      </LineSection>
    );
  }
  const { unit, weeks, planned, before } = recent;
  const now = weeks[weeks.length - 1];
  const label = unit === "km" ? "Running this week" : "Training this week";
  return (
    <LineSection label={label}>
      <div {...REVEAL_UNIT}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4">
          <div className="min-w-40 flex-1">
            <BigNumber
              size="section"
              value={oneDecimal(now.value)}
              unit={planned ? `of ${oneDecimal(planned)} ${shortUnit(unit)}` : shortUnit(unit)}
            />
          </div>
          <p className="ml-auto pb-1 text-right text-ink-muted">
            <span {...SENSITIVE} className="block text-ink">
              <span data-large="" className="text-[2rem] leading-none font-light tracking-[-0.04em]">{oneDecimal(before.value)}</span>{" "}
              <span className="text-meta text-ink-muted">{shortUnit(unit)}</span>
            </span>{" "}
            <span className="text-meta">{before.whole ? "in all last week" : "by now last week"}</span>
          </p>
        </div>
        <Bars
          label={unit === "km" ? "Kilometres a week" : "Minutes a week"}
          bars={weeks.map((w, i) => ({
            key: w.from,
            label: "",
            name: i === weeks.length - 1 ? "this week" : longRange(w.from, w.to),
            value: w.value,
            text: oneDecimal(w.value),
            ...(i === weeks.length - 1 && planned ? { plan: { value: planned, text: oneDecimal(planned) } } : {}),
          }))}
          chosen={weeks.length - 1}
          unit={unit}
          number={null}
          height={96}
        />
      </div>
    </LineSection>
  );
}

/** On a rest day there is time for the whole plan: every week, and the longest. */
function WholePlan({ plan }: { plan: Plan }) {
  const weeks = planWeeks(plan);
  const unit = planUnit(weeks);
  const values = weeks.map((w) => w[unit]);
  const all = values.reduce((a, b) => a + b, 0);
  if (!all) return null;
  const longest = values.indexOf(Math.max(...values));
  return (
    <LineSection label={`Your ${plan.weeks} weeks`}>
      <div {...REVEAL_UNIT}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4">
          <div className="min-w-40 flex-1">
            <BigNumber size="section" value={oneDecimal(all)} unit={`${shortUnit(unit)} planned`} />
          </div>
          <p className="ml-auto pb-1 text-right text-ink-muted">
            <span {...SENSITIVE} className="block text-ink">
              <span data-large="" className="text-[2rem] leading-none font-light tracking-[-0.04em]">{oneDecimal(values[longest])}</span>{" "}
              <span className="text-meta text-ink-muted">{shortUnit(unit)}</span>
            </span>{" "}
            <span className="text-meta">the longest week</span>
          </p>
        </div>
        <Bars
          label={unit === "km" ? "Kilometres planned a week" : "Minutes planned a week"}
          bars={weeks.map((w, i) => ({ key: String(w.index), label: "", name: `week ${w.index}`, value: values[i], text: oneDecimal(values[i]) }))}
          chosen={longest}
          unit={unit}
          number={null}
          height={110}
        />
      </div>
    </LineSection>
  );
}

const lineButton = "-my-1 flex min-h-11 w-full items-center gap-3 py-1 text-left";

/** The goal and the days to it; a tap opens how it is going. */
function GoalLine({ goal, days, leads, onOpen }: { goal: Goal | null; days: number | null; leads: boolean; onOpen: () => void }) {
  return (
    <LineSection label="Goal" side>
      {goal ? (
        <button type="button" onClick={onOpen} aria-haspopup="dialog" {...REVEAL_UNIT} className={lineButton}>
          <span className="min-w-0 flex-1">
            <span {...SENSITIVE} className="block text-xl leading-snug font-light [overflow-wrap:anywhere]">{goalWhat(goal)}</span>{" "}
            <span className="block text-ink-muted">
              {days === null
                ? "No date"
                : days < 0
                  ? "The date has passed"
                  : leads
                    ? longDay(goal.target_date!)
                    : `${days} ${days === 1 ? "day" : "days"} left, ${longDay(goal.target_date!)}`}
            </span>
          </span>
          <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
        </button>
      ) : (
        <Link href="/dashboard" className={lineButton}>
          <span className="min-w-0 flex-1">
            <span className="block text-xl leading-snug font-light">None yet</span>{" "}
            <span className="block text-ink-muted">Set one on the Dashboard</span>
          </span>
          <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
        </Link>
      )}
    </LineSection>
  );
}

function LoadLine({ load, onOpen }: { load: { done: number; planned: number | null } | null; onOpen: () => void }) {
  return (
    <LineSection label="Week load" side>
      {load ? (
        <button type="button" onClick={onOpen} aria-haspopup="dialog" aria-label={`Week load: ${loadWords(load)}`} {...REVEAL_UNIT} className={lineButton}>
          <span className="min-w-0 flex-1">
            <BigNumber as="span" size="stat" value={nf.format(load.done)} unit={load.planned != null ? `of ${nf.format(load.planned)} planned` : "this week"} />
          </span>
          <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
        </button>
      ) : (
        <p>
          <span className="block text-xl leading-snug font-light">Nothing yet</span>{" "}
          <span className="block text-ink-muted">It fills in as you log.</span>
        </p>
      )}
    </LineSection>
  );
}

const loadWords = (l: { done: number; planned: number | null }) =>
  `${nf.format(l.done)} ${l.planned != null ? `of ${nf.format(l.planned)} planned` : "this week"}`;

/** What the coach suggested, when a proposal waits in the Coach chat. */
function Suggestion({ pending }: { pending: Pending }) {
  const text = pending.kind === "plan" ? `The coach proposed a plan: ${pending.text}.` : `The coach suggests: ${pending.text}.`;
  return (
    <Link href="/coach" className="flex min-h-14 items-center gap-3 text-ink">
      <Logo size={32} className="shrink-0" />
      <span {...SENSITIVE} className="line-clamp-3 min-w-0 flex-1 [overflow-wrap:anywhere]">
        {text}
      </span>
      <span className="shrink-0 font-medium underline decoration-control underline-offset-[5px]">Review</span>
    </Link>
  );
}

/** The sheet for the goal or the load: two numbers, where to read more and one main action. */
function NumbersSheet({
  sheet,
  onClose,
  hasPlan,
  goal,
  load,
  weekLoad: wl,
  today,
}: {
  sheet: Sheet | null;
  onClose: () => void;
  hasPlan: boolean;
  goal: Goal | null;
  load: TrainingLoad | null;
  weekLoad: { done: number; planned: number | null } | null;
  today: string;
}) {
  const content = sheet === "goal" && goal ? goalContent(goal) : sheet === "load" && wl ? loadContent(wl) : null;
  return (
    <BottomSheet open={content !== null} onClose={onClose} title={content?.title ?? ""} sensitiveTitle={content?.personal} subtitle={content?.subtitle}>
      {content && (
        <>
          {content.stats.length > 0 && (
            <dl {...SENSITIVE} className="grid grid-cols-2 gap-4 py-2">
              {content.stats.map((s) => (
                <div key={s.label} className="flex min-w-0 flex-col-reverse justify-end">
                  <dt className="text-meta text-ink-muted">{s.label}</dt>
                  <dd>
                    <BigNumber as="div" size="row" value={s.value} sensitive={false} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <ul className="divide-y divide-line border-y border-line">
            {[{ href: "/dashboard", label: content.more }, ...(isDemo() ? [] : [{ href: "/coach", label: content.ask }])].map((r) => (
              <li key={r.label}>
                <Link href={r.href} className="flex min-h-13 items-center gap-3">
                  <span className="flex-1">{r.label}</span>
                  <ChevronIcon size={16} />
                </Link>
              </li>
            ))}
          </ul>
          <ButtonLink href={content.main.href} className="w-full">
            {content.main.label}
          </ButtonLink>
        </>
      )}
    </BottomSheet>
  );

  function goalContent(g: Goal) {
    const days = g.target_date ? daysUntil(g.target_date, today) : null;
    const stats: { value: string; label: string }[] = [];
    if (days !== null && days >= 0) stats.push({ value: String(days), label: days === 1 ? "Day to go" : "Days to go" });
    if (g.kind === "run_pace" && g.progress.now_pace != null) {
      stats.push({ value: formatPace(g.progress.now_pace), label: "Pace lately /km" });
    } else if (g.kind === "climb_grade" && g.progress.best_grade) {
      stats.push({ value: g.progress.best_grade, label: "Best lately" });
    }
    return {
      title: goalWhat(g),
      personal: true,
      subtitle: g.target_date ? `${shortDay(g.target_date)} · goal` : "Goal",
      stats,
      more: "Goals and progress",
      ask: "Ask the coach about it",
      main: hasPlan ? { href: "/plan", label: "See the plan" } : { href: "/dashboard", label: "Open the Dashboard" },
    };
  }

  function loadContent(l: { done: number; planned: number | null }) {
    // The week before this one, as the load endpoint returned it.
    const lastWeek = [...(load?.weekly ?? [])].reverse().find((w) => w.week_start < weekStart(today)) ?? null;
    const stats = [{ value: nf.format(l.done), label: "Done" }];
    if (l.planned != null) stats.push({ value: nf.format(l.planned), label: "Planned" });
    else if (lastWeek) stats.push({ value: nf.format(lastWeek.load), label: "Last week" });
    return {
      title: "Week load",
      personal: false,
      subtitle: "Minutes × effort, this week",
      stats,
      more: "Load over the last weeks",
      ask: "Ask the coach about my load",
      main: { href: "/dashboard", label: "Open the Dashboard" },
    };
  }
}
