"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Figures } from "@/components/figures";
import { Button } from "@/components/states";
import { handPlannedToForm } from "@/lib/log-planned";
import {
  addTime,
  end,
  loggedMinutes,
  next,
  parseLive,
  pause,
  peekLive,
  resume,
  saveLive,
  stepElapsed,
  stepProgress,
  stepRemaining,
  subscribeLive,
  tick,
  totalElapsed,
  type Live,
} from "@/lib/live-session";
import { RUN_TYPE_LABEL, targetText } from "@/lib/plans";
import { clock, type Step } from "@/lib/workout";

// The screen during a session (redesign 2026-11-30, Active.dc.html; frontend
// only). One big clock: a countdown on steps by time, a stopwatch on steps by
// distance, which end with a tap. The rep bar shows where you are in a set.
// Nothing here measures pace: the phone may be in a pocket, and the app has
// no GPS. At the end, "Log it" opens the Log form with the real time.

/** "rep 3", "rest", "cool-down": the next step in a sentence. */
function short(s: Step): string {
  if (s.rep) return `${s.label.startsWith("Stride") ? "stride" : "rep"} ${s.rep.n}`;
  if (s.kind === "rest") return "rest";
  if (s.kind === "cooldown") return "cool-down";
  if (s.kind === "warmup") return "warm-up";
  return s.label.toLowerCase();
}

/** The time of a tap, read in the event handler. */
function timeOfTap(): number {
  return Date.now();
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** Keeps the screen on while a session runs, where the browser allows it. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const take = () => {
      if (document.visibilityState === "visible")
        navigator.wakeLock
          .request("screen")
          .then((l) => (lock = l))
          .catch(() => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      document.removeEventListener("visibilitychange", take);
      lock?.release().catch(() => {});
    };
  }, [active]);
}

export function LiveView() {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribeLive, peekLive, () => null);
  const saved = useMemo(() => parseLive(raw), [raw]);
  const running = saved !== null && saved.finishedAt === null;
  const now = useNow(running && saved.pausedAt === null);
  useWakeLock(running);

  // Pass steps that ran out; a buzz where the phone can.
  useEffect(() => {
    if (!saved || !running) return;
    const after = tick(saved, now);
    if (after !== saved) {
      if (after.index !== saved.index || after.finishedAt !== null) navigator.vibrate?.([180, 80, 180]);
      saveLive(after);
    }
  }, [now, saved, running]);

  if (!saved) return <NothingRunning />;
  const live = tick(saved, now);

  const act = (f: (l: Live, now: number) => Live) => saveLive(f(live, timeOfTap()));

  if (live.finishedAt !== null) {
    return (
      <Finished
        live={live}
        onLog={() => {
          const minutes = loggedMinutes(live, live.finishedAt ?? 0);
          handPlannedToForm({ ...live.planned, target: { ...live.planned.target, duration_min: minutes } });
          saveLive(null);
          router.push("/log");
        }}
        onDiscard={() => {
          saveLive(null);
          router.push("/");
        }}
      />
    );
  }

  const step = live.steps[live.index];
  const following = live.steps[live.index + 1] ?? null;
  const remaining = stepRemaining(live, now);
  const paused = live.pausedAt !== null;
  const type = live.planned.target?.session_type;
  const reps = live.steps.filter((s) => s.rep);
  const isWork = step.kind === "work";

  const main = step.seconds === null && step.rep ? "Rep done" : following ? `Start ${short(following)} now` : "Finish";

  return (
    <div
      data-testid="live"
      className="fixed inset-0 z-40 flex flex-col gap-4 overflow-y-auto bg-canvas px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="label-caps text-accent">{type ? RUN_TYPE_LABEL[type] : live.planned.title}</p>
          <h1 className="mt-0.5 line-clamp-2 text-base font-medium text-ink-muted">
            {live.planned.target?.workout || targetText(live.planned.target ?? {}) || live.planned.title}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => act(end)}
          className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-control bg-elevated px-4 text-[0.9375rem] font-semibold"
        >
          End
        </button>
      </header>

      {reps.length > 1 && (
        // One bar per rep: done in accent, the current one filling up, the rest flat.
        <ol aria-label="Reps" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${reps.length}, minmax(0, 1fr))` }}>
          {reps.map((r) => {
            const at = live.steps.indexOf(r);
            const fill = at < live.index ? 1 : at === live.index ? stepProgress(live, now) : 0;
            return (
              <li key={at} className="h-2 overflow-hidden rounded-full bg-sunken">
                <span className="sr-only">
                  {r.label}
                  {at < live.index ? ", done" : at === live.index ? ", now" : ""}
                </span>
                <span aria-hidden="true" className="block h-full bg-accent" style={{ width: `${(at === live.index && step.seconds === null ? 0.5 : fill) * 100}%` }} />
              </li>
            );
          })}
        </ol>
      )}

      <section aria-label="Now" className="flex flex-col items-center gap-1.5">
        <p className={`label-caps ${isWork ? "text-accent" : "text-ink-muted"}`} data-testid="step-label">
          {paused ? "Paused" : step.label}
          {!paused && step.kind === "rest" && ` · ${step.detail}`}
        </p>
        <Ring progress={step.seconds === null ? null : stepProgress(live, now)} work={isWork}>
          <span className="block text-[clamp(3.25rem,10dvh,4.5rem)] leading-none font-semibold tracking-tight tabular-nums" data-testid="clock">
            <Figures>{remaining === null ? clock(stepElapsed(live, now)) : clock(remaining, true)}</Figures>
          </span>
          <span className="mt-1.5 block text-[0.9375rem] text-ink-muted">
            {remaining === null ? (isWork ? step.detail : "so far") : following ? `until ${short(following)}` : "to go"}
          </span>
        </Ring>
        {isWork && step.seconds !== null && <p className="text-[0.9375rem]">{step.detail}</p>}
      </section>

      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-surface px-4 py-3">
          <dt className="text-meta text-ink-muted">Total</dt>
          <dd className="text-[1.75rem] leading-tight font-semibold tabular-nums">
            <Figures>{clock(totalElapsed(live, now))}</Figures>
          </dd>
        </div>
        <div className="min-w-0 rounded-lg bg-surface px-4 py-3">
          <dt className="text-meta text-ink-muted">Next</dt>
          <dd className="truncate text-[0.9375rem] font-semibold">{following ? following.label : "The end"}</dd>
          {following && <dd className="truncate text-sm text-ink-muted">{following.detail}</dd>}
        </div>
      </dl>

      <div className="flex-1" />

      <div className="flex flex-col gap-2.5">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => act((l) => addTime(l))}
            disabled={step.seconds === null || paused}
            className="inline-flex min-h-14 items-center justify-center rounded-md border border-control bg-elevated text-base font-semibold disabled:opacity-40"
          >
            +30 s
          </button>
          <button
            type="button"
            onClick={() => act(paused ? resume : pause)}
            className="inline-flex min-h-14 items-center justify-center rounded-md border border-control bg-elevated text-base font-semibold"
          >
            {paused ? "Resume" : "Pause"}
          </button>
        </div>
        <button
          type="button"
          onClick={() => act(next)}
          className="inline-flex min-h-[4.5rem] items-center justify-center rounded-md bg-accent px-4 text-xl font-bold text-on-accent"
        >
          {main}
        </button>
      </div>
    </div>
  );
}

/** The ring around the clock: a thin track, and the part of the step done. */
function Ring({ progress, work, children }: { progress: number | null; work: boolean; children: React.ReactNode }) {
  const r = 104;
  const c = 2 * Math.PI * r;
  return (
    // 240 px, smaller on a short screen (an iPhone SE) so the buttons stay in reach.
    <div className="relative grid size-[min(15rem,30dvh)] place-items-center">
      <svg viewBox="0 0 240 240" aria-hidden="true" className="absolute inset-0 size-full -rotate-90">
        <circle cx="120" cy="120" r={r} fill="none" strokeWidth="12" className="stroke-sunken" />
        {progress !== null && (
          <circle
            cx="120"
            cy="120"
            r={r}
            fill="none"
            strokeWidth="12"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - progress)}
            className={work ? "stroke-accent" : "stroke-ink-muted"}
          />
        )}
      </svg>
      <div className="relative text-center">{children}</div>
    </div>
  );
}

function Finished({ live, onLog, onDiscard }: { live: Live; onLog: () => void; onDiscard: () => void }) {
  // Reps before the last step, and that one too unless End cut it short.
  const current = live.steps[live.index];
  const done = live.steps.slice(0, live.index).filter((s) => s.rep).length + (current.rep && !live.endedEarly ? 1 : 0);
  const reps = live.steps.filter((s) => s.rep).length;
  return (
    <div
      data-testid="live"
      className="fixed inset-0 z-40 flex flex-col gap-4 bg-canvas px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
    >
      <p className="label-caps text-accent">Session over</p>
      <h1 className="text-[2rem] leading-tight font-extrabold tracking-tight">{live.planned.title}</h1>
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-surface px-4 py-3">
          <dt className="text-meta text-ink-muted">Time</dt>
          <dd className="text-[1.75rem] leading-tight font-semibold tabular-nums">
            <Figures>{clock(totalElapsed(live, live.finishedAt ?? 0))}</Figures>
          </dd>
        </div>
        {reps > 0 && (
          <div className="rounded-lg bg-surface px-4 py-3">
            <dt className="text-meta text-ink-muted">Reps</dt>
            <dd className="text-[1.75rem] leading-tight font-semibold tabular-nums">
              {done} of {reps}
            </dd>
          </div>
        )}
      </dl>
      <p className="text-ink-muted">Log it to add how it felt. The time is filled in for you.</p>
      <div className="flex-1" />
      <Button onClick={onLog} className="min-h-14 text-lg">
        Log it
      </Button>
      <Button variant="ghost" onClick={onDiscard}>
        Don&apos;t log it
      </Button>
    </div>
  );
}

function NothingRunning() {
  return (
    <div className="mx-auto flex max-w-content flex-col items-start gap-3 px-4 pt-[max(2rem,env(safe-area-inset-top))]">
      <h1 className="text-2xl font-bold">No session running</h1>
      <p className="text-ink-muted">Start one from today&apos;s plan.</p>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm font-bold text-accent">
        Back to Today
      </Link>
    </div>
  );
}
