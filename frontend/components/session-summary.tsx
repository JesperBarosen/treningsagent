"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getPlans, type Plan, type Session } from "@/lib/api";
import { SENSITIVE } from "@/lib/discreet";
import { formatPace, sessionSummary, sportName } from "@/lib/format";
import { winsFor } from "@/lib/wins";
import { CheckIcon } from "./icons";
import { Figures } from "./figures";
import { PlanLinkNotice } from "./plan-link-notice";
import { Button } from "./states";

// The summary after a session (redesign 2026-11-30, Summary.dc.html, without
// photos): the day, what it was, its numbers, and the wins against earlier
// sessions and for the plan. Shown on the Log page right after a save, where
// the plan question ("Was this Thursday's Easy run?") also lives.

type Stat = { value: string; unit: string };

function time(min: number): Stat {
  if (min < 60) return { value: String(min), unit: "min" };
  return { value: `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`, unit: "h:min" };
}

export function summaryStats(s: Session): Stat[] {
  const out: Stat[] = [];
  if (s.distance_km) out.push({ value: String(Number(s.distance_km.toFixed(2))), unit: "km" });
  if (s.sport === "running" && s.distance_km) out.push({ value: formatPace(s.duration_min / s.distance_km), unit: "/km" });
  out.push(time(s.duration_min));
  const climbs = s.climbs ?? [];
  if (climbs.length > 0) out.push({ value: `${climbs.filter((c) => c.sent).length}/${climbs.length}`, unit: "sent" });
  if (out.length < 3) out.push({ value: String(s.effort), unit: "effort" });
  return out.slice(0, 3);
}

function dayLine(s: Session): string {
  const d = new Date(`${s.date}T00:00:00Z`)
    .toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .replace(",", "");
  return s.plan_link?.linked ? `${d} · planned · done` : `${d} · logged`;
}

export function SessionSummary({
  session,
  history,
  today,
  onAnother,
}: {
  session: Session;
  /** Earlier sessions to compare with (the last 8 weeks). */
  history: Session[];
  today: string;
  onAnother: () => void;
}) {
  // The plan after the save, so this session counts in its week.
  const [plan, setPlan] = useState<Plan | null>(null);
  const [link, setLink] = useState(session.plan_link);
  useEffect(() => {
    const ctrl = new AbortController();
    getPlans(ctrl.signal)
      .then((r) => setPlan(r.current))
      .catch(() => {}); // no plan wins, the rest still shows
    return () => ctrl.abort();
  }, [link]);

  const shown = { ...session, plan_link: link };
  const wins = winsFor(shown, history, plan, today);
  const title = link?.linked?.title ?? sportName(session);

  return (
    <section aria-labelledby="summary-title" className="mt-4 flex flex-col gap-5" data-testid="session-summary">
      <div>
        <p className="label-caps text-accent">{dayLine(shown)}</p>
        <h2 id="summary-title" className="mt-1 text-[2rem] leading-tight font-extrabold tracking-tight text-balance">
          {title}
        </h2>
        <p role="status" className="sr-only">
          Logged: {sessionSummary(session)}.
        </p>
      </div>

      <dl {...SENSITIVE} className="grid grid-cols-3 gap-2">
        {summaryStats(session).map((st) => (
          <div key={st.unit} className="flex flex-col-reverse">
            <dt className="label-caps">{st.unit}</dt>
            <dd className="text-[2rem] leading-tight font-bold tracking-tight tabular-nums">
              <Figures>{st.value}</Figures>
            </dd>
          </div>
        ))}
      </dl>

      {wins.length > 0 && (
        <section aria-labelledby="wins-title">
          <h3 id="wins-title" className="text-meta text-ink-muted">
            Wins
          </h3>
          <ul className="mt-1.5 divide-y divide-line border-y border-line">
            {wins.map((w) => (
              <li key={w} className="flex min-h-12 items-center gap-3 py-2 text-[0.9375rem]">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-accent" aria-hidden="true">
                  <CheckIcon size={14} strokeWidth={3} />
                </span>
                {w}
              </li>
            ))}
          </ul>
        </section>
      )}

      <PlanLinkNotice key={session.id} sessionId={session.id} link={session.plan_link} onChange={(_, next) => setLink(next)} />

      <div className="flex gap-2.5">
        <Link
          href="/"
          className="inline-flex min-h-12 flex-1 items-center justify-center rounded-md bg-accent px-5 text-[0.9375rem] font-bold text-on-accent"
        >
          Done
        </Link>
        <Button variant="ghost" onClick={onAnother} className="flex-1 border border-control">
          Log another
        </Button>
      </div>
      <Link href="/sessions" className="-mt-2 inline-flex min-h-11 items-center self-start text-sm font-bold text-accent">
        See sessions
      </Link>
    </section>
  );
}
