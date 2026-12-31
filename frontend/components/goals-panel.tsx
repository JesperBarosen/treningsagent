"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { DateInput } from "@/components/date-input";
import {
  addGoal,
  ApiError,
  changeGoal,
  deleteGoal,
  DISTANCE_BANDS,
  getGoals,
  getGyms,
  GRADES,
  V_GRADES,
  type DistanceBand,
  type Gym,
  type Goal,
  type GoalInput,
  type Grade,
  type GradeGoal,
  type PaceGoal,
} from "@/lib/api";
import { BAND_LABELS } from "@/lib/dashboard";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { formatPace, shortDate } from "@/lib/format";
import { activeColours, startGym } from "@/lib/grades";
import type { SportFilter } from "@/lib/sport-filter";
import { BigNumber } from "./big-number";
import { ConfirmDelete } from "./confirm-delete";
import { FormError } from "./form-error";
import { GradeDot } from "./grade";
import { CheckIcon, PlusIcon } from "./icons";
import { FIELD, LABEL } from "./field";
import { RowMenu } from "./row-menu";
import { Segmented } from "./segmented";
import { Button } from "./states";

// Outcome goals (N2, docs/design-proposals-2.md). Progress is shown abstractly
// (grade steps, a pace bar) with the numbers underneath. A goal is never red
// and never "failed": a passed date only asks keep, move or let go.

/** "Send a red by 1 Mar" / "7–15 km at 5:00 /km by 30 Apr". */
export function goalTitle(g: Goal): string {
  const what = goalWhat(g);
  return g.target_date ? `${what} by ${shortDate(g.target_date)}` : what;
}

/** The goal Coach shows (#83): an active goal not yet reached, the one with the
 *  nearest date first, then the oldest. Null when there is none. */
export function coachGoal(goals: Goal[]): Goal | null {
  const open = goals.filter((g) => g.status === "active" && !g.progress.reached_on);
  const key = (g: Goal) => g.target_date ?? "9999-12-31";
  return open.sort((a, b) => key(a).localeCompare(key(b)) || a.id - b.id)[0] ?? null;
}

/** "3 weeks left", "5 days left", "due today", "date passed", or null without a date. */
export function timeLeft(target: string | null, today: Date = new Date()): string | null {
  if (!target) return null;
  const [y, m, d] = target.split("-").map(Number);
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((Date.UTC(y, m - 1, d) - start) / 86_400_000);
  if (days < 0) return "date passed";
  if (days === 0) return "due today";
  if (days < 14) return `${days} ${days === 1 ? "day" : "days"} left`;
  return `${Math.floor(days / 7)} weeks left`;
}

/** What the goal is, without the date: "Send a red", "7–15 km at 5:00 /km". */
export function goalWhat(g: Goal): string {
  return g.kind === "climb_grade"
    ? `${g.climb_mode === "flash" ? "Flash" : "Send"} ${/^[aeiou8]/i.test(g.grade) ? "an" : "a"} ${g.grade}`
    : `${BAND_LABELS[g.band]} at ${formatPace(g.target_pace)} /km`;
}

/** Pace typed as "5:00" or "5.0" -> 5.0 min/km; null if it can't be read. */
export function parsePace(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2})(?::(\d{2}))?$|^(\d{1,2}[.,]\d+)$/);
  if (!m) return null;
  if (m[3]) return Number(m[3].replace(",", "."));
  const seconds = m[2] ? Number(m[2]) : 0;
  return seconds < 60 ? Number(m[1]) + seconds / 60 : null;
}

/** "V5 outdoors, about V5" or "blue at Klatreverket, about V4": where a grade
 *  goal was reached (#98, Q4: an equally hard climb anywhere counts). */
export function reachedWith(goal: GradeGoal): string | null {
  const w = goal.progress.reached_with;
  if (!w) return null;
  const where = w.gym ? `${w.grade} at ${w.gym}` : w.grade_system === "gym" ? w.grade : `${w.grade} outdoors or on a board`;
  return w.about && w.about !== w.grade ? `${where}, about ${w.about}` : where;
}

function GradeSteps({ goal }: { goal: GradeGoal }) {
  const p = goal.progress;
  // My gym's colours have tokens; another gym's or V/Font steps are plain.
  const legacy = (goal.grade_system ?? "gym") === "gym" && GRADES[p.of - 1] === goal.grade;
  const where = reachedWith(goal);
  return (
    <>
      <div className="mt-2 flex items-center gap-2" aria-hidden="true">
        {Array.from({ length: p.of }, (_, i) => (
          <span key={i} className={i < p.steps ? "" : "opacity-30"}>
            {legacy ? (
              <GradeDot grade={GRADES[i]} size={18} />
            ) : (
              <span className="inline-block size-4 rounded-full bg-chart-climb ring-1 ring-grade-ring" />
            )}
          </span>
        ))}
      </div>
      <p {...SENSITIVE} className="mt-2 text-ink-muted">
        {p.steps} of {p.of} steps
        {p.best_grade && p.best_count_28d > 0
          ? ` · ${p.best_grade} ${goal.climb_mode === "flash" ? "flashed" : "sent"} ${p.best_count_28d} ${p.best_count_28d === 1 ? "time" : "times"} this month`
          : ""}
      </p>
      {where && (
        <p {...SENSITIVE} className="mt-1 text-ink-muted">
          Reached with {where}
        </p>
      )}
    </>
  );
}

function PaceBar({ goal }: { goal: PaceGoal }) {
  const p = goal.progress;
  return (
    <div {...REVEAL_UNIT}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-[min(100%,10rem)] flex-1">
          {p.now_pace !== null ? <BigNumber size="section" value={formatPace(p.now_pace)} unit="per km now" /> : <p className="py-2 text-lg">No runs yet</p>}
        </div>
        <p {...SENSITIVE} className="text-right">
          <span data-large="" className="block text-[2.25rem] leading-none font-light tracking-[-0.04em]">
            {formatPace(p.target_pace)}
          </span>{" "}
          <span className="text-meta text-ink-muted">the goal</span>
        </p>
      </div>
      <div {...SENSITIVE} className="mt-3 h-2 rounded-full bg-bar" aria-hidden="true">
        {p.fraction !== null && (
          <div className="h-2 rounded-full bg-chart-run" style={{ width: `${Math.max(p.fraction * 100, 4)}%` }} />
        )}
      </div>
      <p {...SENSITIVE} className="mt-1 text-meta text-ink-muted">
        {p.start_pace !== null ? `${formatPace(p.start_pace)} at start` : "No start yet"}
      </p>
    </div>
  );
}

function GoalCard({ goal, onChanged }: { goal: Goal; onChanged: () => void }) {
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState(goal.target_date ?? "");
  const uid = useId();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const row = useRef<HTMLLIElement>(null);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await run();
      setMoving(false);
      setConfirmDelete(false);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const reached = goal.status === "achieved";
  return (
    // One row per goal (fix/you-subpages-style): the name, the progress and its
    // text; Pause, the date and Remove live in the row's ⋯ menu.
    <li ref={row} id={`goal-${goal.id}`} aria-label={goalTitle(goal)} className="scroll-mt-20 py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="section-label min-w-0 self-center [overflow-wrap:anywhere]">
          {goal.kind === "climb_grade" && (
            <span className="mr-2 inline-flex align-middle">
              <GradeDot grade={goal.grade} size={12} />
            </span>
          )}
          {goalTitle(goal)}
          {goal.status === "paused" && <span className="ml-2 font-medium text-ink-muted">Paused</span>}
        </p>
        {!reached && !goal.overdue && !moving && (
          <RowMenu
            label={`More: ${goalTitle(goal)}`}
            items={[
              {
                label: goal.status === "paused" ? "Resume" : "Pause",
                disabled: busy,
                onSelect: () => act(() => changeGoal(goal.id, { status: goal.status === "paused" ? "active" : "paused" })),
              },
              { label: goal.target_date ? "Move date" : "Add a date", disabled: busy, onSelect: () => setMoving(true) },
              { label: "Remove", disabled: busy, onSelect: () => setConfirmDelete(true) },
            ]}
          />
        )}
      </div>

      {goal.kind === "climb_grade" ? <GradeSteps goal={goal} /> : <PaceBar goal={goal} />}

      {reached && goal.achieved_on && (
        <p className="mt-2 inline-flex items-center gap-1 font-medium text-accent">
          <CheckIcon size={18} /> Reached {shortDate(goal.achieved_on)}
        </p>
      )}

      {goal.overdue && !moving && (
        <div className="mt-3">
          <p>The date has passed. Keep the goal, move the date, or let it go.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => act(() => changeGoal(goal.id, { target_date: null }))}>
              Keep it
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setMoving(true)}>
              Move the date
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => act(() => changeGoal(goal.id, { status: "dropped" }))}>
              Let it go
            </Button>
          </div>
        </div>
      )}

      {moving && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 basis-56">
            <label htmlFor={`${uid}-date`} className={LABEL}>
              New date
            </label>
            <DateInput id={`${uid}-date`} value={date} onChange={setDate} optional />
          </div>
          {/* An empty date saves the goal without one (Clear, then Save). */}
          <Button disabled={busy} onClick={() => act(() => changeGoal(goal.id, { target_date: date || null }))}>
            Save date
          </Button>
          <Button variant="text" onClick={() => setMoving(false)}>
            Cancel
          </Button>
        </div>
      )}

      {confirmDelete && (
        <div className="mt-3">
          <ConfirmDelete
            title="Remove goal"
            question="Remove this goal? Its history stays in your sessions."
            confirmLabel="Remove"
            busy={busy}
            error={error}
            onDelete={() => act(() => deleteGoal(goal.id))}
            onKeep={() => {
              setConfirmDelete(false);
              row.current?.querySelector<HTMLElement>("[aria-haspopup=menu]")?.focus();
            }}
          />
        </div>
      )}
      {error && !confirmDelete && <FormError className="mt-3">{error}</FormError>}
    </li>
  );
}

export function AddGoalForm({
  onAdded,
  onCancel,
  initialKind = "climb_grade",
}: {
  onAdded: () => void;
  onCancel: () => void;
  /** Preselected by the Dashboard's sport filter (#46). */
  initialKind?: GoalKind;
}) {
  const [kind, setKind] = useState<GoalKind>(initialKind);
  const [grade, setGrade] = useState<Grade>("red");
  // Where the grade is: a gym's colours ("gym:<id>") or the V-scale (#99).
  // Before the gyms load, "My gym"'s colours (the backend's default gym).
  const [gymList, setGymList] = useState<Gym[]>([]);
  const [where, setWhere] = useState<string>("default");
  useEffect(() => {
    const ctrl = new AbortController();
    getGyms(ctrl.signal)
      .then(({ gyms, last_gym_id }) => {
        setGymList(gyms.filter((g) => !g.archived));
        const start = startGym(gyms, last_gym_id);
        if (start) {
          setWhere(`gym:${start.id}`);
          const names = activeColours(start).map((c) => c.name);
          setGrade((g) => (names.includes(g) ? g : names[Math.floor(names.length / 2)] ?? g));
        }
      })
      .catch(() => {}); // keep My gym's colours
    return () => ctrl.abort();
  }, []);
  const gym = gymList.find((g) => `gym:${g.id}` === where);
  const gradeOptions: string[] =
    where === "v" ? V_GRADES : gym ? activeColours(gym).map((c) => c.name) : [...GRADES];
  const [mode, setMode] = useState<"send" | "flash">("send");
  const [band, setBand] = useState<DistanceBand>("7_to_15km");
  const [pace, setPace] = useState("");
  const [date, setDate] = useState("");
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = `${FIELD} mt-1`;
  const target = parsePace(pace);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const input: GoalInput | null =
      kind === "climb_grade"
        ? {
            kind,
            grade,
            climb_mode: mode,
            target_date: date || null,
            ...(where === "v" ? { grade_system: "v" as const } : gym ? { grade_system: "gym" as const, gym_id: gym.id } : {}),
          }
        : target !== null
          ? { kind, band, target_pace: Math.round(target * 100) / 100, target_date: date || null }
          : null;
    if (!input) return;
    setBusy(true);
    setError(null);
    try {
      await addGoal(input);
      onAdded();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't add the goal.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 border-y border-line py-4" noValidate>
      <Segmented
        label="Goal type"
        value={kind}
        onChange={setKind}
        options={[
          { value: "climb_grade", label: "Climbing grade" },
          { value: "run_pace", label: "Running pace" },
        ]}
      />

      {kind === "climb_grade" ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
          {gymList.length > 0 && (
            <label className="section-label col-span-full">
              Grades from
              <select
                value={where}
                onChange={(e) => {
                  const next = e.target.value;
                  setWhere(next);
                  const g = gymList.find((x) => `gym:${x.id}` === next);
                  const names = next === "v" ? V_GRADES : g ? activeColours(g).map((c) => c.name) : [];
                  if (!names.includes(grade)) setGrade(names[Math.floor(names.length / 2)] ?? grade);
                }}
                className={field}
              >
                {gymList.map((g) => (
                  <option key={g.id} value={`gym:${g.id}`}>
                    {g.name}
                  </option>
                ))}
                <option value="v">V-scale (any gym or outdoors)</option>
              </select>
            </label>
          )}
          <label className="section-label">
            Grade
            <select value={grade} onChange={(e) => setGrade(e.target.value)} className={`${field} capitalize`}>
              {gradeOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="section-label">
            How
            <select value={mode} onChange={(e) => setMode(e.target.value as "send" | "flash")} className={field}>
              <option value="send">Send it</option>
              <option value="flash">Flash it</option>
            </select>
          </label>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
          <label className="section-label">
            Distance
            <select value={band} onChange={(e) => setBand(e.target.value as DistanceBand)} className={field}>
              {DISTANCE_BANDS.map((b) => (
                <option key={b} value={b}>
                  {BAND_LABELS[b]}
                </option>
              ))}
            </select>
          </label>
          <label className="section-label">
            Pace (min/km)
            <input value={pace} onChange={(e) => setPace(e.target.value)} inputMode="decimal" placeholder="5:00" className={field} />
          </label>
        </div>
      )}

      <div>
        <label htmlFor={`${uid}-by`} className="section-label">
          By <span className="normal-case tracking-normal">(optional)</span>
        </label>
        <DateInput id={`${uid}-by`} value={date} onChange={setDate} optional className="mt-1" />
      </div>

      {error && <FormError>{error}</FormError>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || (kind === "run_pace" && target === null)} className="flex-1">
          {busy ? "Adding…" : "Add goal"}
        </Button>
        <Button variant="text" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type GoalKind = Goal["kind"];

/** The goal kind that belongs to each sport filter (#46); All shows every kind. */
// Strength and Other (#100) have no goal kind yet: their filter shows no goals.
const FILTER_KIND: Record<Exclude<SportFilter, "all">, GoalKind | null> = {
  running: "run_pace",
  climbing: "climb_grade",
  strength: null,
  other: null,
};

const EMPTY_TEXT: Record<SportFilter, string> = {
  all: "Something to aim for, like a grade or a pace. Optional, and you can change it any time.",
  running: "No running goal yet. A pace on a distance you run often works well. Optional.",
  climbing: "No climbing goal yet. A grade to send or flash works well. Optional.",
  strength: "Goals for strength training aren't available yet.",
  other: "Goals for other training aren't available yet.",
};

/** The Goals section at the top of the Dashboard. Goals the user let go are
 *  hidden; with a sport filter (#46) only that sport's goals show. The
 *  Dashboard passes `initialGoals` from its own load, so they show at once;
 *  without them the section fetches the goals itself. */
export function GoalsSection({
  sport = "all",
  initialGoals = null,
}: {
  sport?: SportFilter;
  initialGoals?: Goal[] | null;
}) {
  const [goals, setGoals] = useState<Goal[] | null>(initialGoals);
  const hadInitial = useRef(initialGoals !== null);
  // The Dashboard first gives the saved goals, and then the new ones.
  const [given, setGiven] = useState(initialGoals);
  if (given !== initialGoals) {
    setGiven(initialGoals);
    if (initialGoals) setGoals(initialGoals);
  }
  const [adding, setAdding] = useState(false);
  // The form has closed: without it the page is shorter, and what is below the goals would be on the
  // screen. The goals come back into view, and the focus goes to them, since the button is gone.
  const justClosed = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!justClosed.current) return; // also not when Next shows a page again that was left
    justClosed.current = false;
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView?.({ block: "nearest" });
  }, [adding]);
  function close() {
    setAdding(false);
    justClosed.current = true;
  }

  const load = useCallback((signal?: AbortSignal) => {
    getGoals(signal)
      .then(setGoals)
      .catch(() => {
        if (!signal?.aborted) setGoals(null);
      });
  }, []);

  useEffect(() => {
    if (hadInitial.current) return;
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Coach's goal line links to /dashboard#goal-<id> (#83). The cards render
  // after the goals load, too late for the browser's own jump, so scroll here.
  const loaded = goals !== null;
  useEffect(() => {
    if (!loaded || !window.location.hash.startsWith("#goal-")) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [loaded]);

  const kind = sport === "all" ? null : FILTER_KIND[sport];
  // A goal opened from Coach's goal line stays visible whatever the filter.
  const linked = goals !== null ? window.location.hash.match(/^#goal-(\d+)$/)?.[1] : undefined;
  const shown = (goals ?? []).filter(
    (g) => g.status !== "dropped" && (sport === "all" || g.kind === kind || String(g.id) === linked),
  );
  return (
    <section aria-labelledby="goals-title" className="border-t border-line-strong">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 id="goals-title" ref={title} tabIndex={-1} className="section-label scroll-my-4 outline-none">
          Goals
        </h2>
        {!adding && (
          <Button variant="text" onClick={() => setAdding(true)} className="-mr-3">
            <PlusIcon size={16} /> Add a goal
          </Button>
        )}
      </div>
      {adding && (
        <AddGoalForm
          // A new form per filter, so the preselected kind follows it.
          key={sport}
          initialKind={kind ?? undefined}
          onCancel={close}
          onAdded={() => {
            close();
            load();
          }}
        />
      )}
      {shown.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {shown.map((g) => (
            <GoalCard key={g.id} goal={g} onChanged={() => load()} />
          ))}
        </ul>
      )}
      {goals !== null && shown.length === 0 && !adding && (
        <p className="text-ink-muted">{EMPTY_TEXT[sport]}</p>
      )}
    </section>
  );
}
