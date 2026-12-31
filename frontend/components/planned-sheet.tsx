"use client";

import Link from "@/components/app-link";
import type { PlannedSession } from "@/lib/api";
import { isDemo } from "@/lib/demo/mode";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { underWayText, useUnderWay } from "@/lib/live-session";
import { sessionAmount } from "@/lib/plan-numbers";
import { LOGGABLE, targetText } from "@/lib/plans";
import { shortDay } from "@/lib/today";
import { BigNumber } from "./big-number";
import { LongText } from "./long-text";
import { BottomSheet } from "./bottom-sheet";
import { Button, ButtonLink } from "./states";

const STATE: Record<NonNullable<PlannedSession["state"]>, string> = {
  done: "done",
  today: "planned",
  upcoming: "planned",
  not_done: "not done",
  skipped: "skipped",
  paused: "paused",
};

/** One session of the plan, opened from its line on Plan or in Today's Coming
 *  up: the whole target, what was logged for it, and what can be done with it.
 *  A proposed plan passes no actions, and the sheet only shows the session. */
export function PlannedSheet({
  session: s,
  onClose,
  onStart,
  onLog,
  onWhy,
}: {
  session: PlannedSession | null;
  onClose: () => void;
  /** Start session, for today's. Carry on while a session is under way. */
  onStart?: (s: PlannedSession, button: HTMLElement) => void;
  onLog?: (s: PlannedSession) => void;
  onWhy?: (s: PlannedSession) => void;
}) {
  return (
    <BottomSheet
      open={s !== null}
      onClose={onClose}
      title={s?.title ?? ""}
      subtitle={s ? `${shortDay(s.date)} · ${s.status === "skipped" ? "skipped" : STATE[s.state ?? "upcoming"]}` : undefined}
    >
      {s && <Content s={s} onStart={onStart} onLog={onLog} onWhy={onWhy} />}
    </BottomSheet>
  );
}

function Content({
  s,
  onStart,
  onLog,
  onWhy,
}: {
  s: PlannedSession;
  onStart?: (s: PlannedSession, button: HTMLElement) => void;
  onLog?: (s: PlannedSession) => void;
  onWhy?: (s: PlannedSession) => void;
}) {
  const underWay = useUnderWay();
  const amount = sessionAmount(s);
  const target = targetText(s.target ?? {});
  const canLog = onLog && s.id != null && s.status !== "skipped" && LOGGABLE.includes(s.state ?? "upcoming");
  const canStart = canLog && onStart && s.state === "today";
  return (
    <>
      <div {...REVEAL_UNIT}>
        {amount && <BigNumber size="section" value={amount.value} unit={amount.unit} />}
        {target ? (
          <div className="mt-2">
            <LongText text={target} before={s.done ? "Planned: " : undefined} className="text-ink-muted" />
          </div>
        ) : (
          !amount && <p className="text-ink-muted">The plan has no numbers for it.</p>
        )}
      </div>
      {s.done && s.done.duration_min != null && (
        <Link href="/sessions" {...SENSITIVE} className="inline-flex min-h-11 items-center self-start underline decoration-control underline-offset-[5px]">
          Logged: {s.done.duration_min} min · effort {s.done.effort}
          {s.done.distance_km ? ` · ${s.done.distance_km} km` : ""}
        </Link>
      )}
      {canStart && (
        <div>
          {underWay && <p className="mb-3 text-ink-muted">{underWayText(underWay)}</p>}
          <Button className="w-full" onClick={(e) => onStart(s, e.currentTarget)}>
            {underWay ? "Carry on" : "Start session"}
          </Button>
        </div>
      )}
      {canLog && (
        <Button variant={canStart ? "outline" : "primary"} className="w-full" onClick={() => onLog(s)}>
          Log this
        </Button>
      )}
      {onWhy && (
        <div className="-mx-3 flex flex-wrap">
          <Button variant="text" onClick={() => onWhy(s)}>
            Why this session?
          </Button>
          {/* The demo has no recorded answer about a session. */}
          {!isDemo() && (
            <ButtonLink variant="text" href="/coach">
              Ask the coach
            </ButtonLink>
          )}
        </div>
      )}
    </>
  );
}
