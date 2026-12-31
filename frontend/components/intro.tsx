"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Sport } from "@/lib/api";
import { endIntro } from "@/lib/intro";
import { useModal } from "@/lib/use-modal";
import { CheckIcon, SportGlyph } from "./icons";
import { Wordmark } from "./logo";
import { Button } from "./states";

/** The time between one card and the next, and how long one takes. */
const STAGGER_MS = 160;

/** A card in a step's picture. The cards of a step come in one after the other, in
 *  the order things happen (DESIGN.md, "Motion"). */
function Card({ at, chat = false, className = "", children }: { at: number; /** What the user wrote. */ chat?: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={`max-w-full px-4 py-3 [@media(max-height:780px)]:py-2 transition-[opacity,scale] duration-500 ease-out-strong motion-safe:starting:scale-75 motion-safe:starting:opacity-0 ${chat ? "rounded-bubble bg-accent-soft text-xl" : "rounded-md border border-line bg-elevated"} ${className}`}
      style={{ transitionDelay: `${at * STAGGER_MS}ms` }}
    >
      {children}
    </div>
  );
}

const Number = ({ value, unit, small = false }: { value: string; unit: string; small?: boolean }) => (
  <p className={`${small ? "text-[2.5rem]" : "text-[4.5rem] [@media(max-height:780px)]:text-[2.75rem]"} leading-[1.05] font-light tracking-[-0.04em]`}>
    {value}
    <span className="pl-1 text-lg font-normal tracking-normal text-ink-muted">{unit}</span>
  </p>
);

const WEEK: { sport: Sport; ink: string; value: string; unit: string; name: string }[] = [
  { sport: "climbing", ink: "text-climb", value: "90", unit: "min", name: "Bouldering, Tuesday" },
  { sport: "running", ink: "text-run", value: "6", unit: "km", name: "Easy run, Wednesday" },
  { sport: "strength", ink: "text-ink-muted", value: "40", unit: "min", name: "Strength, Friday" },
  { sport: "running", ink: "text-run", value: "14", unit: "km", name: "Long run, Sunday" },
];

/** What the app does, each with a picture of it. Every word here is true of the app
 *  today: the coach drafts a session and the user saves it (the cards in the chat),
 *  a plan changes only with a yes, and the study is Bosquet 2007 in research-library/. */
const STEPS: { title: string; text: string; picture: ReactNode }[] = [
  {
    title: "Say what you did",
    text: "Write it like a text message. The coach fills in the form, and you tap Save.",
    picture: (
      <>
        <Card at={0} chat className="self-start">
          “Ran 8 km in 46 minutes this morning, easy”
        </Card>
        <Card at={1} className="self-end">
          <p className="text-meta text-ink-muted">Easy run, today</p>
          <Number value="8" unit="km" />
          <p className="mt-2 flex flex-wrap gap-x-6">
            <span>46 min</span>
            <span>5:45 per km</span>
          </p>
        </Card>
        <Card at={2} className="flex items-center gap-3 self-start pr-12 font-semibold">
          <CheckIcon size={24} className="shrink-0 text-run" /> Saved
        </Card>
      </>
    ),
  },
  {
    title: "One plan for both sports",
    text: "Running and climbing share a week, and the coach plans them together. Nothing changes in your plan until you say yes.",
    picture: (
      <div className="grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        {WEEK.map((s, i) => (
          <Card key={s.name} at={i} className="flex flex-col gap-2 [@media(max-height:780px)]:relative [@media(max-height:780px)]:justify-center">
            {/* A low phone: beside the number, so the whole week is in view. */}
            <SportGlyph sport={s.sport} size={28} className={`${s.ink} [@media(max-height:780px)]:absolute [@media(max-height:780px)]:top-3 [@media(max-height:780px)]:right-3`} />
            <div>
              <Number value={s.value} unit={s.unit} small />
              <p className="text-meta text-ink-muted">{s.name}</p>
            </div>
          </Card>
        ))}
      </div>
    ),
  },
  {
    title: "Ask why, see the study",
    text: "When an answer rests on research, the study stands under it. Tap it to read what was found, and in whom.",
    picture: (
      <>
        <Card at={0} chat className="self-end">
          “How long should I taper?”
        </Card>
        <Card at={1} className="self-start">
          <Number value="2" unit="weeks" />
          <p className="mt-1 max-w-60">with about half the distance, and the fast parts kept</p>
        </Card>
        <Card at={2} className="self-end">
          <p className="text-meta text-ink-muted">Where it comes from</p>
          <p className="font-semibold">Bosquet 2007</p>
          <p className="text-meta text-ink-muted">27 taper studies of trained athletes</p>
        </Card>
      </>
    ),
  },
];

/** The first visit: three steps over Today that say what the app does. A native
 *  dialog, so what is behind it can't be reached. Skip, Escape and the last button
 *  end it for good on this device. */
export function Intro({ onEnd }: { onEnd: () => void }) {
  const [step, setStep] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { title, text, picture } = STEPS[step];
  const last = step === STEPS.length - 1;

  useModal(dialog, true);
  useEffect(() => {
    dialog.current?.scrollTo?.({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  function end() {
    endIntro();
    onEnd();
  }

  return (
    <dialog
      ref={dialog}
      aria-label="How the app works"
      onCancel={(e) => {
        e.preventDefault();
        end();
      }}
      className="page-ground m-0 h-dvh max-h-none w-full max-w-none text-ink"
    >
      <div className="mx-auto flex min-h-full max-w-content flex-col px-5 pt-[max(1.5rem,env(safe-area-inset-top))] sm:px-6">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3">
          <Wordmark />
          <Button variant="text" onClick={end} className="-mr-3 ml-auto">
            Skip
          </Button>
        </div>
        <div key={step} className="flex flex-1 flex-col gap-6 pt-6 pb-6 [@media(max-height:780px)]:gap-4 [@media(max-height:780px)]:pt-2 [@media(max-height:780px)]:pb-1">
          <div aria-hidden="true" className="flex flex-1 flex-col justify-center gap-5 [@media(max-height:780px)]:gap-3">
            {picture}
          </div>
          {/* A low phone: the words first, so they are in view, and the picture scrolls. */}
          <div className="[@media(max-height:780px)]:order-first">
            <h2 ref={heading} tabIndex={-1} className="text-title font-light tracking-[-0.03em] text-balance outline-none">
              {title}
            </h2>
            <p className="mt-3 text-lg text-ink-muted">{text}</p>
          </div>
        </div>
        <div className="sticky bottom-0 -mx-5 bg-canvas px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
          <p className="sr-only">
            {step + 1} of {STEPS.length}
          </p>
          <div aria-hidden="true" className="mb-4 flex gap-2">
            {STEPS.map((s, i) => (
              <span key={s.title} className={`h-[3px] flex-1 ${i <= step ? "bg-ink" : "bg-line"}`} />
            ))}
          </div>
          <Button className="w-full" onClick={() => (last ? end() : setStep(step + 1))}>
            {last ? "Get started" : "Continue"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
