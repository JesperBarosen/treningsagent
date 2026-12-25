"use client";

import Link, { useAppRouter } from "@/components/app-link";
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { BottomSheet, sheetBehind } from "@/components/bottom-sheet";
import { WhySessionSheet } from "@/components/why-session-sheet";
import { beginLive } from "@/lib/live-session";
import { CoachOrbMark } from "@/components/coach-orb";
import { coachGoal, goalWhat } from "@/components/goals-panel";
import { CheckIcon, ChevronIcon, PlusIcon } from "@/components/icons";
import { Figures } from "@/components/figures";
import { PageHeader } from "@/components/page-header";
import { ProfileStep } from "@/components/profile-step";
import { ErrorState, Skeleton } from "@/components/states";
import { WeeklyReviewRow } from "@/components/weekly-review-row";
import {
  ApiError,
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
import { SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, todayIso, weekStart } from "@/lib/format";
import { handPlannedToForm } from "@/lib/log-planned";
import { targetText } from "@/lib/plans";
import { planStreak, streakText } from "@/lib/streak";
import { currentUserId } from "@/lib/supabase/client";
import {
  daysUntil,
  doneInput,
  heroStats,
  dayMonth,
  sessionLine,
  shortDay,
  SPORT_COLOUR,
  todayPlan,
  weekLoad,
  weekStrip,
  weekday,
  type StripDay,
  type TodayPlan,
} from "@/lib/today";

type Data = { plan: Plan | null; goal: Goal | null; load: TrainingLoad | null; sessions: Session[] };
type Load = { kind: "loading" } | { kind: "error"; message: string; offline: boolean } | { kind: "ready"; data: Data };
type Sheet = "session" | "goal" | "load";

/** The plan is what Today is about, so it must load. The goal, the load and the
 *  week's sessions are extras: if one fails, its card shows its empty state. */
async function loadToday(signal?: AbortSignal): Promise<Data> {
  const [plans, goals, load, sessions] = await Promise.allSettled([
    getPlans(signal),
    getGoals(signal),
    getTrainingLoad(2, signal),
    getSessions(7, signal),
  ]);
  if (plans.status === "rejected") throw plans.reason;
  return {
    plan: plans.value.current,
    goal: goals.status === "fulfilled" ? coachGoal(goals.value) : null,
    load: load.status === "fulfilled" ? load.value : null,
    sessions: sessions.status === "fulfilled" ? sessions.value : [],
  };
}

const failed = (e: unknown): Load => {
  const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
  return { kind: "error", message: err.message, offline: err.status === null };
};

// The date comes from the browser (the server can't know the user's day),
// read after hydration so the server render never disagrees.
const noSubscribe = () => () => {};
const useToday = () => useSyncExternalStore(noSubscribe, todayIso, () => null);

/** Today (#183, polished in fix/redesign-polish): the start page. The date,
 *  big; today's planned session as the one card; this week; the goal and the
 *  load as one line of two stats; last week's review and the coach's
 *  suggestion as rows. Every number comes from the API; without data a part
 *  says so calmly. The hero, the goal and the load open a sheet with details
 *  and quick actions. It fades in once, on first load. */
export function TodayView() {
  const router = useAppRouter();
  const today = useToday();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [pending, setPending] = useState<Pending[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  // "Why this session?" (#171), opened from the session sheet.
  const [asked, setAsked] = useState<PlannedSession | null>(null);
  // "Log it as done" from the hero: what it saved, for Undo, and how it went.
  const [justLogged, setJustLogged] = useState<{ sessionId: number; plannedId: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    try {
      setLoad({ kind: "ready", data: await loadToday() });
    } catch (e) {
      setLoad(failed(e));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadToday(controller.signal)
      .then((data) => setLoad({ kind: "ready", data }))
      .catch((e) => {
        if (!controller.signal.aborted) setLoad(failed(e));
      });
    // Proposals waiting in the saved Coach chat (lib/coach-pending.ts).
    currentUserId()
      .then((id) => setPending(id ? pendingFromChat(loadChat(id)) : []))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const closeSheet = useCallback(() => setSheet(null), []);

  const header = today ? (
    <PageHeader
      title={dayMonth(today)}
      above={
        <>
          <p className="text-xs font-bold tracking-tight text-ink-muted">treningsagent</p>
          <p className="mt-2 text-base font-medium text-ink-muted">{weekday(today)}</p>
        </>
      }
    />
  ) : null;

  if (load.kind === "error") {
    return (
      <div>
        {header}
        <ErrorState offline={load.offline} message={load.message} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (load.kind === "loading" || !today) {
    // Skeletons in the real shapes: the header, the hero card, the strip, the stats line.
    return (
      <div className="space-y-4 pt-[max(1rem,env(safe-area-inset-top))]" aria-label="Loading today">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-9 w-48" />
        <Skeleton radius="lg" className="mt-8 h-60" />
        <Skeleton className="mt-8 h-16" />
        <Skeleton className="mt-8 h-14" />
      </div>
    );
  }

  const { plan, goal, sessions } = load.data;
  // As the last load gave it: the page can be older than a note the user just deleted.
  const why = asked && (plan?.sessions.find((s) => s.id === asked.id) ?? asked);
  const hero = todayPlan(plan, today);
  const wl = weekLoad(load.data.load, plan, today);

  function start(s: PlannedSession) {
    // The screen during the session; it ends in the Log form with the real time.
    beginLive(s);
    router.push("/session");
  }

  function logForm(s: PlannedSession) {
    // The Log flow (#132): prefilled from the target, linked on save.
    handPlannedToForm(s);
    router.push("/log");
  }

  async function markDone(s: PlannedSession) {
    const input = doneInput(s, today!);
    if (!input) return logForm(s); // without a duration and effort, the form asks for them
    setBusy(true);
    setNotice(null);
    try {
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

  return (
    <div className="animate-fade motion-reduce:animate-none">
      <div inert={sheet !== null || why !== null} className={sheetBehind(sheet !== null || why !== null)}>
        <div className="flex flex-col gap-8 pb-8">
          {header}
          {/* The optional first-login step (#137), until it's saved or skipped once. */}
          <ProfileStep />
          <Hero
            hero={hero}
            busy={busy}
            justLogged={justLogged}
            onOpen={() => setSheet("session")}
            onStart={start}
            onDone={markDone}
            onUndo={undo}
          />
          <WeekStrip days={weekStrip(plan, sessions, today)} streak={plan?.status === "active" ? streakText(planStreak(plan, today)) : null} />
          <div className="divide-y divide-line border-y border-line">
            <StatsLine goal={goal} load={wl} today={today} onGoal={() => setSheet("goal")} onLoad={() => setSheet("load")} />
            <WeeklyReviewRow load={load.data.load} />
            {pending.length > 0 && <Suggestion pending={pending[0]} />}
          </div>
          <Link
            href="/log"
            className="inline-flex min-h-11 items-center gap-2 self-start rounded-md text-sm font-bold text-accent"
          >
            <PlusIcon size={18} /> Log a session
          </Link>
        </div>
        <p role="status" className="sr-only">
          {notice}
        </p>
        {notice && (
          <p aria-hidden="true" className="-mt-4 pb-6 text-sm text-ink-muted">
            {notice}
          </p>
        )}
      </div>

      <TodaySheet
        sheet={sheet}
        onClose={closeSheet}
        hero={hero}
        goal={goal}
        load={load.data.load}
        weekLoad={wl}
        today={today}
        onStart={start}
        onWhy={(s) => {
          setSheet(null);
          setAsked(s);
        }}
      />
      {why && (
        <WhySessionSheet
          session={why}
          kind={plan?.week_meta.find((w) => w.index === why.week)?.kind ?? null}
          onClose={() => setAsked(null)}
        />
      )}
    </div>
  );
}

/** The hero card: today's planned session, or what today is instead. The one
 *  card on Today, flat on elevated, and clearly the biggest thing. */
function Hero({
  hero,
  busy,
  justLogged,
  onOpen,
  onStart,
  onDone,
  onUndo,
}: {
  hero: TodayPlan;
  busy: boolean;
  justLogged: { sessionId: number; plannedId: number } | null;
  onOpen: () => void;
  onStart: (s: PlannedSession) => void;
  onDone: (s: PlannedSession) => void;
  onUndo: () => void;
}) {
  const shell = "flex flex-col gap-4 rounded-lg bg-elevated p-5";
  if (hero.kind === "session") {
    const s = hero.session;
    const line = sessionLine(s);
    const stats = heroStats(s);
    return (
      <section aria-labelledby="today-title" className={shell}>
        <button type="button" onClick={onOpen} aria-haspopup="dialog" className="flex flex-col gap-4 rounded-md text-left">
          <span className="flex w-full items-center justify-between">
            <span className="label-caps">Today · planned</span>
            <span className="flex items-center gap-1 text-meta text-ink-muted">
              Details <ChevronIcon size={16} />
            </span>
          </span>
          <span>
            <span id="today-title" className="line-clamp-2 block text-[2rem] leading-[1.1] font-extrabold tracking-tight">
              {s.title}
            </span>
            {line && (
              <span {...SENSITIVE} className="mt-1 line-clamp-2 block text-ink-muted">
                {line}
              </span>
            )}
          </span>
          {stats.length > 0 && (
            <span {...SENSITIVE} className="grid w-full grid-cols-3 gap-2">
              {stats.map((st) => (
                <span key={st.label}>
                  <span className="block text-[1.75rem] leading-tight font-bold tabular-nums">{st.value}</span>
                  <span className="label-caps">{st.label}</span>
                </span>
              ))}
            </span>
          )}
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onStart(s)}
            className="inline-flex min-h-14 flex-1 items-center justify-center rounded-md bg-accent text-lg font-bold text-on-accent"
          >
            Start session
          </button>
          <button
            type="button"
            onClick={() => onDone(s)}
            disabled={busy}
            aria-label={`Log ${s.title} as done`}
            title="Log it as done"
            className="grid size-14 shrink-0 place-items-center rounded-md border border-control text-ink disabled:opacity-40"
          >
            <CheckIcon size={22} />
          </button>
        </div>
        {hero.more > 0 && (
          <p className="text-meta text-ink-muted">
            {hero.more === 1 ? "1 more session" : `${hero.more} more sessions`} planned today, in the plan.
          </p>
        )}
      </section>
    );
  }

  const quiet = (title: string, body: ReactNode, action?: ReactNode) => (
    <section aria-labelledby="today-title" className={shell}>
      <p className="label-caps">Today</p>
      <h2 id="today-title" className="text-[1.75rem] leading-tight font-extrabold tracking-tight">
        {title}
      </h2>
      <div className="text-ink-muted">{body}</div>
      {action}
    </section>
  );
  const planLink = (
    <Link href="/plan" className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-bold text-accent">
      See the plan <ChevronIcon size={16} />
    </Link>
  );

  switch (hero.kind) {
    case "rest":
      return quiet("Rest day", "Nothing is planned today. Recovery counts too: it's when the training sinks in.", planLink);
    case "paused":
      return quiet("Your plan is paused", "Nothing is planned while it is paused. Resume it from the plan.", planLink);
    case "not-started":
      return quiet(`${hero.plan.name} starts ${shortDay(hero.plan.start_date)}`, "Nothing is planned before then.", planLink);
    case "done": {
      const undoable = hero.sessions.some((p) => p.id === justLogged?.plannedId);
      return quiet(
        "Done for today",
        <ul className="space-y-1">
          {hero.sessions.map((p) => (
            <li key={p.id ?? p.slot} className="flex items-center gap-2">
              {/* The one small motion on Today: the tick when a session is done. */}
              <CheckIcon size={16} className="shrink-0 animate-check text-accent motion-reduce:animate-none" />
              <span className="min-w-0">
                {p.title}
                {p.done && (
                  <span {...SENSITIVE} className="text-ink-muted">
                    {" "}
                    · {p.done.duration_min} min · effort {p.done.effort}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>,
        <div className="flex flex-wrap items-center gap-2">
          {undoable && (
            <button
              type="button"
              onClick={onUndo}
              disabled={busy}
              className="inline-flex min-h-11 items-center rounded-md border border-control px-4 text-sm font-bold text-ink disabled:opacity-40"
            >
              Undo
            </button>
          )}
          {planLink}
        </div>,
      );
    }
    default:
      return quiet(
        "No plan for today",
        "Ask the coach for a plan, or log what you did.",
        <Link
          href="/coach"
          className="inline-flex min-h-12 items-center gap-2 self-start rounded-md bg-accent pr-5 pl-2 text-sm font-bold text-on-accent"
        >
          <CoachOrbMark size={32} /> Open the coach
        </Link>,
      );
  }
}

const DAY_LOOK: Record<StripDay["look"], string> = {
  done: "done",
  planned: "planned",
  rest: "nothing planned",
};

/** The chip's fill: planned days a light tint of the sport, done days a strong
 *  one (ink stays 4.5:1 or more on both; tests/today.test.tsx). */
function chipStyle(d: StripDay): CSSProperties | undefined {
  if (!d.sport || d.look === "rest") return undefined;
  const share = d.look === "done" ? 40 : 18;
  return { backgroundColor: `color-mix(in srgb, ${SPORT_COLOUR[d.sport]} ${share}%, var(--surface))` };
}

/** "This week": seven day chips, no card around them. Today ringed, planned
 *  days tinted by sport, rest days dashed, done days filled with a tick. */
function WeekStrip({ days, streak }: { days: StripDay[]; streak: string | null }) {
  return (
    <section aria-labelledby="week-title">
      <div className="mb-1 flex items-center justify-between">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 id="week-title" className="label-caps">
            This week
          </h2>
          {streak && (
            <span data-testid="today-streak" className="truncate text-meta font-bold text-accent tabular-nums">
              {streak}
            </span>
          )}
        </div>
        <Link href="/plan" className="-mr-2 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-bold text-accent">
          Full plan
        </Link>
      </div>
      <ol className="grid grid-cols-7 gap-2 text-center">
        {days.map((d) => (
          <li
            key={d.date}
            aria-current={d.today ? "date" : undefined}
            aria-label={`${d.weekday} ${d.day}${d.today ? ", today" : ""}: ${d.sport && d.look !== "rest" ? `${d.sport}, ` : ""}${DAY_LOOK[d.look]}`}
            data-look={d.look}
            className="flex flex-col items-center gap-1"
          >
            <span aria-hidden="true" className={`text-xs ${d.today ? "font-bold text-accent" : "text-ink-muted"}`}>
              {d.weekday}
            </span>
            <span
              aria-hidden="true"
              style={chipStyle(d)}
              className={`relative grid size-10 place-items-center rounded-md text-sm text-ink tabular-nums ${
                d.today ? "border-2 border-accent font-bold" : d.look === "rest" ? "border border-dashed border-line" : ""
              }`}
            >
              {d.day}
              {d.look === "done" && (
                <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-sm bg-ink text-canvas">
                  <CheckIcon size={12} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const statShell = "flex min-h-11 min-w-0 flex-1 flex-col gap-1 py-3 text-left";

/** The goal countdown and the week load as one line of two stats with a thin
 *  divider between them, not two cards. Each opens its sheet when it has data. */
function StatsLine({
  goal,
  load,
  today,
  onGoal,
  onLoad,
}: {
  goal: Goal | null;
  load: { done: number; planned: number | null } | null;
  today: string;
  onGoal: () => void;
  onLoad: () => void;
}) {
  const days = goal?.target_date ? daysUntil(goal.target_date, today) : null;
  return (
    <div className="flex divide-x divide-line">
      {goal ? (
        <button type="button" onClick={onGoal} aria-haspopup="dialog" className={`${statShell} pr-4`}>
          <span className="label-caps">Goal</span>
          <span className="text-2xl leading-tight font-bold tabular-nums">
            {days === null ? "No date" : days < 0 ? "Date passed" : `${days} ${days === 1 ? "day" : "days"}`}
          </span>
          <span className="truncate text-meta text-ink-muted">{goalWhat(goal)}</span>
        </button>
      ) : (
        <Link href="/dashboard" className={`${statShell} pr-4`}>
          <span className="label-caps">Goal</span>
          <span className="text-lg font-bold">None yet</span>
          <span className="text-meta text-accent">Set one on the dashboard</span>
        </Link>
      )}
      {load ? (
        <button type="button" onClick={onLoad} aria-haspopup="dialog" className={`${statShell} pl-4`}>
          <span className="label-caps">Week load</span>
          <span {...SENSITIVE} className="text-2xl leading-tight font-bold tabular-nums">
            {nf.format(load.done)}
            {load.planned != null && <span className="text-base font-medium text-ink-muted"> / {nf.format(load.planned)}</span>}
          </span>
          <span className="text-meta text-ink-muted">{load.planned != null ? "done of planned" : "done this week"}</span>
        </button>
      ) : (
        <div className={`${statShell} pl-4`}>
          <span className="label-caps">Week load</span>
          <span className="text-lg font-bold">Nothing yet</span>
          <span className="text-meta text-ink-muted">It fills in as you log.</span>
        </div>
      )}
    </div>
  );
}

/** The coach's suggestion when a proposal waits in the Coach chat: a row with the small orb, not a card. */
function Suggestion({ pending }: { pending: Pending }) {
  const text = pending.kind === "plan" ? `The coach proposed a plan: ${pending.text}.` : `The coach suggests: ${pending.text}.`;
  return (
    <Link href="/coach" className="flex min-h-14 items-center gap-3 py-3 text-ink">
      <CoachOrbMark size={32} className="shrink-0" />
      <span className="min-w-0 flex-1 text-[0.9375rem] leading-snug">
        <span className="line-clamp-2">{text}</span>
      </span>
      <span className="shrink-0 text-sm font-bold text-accent">Review</span>
    </Link>
  );
}

/** The sheet for the hero, the goal or the load: two numbers, quick actions and one main action. */
function TodaySheet({
  sheet,
  onClose,
  hero,
  goal,
  load,
  weekLoad: wl,
  today,
  onStart,
  onWhy,
}: {
  sheet: Sheet | null;
  onClose: () => void;
  hero: TodayPlan;
  goal: Goal | null;
  load: TrainingLoad | null;
  weekLoad: { done: number; planned: number | null } | null;
  today: string;
  onStart: (s: PlannedSession) => void;
  onWhy: (s: PlannedSession) => void;
}) {
  const content = sheetContent();
  return (
    <BottomSheet open={sheet !== null && content !== null} onClose={onClose} title={content?.title ?? ""} subtitle={content?.subtitle}>
      {content && (
        <>
          {content.stats.length > 0 && (
            <dl {...SENSITIVE} className="grid grid-cols-2 py-2">
              {content.stats.map((s, i) => (
                <div
                  key={s.label}
                  className={`flex flex-col-reverse text-center ${i === 0 && content.stats.length > 1 ? "border-r border-line" : ""}`}
                >
                  <dt className="text-meta text-ink-muted">{s.label}</dt>
                  <dd className="text-[2.375rem] leading-tight font-bold tracking-tight tabular-nums"><Figures>{s.value}</Figures></dd>
                </div>
              ))}
            </dl>
          )}
          {content.note && (
            <p {...SENSITIVE} className="text-center text-sm text-ink-muted">
              {content.note}
            </p>
          )}
          <ul className="divide-y divide-line border-y border-line">
            {content.rows.map((r) => (
              <li key={r.href + r.label}>
                {r.onClick ? (
                  <button type="button" onClick={r.onClick} className="flex min-h-13 w-full items-center gap-3 text-left text-[0.9375rem]">
                    <span className="flex-1">{r.label}</span>
                    <ChevronIcon size={16} />
                  </button>
                ) : (
                  <Link href={r.href} className="flex min-h-13 items-center gap-3 text-[0.9375rem]">
                    <span className="flex-1">{r.label}</span>
                    <ChevronIcon size={16} />
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {content.cta}
        </>
      )}
    </BottomSheet>
  );

  function sheetContent() {
    const cta = "inline-flex min-h-14 w-full items-center justify-center rounded-md bg-accent text-lg font-bold text-on-accent";
    if (sheet === "session" && hero.kind === "session") {
      const s = hero.session;
      return {
        title: s.title,
        subtitle: `${shortDay(s.date)} · planned`,
        stats: heroStats(s).slice(0, 2).map((st) => ({ value: st.value, label: st.label[0].toUpperCase() + st.label.slice(1) })),
        note: targetText(s.target) || null,
        rows: [
          { href: "", label: "Why this session?", colour: "var(--chart-run)", onClick: () => onWhy(s) },
          { href: "/plan", label: "Open the plan", colour: "var(--chart-strength)" },
          ...(isDemo() ? [] : [{ href: "/coach", label: "Ask the coach about it", colour: "var(--chart-climb)" }]), // no recorded answer
        ],
        cta: (
          <button type="button" onClick={() => onStart(s)} className={cta}>
            Start session
          </button>
        ),
      };
    }
    if (sheet === "goal" && goal) {
      const days = goal.target_date ? daysUntil(goal.target_date, today) : null;
      const stats: { value: string; label: string }[] = [];
      if (days !== null && days >= 0) stats.push({ value: String(days), label: days === 1 ? "Day to go" : "Days to go" });
      if (goal.kind === "run_pace" && goal.progress.now_pace != null) {
        stats.push({ value: formatPace(goal.progress.now_pace), label: "Pace lately /km" });
      } else if (goal.kind === "climb_grade" && goal.progress.best_grade) {
        stats.push({ value: goal.progress.best_grade, label: "Best lately" });
      }
      return {
        title: goalWhat(goal),
        subtitle: goal.target_date ? `${shortDay(goal.target_date)} · goal` : "Goal",
        stats,
        note: null,
        rows: [
          { href: "/dashboard", label: "Goals and progress", colour: "var(--chart-run)" },
          ...(isDemo() ? [] : [{ href: "/coach", label: "Ask the coach about it", colour: "var(--chart-climb)" }]), // no recorded answer
        ],
        cta: (
          <Link href={hero.kind === "no-plan" ? "/dashboard" : "/plan"} className={cta}>
            {hero.kind === "no-plan" ? "Open dashboard" : "See full plan"}
          </Link>
        ),
      };
    }
    if (sheet === "load" && wl) {
      // The week before this one, as the load endpoint returned it.
      const lastWeek = [...(load?.weekly ?? [])].reverse().find((w) => w.week_start < weekStart(today)) ?? null;
      const stats = [{ value: nf.format(wl.done), label: "Done" }];
      if (wl.planned != null) stats.push({ value: nf.format(wl.planned), label: "Planned" });
      else if (lastWeek) stats.push({ value: nf.format(lastWeek.load), label: "Last week" });
      return {
        title: "Week load",
        subtitle: "Minutes × effort, this week",
        stats,
        note: null,
        rows: [
          { href: "/dashboard", label: "Load over the last weeks", colour: "var(--chart-run)" },
          ...(isDemo() ? [] : [{ href: "/coach", label: "Ask the coach about my load", colour: "var(--chart-strength)" }]), // no recorded answer
        ],
        cta: (
          <Link href="/dashboard" className={cta}>
            Open dashboard
          </Link>
        ),
      };
    }
    return null;
  }
}
