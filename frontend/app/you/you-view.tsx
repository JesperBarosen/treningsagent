"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { BigNumber, BigTitle } from "@/components/big-number";
import { coachGoal, goalWhat } from "@/components/goals-panel";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { SettingRow } from "@/components/setting-row";
import { Button, ButtonLink, Skeleton } from "@/components/states";
import { getExercises, getGoals, getGyms, getPause, getProgression, getResearchRules, getTemplates, type Goal } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, todayIso } from "@/lib/format";
import { DEFAULT_PALETTE, PALETTES, readAppPalette, subscribeAppPalette } from "@/lib/palettes";
import { daysUntil } from "@/lib/today";
import { currentUserName } from "@/lib/user-name";
import { lastWeekStart } from "@/lib/week-review";

type Goals = { kind: "loading" } | { kind: "error" } | { kind: "ready"; goal: Goal | null };
/** What a row holds now. An extra: a row whose number did not load is still a row. */
type Values = { pace?: string; week?: string; rules?: string; gyms?: string; exercises?: string; forms?: string; onBreak?: boolean };

/** The goal the days are counted to: the nearest date ahead, else one that has passed. */
function datedGoal(goals: Goal[], today: string): Goal | null {
  const dated = goals.filter((g) => g.target_date);
  return coachGoal(dated.filter((g) => g.target_date! >= today)) ?? coachGoal(dated);
}

const live = (rows: { archived: boolean }[]) => String(rows.filter((r) => !r.archived).length);

/** You: the days to the goal, and the way to everything the user sets. Each row
 *  says what it holds now, so most visits need no tap at all. */
export function YouView() {
  const [name, setName] = useState<string | null>(null);
  const [goals, setGoals] = useState<Goals>({ kind: "loading" });
  const [values, setValues] = useState<Values>({});
  const palette = useSyncExternalStore(subscribeAppPalette, readAppPalette, () => DEFAULT_PALETTE);

  const loadGoals = useCallback((signal?: AbortSignal) => {
    getGoals(signal)
      .then((g) => setGoals({ kind: "ready", goal: datedGoal(g, todayIso()) }))
      .catch(() => {
        if (!signal?.aborted) setGoals({ kind: "error" });
      });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    const { signal } = ctrl;
    loadGoals(signal);
    void currentUserName().then(setName);
    const fill = <T,>(from: Promise<T>, read: (r: T) => Values) => {
      from
        .then((r) => {
          const some = read(r);
          if (!signal.aborted) setValues((v) => ({ ...v, ...some }));
        })
        .catch(() => {});
    };
    fill(getProgression(8, signal), ({ running }) => {
      const pace = running.trends.pace_min_per_km.recent;
      const km = running.weekly.find((w) => w.week_start === lastWeekStart())?.distance_km;
      return { pace: pace ? `${formatPace(pace)} per km` : undefined, week: km ? `${nf.format(km)} km` : undefined };
    });
    fill(getResearchRules(signal), (r) => ({ rules: String(Object.keys(r.rules).length) }));
    fill(getGyms(signal), (r) => ({ gyms: live(r.gyms) }));
    fill(getExercises(signal), (r) => ({ exercises: live(r.exercises) }));
    fill(getTemplates(signal), (r) => ({ forms: live(r.templates) }));
    fill(getPause(signal), (r) => ({ onBreak: r.active !== null }));
    return () => ctrl.abort();
  }, [loadGoals]);

  return (
    <div className="flex flex-col gap-6 pb-12">
      <div>
        <PageHeader
          title={
            name ? (
              <>
                <span className="sr-only">You,</span> {name}
              </>
            ) : (
              "You"
            )
          }
        />
        <div className="mt-3">
          <Lead
            goals={goals}
            onRetry={() => {
              setGoals({ kind: "loading" });
              loadGoals();
            }}
          />
        </div>
      </div>

      <Group label="Training">
        <SettingRow href="/dashboard" label="Dashboard" value={values.pace} sensitive />
        <SettingRow href="/review" label="Your week" value={values.week} sensitive />
        <SettingRow href="/you/profile" label="Training profile" />
        <SettingRow href="/you/rules" label="Plan rules" value={values.rules} />
        <SettingRow href="/you/notes" label="What the coach remembers" />
      </Group>
      <Group label="Logging">
        <SettingRow href="/gyms" label="Gyms" value={values.gyms} />
        <SettingRow href="/exercises" label="Exercises" value={values.exercises} />
        <SettingRow href="/templates" label="Log forms" value={values.forms} />
      </Group>
      <Group label="App">
        <SettingRow href="/you/colours" label="Colours" value={PALETTES.find((p) => p.id === palette)?.name} />
        <SettingRow href="/account" label="Account" />
        <SettingRow href="/you/break" label={values.onBreak ? "Your break" : "Take a break"} value={values.onBreak && "On now"} />
      </Group>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode[] }) {
  return (
    <LineSection label={label} side>
      {/* The first row's name stands level with the label. */}
      <ul className="-mt-3 divide-y divide-line">
        {children.map((row, i) => (
          <li key={i}>{row}</li>
        ))}
      </ul>
    </LineSection>
  );
}

/** The days to the goal, or what there is to say instead of a number. */
function Lead({ goals, onRetry }: { goals: Goals; onRetry: () => void }) {
  if (goals.kind === "loading") return <div aria-label="Loading your goal"><Skeleton className="h-36 w-2/3" /></div>;
  if (goals.kind === "error") {
    return (
      <div role="alert">
        <BigTitle as="p">Your goal did not load</BigTitle>
        <Button variant="outline" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  const { goal } = goals;
  const days = goal?.target_date ? daysUntil(goal.target_date, todayIso()) : null;
  if (!goal || days === null) {
    return (
      <>
        <BigTitle as="p">No goal with a date yet</BigTitle>
        <p className="mt-2 text-lg text-ink-muted">With one, the days to it stand here.</p>
        <ButtonLink variant="text" href="/dashboard" className="-ml-3">
          Set a goal on the Dashboard
        </ButtonLink>
      </>
    );
  }
  const what = <span {...SENSITIVE}>{goalWhat(goal)}</span>;
  if (days > 0) {
    return (
      <div className="-ml-1">
        <BigNumber value={String(days)} caption={<span className="block pl-1">{days === 1 ? "day" : "days"} to your goal: {what}</span>} />
      </div>
    );
  }
  return (
    <>
      <BigTitle as="p">{days === 0 ? "Your goal is today" : "The date of your goal has passed"}</BigTitle>
      <p className="mt-2 text-lg text-ink-muted">{what}</p>
      <ButtonLink variant="text" href="/dashboard" className="-ml-3">
        See it on the Dashboard
      </ButtonLink>
    </>
  );
}
