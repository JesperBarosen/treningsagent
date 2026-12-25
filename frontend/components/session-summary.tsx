"use client";

import { useEffect, useState } from "react";
import { getPlans, getSessions, type Plan, type Session } from "@/lib/api";
import { SENSITIVE, REVEAL_UNIT } from "@/lib/discreet";
import { formatPace, parseDay, sessionSummary, shortDate, sportName, weekStart } from "@/lib/format";
import { longDay, oneDecimal, shortTime, weekByDay, type Unit } from "@/lib/plan-numbers";
import { nextUp, shortDay } from "@/lib/today";
import { winsFor } from "@/lib/wins";
import { Bars } from "./bars";
import { BigNumber } from "./big-number";
import { CheckIcon } from "./icons";
import { Moment, MomentFacts, Scene } from "./moment";
import { PlanLinkNotice } from "./plan-link-notice";
import { Button, ButtonLink, Skeleton } from "./states";

// The summary after a session: what it was, the week it is part of, what it did
// better than the ones before, and what comes next. It is the last scene after a
// run (app/session/live-view.tsx) and what the Log page shows after a save.

/** The number that leads: a run's kilometres, else the minutes. */
export function summaryLead(s: Session): { value: string; unit: Unit } {
  return s.sport === "running" && s.distance_km
    ? { value: String(Number(s.distance_km.toFixed(2))), unit: "km" }
    : { value: String(s.duration_min), unit: "minutes" };
}

/** The numbers under it, only the ones the session has. */
export function summaryFacts(s: Session): { value: string; label: string }[] {
  const facts: { value: string; label: string }[] = [];
  if (summaryLead(s).unit === "km") {
    facts.push(
      s.duration_min < 60 ? { value: String(s.duration_min), label: "minutes" } : { value: shortTime(s.duration_min), label: "time" },
      { value: formatPace(s.duration_min / s.distance_km!), label: "per km" },
    );
  }
  const climbs = s.climbs ?? [];
  if (climbs.length > 0) facts.push({ value: `${climbs.filter((c) => c.sent).length} of ${climbs.length}`, label: "sent" });
  facts.push({ value: String(s.effort), label: "effort" });
  return facts;
}

type Loaded = { plan: Plan | null; sessions: Session[] };

/** The plan and the last 8 weeks after the save, so this session counts in its week. */
function useWeek(session: Session, again: unknown) {
  const [week, setWeek] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([getPlans(ctrl.signal), getSessions(56, ctrl.signal)])
      .then(([{ current }, sessions]) => {
        setWeek({ plan: current, sessions: [...sessions.filter((s) => s.id !== session.id), session] });
        setFailed(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [session, again, attempt]);
  return { week, failed, retry: () => (setFailed(false), setAttempt((n) => n + 1)) };
}

export function SummaryScene({ session, today, replaces = true, onAnother }: { session: Session; today: string; replaces?: boolean; onAnother: () => void }) {
  const [link, setLink] = useState(session.plan_link);
  const { week, failed, retry } = useWeek(session, link);
  const lead = summaryLead(session);
  const wins = week ? winsFor({ ...session, plan_link: link }, week.sessions, week.plan, today) : [];
  const following = week && nextUp(week.plan, today);

  return (
    <Scene title={`${link?.linked?.title ?? sportName(session)}, done`} aside={shortDay(session.date)} replaces={replaces} testId="session-summary">
      <p role="status" className="sr-only">
        Logged: {sessionSummary(session)}.
      </p>
      <div {...REVEAL_UNIT} className="pt-3">
        <BigNumber size="full" value={lead.value} unit={lead.unit === "km" ? "km" : undefined} caption={lead.unit === "minutes" ? "minutes" : undefined} />
      </div>
      <div className="pt-3">
        <MomentFacts facts={summaryFacts(session)} />
      </div>

      {week ? (
        <Week session={session} week={week} today={today} unit={lead.unit} />
      ) : failed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-x-3 border-t border-line-strong pt-3">
          <p className="text-[1.0625rem]">Couldn&apos;t load your week.</p>
          <Button variant="text" className="-mr-3" onClick={retry}>
            Try again
          </Button>
        </div>
      ) : (
        <div role="status" aria-label="Loading your week" className="flex h-52 flex-col gap-3 border-t border-line-strong pt-4">
          <Skeleton className="h-12 w-1/2 opacity-50" />
          <Skeleton className="flex-1 opacity-50" />
        </div>
      )}

      {wins.length > 0 && (
        <section aria-labelledby="wins-title" className="border-t border-line-strong pt-3">
          <h2 id="wins-title" className="section-label">
            Wins
          </h2>
          <ul {...SENSITIVE} className="mt-1 divide-y divide-line">
            {wins.map((w) => (
              <li key={w} className="flex min-h-12 items-center gap-3 py-2 text-[1.0625rem]">
                <CheckIcon size={18} className="shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{w}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-auto flex flex-col gap-3 pt-3">
        <PlanLinkNotice key={session.id} sessionId={session.id} link={session.plan_link} onChange={(_, next) => setLink(next)} />
        {following && (
          <p {...SENSITIVE} className="text-lg [overflow-wrap:anywhere]">
            {following}
          </p>
        )}
        <div className="-mx-3 flex flex-wrap justify-between">
          <Button variant="text" onClick={onAnother}>
            Log another
          </Button>
          <ButtonLink href="/sessions" variant="text">
            See sessions
          </ButtonLink>
        </div>
      </div>
      {/* In view from the start, on the colour that the level has at the bottom. */}
      <div className="sticky bottom-0 -mx-5 -mb-[max(1.5rem,env(safe-area-inset-bottom))] bg-level-deep px-5 pt-3 md:mask-x-from-[calc(100%-1.25rem)] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <ButtonLink href="/" className="w-full">
          Done
        </ButtonLink>
      </div>
    </Scene>
  );
}

function Week({ session, week, today, unit }: { session: Session; week: Loaded; today: string; unit: Unit }) {
  const w = weekByDay(week.plan, week.sessions, session.date, today, unit);
  const monday = weekStart(session.date);
  const when = monday === weekStart(today) ? "this week" : `in the week of ${shortDate(monday)}`;
  const rest = `${w.planned ? `of ${oneDecimal(w.planned)} ` : ""}${unit} ${when}`;
  return (
    <section aria-label={unit === "km" ? "Kilometres this week" : "Minutes this week"} {...REVEAL_UNIT} className="border-t border-line-strong pt-3">
      <p {...SENSITIVE}>
        <span data-large="" className="text-[3.5rem] leading-none font-light tracking-[-0.045em]">
          {oneDecimal(w.done)}
        </span>{" "}
        <span className="text-lg">{rest}</span>
      </p>
      <div className="mt-3">
        <Bars
          label={unit === "km" ? "Kilometres a day" : "Minutes a day"}
          unit={unit}
          number={null}
          height={104}
          sport={session.sport === "climbing" ? "climbing" : "running"}
          chosen={w.days.findIndex((d) => d.date === session.date)}
          bars={w.days.map((d) => ({
            key: d.date,
            label: parseDay(d.date).toLocaleDateString("en-GB", { weekday: "narrow" }),
            name: longDay(d.date),
            value: d.done,
            text: oneDecimal(d.done),
            // A day that is trained and still has something planned: both together are its plan.
            plan: d.ahead ? { value: d.done + d.ahead, text: oneDecimal(d.done + d.ahead) } : undefined,
          }))}
        />
      </div>
    </section>
  );
}

/** The same on its own, for the Log page. */
export function SessionSummary(props: { session: Session; today: string; onAnother: () => void }) {
  return (
    <Moment full level={1}>
      <SummaryScene {...props} />
    </Moment>
  );
}
