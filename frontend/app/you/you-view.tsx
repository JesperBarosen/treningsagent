"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { BigNumber, BigTitle } from "@/components/big-number";
import { coachGoal, goalWhat } from "@/components/goals-panel";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { SavedNote } from "@/components/saved-note";
import { SettingRow } from "@/components/setting-row";
import { Button, ButtonLink, Skeleton } from "@/components/states";
import { getExercises, getGoals, getGyms, getPause, getProgression, getResearchRules, getTemplates, type Goal, type Progression } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { formatPace, nf, todayIso } from "@/lib/format";
import { DEFAULT_PALETTE, PALETTES, readAppPalette, subscribeAppPalette } from "@/lib/palettes";
import { READS } from "@/lib/saved-reads";
import { daysUntil } from "@/lib/today";
import { useReads } from "@/lib/use-reads";
import { currentUserName } from "@/lib/user-name";
import { lastWeekStart } from "@/lib/week-review";

type Goals = { kind: "loading" } | { kind: "error" } | { kind: "ready"; goal: Goal | null };
/** What the rows hold now. Extras: a row whose number did not load is still a row. */
const YOU_READS = {
  goals: { path: READS.goals, get: (signal: AbortSignal) => getGoals(signal) },
  progression: { path: READS.progression, get: (signal: AbortSignal) => getProgression(8, signal) },
  rules: { path: READS.rules, get: (signal: AbortSignal) => getResearchRules(signal) },
  gyms: { path: READS.gyms, get: (signal: AbortSignal) => getGyms(signal) },
  exercises: { path: READS.exercises, get: (signal: AbortSignal) => getExercises(signal) },
  templates: { path: READS.templates, get: (signal: AbortSignal) => getTemplates(signal) },
  pause: { path: READS.pause, get: (signal: AbortSignal) => getPause(signal) },
};
type Values = { [K in keyof typeof YOU_READS]: Awaited<ReturnType<(typeof YOU_READS)[K]["get"]>> };
const EACH = { each: true };

/** The usual pace, and last week's distance. */
function runs({ running }: Progression): { pace?: string; week?: string } {
  const pace = running.trends.pace_min_per_km.recent;
  const km = running.weekly.find((w) => w.week_start === lastWeekStart())?.distance_km;
  return { pace: pace ? `${formatPace(pace)} per km` : undefined, week: km ? `${nf.format(km)} km` : undefined };
}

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
  const { values, failed, age, retry } = useReads<Values>(YOU_READS, EACH);
  const goals: Goals = values.goals
    ? { kind: "ready", goal: datedGoal(values.goals, todayIso()) }
    : { kind: failed.goals ? "error" : "loading" };
  const { pace, week } = values.progression ? runs(values.progression) : {};
  const onBreak = !!values.pause && values.pause.active !== null;
  const palette = useSyncExternalStore(subscribeAppPalette, readAppPalette, () => DEFAULT_PALETTE);

  useEffect(() => {
    void currentUserName().then(setName);
  }, []);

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
        <SavedNote age={age} />
        <div className="mt-3">
          <Lead
            goals={goals}
            onRetry={() => void retry()}
          />
        </div>
      </div>

      <Group label="Training">
        <SettingRow href="/dashboard" label="Dashboard" value={pace} sensitive />
        <SettingRow href="/review" label="Your week" value={week} sensitive />
        <SettingRow href="/you/profile" label="Training profile" />
        <SettingRow href="/you/rules" label="Plan rules" value={values.rules && String(Object.keys(values.rules.rules).length)} />
        <SettingRow href="/you/notes" label="What the coach remembers" />
      </Group>
      <Group label="Logging">
        <SettingRow href="/gyms" label="Gyms" value={values.gyms && live(values.gyms.gyms)} />
        <SettingRow href="/exercises" label="Exercises" value={values.exercises && live(values.exercises.exercises)} />
        <SettingRow href="/templates" label="Log forms" value={values.templates && live(values.templates.templates)} />
      </Group>
      <Group label="App">
        <SettingRow href="/you/colours" label="Colours" value={PALETTES.find((p) => p.id === palette)?.name} />
        <SettingRow href="/account" label="Account" />
        <SettingRow href="/you/break" label={onBreak ? "Your break" : "Take a break"} value={onBreak && "On now"} />
        <SettingRow href="/you/feedback" label="Send feedback" />
        <SettingRow href="/privacy" label="Privacy" />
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
