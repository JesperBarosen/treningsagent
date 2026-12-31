"use client";

import { useAppRouter } from "@/components/app-link";
import { LongText } from "@/components/long-text";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { BigNumber, BigTitle } from "@/components/big-number";
import { ConfirmDelete } from "@/components/confirm-delete";
import { DotSlider } from "@/components/dot-slider";
import { FIELD, LABEL } from "@/components/field";
import { Moment, MomentFacts, Scene, SETTLE_MS, Settling } from "@/components/moment";
import { SummaryScene } from "@/components/session-summary";
import { Button, ButtonLink } from "@/components/states";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { EFFORT_ENDS, effortWord } from "@/lib/effort";
import { formatDuration, formatKm, formatPace, todayIso } from "@/lib/format";
import { fadeAway, uncover } from "@/lib/grow";
import { handPlannedToForm } from "@/lib/log-planned";
import {
  addTime,
  askLiveOwner,
  end,
  isSingle,
  loggedMinutes,
  next,
  parseLive,
  pause,
  peekLive,
  plannedMs,
  resume,
  saveLive,
  share,
  stepElapsed,
  stepProgress,
  stepRemaining,
  subscribeLive,
  tick,
  totalElapsed,
  type After,
  type Live,
  type Stored,
} from "@/lib/live-session";
import { oneDecimal, shortTime } from "@/lib/plan-numbers";
import { plannedAsSession } from "@/lib/plans";
import { chosenEffort, forgetSaved, forLogForm, kmText, readKm, saveFinished, saveState, subscribeSave, type Answer, type SaveState } from "@/lib/save-live";
import { dayMonth, shortDay, weekday } from "@/lib/today";
import { clock, type Step } from "@/lib/workout";

// From Start to the summary: the run, "How hard was it?", and what it came to.
// Three scenes on one dark moment, so its level moves from one to the next.
// Nothing here measures distance or pace: the phone may be in a pocket, and the
// app has no GPS. The pace on the screen is the planned one.

/** "rep 3", "rest", "cool-down": the next step in a sentence. */
function short(s: Step): string {
  if (s.rep) return `${s.label.startsWith("Stride") ? "stride" : "rep"} ${s.rep.n}`;
  if (s.kind === "rest") return "rest";
  if (s.kind === "cooldown") return "cool-down";
  if (s.kind === "warmup") return "warm-up";
  return s.label.toLowerCase();
}

/** The time of a tap, read in the event handler. */
const timeOfTap = () => Date.now();

function useNow(active: boolean): [number, (now: number) => void] {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return [now, setNow];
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

const NOT_SAVING: SaveState = { saving: false, saved: null };
/** The scene on screen now, to leave a picture of it behind. */
const scene = () => document.querySelector<HTMLElement>("[data-scene]");

export function LiveView() {
  const router = useAppRouter();
  // Undefined on the server, and until it is known whose run to look for: nothing is said before that.
  const raw = useSyncExternalStore<string | null | undefined>(subscribeLive, peekLive, () => undefined);
  const kept = useMemo(() => parseLive(raw ?? null), [raw]);
  const { saving, saved } = useSyncExternalStore(subscribeSave, saveState, () => NOT_SAVING);
  const running = kept !== null && kept.finishedAt === null;
  const [now, setNow] = useNow(running && kept.pausedAt === null);
  useWakeLock(running);

  // Pass steps that ran out; a buzz where the phone can.
  useEffect(() => {
    if (!kept || !running) return;
    const after = tick(kept, now);
    if (after !== kept) {
      navigator.vibrate?.([180, 80, 180]);
      saveLive(after);
    }
  }, [now, kept, running]);

  useEffect(() => {
    uncover();
    void askLiveOwner();
    return forgetSaved;
  }, []);

  const live = kept && tick(kept, now);
  const on = saved ? "summary" : !live ? null : live.finishedAt === null ? "live" : "effort";
  // The first scene of the visit; the ones that replace it take the focus.
  const [first, setFirst] = useState(on);
  if (first === null && on !== null) setFirst(on);

  if (raw === undefined) return null;
  if (!saved && !live) return <NothingRunning />;

  const leave = (to: string) => {
    saveLive(null);
    router.push(to);
  };
  const effort = live && chosenEffort(live);

  return (
    <Moment full level={saved ? 1 : live!.finishedAt === null ? share(live!, now) : (effort ?? 0) / 10} personal={on === "effort"}>
      {saved ? (
        <SummaryScene key="summary" session={saved} today={todayIso()} replaces={first !== "summary"} onAnother={() => router.push("/log")} />
      ) : live!.finishedAt === null ? (
        <Running
          key="live"
          live={live!}
          now={now}
          act={(f) => {
            const at = timeOfTap();
            const after = f(live!, at);
            if (after.finishedAt !== null) fadeAway(scene());
            setNow(at);
            saveLive(after);
          }}
        />
      ) : (
        <HowHard
          key="effort"
          live={live!}
          saving={saving}
          replaces={first !== "effort"}
          // While a save is on its way it is what was sent that counts.
          onChange={(after) => !saveState().saving && saveLive({ ...live!, after: { ...live!.after, ...after } })}
          onSave={(answer) => void saveFinished(live!, () => fadeAway(scene()), answer)}
          onDetails={() => {
            handPlannedToForm(forLogForm(live!));
            leave("/log");
          }}
          onDiscard={() => leave("/")}
        />
      )}
    </Moment>
  );
}

const SECOND =
  "inline-flex min-h-14 min-w-0 items-center justify-center rounded-md border border-control bg-canvas/30 px-3 text-lg leading-6 font-semibold text-ink aria-disabled:border-line aria-disabled:font-normal";
/** Buttons side by side, until large text leaves them no room. */
const ROW = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-3";

function Running({ live, now, act }: { live: Live; now: number; act: (f: (l: Live, now: number) => Live) => void }) {
  const t = live.planned.target ?? {};
  const single = isSingle(live);
  const paused = live.pausedAt !== null;
  const stepped = useRef(-SETTLE_MS);
  const step = live.steps[live.index];
  const following = live.steps[live.index + 1] ?? null;
  const elapsed = totalElapsed(live, now);

  const planned = plannedMs(live);
  const over = planned === null ? 0 : Math.floor((elapsed - planned) / 60_000);
  const facts: { value: string; label: string }[] = [];
  if (!single) facts.push({ value: clock(elapsed), label: "total" });
  if (planned !== null)
    facts.push(over > 0 ? { value: String(over), label: "min over" } : { value: String(Math.max(0, Math.ceil((planned - elapsed) / 60_000))), label: "min left" });
  if (t.effort) facts.push({ value: String(t.effort), label: "planned effort" });
  if (single && live.planned.sport === "running" && t.distance_km && t.duration_min)
    facts.push({ value: formatPace(t.duration_min / t.distance_km), label: "planned pace" });

  const talk = live.planned.sport === "running" && t.effort && t.effort <= 4 ? "Easy enough to talk the whole way." : null;
  const words = t.workout || talk;
  const main = step.seconds === null && step.rep ? "Rep done" : following ? `Start ${short(following)} now` : "Finish";
  const pauseButton = (
    <button type="button" onClick={() => act(paused ? resume : pause)} className={SECOND}>
      {paused ? "Carry on" : "Pause"}
    </button>
  );
  const mainButton = (
    <Button
      onClick={(e) => {
        // The next step has its button in the same place: the second tap of a
        // double tap is not for it. A key has no `detail`, and always counts.
        if (e.detail > 0 && e.timeStamp - stepped.current < SETTLE_MS) return;
        stepped.current = e.timeStamp;
        act(next);
      }}
      className="w-full"
    >
      {main}
    </Button>
  );

  return (
    <Scene title={live.planned.title} aside={t.distance_km ? `${oneDecimal(t.distance_km)} km planned` : undefined} replaces={false} testId="live">
      {single ? (
        <div data-testid="clock" className="pt-3">
          <Clock elapsed={elapsed} caption={paused ? "minutes, paused" : "minutes so far"} />
        </div>
      ) : (
        <Steps live={live} now={now} step={step} following={following} paused={paused} />
      )}

      <div className="mt-auto flex flex-col gap-6 pt-6">
        <MomentFacts facts={facts} />
        {single && words && <LongText text={words} className="text-lg font-light text-pretty" />}
        {!single && (
          <p className="text-[1.0625rem] [overflow-wrap:anywhere]">
            Next: {following ? [following.label, following.detail].filter(Boolean).join(", ") : "the end"}
          </p>
        )}
        {single ? (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
            {pauseButton}
            {mainButton}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className={ROW}>
              {/* Not `disabled`: the focus would fall out of it when the step changes. */}
              <button type="button" aria-disabled={step.seconds === null || paused} onClick={() => !paused && act((l) => addTime(l))} className={SECOND}>
                +30 s
              </button>
              {pauseButton}
              <button type="button" onClick={() => act(end)} className={SECOND}>
                End
              </button>
            </div>
            {mainButton}
          </div>
        )}
      </div>
    </Scene>
  );
}

/** Whole minutes, with the seconds small after them. One size from 0 to 99. */
function Clock({ elapsed, caption }: { elapsed: number; caption: string }) {
  const seconds = Math.floor(elapsed / 1000);
  return (
    <div {...REVEAL_UNIT}>
      <BigNumber size="full" value={String(Math.floor(seconds / 60))} unit={`:${String(seconds % 60).padStart(2, "0")}`} ticking="00" caption={caption} />
    </div>
  );
}

/** A workout with steps: which one, its clock (down for a time, up for a
 *  distance, which ends with a tap), and a bar for each rep. */
function Steps({ live, now, step, following, paused }: { live: Live; now: number; step: Step; following: Step | null; paused: boolean }) {
  const remaining = stepRemaining(live, now);
  const reps = live.steps.filter((s) => s.rep);
  const isWork = step.kind === "work";
  return (
    <>
      {reps.length > 1 && (
        <ol aria-label="Reps" className={`grid ${reps.length > 12 ? "gap-px" : "gap-2"}`} style={{ gridTemplateColumns: `repeat(${reps.length}, minmax(0, 1fr))` }}>
          {reps.map((r) => {
            const at = live.steps.indexOf(r);
            // A rep by distance has no known length: half, while it goes.
            const fill = at < live.index ? 1 : at > live.index ? 0 : step.seconds === null ? 0.5 : stepProgress(live, now);
            return (
              <li key={at} className="h-2 overflow-hidden rounded-sm bg-bar">
                <span className="sr-only">
                  {r.label}
                  {at < live.index ? ", done" : at === live.index ? ", now" : ""}
                </span>
                <span aria-hidden="true" className="block h-full bg-ink" style={{ width: `${fill * 100}%` }} />
              </li>
            );
          })}
        </ol>
      )}
      <section aria-label="Now" className="pt-3">
        <p className="text-xl font-medium [overflow-wrap:anywhere]" data-testid="step-label">
          {paused ? "Paused" : step.label}
          {!paused && step.kind === "rest" && ` · ${step.detail}`}
        </p>
        <div {...REVEAL_UNIT} data-testid="clock" className="mt-4">
          <BigNumber
            size="full"
            value={remaining === null ? clock(stepElapsed(live, now)) : clock(remaining, true)}
            ticking="00:00"
            caption={remaining === null ? (isWork ? step.detail : "so far") : following ? `until ${short(following)}` : "to go"}
          />
        </div>
        {isWork && step.seconds !== null && <p className="mt-1 text-[1.0625rem] [overflow-wrap:anywhere]">{step.detail}</p>}
      </section>
    </>
  );
}

function HowHard({
  live,
  saving,
  replaces,
  onChange,
  onSave,
  onDetails,
  onDiscard,
}: {
  live: Live;
  saving: boolean;
  replaces: boolean;
  onChange: (after: After) => void;
  onSave: (answer?: Answer) => void;
  onDetails: () => void;
  onDiscard: () => void;
}) {
  const id = useId();
  const [typing, setTyping] = useState(false);
  const [wrong, setWrong] = useState(false);
  const effort = chosenEffort(live);
  const text = kmText(live);
  const km = readKm(text);
  const isRun = live.planned.sport === "running";

  // Reps before the last step, and that one too unless End cut it short.
  const current = live.steps[live.index];
  const reps = live.steps.filter((s) => s.rep).length;
  const done = live.steps.slice(0, live.index).filter((s) => s.rep).length + (current.rep && !live.endedEarly ? 1 : 0);
  const today = todayIso();
  const { date } = plannedAsSession(live.planned, today);
  const facts = [
    shortTime(loggedMinutes(live, live.finishedAt ?? 0)),
    reps > 0 && `${done} of ${reps} reps`,
    isRun && (km ? `${km} km` : "no distance"),
    date !== today && shortDay(date),
  ].filter(Boolean);

  // Its own log form has fields that only the Log page can ask for.
  const ownForm = live.planned.template_id !== null;
  // What went wrong pushes the button down: bring both into view.
  const actions = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const error = wrong && km === undefined ? "Type the distance as a number, like 8.4." : live.after?.error;

  useEffect(() => {
    if (error) actions.current?.scrollIntoView?.({ block: "end" });
  }, [error]);

  function save(answer?: Answer) {
    if (km === undefined) return setWrong(true);
    if (saving) return;
    setAsking(false);
    onSave(answer);
  }
  const twin = live.after?.twin;
  const { sent } = live.after ?? {};
  const unanswered = !!twin || sent === true || !!sent?.length;

  function keep() {
    flushSync(() => setAsking(false));
    actions.current?.querySelector<HTMLElement>("button:last-of-type")?.focus();
  }

  return (
    <Scene title="How hard was it?" replaces={replaces} testId="effort">
      <div {...REVEAL_UNIT} className="pt-3">
        {effort === null ? (
          <BigTitle as="p">Choose from 1, very easy, to 10, everything you had</BigTitle>
        ) : (
          <BigNumber size="full" value={String(effort)} caption={<span {...SENSITIVE} className="text-[1.625rem] leading-8 font-light">{effortWord(effort)}</span>} />
        )}
      </div>

      <div className="mt-auto flex flex-col gap-4 pt-6">
        <DotSlider
          label="How hard was it?"
          value={effort}
          onChange={(n) => onChange({ effort: n })}
          valueText={effort === null ? undefined : `${effort} of 10, ${effortWord(effort)}`}
          ends={EFFORT_ENDS}
          personal
        />
        <div className="border-t border-line-strong pt-2">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
            <p className="min-w-0 text-[1.0625rem] [overflow-wrap:anywhere]">
              {live.planned.title}:{" "}
              <span {...SENSITIVE} data-testid="run-facts">
                {facts.join(", ")}
              </span>
            </p>
            {isRun && !typing && (
              <Button variant="text" className="-mr-3" aria-label={km ? "Change the distance" : undefined} onClick={() => !saving && setTyping(true)}>
                {km ? "Change" : "Add distance"}
              </Button>
            )}
          </div>
          {typing && (
            <div className="pt-1">
              <label htmlFor={id} className={LABEL}>
                Distance (km)
              </label>
              {/* It takes the place of the button that was tapped. */}
              <input
                id={id}
                autoFocus
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={text}
                onChange={(e) => onChange({ km: e.target.value })}
                aria-invalid={km === undefined}
                className={FIELD}
                {...SENSITIVE}
              />
            </div>
          )}
        </div>

        {error && !saving && (
          <p role="alert" className="text-[1.0625rem] [overflow-wrap:anywhere]">
            {error}
          </p>
        )}
        {ownForm ? (
          <Button onClick={onDetails}>Fill in the rest</Button>
        ) : twin ? (
          <SameRun key={twin.id} twin={twin} isRun={isRun} saving={saving} onAnswer={save} />
        ) : (
          <Button onClick={() => save()} disabled={effort === null} aria-disabled={saving || undefined}>
            {saving ? "Saving…" : live.after?.error ? "Try again" : "Save"}
          </Button>
        )}
        {asking ? (
          <Settling>
            <ConfirmDelete
              title="Don't log it"
              question={`Delete this ${isRun ? "run" : "session"} without logging it? This cannot be undone.`}
              busy={false}
              onDelete={onDiscard}
              onKeep={keep}
            />
          </Settling>
        ) : (
          <div ref={actions} className="-mx-3 -my-2 flex flex-wrap justify-between">
            {/* After a try that got no answer, the Log form could store it twice without a question. */}
            {!ownForm && !unanswered && (
              <Button variant="text" onClick={() => !saving && onDetails()}>
                Add details
              </Button>
            )}
            <Button variant="text" onClick={() => !saving && setAsking(true)}>
              Don&apos;t log it
            </Button>
          </div>
        )}
      </div>
    </Scene>
  );
}

/** An earlier save got no answer, and a session is there that may be this one. It takes the place
 *  of Save until the user says. */
function SameRun({ twin, isRun, saving, onAnswer }: { twin: Stored; isRun: boolean; saving: boolean; onAnswer: (answer: Answer) => void }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const parts = [formatDuration(twin.duration_min), twin.distance_km ? formatKm(twin.distance_km) : null, `effort ${twin.effort}`].filter(Boolean);
  return (
    <Settling>
      <div role="group" aria-labelledby={id} className="flex flex-col gap-3 border-t border-line-strong pt-3">
        <h2 ref={heading} id={id} tabIndex={-1} className="text-[1.25rem] leading-7 font-medium outline-none">
          Is this the same {isRun ? "run" : "session"}?
        </h2>
        <p data-testid="same-run" className="text-[1.0625rem] [overflow-wrap:anywhere]">
          Already saved:{" "}
          <span {...SENSITIVE}>
            {weekday(twin.date)} {dayMonth(twin.date)}, {parts.join(", ")}
          </span>
          .
        </p>
        <Button onClick={() => onAnswer("same")} aria-disabled={saving || undefined}>
          {saving ? "Saving…" : "Yes, keep that one"}
        </Button>
        <Button variant="outline" onClick={() => onAnswer("other")} aria-disabled={saving || undefined}>
          No, store this one too
        </Button>
      </div>
    </Settling>
  );
}

function NothingRunning(): ReactNode {
  return (
    <div className="mx-auto flex max-w-content flex-col items-start gap-4 pt-[max(2rem,env(safe-area-inset-top))]">
      <BigTitle>No session running</BigTitle>
      <p className="text-lg text-ink-muted">Start one from today&apos;s plan.</p>
      <ButtonLink href="/" variant="outline">
        Back to Today
      </ButtonLink>
    </div>
  );
}
