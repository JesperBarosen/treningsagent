"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { BottomSheet, sheetBehind } from "@/components/bottom-sheet";
import { CoachOrbMark } from "@/components/coach-orb";
import { coachGoal, goalWhat } from "@/components/goals-panel";
import { CheckIcon, ChevronIcon, PlusIcon } from "@/components/icons";
import { ErrorState, Skeleton } from "@/components/states";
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
import { SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, todayIso, weekStart } from "@/lib/format";
import { handPlannedToForm } from "@/lib/log-planned";
import { targetText } from "@/lib/plans";
import { currentUserId } from "@/lib/supabase/client";
import {
  daysUntil,
  doneInput,
  greeting,
  heroStats,
  longDate,
  sessionLine,
  shortDay,
  SPORT_COLOUR,
  TODAY_REPLAY,
  todayPlan,
  weekLoad,
  weekStrip,
  type StripDay,
  type TodayPlan,
} from "@/lib/today";
import { currentUserName } from "@/lib/user-name";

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

// The date and hour come from the browser (the server can't know the user's
// day), read after hydration so the server render never disagrees.
const noSubscribe = () => () => {};
const useToday = () => useSyncExternalStore(noSubscribe, todayIso, () => null);
const useHour = () => useSyncExternalStore(noSubscribe, () => new Date().getHours(), () => null);

/** Each card pops in, 90 ms after the one before (#183). */
const pop = (i: number): { className: string; style: CSSProperties } => ({
  className: "animate-pop motion-reduce:animate-none",
  style: { animationDelay: `${i * 90}ms` },
});

/** Today (#183, docs/design/redesign-2026-11-30/Home.dc.html): the start page.
 *  The date and a greeting, today's planned session, this week, the goal and
 *  the load, and a word from the coach when a proposal waits. Every number
 *  comes from the API; without data a card says so calmly. Tapping the hero,
 *  the goal or the load opens a sheet with details and quick actions. */
export function TodayView() {
  const router = useRouter();
  const today = useToday();
  const hour = useHour();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [name, setName] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [replay, setReplay] = useState(0);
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
    currentUserName().then(setName);
    // Proposals waiting in the saved Coach chat (lib/coach-pending.ts).
    currentUserId()
      .then((id) => setPending(id ? pendingFromChat(loadChat(id)) : []))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // Tapping the Today tab while on Today plays the pop-in again.
  useEffect(() => {
    const again = () => setReplay((n) => n + 1);
    window.addEventListener(TODAY_REPLAY, again);
    return () => window.removeEventListener(TODAY_REPLAY, again);
  }, []);

  const closeSheet = useCallback(() => setSheet(null), []);

  if (load.kind === "error") {
    return (
      <div className="pt-4">
        <ErrorState offline={load.offline} message={load.message} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (load.kind === "loading" || !today) {
    return (
      <div className="space-y-3.5 pt-6" aria-label="Loading today">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
    );
  }

  const { plan, goal, sessions } = load.data;
  const hero = todayPlan(plan, today);
  const wl = weekLoad(load.data.load, plan, today);

  function start(s: PlannedSession) {
    // The existing Log flow (#132): prefilled from the target, linked on save.
    handPlannedToForm(s);
    router.push("/log");
  }

  async function markDone(s: PlannedSession) {
    const input = doneInput(s, today!);
    if (!input) return start(s); // without a duration and effort, the form asks for them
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

  const cards: ReactNode[] = [
    <header key="head">
      <p className="text-sm text-ink-muted">{longDate(today)}</p>
      <h1 className="mt-1 text-[1.875rem] leading-tight font-semibold tracking-tight">
        {greeting(hour ?? 12, name)}
      </h1>
    </header>,
    <Hero
      key="hero"
      hero={hero}
      busy={busy}
      justLogged={justLogged}
      onOpen={() => setSheet("session")}
      onStart={start}
      onDone={markDone}
      onUndo={undo}
    />,
    <WeekStrip key="week" days={weekStrip(plan, sessions, today)} />,
    <div key="cards" className="grid grid-cols-2 gap-3">
      <GoalCard goal={goal} today={today} onOpen={() => setSheet("goal")} />
      <LoadCard load={wl} onOpen={() => setSheet("load")} />
    </div>,
  ];
  if (pending.length) cards.push(<Suggestion key="coach" pending={pending[0]} />);
  cards.push(
    <Link
      key="log"
      href="/log"
      className="inline-flex min-h-11 items-center gap-2 self-start rounded-full px-1 text-sm font-semibold text-accent"
    >
      <PlusIcon size={18} /> Log a session
    </Link>,
  );

  return (
    <div className="glow-bg -mx-4 min-h-full px-4 sm:-mx-6 sm:px-6">
      <div inert={sheet !== null} className={sheetBehind(sheet !== null)}>
        {/* A new key replays the pop-in (the Today tab, tapped on Today). */}
        <div key={replay} className="flex flex-col gap-3.5 pt-6 pb-8">
          {cards.map((card, i) => (
            <div key={i} className={`${pop(i).className} flex flex-col`} style={pop(i).style}>
              {card}
            </div>
          ))}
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
      />
    </div>
  );
}

/** The hero card: today's planned session, or what today is instead. */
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
  const shell = "today-hero flex flex-col gap-3.5 rounded-xl p-5";
  if (hero.kind === "session") {
    const s = hero.session;
    const line = sessionLine(s);
    const stats = heroStats(s);
    return (
      <section aria-labelledby="today-title" className={shell}>
        <button
          type="button"
          onClick={onOpen}
          aria-haspopup="dialog"
          className="flex flex-col gap-3.5 rounded-lg text-left transition-transform active:scale-[0.98]"
        >
          <span className="flex w-full items-center justify-between">
            <span className="text-meta font-medium tracking-[0.12em] text-accent uppercase">Today · planned</span>
            <span className="flex items-center gap-1 text-meta text-ink-muted">
              Details <ChevronIcon size={16} />
            </span>
          </span>
          <span>
            <span id="today-title" className="block text-[2rem] leading-tight font-semibold tracking-tight">
              {s.title}
            </span>
            {line && (
              <span {...SENSITIVE} className="mt-1 block text-ink-muted">
                {line}
              </span>
            )}
          </span>
          {stats.length > 0 && (
            <span {...SENSITIVE} className="grid w-full grid-cols-3 gap-2">
              {stats.map((st) => (
                <span key={st.label}>
                  <span className="block text-2xl font-semibold">{st.value}</span>
                  <span className="text-meta text-ink-muted">{st.label}</span>
                </span>
              ))}
            </span>
          )}
        </button>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => onStart(s)}
            className="inline-flex min-h-14 flex-1 items-center justify-center rounded-lg bg-accent text-lg font-semibold text-on-accent transition hover:opacity-90"
          >
            Start session
          </button>
          <button
            type="button"
            onClick={() => onDone(s)}
            disabled={busy}
            aria-label={`Log ${s.title} as done`}
            title="Log it as done"
            className="glass grid size-14 shrink-0 place-items-center rounded-lg text-ink disabled:opacity-40"
          >
            <CheckIcon size={22} />
          </button>
        </div>
        {hero.more > 0 && (
          <p className="text-meta text-ink-muted">
            And {hero.more} more planned today, in the plan.
          </p>
        )}
      </section>
    );
  }

  const quiet = (title: string, body: ReactNode, action?: ReactNode) => (
    <section aria-labelledby="today-title" className={shell}>
      <p className="text-meta font-medium tracking-[0.12em] text-accent uppercase">Today</p>
      <h2 id="today-title" className="text-[1.75rem] leading-tight font-semibold tracking-tight">
        {title}
      </h2>
      <div className="text-ink-muted">{body}</div>
      {action}
    </section>
  );
  const planLink = (
    <Link href="/plan" className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-semibold text-accent">
      See the plan <ChevronIcon size={16} />
    </Link>
  );

  switch (hero.kind) {
    case "rest":
      return quiet("Rest day", "Nothing is planned today. Recovery counts too: it's when the training sinks in.", planLink);
    case "paused":
      return quiet("Your plan is paused", "Take the time you need. You can resume it from the plan.", planLink);
    case "not-started":
      return quiet(`${hero.plan.name} starts ${shortDay(hero.plan.start_date)}`, "Nothing is planned before then.", planLink);
    case "done": {
      const undoable = hero.sessions.some((p) => p.id === justLogged?.plannedId);
      return quiet(
        "Done for today",
        <ul className="space-y-1">
          {hero.sessions.map((p) => (
            <li key={p.id ?? p.slot} className="flex items-center gap-2">
              <CheckIcon size={16} className="shrink-0 text-accent" />
              <span>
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
              className="inline-flex min-h-11 items-center rounded-full border border-control px-4 text-sm font-semibold text-ink disabled:opacity-40"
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
        "Ask the coach for a plan, or just log what you do.",
        <Link
          href="/coach"
          className="inline-flex min-h-12 items-center gap-2 self-start rounded-full bg-accent pr-5 pl-2 text-sm font-semibold text-on-accent"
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

/** "This week": seven day chips. Today ringed, planned days tinted by sport,
 *  rest days dashed, done days filled with a tick. */
function WeekStrip({ days }: { days: StripDay[] }) {
  return (
    <section aria-labelledby="week-title" className="rounded-xl border border-line bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="week-title" className="font-semibold">
          This week
        </h2>
        <Link href="/plan" className="-mr-2 inline-flex min-h-11 items-center px-2 text-sm font-semibold text-accent">
          Full plan
        </Link>
      </div>
      <ol className="grid grid-cols-7 gap-1.5 text-center">
        {days.map((d) => (
          <li
            key={d.date}
            aria-current={d.today ? "date" : undefined}
            aria-label={`${d.weekday} ${d.day}${d.today ? ", today" : ""}: ${d.sport && d.look !== "rest" ? `${d.sport}, ` : ""}${DAY_LOOK[d.look]}`}
            data-look={d.look}
            className="flex flex-col items-center gap-1.5"
          >
            <span aria-hidden="true" className={`text-xs ${d.today ? "font-bold text-accent" : "text-ink-muted"}`}>
              {d.weekday}
            </span>
            <span
              aria-hidden="true"
              style={chipStyle(d)}
              className={`relative grid size-9 place-items-center rounded-md text-sm text-ink ${
                d.today ? "border-2 border-accent font-bold" : d.look === "rest" ? "border border-dashed border-line" : ""
              }`}
            >
              {d.day}
              {d.look === "done" && (
                <span className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full bg-ink text-canvas">
                  <CheckIcon size={10} />
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const cardShell = "flex h-full flex-col gap-2 rounded-xl border border-line bg-surface p-4 text-left";

/** The goal countdown: days to the goal's date, from the goal Coach shows. */
function GoalCard({ goal, today, onOpen }: { goal: Goal | null; today: string; onOpen: () => void }) {
  if (!goal) {
    return (
      <Link href="/dashboard" className={cardShell}>
        <span className="text-meta text-ink-muted">Goal</span>
        <span className="text-lg font-semibold">No goal yet</span>
        <span className="text-meta text-accent">Set one on the dashboard</span>
      </Link>
    );
  }
  const days = goal.target_date ? daysUntil(goal.target_date, today) : null;
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" className={`${cardShell} transition-transform active:scale-[0.97]`}>
      <span className="line-clamp-2 text-meta text-ink-muted">{goalWhat(goal)}</span>
      {days === null ? (
        <span className="text-lg font-semibold">No date set</span>
      ) : days < 0 ? (
        <span className="text-lg font-semibold">Date passed</span>
      ) : (
        <span className="text-[2.125rem] leading-none font-semibold tracking-tight">
          {days}
          <span className="text-base font-medium text-ink-muted"> {days === 1 ? "day" : "days"}</span>
        </span>
      )}
      {goal.target_date && <span className="text-meta text-accent">{shortDay(goal.target_date)}</span>}
    </button>
  );
}

/** Week load: done so far against what the plan sets, from /training-load and the plan. */
function LoadCard({ load, onOpen }: { load: { done: number; planned: number | null } | null; onOpen: () => void }) {
  if (!load) {
    return (
      <div className={cardShell}>
        <span className="text-meta text-ink-muted">Week load</span>
        <span className="text-lg font-semibold">Nothing yet</span>
        <span className="text-meta text-ink-muted">It fills in as you log.</span>
      </div>
    );
  }
  const share = load.planned ? Math.min(100, (load.done / load.planned) * 100) : null;
  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog" className={`${cardShell} transition-transform active:scale-[0.97]`}>
      <span className="text-meta text-ink-muted">Week load</span>
      <span {...SENSITIVE} className="text-[2.125rem] leading-none font-semibold tracking-tight">
        {nf.format(load.done)}
        {load.planned != null && <span className="text-base font-medium text-ink-muted"> / {nf.format(load.planned)}</span>}
      </span>
      {share != null ? (
        <span className="mt-auto block h-2 w-full overflow-hidden rounded-full bg-sunken">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
        </span>
      ) : (
        <span className="text-meta text-ink-muted">done this week</span>
      )}
    </button>
  );
}

/** A word from the coach when a proposal waits in the Coach chat. */
function Suggestion({ pending }: { pending: Pending }) {
  const text = pending.kind === "plan" ? `The coach proposed a plan: ${pending.text}.` : `The coach suggests: ${pending.text}.`;
  return (
    <Link
      href="/coach"
      className="flex min-h-11 items-center gap-3 rounded-xl border border-[color-mix(in_srgb,var(--chart-strength)_30%,transparent)] bg-[color-mix(in_srgb,var(--chart-strength)_10%,var(--surface))] px-4 py-3.5 text-ink"
    >
      <CoachOrbMark size={38} className="shrink-0" />
      <span className="text-[0.9375rem] leading-snug">
        {text} <span className="font-semibold text-accent">Review</span>
      </span>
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
}: {
  sheet: Sheet | null;
  onClose: () => void;
  hero: TodayPlan;
  goal: Goal | null;
  load: TrainingLoad | null;
  weekLoad: { done: number; planned: number | null } | null;
  today: string;
  onStart: (s: PlannedSession) => void;
}) {
  const content = sheetContent();
  return (
    <BottomSheet open={sheet !== null && content !== null} onClose={onClose} title={content?.title ?? ""} subtitle={content?.subtitle}>
      {content && (
        <>
          {content.stats.length > 0 && (
            <dl {...SENSITIVE} className="grid grid-cols-2 py-1.5">
              {content.stats.map((s, i) => (
                <div
                  key={s.label}
                  className={`flex flex-col-reverse text-center ${i === 0 && content.stats.length > 1 ? "border-r border-line" : ""}`}
                >
                  <dt className="text-meta text-ink-muted">{s.label}</dt>
                  <dd className="text-[2.375rem] leading-tight font-semibold tracking-tight">{s.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {content.note && (
            <p {...SENSITIVE} className="text-center text-sm text-ink-muted">
              {content.note}
            </p>
          )}
          <ul className="space-y-2">
            {content.rows.map((r) => (
              <li key={r.href + r.label}>
                <Link href={r.href} className="glass flex min-h-13 items-center gap-3 rounded-lg px-4 text-[0.9375rem]">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: r.colour }} />
                  <span className="flex-1">{r.label}</span>
                  <ChevronIcon size={16} />
                </Link>
              </li>
            ))}
          </ul>
          {content.cta}
        </>
      )}
    </BottomSheet>
  );

  function sheetContent() {
    const cta = "inline-flex min-h-14 w-full items-center justify-center rounded-full bg-ink text-lg font-semibold text-canvas";
    if (sheet === "session" && hero.kind === "session") {
      const s = hero.session;
      return {
        title: s.title,
        subtitle: `${shortDay(s.date)} · planned`,
        stats: heroStats(s).slice(0, 2).map((st) => ({ value: st.value, label: st.label[0].toUpperCase() + st.label.slice(1) })),
        note: targetText(s.target) || null,
        rows: [
          { href: "/plan", label: "Open the plan", colour: "var(--chart-strength)" },
          { href: "/coach", label: "Ask the coach about it", colour: "var(--chart-climb)" },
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
          { href: "/coach", label: "Ask the coach about it", colour: "var(--chart-climb)" },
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
          { href: "/coach", label: "Ask the coach about my load", colour: "var(--chart-strength)" },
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
