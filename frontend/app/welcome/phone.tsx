// The phone on the landing page: the app's own parts with the demo's data, as a
// picture. Nothing in it can be tapped, and the page hides it from screen
// readers, because the text beside it says what matters.

import type { ReactNode } from "react";
import { BigNumber } from "@/components/big-number";
import { BUTTON, BUTTON_LOOK } from "@/components/button-look";
import { DayLine } from "@/components/day-line";
import { ArrowUpIcon, EyeIcon, UserIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { SportMark } from "@/components/sport-mark";
import { chipFor } from "@/lib/citations";
import { Markdown } from "@/lib/markdown";
import { longDay, longRange, oneDecimal, sessionAmount, sessionFacts, sessionNote, shortUnit, weekChange } from "@/lib/plan-numbers";
import { shortDay } from "@/lib/today";
import { ANSWER, LIMIT_KM, LONG_RUN, NEXT, PLAN, QUESTION, SESSION, STRIP, TODAY, WEEK, WEEK_SESSIONS, WEEKS } from "./sample";

/** The same five words as the app's own menu (TABS in components/nav.tsx, which
 *  can't be read here: it is code for the browser, with the sign-in library). */
const MENU = ["Today", "Plan", "Coach", "Sessions", "You"];

export function Phone() {
  return (
    <div data-phone="" aria-hidden="true">
      <div data-tilt="">
        <div data-layer="case" />
        <Screen layer="plan" menu="Plan">
          <PlanScreen />
        </Screen>
        <div data-layer="paper">
          <Paper />
        </div>
        <Screen layer="today" menu="Today">
          <TodayScreen />
        </Screen>
        <Screen layer="coach" menu="Coach">
          <CoachScreen />
        </Screen>
      </div>
    </div>
  );
}

/** One of the app's screens, 390 px wide and drawn smaller (landing.css). */
function Screen({ layer, menu, children }: { layer: string; menu: string; children: ReactNode }) {
  return (
    <div data-layer={layer}>
      <div data-screen="" className="page-ground text-ink">
        <div className="flex flex-col gap-4 px-5 pt-5">{children}</div>
        <div data-phone-menu="" className="absolute inset-x-0 bottom-0 flex h-19 items-start border-t border-line-strong bg-canvas px-2">
          {MENU.map((word) => (
            <span
              key={word}
              className={`-mt-px flex h-15 flex-auto items-center justify-center border-t-[3px] text-base ${word === menu ? "border-ink font-semibold text-ink" : "border-transparent text-ink-muted"}`}
            >
              {word}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const Header = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex min-h-11 items-center gap-4">
    <p className="min-w-0 flex-1 text-[1.0625rem] font-medium">{title}</p>
    <EyeIcon size={20} className="text-ink-muted" />
    {children}
  </div>
);

function TodayScreen() {
  const amount = sessionAmount(SESSION)!;
  return (
    <>
      <Header title={SESSION.title}>
        <span className="grid size-11 place-items-center rounded-full border border-line bg-elevated">
          <UserIcon size={20} />
        </span>
      </Header>
      <div className="-mt-1 -ml-1">
        <BigNumber size="hero" value={amount.value} caption={<span className="pl-1">{`${amount.unit}, ${longDay(TODAY)}`}</span>} />
      </div>
      <LineSection label="Today" side>
        <div className="grid grid-cols-3 gap-2">
          {sessionFacts(SESSION).map((f) => (
            <BigNumber key={f.label} size="stat" value={f.value} caption={f.label} />
          ))}
        </div>
      </LineSection>
      <span className={`${BUTTON} ${BUTTON_LOOK.primary}`}>Start session</span>
      <LineSection label="Coming up">
        <div className="-mr-5 flex overflow-hidden">
          {NEXT.map((s, i) => {
            const next = sessionAmount(s)!;
            return (
              <div key={s.id} className={`w-30 shrink-0 pr-1 ${i > 0 ? "border-l border-line pl-3" : ""}`}>
                <span className="text-meta text-ink-muted">{shortDay(s.date).split(" ").slice(0, 2).join(" ")}</span>
                <BigNumber as="span" size="row" value={next.value} unit={shortUnit(next.unit)} />
                <span className="flex items-center gap-2 font-medium">
                  <SportMark sport={s.sport} done={false} />
                  <span className="truncate">{s.title}</span>
                </span>
              </div>
            );
          })}
        </div>
      </LineSection>
      <LineSection label="This week">
        <div className="grid grid-cols-7 text-center">
          {STRIP.map((d) => (
            <div key={d.date} className={`flex flex-col items-center gap-1 rounded-md py-2 ${d.today ? "bg-elevated" : ""}`}>
              <span className="text-sm text-ink-muted">{d.weekday[0]}</span>
              <span className={`text-lg leading-6 ${d.today ? "font-semibold" : ""}`}>{d.day}</span>
              <span className="flex h-3 items-center gap-1">
                {d.marks.map((m, i) => (
                  <SportMark key={i} sport={m.sport} done={m.done} />
                ))}
              </span>
            </div>
          ))}
        </div>
      </LineSection>
    </>
  );
}

function PlanScreen() {
  const week = WEEKS[WEEK - 1];
  const most = Math.max(...WEEKS.map((w) => w.km));
  return (
    <>
      <Header title={`Week ${WEEK} of ${PLAN.weeks}`} />
      <div className="-mt-1 -ml-1">
        <BigNumber value={oneDecimal(week.km)} caption={<span className="pl-1">{`km, ${longRange(week.from, week.to)}`}</span>} />
      </div>
      <div className="flex gap-1">
        {WEEKS.map((w) => (
          <div key={w.index} className="min-w-0 flex-1 text-center">
            <div className="flex h-20 items-end">
              <div className={`w-full rounded-t-sm ${w.index === WEEK ? "bg-run" : "bg-bar"}`} style={{ height: `${(w.km / most) * 100}%` }} />
            </div>
            <span className={`text-sm ${w.index === WEEK ? "font-semibold text-ink" : "text-ink-muted"}`}>{w.index}</span>
          </div>
        ))}
      </div>
      <p className="text-ink-muted">{weekChange(WEEKS, WEEK, WEEK)}</p>
      <ul>
        {WEEK_SESSIONS.map((s) => {
          const [weekday, date] = shortDay(s.date).split(" ");
          const amount = sessionAmount(s);
          return (
            <DayLine
              key={s.id}
              day={{ weekday, date, name: longDay(s.date) }}
              sport={s.sport}
              name={s.title}
              note={sessionNote(s)}
              value={amount?.value}
              unit={amount ? shortUnit(amount.unit) : undefined}
              done={s.state === "done"}
              today={s.date === TODAY}
            />
          );
        })}
      </ul>
    </>
  );
}

/** The rule between the session and the plan, on light paper. Its words are the
 *  rule's own (backend/plans.py), and the number follows from the demo's log. */
function Paper() {
  return (
    <div data-palette-swatch="mist" data-paper="" className="page-ground flex h-full flex-col gap-3 p-6 text-ink scheme-light">
      <p className="text-base font-semibold">The research</p>
      <p className="text-2xl font-light">At most 10% longer than your longest run in the last 30 days</p>
      <p className="text-lg text-ink-muted">Frandsen 2025</p>
      <div className="mt-auto border-t border-ink pt-3">
        <BigNumber as="div" size="section" value={LIMIT_KM} unit="km" caption={`is your limit on ${longDay(LONG_RUN.date).split(" ")[0]}`} />
      </div>
    </div>
  );
}

function CoachScreen() {
  return (
    <>
      <Header title="Coach" />
      <p className="max-w-[85%] self-end rounded-bubble bg-accent-soft px-4 py-3">{QUESTION}</p>
      <div className="leading-relaxed">
        <Markdown
          lead
          text={ANSWER.reply}
          cite={(id) => (
            <span className="mx-1 inline-flex min-h-6 items-center rounded-sm bg-sunken px-2 text-xs font-semibold text-ink-muted">{chipFor(id, ANSWER.citations).cite}</span>
          )}
        />
      </div>
      <div className="absolute inset-x-0 bottom-19 bg-canvas px-5 pt-3 pb-3">
        <div className="flex min-h-13.5 items-center justify-between rounded-md border border-control px-4 text-[1.0625rem] text-ink-muted">
          Ask more <ArrowUpIcon size={22} />
        </div>
      </div>
    </>
  );
}
